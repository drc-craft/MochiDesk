use super::{
    watch_capture::{capture, foreground, Target},
    watch_frames as frames,
};
use crate::{
    ai_voice::screen_commentary as ai,
    core::state::{persist_config, PetState},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    sync::{atomic::Ordering, mpsc, Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ScreenWatchConfig {
    pub enabled: bool,
    pub mode: String,
    pub interval_secs: u32,
    pub caster_gap_secs: u32,
    pub caster_style_prompt: String,
    pub dual_frame_diff: bool,
    pub vision_profile_id: Option<String>,
    pub commentary_tts_profile_id: Option<String>,
    pub caster_ignore_music_mute: bool,
    pub allowlist_keywords: Vec<String>,
    pub privacy_ocr_guard: bool,
    pub shortcut_watch: String,
}
impl Default for ScreenWatchConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            mode: "companion".into(),
            interval_secs: 90,
            caster_gap_secs: 4,
            caster_style_prompt:
                "激情电竞赛事解说，紧盯比分、存活人数、右上角击杀和残局操作，语速紧凑，多用短句金句"
                    .into(),
            dual_frame_diff: true,
            vision_profile_id: None,
            commentary_tts_profile_id: None,
            caster_ignore_music_mute: true,
            allowlist_keywords:
                "bilibili youtube twitch 虎牙 斗鱼 counter-strike cs2 dota steam potplayer"
                    .split_whitespace()
                    .map(String::from)
                    .collect(),
            privacy_ocr_guard: true,
            shortcut_watch: "Alt+V".into(),
        }
    }
}
impl ScreenWatchConfig {
    pub fn caster(&self) -> bool {
        self.mode == "caster"
    }
    pub fn normalize(&mut self) {
        if !self.caster() {
            self.mode = "companion".into()
        }
        self.interval_secs = self.interval_secs.clamp(20, 600);
        self.caster_gap_secs = self.caster_gap_secs.clamp(2, 30);
    }
    fn allows(&self, name: &str) -> bool {
        let name = name.to_lowercase();
        self.allowlist_keywords
            .iter()
            .map(|k| k.trim())
            .any(|k| !k.is_empty() && name.contains(&k.to_lowercase()))
    }
    fn gap(&self) -> Duration {
        Duration::from_secs(if self.caster() {
            self.caster_gap_secs
        } else {
            self.interval_secs
        } as u64)
    }
}

struct KeyFrame {
    target: Target,
    profile: crate::ai_voice::providers::AiProfile,
    hash: u64,
    image: Option<image::RgbImage>,
}
#[derive(Default)]
struct Session {
    cfg: ScreenWatchConfig,
    locked: Option<Target>,
    recent: Option<Target>,
    name: String,
    status: String,
    generation: u64,
    busy: bool,
    last: Option<Instant>,
    ack: Option<(String, mpsc::Sender<bool>)>,
    previous: Option<KeyFrame>,
    history: Vec<String>,
}
impl Session {
    fn reset(&mut self) {
        self.generation += 1;
        self.previous = None;
        self.history.clear();
        self.last = None;
        self.ack = None;
        self.status.clear();
        if self.locked.is_none() {
            self.name.clear()
        }
    }
    fn reserve(&mut self, manual: bool, speaking: bool) -> bool {
        if self.busy
            || speaking
            || (!manual
                && (self.locked.is_none() && !self.cfg.enabled
                    || self.last.is_some_and(|t| t.elapsed() < self.cfg.gap())))
        {
            return false;
        }
        self.busy = true;
        true
    }
}
pub struct Watch(Mutex<Session>);
impl Watch {
    pub fn new(cfg: ScreenWatchConfig) -> Self {
        Self(Mutex::new(Session {
            cfg,
            ..Default::default()
        }))
    }
    pub fn active(&self) -> bool {
        let s = self.0.lock().unwrap();
        s.cfg.enabled || s.locked.is_some() || s.busy
    }
    pub fn config(&self) -> ScreenWatchConfig {
        self.0.lock().unwrap().cfg.clone()
    }
    pub fn configure(&self, cfg: ScreenWatchConfig) {
        let mut s = self.0.lock().unwrap();
        if s.cfg != cfg {
            if s.cfg.enabled && !cfg.enabled {
                s.locked = None
            }
            s.cfg = cfg;
            s.reset();
        }
    }
}
fn blocked(state: &PetState) -> bool {
    state.manual_privacy.load(Ordering::Relaxed)
        || state.window_privacy.load(Ordering::Relaxed)
        || state.playback_paused()
}
fn title(state: &PetState, target: Target) -> Result<String, String> {
    if blocked(state) {
        return Err("隐私模式或桌宠隐藏，暂停陪看".into());
    }
    let title = target.title()?;
    let lower = title.to_lowercase();
    if state
        .privacy_keywords
        .lock()
        .unwrap()
        .iter()
        .any(|k| !k.trim().is_empty() && lower.contains(&k.trim().to_lowercase()))
        || ["密码", "登录", "password", "sign in", "login"]
            .iter()
            .any(|k| lower.contains(k))
    {
        return Err("隐私窗口，暂停陪看".into());
    }
    Ok(title)
}
fn notice(app: &AppHandle, msg: &str) {
    let _ = app.emit_to("main", "watch-notice", msg);
}
pub fn toggle(app: &AppHandle, state: &PetState) {
    let mut s = state.watch.0.lock().unwrap();
    let stop = s.locked.take().is_some();
    let msg = if stop {
        s.cfg.enabled = false;
        "已停止陪看并解除窗口锁定".to_owned()
    } else {
        let Some(t) = foreground().or(s.recent) else {
            drop(s);
            return notice(app, "请先聚焦目标窗口");
        };
        if let Err(e) = title(state, t) {
            drop(s);
            return notice(app, &e);
        }
        s.locked = Some(t);
        s.name = "当前窗口".into();
        format!(
            "{}已锁定「{}」",
            if s.cfg.caster() {
                "实况解说"
            } else {
                "日常陪看"
            },
            s.name
        )
    };
    s.reset();
    s.status = msg.clone();
    drop(s);
    if stop {
        if let Some(win) = app.get_webview_window("main") {
            persist_config(&win, state)
        }
        let _ = app.emit("watch-stopped", ());
    }
    notice(app, &msg)
}

