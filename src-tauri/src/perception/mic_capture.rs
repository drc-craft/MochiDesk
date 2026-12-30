use std::time::{Duration, Instant};

const RATE: u32 = 16_000;
const LIMIT: usize = RATE as usize * 30;

// Accumulate weighted samples across packet boundaries, including fractional 44.1 kHz frames.
#[derive(Default)]
struct Mono {
    phase: u32,
    sum: f32,
    samples: Vec<i16>,
    peak: f32,
}

impl Mono {
    fn push(&mut self, frame: &[u8], channels: usize, float: bool, rate: u32) {
        let value = if frame.is_empty() {
            0.0
        } else {
            frame
                .chunks_exact(frame.len() / channels)
                .map(|b| match b.len() {
                    4 if float => f32::from_le_bytes(b.try_into().unwrap()),
                    4 => i32::from_le_bytes(b.try_into().unwrap()) as f32 / 2147483648.,
                    3 => i32::from_le_bytes([0, b[0], b[1], b[2]]) as f32 / 2147483648.,
                    2 => i16::from_le_bytes(b.try_into().unwrap()) as f32 / 32768.,
                    _ => 0.,
                })
                .sum::<f32>()
                / channels as f32
        }
        .clamp(-1., 1.);
        self.peak = self.peak.max(value.abs());
        let mut left = RATE;
        while left > 0 && self.samples.len() < LIMIT {
            let weight = left.min(rate - self.phase);
            self.sum += value * weight as f32;
            self.phase += weight;
            left -= weight;
            if self.phase == rate {
                self.samples
                    .push((self.sum / rate as f32 * 32768.).round() as i16);
                self.phase = 0;
                self.sum = 0.;
            }
        }
    }
}

fn wav(samples: &[i16]) -> Vec<u8> {
    let len = samples.len() as u32 * 2;
    let mut out = Vec::with_capacity(44 + len as usize);
    out.extend(b"RIFF");
    out.extend((36 + len).to_le_bytes());
    out.extend(b"WAVEfmt ");
    out.extend(16u32.to_le_bytes());
    out.extend(1u16.to_le_bytes());
    out.extend(1u16.to_le_bytes());
    out.extend(RATE.to_le_bytes());
    out.extend((RATE * 2).to_le_bytes());
    out.extend(2u16.to_le_bytes());
    out.extend(16u16.to_le_bytes());
    out.extend(b"data");
    out.extend(len.to_le_bytes());
    for sample in samples {
        out.extend(sample.to_le_bytes());
    }
    out
}

#[cfg(windows)]
pub fn record(
    stop: impl Fn() -> bool,
    level: impl Fn(f32, u64),
    test: bool,
) -> Result<Vec<u8>, String> {
    use windows::Win32::System::Com::*;
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { CoUninitialize() }
        }
    }
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .map_err(|_| "无法初始化录音设备")?;
        let _guard = Apartment;
        capture(stop, level, test)
    }
}

#[cfg(windows)]
unsafe fn capture(
    stop: impl Fn() -> bool,
    level: impl Fn(f32, u64),
    test: bool,
) -> Result<Vec<u8>, String> {
    use windows::Win32::{Media::Audio::*, System::Com::*};
    let missing = "未找到默认麦克风，请检查录音设备及 Windows 麦克风权限";
    let busy = "麦克风被占用或无法访问，请检查设备和系统隐私设置";
    let lost = "麦克风已断开，请检查录音设备";
    let enumerator: IMMDeviceEnumerator =
        CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|_| missing)?;
    let device = enumerator
        .GetDefaultAudioEndpoint(eCapture, eConsole)
        .map_err(|_| missing)?;
    let client = device
        .Activate::<IAudioClient>(CLSCTX_ALL, None)
        .map_err(|_| busy)?;
    let fmt = client.GetMixFormat().map_err(|_| busy)?;
    let wf = *fmt;
    let channels = wf.nChannels as usize;
    let rate = wf.nSamplesPerSec;
    let stride = wf.nBlockAlign as usize;
    let bits = wf.wBitsPerSample;
    let tag = if wf.wFormatTag == 0xfffe && wf.cbSize >= 22 {
        let sub = (*fmt.cast::<WAVEFORMATEXTENSIBLE>()).SubFormat;
        sub.data1
    } else {
        wf.wFormatTag as u32
    };
    let init = client.Initialize(AUDCLNT_SHAREMODE_SHARED, 0, 800_000, 0, fmt, None);
    CoTaskMemFree(Some(fmt.cast()));
    init.map_err(|_| busy)?;
    if channels == 0
        || rate == 0
        || stride != channels * (bits as usize / 8)
        || !matches!((tag, bits), (3, 32) | (1, 16 | 24 | 32))
    {
        return Err("不支持当前麦克风格式，请在 Windows 声音设置中选择 16 位或 32 位".into());
    }
    let mic = client
        .GetService::<IAudioCaptureClient>()
        .map_err(|_| busy)?;
    let mut mono = Mono::default();
    client.Start().map_err(|_| busy)?;
    let begin = Instant::now();
    let mut tick = begin;
    let duration = Duration::from_secs(if test { 3 } else { 30 });
    while !stop() && begin.elapsed() < duration && mono.samples.len() < LIMIT {
        if mic.GetNextPacketSize().map_err(|_| lost)? == 0 {
            std::thread::sleep(Duration::from_millis(8));
        } else {
            let (mut data, mut count, mut flags) = (std::ptr::null_mut(), 0, 0);
            mic.GetBuffer(&mut data, &mut count, &mut flags, None, None)
                .map_err(|_| lost)?;
            for i in 0..count as usize {
                let frame = if data.is_null() || flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 {
                    &[][..]
                } else {
                    std::slice::from_raw_parts(data.add(i * stride), stride)
                };
                mono.push(frame, channels, tag == 3, rate);
            }
            mic.ReleaseBuffer(count).map_err(|_| lost)?;
        }
        if tick.elapsed() >= Duration::from_millis(80) {
            level(mono.peak, begin.elapsed().as_millis() as u64);
            mono.peak = 0.;
            tick = Instant::now();
        }
    }
    let _ = client.Stop();
    if mono.samples.len() < 5600 {
        return Err("录音不足 350 毫秒，请按住再说".into());
    }
    Ok(wav(&mono.samples))
}

#[cfg(not(windows))]
pub fn record(_: impl Fn() -> bool, _: impl Fn(f32, u64), _: bool) -> Result<Vec<u8>, String> {
    Err("麦克风录音需要 Windows".into())
}

#[test]
fn pcm_float_stereo_and_wav() {
    let mut m = Mono::default();
    for _ in 0..441 {
        m.push(
            &[0.25f32.to_le_bytes(), 0.75f32.to_le_bytes()].concat(),
            2,
            true,
            44100,
        );
    }
    assert_eq!(m.samples, vec![16384; 160]);
    for _ in 0..3 {
        m.push(&[0, 128, 0, 0], 2, false, 48000);
    }
    assert_eq!(m.samples.last(), Some(&-16384));
    let bytes = wav(&m.samples);
    assert_eq!(&bytes[..4], b"RIFF");
    assert_eq!(&bytes[8..16], b"WAVEfmt ");
    assert_eq!(&bytes[24..28], &16000u32.to_le_bytes());
    assert_eq!(&bytes[36..40], b"data");
    assert_eq!(&bytes[40..44], &322u32.to_le_bytes());
    assert_eq!(bytes.len(), 366);
}
