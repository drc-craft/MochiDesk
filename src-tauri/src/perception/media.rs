//! Windows 媒体采集与控制模块：WASAPI Loopback 音频采集线程 + 按需 SMTC 曲目读取与控制。
//! 纯 DSP 节奏分析算法已抽离至 `crate::rhythm_dsp`。

use crate::perception::rhythm_dsp::{AudioBeatPayload, BeatAnalyzer};
use crate::PetState;
use serde::Serialize;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

// 静音/停播判定阈值（连续低于阈值达 SILENCE_SLEEP_DURATION 后关闭采集进入低功耗休眠）
const STANDBY_PEAK_THRESHOLD: f32 = 0.0025;
const ACTIVE_RMS_THRESHOLD: f32 = 0.0022;
const SILENCE_SLEEP_DURATION: Duration = Duration::from_millis(2000);
// 容忍的短暂换气间隙（< 0.8s 不断档，超过则重置听歌入场计时）
const BRIEF_GAP_TOLERANCE: Duration = Duration::from_millis(800);
// 休眠探测间隔（200ms 仅读取一次端点峰值表，0% CPU）
const STANDBY_POLL_INTERVAL: Duration = Duration::from_millis(200);
// 活跃采集读取周期（8ms 排空 Loopback 缓冲区，低延迟精准锁相）
const CAPTURE_POLL_INTERVAL: Duration = Duration::from_millis(8);
// 异常/错误退避间隔（>= 500ms）
const ERROR_BACKOFF_INTERVAL: Duration = Duration::from_millis(600);
// 单 tick 最大排空包数，防止音频驱动异常造成内层死循环
const MAX_PACKETS_PER_TICK: usize = 32;
// 前端推送节流（~30Hz ≈ 34ms；静默/待机预览降频至 250ms）
const EMIT_INTERVAL: Duration = Duration::from_millis(34);
const IDLE_HUB_EMIT_INTERVAL: Duration = Duration::from_millis(250);
// 自身 TTS 结束后额外屏蔽时间，防止尾音误触发听歌状态
const TTS_TAIL_GUARD: Duration = Duration::from_millis(450);
// SMTC 按需查询最小缓存间隔（绝不后台轮询，避免诱发 NPSMSvc 死循环）
const SMTC_CACHE_TTL: Duration = Duration::from_secs(10);

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfoPayload {
    pub title: String,
    pub artist: String,
    pub is_playing: bool,
}

static SMTC_CACHE: OnceLock<Mutex<(Option<Instant>, Option<MediaInfoPayload>)>> = OnceLock::new();

fn smtc_cache() -> &'static Mutex<(Option<Instant>, Option<MediaInfoPayload>)> {
    SMTC_CACHE.get_or_init(|| Mutex::new((None, None)))
}

#[cfg(windows)]
#[derive(Clone, Copy)]
enum SampleFormat {
    Float32,
    Pcm16,
    Unsupported,
}

#[cfg(windows)]
struct LoopbackSession {
    client: windows::Win32::Media::Audio::IAudioClient,
    capture: windows::Win32::Media::Audio::IAudioCaptureClient,
    channels: usize,
    sample_rate: f32,
    format: SampleFormat,
    mono_buf: Vec<f32>,
}

#[cfg(windows)]
impl Drop for LoopbackSession {
    fn drop(&mut self) {
        unsafe {
            let _ = self.client.Stop();
        }
    }
}

/// 读取默认声卡渲染端点瞬时峰值电平（休眠低功耗唤醒探针，零进程枚举、零 SMTC）。
#[cfg(windows)]
#[derive(Default)]
struct PeakProbe {
    meter: Option<windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation>,
    id: Vec<u16>,
    checked: Option<Instant>,
}