#[tauri::command]
pub fn toggle_watch_current_window(app: AppHandle, state: State<'_, Arc<PetState>>) {
    toggle(&app, &state)
}
#[tauri::command]
pub fn get_screen_watch_status(state: State<'_, Arc<PetState>>) -> Value {
    let s = state.watch.0.lock().unwrap();
    json!({"locked":s.locked.is_some(),"target":s.name,"status":s.status,"busy":s.busy,"enabled":s.cfg.enabled})
}
#[tauri::command]
pub fn watch_finished(id: String, played: bool, state: State<'_, Arc<PetState>>) {
    let mut s = state.watch.0.lock().unwrap();
    if s.ack.as_ref().is_some_and(|a| a.0 == id) {
        let _ = s.ack.take().unwrap().1.send(played);
    }
}
#[tauri::command]
pub async fn watch_peek_once(
    app: AppHandle,
    state: State<'_, Arc<PetState>>,
) -> Result<(), String> {
    launch(&app, state.inner(), true)
}
pub fn start(app: AppHandle, state: Arc<PetState>) {
    std::thread::spawn(move || loop {
        if !state.watch.active() {
            // Keep only the last external HWND/PID for a one-off Hub preview.
            // Do not read titles, capture, or launch while disabled.
            std::thread::sleep(Duration::from_secs(3));
            if !blocked(&state) {
                if let Some(t) = foreground() { state.watch.0.lock().unwrap().recent = Some(t); }
            }
            continue;
        }
        std::thread::sleep(Duration::from_millis(250));
        if blocked(&state) {
            let mut s = state.watch.0.lock().unwrap();
            if (s.previous.is_some() || s.busy) && s.status != "隐私模式或桌宠隐藏" {
                s.reset();
                s.status = "隐私模式或桌宠隐藏".into();
                let _ = app.emit_to("main", "watch-cancel", ());
            }
            continue;
        }
        let _ = launch(&app, &state, false);
    });
}
fn launch(app: &AppHandle, state: &Arc<PetState>, manual: bool) -> Result<(), String> {
    let mut s = state.watch.0.lock().unwrap();
    if !s.reserve(manual, state.is_tts_speaking.load(Ordering::Relaxed)) {
        if manual {
            notice(app, "正在推理或播报，请稍后再试")
        }
        return Err("正在推理或播报".into());
    }
    let locked = s.locked;
    let target = locked
        .or_else(foreground)
        .or(if manual { s.recent } else { None });
    if target.is_some() { s.recent = target; }
    if !manual && locked.is_none() {
        let allowed = target
            .and_then(|t| title(state, t).ok())
            .is_some_and(|name| s.cfg.allows(&name));
        if !allowed {
            s.busy = false;
            s.name.clear();
            s.last = Some(Instant::now());
            s.status = "等待白名单窗口".into();
            return Ok(());
        }
    }
    let generation = s.generation;
    let cfg = s.cfg.clone();
    s.status = "检查目标窗口".into();
    drop(s);
    let (app, state) = (app.clone(), state.clone());
    std::thread::spawn(move || {
        let result = target
            .ok_or_else(|| "请先聚焦目标窗口".to_string())
            .and_then(|target| {
                run(
                    &app,
                    &state,
                    target,
                    &cfg,
                    generation,
                    manual,
                    locked.is_some(),
                )
            });
        let mut s = state.watch.0.lock().unwrap();
        if result.is_err() || generation != s.generation {
            let _ = app.emit_to("main", "watch-cancel", ());
        }
        s.busy = false;
        s.ack = None;
        if generation != s.generation {
            return;
        }
        if let Err(ref error) = result {
            if manual {
                notice(&app, error)
            }
        }
        s.last = Some(Instant::now());
        s.status = result.unwrap_or_else(|e| e);
    });
    Ok(())
}

