//! AI 对话/记忆、TTS 语音/音色克隆、图像工具、剪贴板、媒体控制与文件检视相关 Tauri IPC 命令集。

use crate::ai_voice::ai::{
    dedup_memories_with_ai_impl, run_ai_chat_stream, test_connection, AiStreamDonePayload,
};
use crate::perception::clipboard::{write_clipboard_text_os, ClipboardEntry};
use crate::core::config::{save_ai_config, AiConfig, MemoryItem};
use crate::perception::img_tools::{compress_image_file_impl, remove_image_solid_bg_impl};
use crate::perception::media::{control_smtc_media, fetch_smtc_media_info, MediaInfoPayload};
use crate::perception::sensors::{classify_foreground_window, now_unix_ms, now_unix_secs};
use crate::core::state::{
    persist_config, ChitchatContextPayload, DroppedFileInfo, PetState, MAX_TEXT_INSPECT_BYTES,
};
use crate::ai_voice::tts::{
    clear_tts_cache_impl, delete_custom_voice_impl, list_custom_voices_impl,
    synthesize_speech_impl, upload_custom_voice_impl, CustomVoiceItem,
};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use std::fs;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;
use crate::ai_voice::memory::Store;

fn is_dev_jargon(raw: &str) -> bool {
    let lower = raw.to_lowercase();
    const PATTERNS: &[&str] = &[
        ".tsx", ".ts", ".rs", ".py", ".json", ".css", ".toml", ".mjs", ".webp", ".png",
        "src/", "src\\", "src-tauri", "pose_", "contentbbox", "hitmask", "actionpose",
        "requestanimationframe", "useeffect", "system prompt", "提示词",
        "图层", "变量名", "stack trace", "traceback",
    ];
    PATTERNS.iter().any(|p| lower.contains(p))
}