#[cfg(windows)]
impl PeakProbe {
    unsafe fn read(
        &mut self,
        enumerator: &windows::Win32::Media::Audio::IMMDeviceEnumerator,
    ) -> Option<f32> {
        use windows::Win32::Media::Audio::{eConsole, eRender};
        use windows::Win32::System::Com::{CoTaskMemFree, CLSCTX_ALL};
        if self.meter.is_none() || self.checked.is_none_or(|at| at.elapsed().as_secs() >= 2) {
            let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole).ok()?;
            let id = device.GetId().ok()?;
            let changed = self.id != id.as_wide();
            if changed {
                self.id = id.as_wide().to_vec();
            }
            CoTaskMemFree(Some(id.0.cast()));
            if changed || self.meter.is_none() {
                self.meter = device.Activate(CLSCTX_ALL, None).ok();
            }
            self.checked = Some(Instant::now());
        }
        let value = self.meter.as_ref()?.GetPeakValue().ok();
        if value.is_none() {
            self.meter = None;
        }
        value.map(|v| v.clamp(0., 1.))
    }
}

/// 打开默认声卡输出端的只读 WASAPI Loopback 捕获会话（零麦克风权限）。
#[cfg(windows)]
unsafe fn open_loopback_session(
    enumerator: &windows::Win32::Media::Audio::IMMDeviceEnumerator,
) -> Option<LoopbackSession> {
    use windows::Win32::Media::Audio::{
        eConsole, eRender, IAudioCaptureClient, IAudioClient, AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_LOOPBACK, WAVEFORMATEXTENSIBLE,
    };
    use windows::Win32::System::Com::{CoTaskMemFree, CLSCTX_ALL};

    const WAVE_FORMAT_PCM: u16 = 1;
    const WAVE_FORMAT_IEEE_FLOAT: u16 = 3;
    const WAVE_FORMAT_EXTENSIBLE: u16 = 0xFFFE;
    // KSDATAFORMAT_SUBTYPE_IEEE_FLOAT / KSDATAFORMAT_SUBTYPE_PCM
    const KSDATAFORMAT_SUBTYPE_IEEE_FLOAT: windows::core::GUID =
        windows::core::GUID::from_u128(0x00000003_0000_0010_8000_00aa00389b71);
    const KSDATAFORMAT_SUBTYPE_PCM: windows::core::GUID =
        windows::core::GUID::from_u128(0x00000001_0000_0010_8000_00aa00389b71);

    let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole).ok()?;
    let client = device.Activate::<IAudioClient>(CLSCTX_ALL, None).ok()?;
    let mix_fmt = client.GetMixFormat().ok()?;

    let wf = &*mix_fmt;
    let channels = wf.nChannels as usize;
    let sample_rate = wf.nSamplesPerSec as f32;
    let bits = wf.wBitsPerSample;
    let tag = wf.wFormatTag;

    let format = if tag == WAVE_FORMAT_IEEE_FLOAT && bits == 32 {
        SampleFormat::Float32
    } else if tag == WAVE_FORMAT_PCM && bits == 16 {
        SampleFormat::Pcm16
    } else if tag == WAVE_FORMAT_EXTENSIBLE {
        let ext = &*(mix_fmt as *const WAVEFORMATEXTENSIBLE);
        let sub = std::ptr::read_unaligned(std::ptr::addr_of!(ext.SubFormat));
        if sub == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT && bits == 32 {
            SampleFormat::Float32
        } else if sub == KSDATAFORMAT_SUBTYPE_PCM && bits == 16 {
            SampleFormat::Pcm16
        } else {
            SampleFormat::Unsupported
        }
    } else {
        SampleFormat::Unsupported
    };

    // 40ms 缓冲时长（单位：100ns），兼顾低延迟与 WASAPI 共享模式自动对齐
    let init_res = client.Initialize(
        AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_LOOPBACK,
        400_000,
        0,
        mix_fmt,
        None,
    );
    CoTaskMemFree(Some(mix_fmt as *const _));

    if init_res.is_err() || channels == 0 || matches!(format, SampleFormat::Unsupported) {
        return None;
    }

    let capture = client.GetService::<IAudioCaptureClient>().ok()?;
    if client.Start().is_err() {
        return None;
    }

    Some(LoopbackSession {
        client,
        capture,
        channels,
        sample_rate,
        format,
        mono_buf: Vec::with_capacity(2048),
    })
}