fn run(
    app: &AppHandle,
    state: &PetState,
    t: Target,
    c: &ScreenWatchConfig,
    g: u64,
    manual: bool,
    locked: bool,
) -> Result<String, String> {
    let name = title(state, t)?;
    let auto = !manual && !locked;
    if auto && !c.allows(&name) {
        return Err("等待白名单窗口".into());
    }
    let p = ai::profile(state, c)?;
    let valid = || -> Result<(), String> {
        if title(state, t)? != name
            || (auto && foreground() != Some(t))
            || state.watch.0.lock().unwrap().generation != g
            || ai::profile(state, c)? != p
        {
            return Err("目标或配置变化，已取消".into());
        }
        Ok(())
    };
    valid()?;
    if state.is_tts_speaking.load(Ordering::Relaxed) {
        return Err("语音播放中".into());
    }
    let img = capture(t)?;
    valid()?;
    let hash = frames::hash(&img);
    let (prev, history) = {
        let mut s = state.watch.0.lock().unwrap();
        if s.generation != g {
            return Err("已停止".into());
        }
        s.name = if locked { "当前窗口" } else { "目标窗口" }.into();
        if s.previous
            .as_ref()
            .is_some_and(|v| v.target != t || v.profile != p)
        {
            s.previous = None;
            s.history.clear();
        }
        let prev = if let Some(frame) = &s.previous {
            if !manual && !frames::changed(frame.hash, hash) {
                return Err("画面静止".into());
            }
            frame.image.clone()
        } else {
            None
        };
        (prev, s.history.clone())
    };
    if c.privacy_ocr_guard && !ai::local(&p) {
        frames::guard(&img)?
    }
    let data = frames::encode(prev.as_ref(), &img)?;
    let store = crate::ai_voice::memory::Store::active(state);
    let prompt = ai::prompt(state, c, &history, prev.is_some());
    let id = uuid::Uuid::new_v4().to_string();
    let emit = |text: &str, mood: &str, done: bool| {
        let payload = json!({
            "id":id, "text":text, "mood":mood, "done":done,
            "caster":c.caster(), "ignoreMusic":c.caster() && c.caster_ignore_music_mute,
            "profile":c.commentary_tts_profile_id
        });
        app.emit_to("main", "watch-line", payload)
            .map_err(|_| "发送气泡失败".to_string())
    };
    let (text, mood) =
        tauri::async_runtime::block_on(ai::stream(&p, prompt, data, c.caster(), |text, mood| {
            valid()?;
            if text.is_empty() || history.iter().any(|h| h.starts_with(text)) {
                return Ok(());
            }
            emit(text, mood, false)
        }))?;
    valid()?;
    if history.contains(&text) {
        return Err("跳过重复解说".into());
    }
    let (tx, rx) = mpsc::channel();
    {
        let mut s = state.watch.0.lock().unwrap();
        if s.generation != g {
            return Err("已停止".into());
        }
        s.previous = Some(KeyFrame {
            target: t,
            profile: p.clone(),
            hash,
            image: (c.caster() && c.dual_frame_diff && (locked || !manual)).then_some(img),
        });
        s.ack = Some((id.clone(), tx));
        s.status = "等待播报完成".into();
    }
    emit(&text, &mood, true)?;
    let summary = text.split_inclusive(['。', '！', '？', '\n']).next().unwrap_or("");
    store.event("screen_watch", summary, crate::perception::sensors::now_unix_secs());
    let played = rx
        .recv_timeout(Duration::from_secs(75))
        .map_err(|_| "未收到播放回执")?;
    let mut s = state.watch.0.lock().unwrap();
    if g == s.generation {
        s.history.push(text);
        if s.history.len() > 4 {
            s.history.remove(0);
        }
    }
    Ok(if played {
        "已解说并播报"
    } else {
        "已解说（仅文字）"
    }
    .into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy() {
        let cfg: crate::core::config::AppConfig =
            serde_json::from_str(r#"{"logicalSize":320}"#).unwrap();
        assert_eq!(cfg.logical_size, 320);
        assert_eq!(cfg.screen_watch, ScreenWatchConfig::default());
        assert!(!cfg.screen_watch.enabled);
    }
    #[test]
    fn limits_and_allowlist() {
        let mut cfg:ScreenWatchConfig=serde_json::from_str(r#"{"mode":"caster","casterGapSecs":0,"intervalSecs":900,"allowlistKeywords":[" ", "TwItch"]}"#).unwrap();
        cfg.normalize();
        assert_eq!(cfg.gap(), Duration::from_secs(2));
        assert_eq!(cfg.interval_secs, 600);
        assert!(cfg.allows("Game | twitch"));
        assert!(!cfg.allows("Other"));
        assert!(cfg.privacy_ocr_guard && cfg.dual_frame_diff && cfg.caster_ignore_music_mute);
    }
    #[test]
    fn drop_busy() {
        let mut s = Session::default();
        s.cfg.enabled = true;
        assert!(!s.reserve(false, true));
        assert!(s.reserve(false, false));
        assert!(!s.reserve(true, false));
        s.busy = false;
        s.last = Some(Instant::now());
        assert!(!s.reserve(false, false));
        assert!(s.reserve(true, false));
    }
}