fn format_file_size(bytes: u64) -> String {
    if bytes < 1024 {
        format!("{bytes} B")
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else {
        format!("{:.2} MB", bytes as f64 / (1024.0 * 1024.0))
    }
}

#[tauri::command]
pub fn ai_chat_ready(state: State<'_, Arc<PetState>>) -> bool {
    crate::ai_voice::ai::chat_ready(&state.selected_ai())
}

#[tauri::command]
pub async fn ai_chat_stream(
    _owner: crate::core::actors::MainOnly,
    text: String,
    request_id: String,
    image_data_url: Option<String>,
    save_to_history: Option<bool>,
    life_context: Option<String>,
    life_persona: Option<String>,
    buffer_quiet: Option<bool>,
    tool_mode: Option<bool>,
    app: AppHandle,
    state: State<'_, Arc<PetState>>,
) -> Result<AiStreamDonePayload, String> {
    crate::ai_voice::theatre::cancel(&app);
    let _stream = state.bridge.streaming();
    run_ai_chat_stream(
        app,
        state.inner().clone(),
        text,
        image_data_url,
        request_id,
        save_to_history.unwrap_or(true),
        life_context,
        life_persona,
        buffer_quiet,
        tool_mode,
    )
    .await
}

#[tauri::command]
pub async fn test_ai_connection(
    base_url: String,
    api_key: String,
    model: String,
) -> Result<String, String> {
    test_connection(&base_url, &api_key, &model).await
}

#[tauri::command]
pub async fn generate_daily_report(
    app: AppHandle,
    state: State<'_, Arc<PetState>>,
) -> Result<String, String> {
    if !state.alarm_report_enabled.load(Ordering::Relaxed) {
        return Err("请先在扩展中心启用闹钟与日报".into());
    }
    let pomo = state.today_pomodoro_count.load(Ordering::Relaxed);
    let coding_m = state.today_coding_secs.load(Ordering::Relaxed) / 60;
    let slack_m = state.today_slacking_secs.load(Ordering::Relaxed) / 60;
    let cpu = state.latest_cpu.load(Ordering::Relaxed);
    let ram = state.latest_ram.load(Ordering::Relaxed);
    let prompt = format!(
        "请根据我今天的真实桌面数据写一份 100~160 字的“今日桌面日报”（带一点小傲娇、冷幽默和贴心鼓励）：\n\
         - 完成番茄专注：{pomo} 个\n\
         - 编码/工作活跃时长：{coding_m} 分钟\n\
         - 摸鱼平台停留：{slack_m} 分钟\n\
         - 当前 CPU：{cpu}%，RAM：{ram}%"
    );
    let done = run_ai_chat_stream(
        app,
        state.inner().clone(),
        prompt,
        None,
        format!("report-{}", Uuid::new_v4()),
        false,
        None,
        None,
        None,
        Some(true),
    )
    .await?;
    Ok(done.full_text)
}

#[tauri::command]
pub fn get_ai_config(state: State<'_, Arc<PetState>>) -> AiConfig {
    state.ai_config.lock().map(|g| g.clone()).unwrap_or_default()
}

#[tauri::command]
pub fn save_ai_config_cmd(mut cfg: AiConfig, state: State<'_, Arc<PetState>>)->Result<(),String> {
    cfg.secure()?;
    let mut guard=state.ai_config.lock().map_err(|_|"配置锁异常")?;
    save_ai_config(&cfg)?;
    *guard=cfg;
    Ok(())
}


#[tauri::command]
pub fn get_memories(state: State<'_, Arc<PetState>>) -> Vec<MemoryItem> {
    let store = Store::active(&state);
    let _guard = crate::core::config::memory_guard();
    store.explicit()
}

#[tauri::command]
pub fn add_memory(state: State<'_, Arc<PetState>>, content: String) -> Result<MemoryItem, String> {
    let store = Store::active(&state);
    let _guard = crate::core::config::memory_guard();
    let mut list = store.explicit();
    let item = MemoryItem {
        id: Uuid::new_v4().to_string(),
        content: content.trim().to_string(),
        created_at: now_unix_secs(),
        pinned: false,
        manual: true,
    };
    list.push(item.clone());
    store.save_explicit(&list)?;
    Ok(item)
}

#[tauri::command]
pub fn update_memory(state: State<'_, Arc<PetState>>, id: String, content: String) -> Result<(), String> {
    let store = Store::active(&state);
    let _guard = crate::core::config::memory_guard();
    let mut list = store.explicit();
    if let Some(m) = list.iter_mut().find(|i| i.id == id) {
        m.manual = true;
        m.content = content.trim().to_string();
        store.save_explicit(&list)?;
    }
    Ok(())
}

#[tauri::command]
pub fn delete_memory(state: State<'_, Arc<PetState>>, id: String) -> Result<(), String> {
    let store = Store::active(&state);
    let _guard = crate::core::config::memory_guard();
    let mut list = store.explicit();
    list.retain(|i| i.id != id);
    store.save_explicit(&list)
}

#[tauri::command]
pub fn toggle_memory_pin(state: State<'_, Arc<PetState>>, id: String) -> Result<bool, String> {
    let store = Store::active(&state);
    let _guard = crate::core::config::memory_guard();
    let mut list = store.explicit();
    let mut new_val = false;
    if let Some(m) = list.iter_mut().find(|i| i.id == id) {
        m.pinned = !m.pinned;
        new_val = m.pinned;
        store.save_explicit(&list)?;
    }
    Ok(new_val)
}

#[tauri::command]
pub fn batch_delete_memories(state: State<'_, Arc<PetState>>, ids: Vec<String>) -> Result<usize, String> {
    let store = Store::active(&state);
    let _guard = crate::core::config::memory_guard();
    let mut list = store.explicit();
    let before = list.len();
    list.retain(|i| !ids.contains(&i.id));
    let removed = before.saturating_sub(list.len());
    if removed > 0 {
        store.save_explicit(&list)?;
    }
    Ok(removed)
}

#[tauri::command]
pub fn clear_unpinned_memories(state: State<'_, Arc<PetState>>) -> Result<usize, String> {
    let store = Store::active(&state);
    let _guard = crate::core::config::memory_guard();
    let mut list = store.explicit();
    let before = list.len();
    list.retain(|i| i.pinned);
    let removed = before.saturating_sub(list.len());
    if removed > 0 {
        store.save_explicit(&list)?;
    }
    Ok(removed)
}

#[tauri::command]
pub async fn dedup_memories_with_ai(
    app: AppHandle,
    state: State<'_, Arc<PetState>>,
) -> Result<Vec<MemoryItem>, String> {
    let store = Store::active(&state);
    let ai_cfg = state.ai_for_skin(&store.id);
    let snapshot = { let _guard = crate::core::config::memory_guard(); store.explicit() };
    let (pinned, memories): (Vec<_>, Vec<_>) = snapshot.into_iter().partition(|m| m.pinned);
    let cleaned = dedup_memories_with_ai_impl(&ai_cfg, &memories, &pinned).await?;
    let _guard = crate::core::config::memory_guard();
    let current = merge_memories(store.explicit(), &memories, &pinned, cleaned)?;
    store.save_explicit(&current)?;
    drop(_guard);
    if let Some(hub) = app.get_webview_window("hub") {
        let _ = hub.emit("memories-updated", ());
    }
    if Store::active(&state).id != store.id {
        return Err("角色已切换，整理结果已保存到原角色".into());
    }
    Ok(current)
}

fn merge_memories(
    mut current: Vec<MemoryItem>,
    input: &[MemoryItem],
    pinned: &[MemoryItem],
    cleaned: Vec<MemoryItem>,
) -> Result<Vec<MemoryItem>, String> {
    // A changed reference can also invalidate a deletion. Allow concurrent additions.
    if !input.iter().chain(pinned).all(|old| current.iter().any(|m|
        m.id == old.id && m.content == old.content && m.pinned == old.pinned)) {
        return Err("记忆已修改，请重新合并去重".into());
    }
    current.retain(|m| m.pinned || !input.iter().any(|old| old.id == m.id));
    for item in cleaned {
        if !current.iter().any(|m| m.content.trim() == item.content.trim()) {
            current.push(item);
        }
    }
    Ok(current)
}

#[test]
fn dedup_includes_manual_and_preserves_pins_and_additions() {
    let item = |id: &str| MemoryItem {
        id: id.into(), content: id.into(), created_at: 1, pinned: false, manual: false,
    };
    let mut current = vec![item("pin"), item("src/main.rs"), item("old"), item("new")];
    current[0].pinned = true;
    current[1].manual = true;
    let merge = |items| merge_memories(items, &current[1..3], &current[..1], vec![item("merged"), item("pin")]);
    let merged = merge(current.clone()).unwrap();
    assert_eq!(merged.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["pin", "new", "merged"]);
    assert!(merged[0].pinned);
    for i in 0..3 {
        let mut changed = current.clone();
        changed[i].pinned = !changed[i].pinned;
        assert!(merge(changed).is_err());
        let mut edited = current.clone();
        edited[i].content.push('!');
        assert!(merge(edited).is_err());
        let mut deleted = current.clone();
        deleted.remove(i);
        assert!(merge(deleted).is_err());
    }
}

#[tauri::command]
pub fn get_chitchat_context(state: State<'_, Arc<PetState>>) -> ChitchatContextPayload {
    let store = Store::active(&state);
    use chrono::Timelike;
    let hour = chrono::Local::now().hour();
    let time_period = match hour {
        0..=5 => "凌晨深夜",
        6..=8 => "清晨",
        9..=11 => "上午",
        12..=13 => "午间",
        14..=17 => "下午",
        18..=21 => "傍晚/晚上",
        _ => "夜深了",
    }
    .to_string();

    let window_category = classify_foreground_window();
    let memories: Vec<MemoryItem> = { let _guard = crate::core::config::memory_guard(); store.explicit() }
        .into_iter()
        .filter(|m| !is_dev_jargon(&m.content))
        .collect();
    let mut random_memories = Vec::new();
    if !memories.is_empty() {
        let seed = now_unix_ms() as usize;
        let pick_count = memories.len().min(3);
        let mut indices: Vec<usize> = (0..memories.len()).collect();
        // 轻量 Fisher-Yates 伪随机抽样（零额外 rand 依赖）
        let mut state_num = seed ^ 0x9E37_79B9;
        for i in (1..indices.len()).rev() {
            state_num = state_num.wrapping_mul(1103515245).wrapping_add(12345);
            let j = (state_num >> 8) % (i + 1);
            indices.swap(i, j);
        }
        for idx in indices.into_iter().take(pick_count) {
            random_memories.push(memories[idx].content.clone());
        }
    }

    ChitchatContextPayload {
        time_period,
        window_category,
        random_memories,
    }
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn synthesize_speech(
    _owner: crate::core::actors::MainOnly,
    text: String,
    emotion_prompt: Option<String>,
    profile: Option<crate::ai_voice::providers::TtsProfile>,
    theatre_voice: Option<String>,
    commentary_profile_id: Option<String>,
    speed: Option<f32>,
    is_preview: Option<bool>,
    priority: Option<bool>,
    app: AppHandle,
    state: State<'_, Arc<PetState>>,
) -> Result<serde_json::Value, String> {
    let (skin,persona) = {
        let guard=state.skin.lock().unwrap();
        (guard.id.clone(),guard.pack.as_ref().map(|p|p.manifest.persona.clone()))
    };
    let profiles=state.tts_profiles.lock().unwrap().clone();
    let profile = match commentary_profile_id {
        Some(id) => Some(profiles.items.iter().find(|p| p.id == id).cloned().ok_or("解说语音档位已删除")?),
        None => profile,
    };
    let use_skin=profile.is_none() && !profiles.bindings.contains_key(&skin) && state.use_skin_voice.load(Ordering::Relaxed);
    let mut p=profile.or_else(||profiles.resolve(&skin).cloned()).ok_or("没有语音档位")?;
    let mut eff_speed=speed.unwrap_or_else(||state.get_tts_speed());
    if let Some(persona)=persona.filter(|_|use_skin){
        if !persona.tts_voice_uri.is_empty(){p.voice=persona.tts_voice_uri;}
        eff_speed=persona.tts_speed;
    }
    if let Some(voice) = theatre_voice {
        p = profiles.resolve("").cloned().ok_or("没有语音档位")?;
        if !voice.trim().is_empty() { p.voice = voice; }
        eff_speed = state.get_tts_speed();
    }
    if p.driver==crate::ai_voice::providers::Driver::WebSpeech {
        let clean=crate::ai_voice::tts::sanitize_for_speech(&text);
        return Ok(serde_json::json!({"text":clean,"voice":p.voice,"speed":eff_speed}));
    }
    let mp3 = synthesize_speech_impl(
        &app,
        &text,
        emotion_prompt.as_deref(),
        &p,
        eff_speed,
        is_preview.unwrap_or(false) || priority.unwrap_or(false),
    )
    .await?;
    let mime=if mp3.starts_with(b"RIFF"){"audio/wav"}else if mp3.starts_with(b"OggS"){"audio/ogg"}else{"audio/mpeg"};
    Ok(serde_json::json!({"audio":BASE64.encode(&mp3),"mime":mime}))
}

#[tauri::command]
pub fn clear_tts_cache(app: AppHandle) -> Result<u64, String> {
    clear_tts_cache_impl(&app)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn upload_custom_voice(
    api_key: String,
    base_url: String,
    model: String,
    custom_name: String,
    reference_text: String,
    audio_file_path: Option<String>,
    audio_base64: Option<String>,
    audio_file_name: Option<String>,
) -> Result<String, String> {
    upload_custom_voice_impl(
        &api_key,
        &base_url,
        &model,
        &custom_name,
        &reference_text,
        audio_file_path.as_deref(),
        audio_base64.as_deref(),
        audio_file_name.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn list_custom_voices(
    api_key: String,
    base_url: String,
) -> Result<Vec<CustomVoiceItem>, String> {
    list_custom_voices_impl(&api_key, &base_url).await
}

#[tauri::command]
pub async fn delete_custom_voice(
    api_key: String,
    base_url: String,
    uri: String,
) -> Result<(), String> {
    delete_custom_voice_impl(&api_key, &base_url, &uri).await
}

#[tauri::command]
pub fn toggle_tts_enabled(app: AppHandle, state: State<'_, Arc<PetState>>) -> bool {
    let next = !state.tts_enabled.load(Ordering::Relaxed);
    state.tts_enabled.store(next, Ordering::Relaxed);
    if let Some(win) = app.get_webview_window("main") {
        if !next {
            let _ = win.emit("tts-stop", ());
        }
        persist_config(&win, &state);
        let _ = win.emit("settings-updated", ());
    }
    next
}

#[tauri::command]
pub async fn compress_image_file(path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || compress_image_file_impl(&path))
        .await
        .map_err(|e| format!("任务执行异常: {e}"))?
}

#[tauri::command]
pub async fn remove_image_solid_bg(path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || remove_image_solid_bg_impl(&path))
        .await
        .map_err(|e| format!("任务执行异常: {e}"))?
}

#[tauri::command]
pub fn get_clipboard_history(state: State<'_, Arc<PetState>>) -> Vec<ClipboardEntry> {
    state
        .clipboard_history
        .lock()
        .map(|g| g.iter().cloned().collect())
        .unwrap_or_default()
}

#[tauri::command]
pub fn write_clipboard_text(window: tauri::WebviewWindow, text: String) -> Result<(), String> {
    write_clipboard_text_os(&window, &text)
}

#[tauri::command]
pub async fn get_media_info(app: AppHandle) -> Option<MediaInfoPayload> {
    let state = app.state::<Arc<PetState>>();
    let store = Store::active(&state);
    let info = tauri::async_runtime::spawn_blocking(fetch_smtc_media_info)
        .await
        .ok()
        .flatten()?;
    store.music(&state, &info, now_unix_secs());
    Some(info)
}

#[tauri::command]
pub async fn media_control(action: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || control_smtc_media(&action))
        .await
        .map_err(|e| format!("媒体控制任务失败: {e}"))?
}

#[tauri::command]
pub fn inspect_dropped_file(path: String) -> Result<DroppedFileInfo, String> {
    let p = Path::new(&path);
    let meta = fs::metadata(p).map_err(|e| format!("无法读取文件信息: {e}"))?;
    let name = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("未知文件")
        .to_string();
    let size_bytes = meta.len();
    let size_text = format_file_size(size_bytes);
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    if matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp") {
        if let Ok(dim) = imagesize::size(p) {
            return Ok(DroppedFileInfo {
                kind: "image".to_string(),
                name,
                size_text,
                width: Some(dim.width),
                height: Some(dim.height),
                lines: None,
                chars: None,
            });
        }
    }

    if matches!(
        ext.as_str(),
        "rs" | "ts"
            | "tsx"
            | "js"
            | "jsx"
            | "py"
            | "md"
            | "json"
            | "txt"
            | "toml"
            | "css"
            | "html"
            | "yml"
            | "yaml"
            | "c"
            | "cpp"
            | "h"
            | "java"
            | "go"
    ) && size_bytes <= MAX_TEXT_INSPECT_BYTES
    {
        if let Ok(content) = fs::read_to_string(p) {
            let lines = content.lines().count();
            let chars = content.chars().count();
            return Ok(DroppedFileInfo {
                kind: "code".to_string(),
                name,
                size_text,
                width: None,
                height: None,
                lines: Some(lines),
                chars: Some(chars),
            });
        }
    }

    Ok(DroppedFileInfo {
        kind: "other".to_string(),
        name,
        size_text,
        width: None,
        height: None,
        lines: None,
        chars: None,
    })
}