/// 纯轻量 WASAPI Loopback 音频鼓点与双档曲风分析线程：
/// - 彻底零 SMTC 轮询、零进程快照枚举；
/// - 静音自动释放采集并进入 200ms 低功耗休眠；
/// - 自身 TTS 朗读期间自动隔离屏蔽。
pub fn start_wasapi_beat_monitor(app: AppHandle, window: WebviewWindow, state: Arc<PetState>) {
    #[cfg(windows)]
    {
        std::thread::Builder::new()
            .name("mochidesk-wasapi-loopback".into())
            .spawn(move || {
                use windows::Win32::Media::Audio::{
                    IMMDeviceEnumerator, MMDeviceEnumerator, AUDCLNT_BUFFERFLAGS_SILENT,
                };
                use windows::Win32::System::Com::{
                    CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
                };

                unsafe {
                    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);

                    let mut enumerator_opt: Option<IMMDeviceEnumerator> = None;
                    let mut session_opt: Option<LoopbackSession> = None;
                    let mut analyzer = BeatAnalyzer::new(48_000.0);
                    let mut is_playing = false;
                    let mut startle = super::startle::Startle::default();
                    let clock = Instant::now();
                    let mut raw_active = false;
                    let mut active_since: Option<Instant> = None;
                    let mut silent_since: Option<Instant> = None;
                    let mut last_emit = Instant::now() - EMIT_INTERVAL;
                    let mut tts_guard_until: Option<Instant> = None;
                    let mut was_tts_speaking = false;

                    let last_hub_emit =
                        std::cell::Cell::new(Instant::now() - IDLE_HUB_EMIT_INTERVAL);
                    let actors = app.state::<crate::core::actors::Actors>();
                    let emit_payload = |p: &AudioBeatPayload| {
                        let _ = window.emit_to(window.label(), "audio-beat", p);
                        for label in actors.labels() {
                            let _ = app.emit_to(label, "audio-beat", p);
                        }
                        if p.raw_active && last_hub_emit.get().elapsed() < IDLE_HUB_EMIT_INTERVAL {
                            return;
                        }
                        last_hub_emit.set(Instant::now());
                        if let Some(hub) = app.get_webview_window("hub") {
                            if hub.is_visible().unwrap_or(false)
                                && !hub.is_minimized().unwrap_or(true)
                            {
                                let _ = hub.emit_to(hub.label(), "audio-beat", p);
                            }
                        }
                    };

                    let emit_silent_if_needed = |playing: &mut bool, raw: &mut bool| {
                        if *playing || *raw {
                            *playing = false;
                            *raw = false;
                            emit_payload(&AudioBeatPayload::silent());
                        }
                    };

                    let mut probe = PeakProbe::default();
                    let mut music_mode = String::from("auto");
                    let mut refresh = Instant::now() - STANDBY_POLL_INTERVAL;
                    loop {
                        if refresh.elapsed() >= STANDBY_POLL_INTERVAL {
                            if let Ok(mode) = state.music_mode.lock() {
                                music_mode.clone_from(&mode);
                            }
                            refresh = Instant::now();
                        }
                        let bpm_threshold = state.drum_bpm_threshold.load(Ordering::Relaxed) as f32;
                        let entry_delay_secs = state.get_music_entry_delay_secs();
                        let entry_delay =
                            Duration::from_secs_f32(entry_delay_secs.clamp(2.0, 12.0));

                        let enabled = state.music_dance_enabled.load(Ordering::Relaxed)
                            && music_mode != "off"
                            && !state.playback_paused();
                        let tts_now = state.is_tts_speaking.load(Ordering::Relaxed);
                        let now = Instant::now();

                        if tts_now {
                            was_tts_speaking = true;
                            tts_guard_until = None;
                        } else if was_tts_speaking {
                            was_tts_speaking = false;
                            tts_guard_until = Some(now + TTS_TAIL_GUARD);
                        }
                        let tts_blocked =
                            tts_now || tts_guard_until.map(|until| now < until).unwrap_or(false);

                        let ms = clock.elapsed().as_millis() as u64;
                        let private = state.manual_privacy.load(Ordering::Relaxed)
                            || state.window_privacy.load(Ordering::Relaxed);
                        if state.playback_paused()
                            || tts_blocked
                            || (!enabled && session_opt.is_some())
                        {
                            startle.sample(ms, 0., true);
                            if session_opt.is_some() {
                                session_opt = None;
                                analyzer.reset();
                            }
                            active_since = None;
                            silent_since = None;
                            emit_silent_if_needed(&mut is_playing, &mut raw_active);
                            std::thread::sleep(STANDBY_POLL_INTERVAL);
                            continue;
                        }

                        if enumerator_opt.is_none() {
                            enumerator_opt = CoCreateInstance::<_, IMMDeviceEnumerator>(
                                &MMDeviceEnumerator,
                                None,
                                CLSCTX_ALL,
                            )
                            .ok();
                        }
                        let Some(enumerator) = enumerator_opt.as_ref() else {
                            emit_silent_if_needed(&mut is_playing, &mut raw_active);
                            std::thread::sleep(ERROR_BACKOFF_INTERVAL);
                            continue;
                        };

                        // ① 低功耗休眠模式：仅读端点峰值，无声音时不创建 IAudioClient
                        if session_opt.is_none() {
                            let reading = probe.read(enumerator);
                            let peak = reading.unwrap_or(0.0);
                            if startle.sample(ms, peak, private || reading.is_none())
                                && !state.watch.active()
                            {
                                let _ = window.emit_to(window.label(), "audio-startle", ());
                            }
                            // Finish the short attack/decay on the same meter. Do not
                            // treat an empty first loopback buffer as silence.
                            if enabled && !startle.tracking() && peak > STANDBY_PEAK_THRESHOLD {
                                if let Some(sess) = open_loopback_session(enumerator) {
                                    analyzer = BeatAnalyzer::new(sess.sample_rate);
                                    session_opt = Some(sess);
                                    active_since = Some(now);
                                    silent_since = None;
                                } else {
                                    enumerator_opt = None;
                                }
                            }
                            if session_opt.is_none() {
                                active_since = None;
                                emit_silent_if_needed(&mut is_playing, &mut raw_active);
                                std::thread::sleep(if startle.tracking() {
                                    CAPTURE_POLL_INTERVAL
                                } else {
                                    STANDBY_POLL_INTERVAL
                                });
                                continue;
                            }
                        }

                        // ② 活跃捕获模式：排空当前所有 Loopback 音频包并计算实时鼓点
                        let mut session_failed = false;
                        let mut max_rms_in_tick = 0.0f32;
                        let mut got_audio_packet = false;

                        if let Some(sess) = session_opt.as_mut() {
                            let mut packets_read = 0usize;
                            while packets_read < MAX_PACKETS_PER_TICK {
                                packets_read += 1;
                                let packet_len = match sess.capture.GetNextPacketSize() {
                                    Ok(n) => n,
                                    Err(_) => {
                                        session_failed = true;
                                        break;
                                    }
                                };
                                if packet_len == 0 {
                                    break;
                                }

                                let mut data_ptr = std::ptr::null_mut();
                                let mut frames_avail = 0u32;
                                let mut flags = 0u32;
                                if sess
                                    .capture
                                    .GetBuffer(
                                        &mut data_ptr,
                                        &mut frames_avail,
                                        &mut flags,
                                        None,
                                        None,
                                    )
                                    .is_err()
                                {
                                    session_failed = true;
                                    break;
                                }

                                got_audio_packet = true;
                                let frames = frames_avail as usize;
                                if (flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32)) == 0
                                    && !data_ptr.is_null()
                                    && frames > 0
                                {
                                    sess.mono_buf.clear();
                                    sess.mono_buf.reserve(frames);
                                    let ch = sess.channels;
                                    match sess.format {
                                        SampleFormat::Float32 => {
                                            let slice = std::slice::from_raw_parts(
                                                data_ptr as *const f32,
                                                frames * ch,
                                            );
                                            for frame in slice.chunks_exact(ch) {
                                                let mut sum = 0.0f32;
                                                for &s in frame {
                                                    sum += s;
                                                }
                                                sess.mono_buf.push(sum / ch as f32);
                                            }
                                        }
                                        SampleFormat::Pcm16 => {
                                            let slice = std::slice::from_raw_parts(
                                                data_ptr as *const i16,
                                                frames * ch,
                                            );
                                            let scale = 1.0 / (32768.0 * ch as f32);
                                            for frame in slice.chunks_exact(ch) {
                                                let mut sum = 0.0f32;
                                                for &s in frame {
                                                    sum += s as f32;
                                                }
                                                sess.mono_buf.push(sum * scale);
                                            }
                                        }
                                        SampleFormat::Unsupported => {}
                                    }

                                    let rms = analyzer.process_mono_chunk(
                                        &sess.mono_buf,
                                        now,
                                        bpm_threshold,
                                        &music_mode,
                                    );
                                    max_rms_in_tick = max_rms_in_tick.max(rms);
                                }

                                if sess.capture.ReleaseBuffer(frames_avail).is_err() {
                                    session_failed = true;
                                    break;
                                }
                            }
                        }

                        if session_failed {
                            startle.sample(ms, 0., true);
                            session_opt = None;
                            enumerator_opt = None;
                            analyzer.reset();
                            active_since = None;
                            silent_since = None;
                            emit_silent_if_needed(&mut is_playing, &mut raw_active);
                            std::thread::sleep(ERROR_BACKOFF_INTERVAL);
                            continue;
                        }

                        if !got_audio_packet {
                            analyzer.decay(now);
                        }

                        if startle.sample(ms, max_rms_in_tick, is_playing || private)
                            && !state.is_tts_speaking.load(Ordering::Relaxed)
                            && !state.playback_paused()
                            && !state.watch.active()
                        {
                            let _ = window.emit_to(window.label(), "audio-startle", ());
                        }

                        // 连续音频入场等待门限（容忍 < 0.8s 换气间隙，彻底过滤系统提示音与微信通知音）
                        if max_rms_in_tick >= ACTIVE_RMS_THRESHOLD {
                            silent_since = None;
                            raw_active = true;
                            let start = *active_since.get_or_insert(now);
                            if !is_playing && now.duration_since(start) >= entry_delay {
                                is_playing = true;
                            }
                        } else {
                            let start = *silent_since.get_or_insert(now);
                            let silent_dur = now.duration_since(start);
                            if !is_playing && silent_dur >= BRIEF_GAP_TOLERANCE {
                                active_since = None;
                            }
                            if silent_dur >= SILENCE_SLEEP_DURATION {
                                session_opt = None;
                                analyzer.reset();
                                active_since = None;
                                silent_since = None;
                                emit_silent_if_needed(&mut is_playing, &mut raw_active);
                                std::thread::sleep(STANDBY_POLL_INTERVAL);
                                continue;
                            }
                        }

                        let elapsed_emit = now.duration_since(last_emit);
                        let hub_preview_due = !is_playing
                            && raw_active
                            && elapsed_emit >= IDLE_HUB_EMIT_INTERVAL
                            && app.get_webview_window("hub").is_some();
                        if (is_playing && elapsed_emit >= EMIT_INTERVAL) || hub_preview_due {
                            last_emit = now;
                            emit_payload(&analyzer.take_snapshot(is_playing, raw_active));
                        }

                        std::thread::sleep(CAPTURE_POLL_INTERVAL);
                    }
                }
            })
            .ok();
    }
    #[cfg(not(windows))]
    {
        let _ = (app, window, state);
    }
}

