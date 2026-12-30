use crate::{
    ai_voice::stt::{self, SttConfig},
    perception::mic_capture,
    PetState,
};
use serde_json::json;
use std::{
    sync::{
        atomic::{AtomicU8, Ordering::SeqCst},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

const RECORD: u8 = 0;
const STOP: u8 = 1;
const CANCEL: u8 = 2;
struct Session {
    owner: &'static str,
    signal: Arc<AtomicU8>,
}
struct SessionGuard;
impl Drop for SessionGuard {
    fn drop(&mut self) {
        if let Some(session) = SESSION.lock().unwrap_or_else(|e| e.into_inner()).take() {
            session.signal.store(CANCEL, SeqCst);
        }
    }
}

static SESSION: Mutex<Option<Session>> = Mutex::new(None);

fn blocked(state: &PetState) -> bool {
    state.playback_paused() || state.ghost_mode.load(SeqCst)
}

#[cfg(windows)]
fn down(code: i32) -> bool {
    unsafe { windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(code) < 0 }
}
#[cfg(not(windows))]
fn down(_: i32) -> bool {
    false
}

pub fn virtual_key(combo: &str) -> Option<i32> {
    let code = combo.rsplit('+').next()?.trim().to_ascii_uppercase();
    let key = code
        .strip_prefix("KEY")
        .or_else(|| code.strip_prefix("DIGIT"))
        .unwrap_or(&code);
    if key.len() == 1 && key.as_bytes()[0].is_ascii_alphanumeric() {
        return Some(key.as_bytes()[0] as i32);
    }
    if let Some(n) = key
        .strip_prefix('F')
        .and_then(|s| s.parse::<i32>().ok())
        .filter(|n| (1..=24).contains(n))
    {
        return Some(111 + n);
    }
    Some(match key {
        "SPACE" => 32,
        "ENTER" => 13,
        "ARROWLEFT" => 37,
        "ARROWRIGHT" => 39,
        "ARROWUP" => 38,
        "ARROWDOWN" => 40,
        "HOME" => 36,
        "END" => 35,
        "PAGEUP" => 33,
        "PAGEDOWN" => 34,
        "INSERT" => 45,
        "DELETE" => 46,
        "COMMA" => 188,
        "PERIOD" => 190,
        "SLASH" => 191,
        "SEMICOLON" => 186,
        "MINUS" => 189,
        "EQUAL" => 187,
        "BRACKETLEFT" => 219,
        "BRACKETRIGHT" => 221,
        "BACKSLASH" => 220,
        "QUOTE" => 222,
        "BACKQUOTE" => 192,
        _ => return None,
    })
}

fn signal(owner: &str, action: u8) {
    if let Some(s) = SESSION
        .lock()
        .unwrap()
        .as_ref()
        .filter(|s| s.owner == owner)
    {
        s.signal.fetch_max(action, SeqCst);
    }
}

#[tauri::command]
pub fn test_stt_ready(cfg: SttConfig, state: State<'_, Arc<PetState>>) -> Result<String, String> {
    Ok(stt::prepare(&state, cfg)?.source)
}

#[tauri::command]
pub fn ptt_start(
    window: WebviewWindow,
    state: State<'_, Arc<PetState>>,
    test: Option<SttConfig>,
) -> Result<(), String> {
    match (window.label(), test) {
        ("main", None) => start(
            window.app_handle(),
            state.inner().clone(),
            "main",
            None,
            None,
        ),
        ("hub", Some(cfg)) => start(
            window.app_handle(),
            state.inner().clone(),
            "hub",
            None,
            Some(cfg),
        ),
        _ => Err("此窗口不能启动录音".into()),
    }
}

#[tauri::command]
pub fn ptt_stop_and_transcribe(window: WebviewWindow) {
    signal(window.label(), STOP);
}

#[tauri::command]
pub fn ptt_cancel(window: WebviewWindow) {
    signal(window.label(), CANCEL);
    if window.label() == "main" {
        signal("shortcut", CANCEL);
    }
}

pub fn shortcut(app: &AppHandle, state: Arc<PetState>, vk: i32) {
    if blocked(&state) || SESSION.lock().unwrap().is_some() {
        return;
    }
    if let Err(error) = start(app, state, "shortcut", Some(vk), None) {
        let _ = app.emit_to(
            "main",
            "ptt-state",
            json!({"phase":"error","message":error}),
        );
    }
}

fn start(
    app: &AppHandle,
    state: Arc<PetState>,
    owner: &'static str,
    vk: Option<i32>,
    test: Option<SttConfig>,
) -> Result<(), String> {
    let trial = test.is_some();
    let target = if trial { "hub" } else { "main" };
    if !trial && blocked(&state) {
        return Err("请先退出隐身、幽灵或画廊模式".into());
    }
    let cfg = test.unwrap_or_else(|| state.stt.lock().unwrap().clone());
    let auto_send = cfg.auto_send && !trial;
    let plan = stt::prepare(&state, cfg)?;
    let skin = state.skin.lock().unwrap().id.clone();
    let control = Arc::new(AtomicU8::new(RECORD));
    {
        let mut session = SESSION.lock().unwrap();
        if session.is_some() {
            return Err("已有录音或识别任务".into());
        }
        *session = Some(Session {
            owner,
            signal: control.clone(),
        });
    }
    let guard = SessionGuard;
    let app = app.clone();
    let notify = move |data| {
        let _ = app.emit_to(target, "ptt-state", data);
    };
    notify(json!({"phase":"recording"}));
    tauri::async_runtime::spawn(async move {
        let _guard = guard;
        let flag = control.clone();
        let meter = notify.clone();
        let cancelled = || {
            control.load(SeqCst) == CANCEL
                || down(27)
                || (!trial && (blocked(&state) || state.skin.lock().unwrap().id != skin))
        };
        let mut capture = tauri::async_runtime::spawn_blocking(move || {
            mic_capture::record(
                || flag.load(SeqCst) != RECORD || vk.is_some_and(|key| !down(key)),
                |level, ms| meter(json!({"phase":"recording","level":level,"ms":ms})),
                trial,
            )
        });
        let mut tick = tokio::time::interval(Duration::from_millis(16));
        // Wait for COM to release the device before admitting another recording.
        let recorded = loop {
            tokio::select! {
                res = &mut capture => break res.map_err(|_| "录音线程异常".to_owned()).and_then(|v| v),
                _ = tick.tick() => if cancelled() { control.store(CANCEL,SeqCst); }
            }
        };
        let result = match recorded {
            Ok(wav) if !cancelled() => {
                notify(json!({"phase":"transcribing"}));
                let request = plan.transcribe(wav);
                tokio::pin!(request);
                loop {
                    tokio::select! {
                        res = &mut request => break Some(res),
                        _ = tick.tick() => if cancelled() { break None; }
                    }
                }
            }
            Err(message) => Some(Err(message)),
            _ => None,
        };
        let event = match result.filter(|_| !cancelled()) {
            Some(Ok(text)) => json!({"phase":"done","text":text,"autoSend":auto_send}),
            Some(Err(message)) => json!({"phase":"error","message":message}),
            None => json!({"phase":"cancelled"}),
        };
        notify(event);
    });
    Ok(())
}

#[test]
fn main_key_independent_of_modifiers() {
    assert_eq!(virtual_key("Alt+M"), Some(77));
    assert_eq!(virtual_key("Ctrl+Shift+F12"), Some(123));
    assert_eq!(virtual_key("Alt+Space"), Some(32));
    assert_eq!(virtual_key("Alt+"), None);
}

#[test]
fn dropping_session_releases_slot_and_stops_capture() {
    let signal = Arc::new(AtomicU8::new(RECORD));
    *SESSION.lock().unwrap() = Some(Session {
        owner: "main",
        signal: signal.clone(),
    });
    let _ = std::panic::catch_unwind(|| {
        let _guard = SessionGuard;
        panic!("interrupted");
    });
    assert!(SESSION.lock().unwrap().is_none());
    assert_eq!(signal.load(SeqCst), CANCEL);
}