#[cfg(windows)]
fn is_self_smtc_app(aumid_lower: &str) -> bool {
    aumid_lower.contains("mochidesk")
        || aumid_lower.contains("star-cat-pet")
        || aumid_lower.contains("starcatpet")
        || aumid_lower.contains("msedgewebview2")
}

#[cfg(windows)]
fn pick_smtc_session(
    mgr: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager,
) -> Option<(
    windows::Media::Control::GlobalSystemMediaTransportControlsSession,
    bool,
)> {
    use windows::Media::Control::GlobalSystemMediaTransportControlsSessionPlaybackStatus;

    let mut fallback: Option<(
        windows::Media::Control::GlobalSystemMediaTransportControlsSession,
        bool,
    )> = None;

    if let Ok(sessions) = mgr.GetSessions() {
        for session in sessions {
            let aumid = session
                .SourceAppUserModelId()
                .ok()
                .map(|s| s.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            if is_self_smtc_app(&aumid) {
                continue;
            }
            let playing = session
                .GetPlaybackInfo()
                .ok()
                .and_then(|info| info.PlaybackStatus().ok())
                .map(|s| s == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
                .unwrap_or(false);
            if playing {
                return Some((session, true));
            }
            if fallback.is_none() {
                fallback = Some((session, false));
            }
        }
    }
    fallback
}

/// 仅在用户主动悬停音乐卡片时按需读取 SMTC 曲名（全局 >= 10s 单例缓存，严禁后台轮询）。
#[cfg(windows)]
pub fn fetch_smtc_media_info() -> Option<MediaInfoPayload> {
    if let Ok(guard) = smtc_cache().lock() {
        if let Some(ts) = guard.0 {
            if ts.elapsed() < SMTC_CACHE_TTL {
                return guard.1.clone();
            }
        }
    }

    use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager;
    let info = (|| {
        let mgr = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .ok()?
            .join()
            .ok()?;
        let (session, is_playing) = pick_smtc_session(&mgr)?;
        let props = session.TryGetMediaPropertiesAsync().ok()?.join().ok()?;
        let title = props.Title().ok()?.to_string_lossy().trim().to_string();
        if title.is_empty() {
            return None;
        }
        let artist = props
            .Artist()
            .ok()
            .map(|s| s.to_string_lossy().trim().to_string())
            .unwrap_or_default();
        Some(MediaInfoPayload {
            title,
            artist,
            is_playing,
        })
    })();

    if let Ok(mut guard) = smtc_cache().lock() {
        *guard = (Some(Instant::now()), info.clone());
    }
    info
}

#[cfg(not(windows))]
pub fn fetch_smtc_media_info() -> Option<MediaInfoPayload> {
    None
}

/// 控制 Windows SMTC 上一曲 / 播放暂停 / 下一曲（仅在用户主动点击按钮时调用，并失效缓存）。
#[cfg(windows)]
pub fn control_smtc_media(action: &str) -> Result<bool, String> {
    use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager;

    if let Ok(mut guard) = smtc_cache().lock() {
        *guard = (None, None);
    }

    let mgr = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
        .map_err(|e| format!("获取媒体管理器失败: {e}"))?
        .join()
        .map_err(|e| format!("媒体管理器等待失败: {e}"))?;
    let (session, _) =
        pick_smtc_session(&mgr).ok_or_else(|| "当前没有正在播放的媒体会话".to_string())?;

    // WinRT 的同步等待仅在命令的 spawn_blocking 工作线程内执行。
    let operation = match action {
        "prev" => session.TrySkipPreviousAsync(),
        "next" => session.TrySkipNextAsync(),
        _ => session.TryTogglePlayPauseAsync(),
    }
    .map_err(|e| e.to_string())?;
    Ok(operation.join().unwrap_or(false))
}

#[cfg(not(windows))]
pub fn control_smtc_media(_action: &str) -> Result<bool, String> {
    Err("仅 Windows 支持媒体控制".to_string())
}
