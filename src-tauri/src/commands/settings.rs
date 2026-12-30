//! 提醒事项、暂存架、每日统计与全局配置读写热更新相关 Tauri IPC 命令集。

use crate::core::config::{load_config, save_config, save_reminders, save_shelf, AppConfig, ReminderItem, ShelfItem};
use crate::desktop::reminders::{add_reminder, parse_natural_reminder};
use crate::perception::sensors::now_unix_secs;
use crate::core::state::{build_app_config, persist_config, DailyStatsPayload, PetState, MAX_SHELF_ITEMS};
use crate::desktop::tray::register_all_shortcuts;
use crate::desktop::window_ops::apply_pet_size;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;

#[tauri::command]
pub fn get_reminders(state: State<'_, Arc<PetState>>) -> Vec<ReminderItem> {
    state
        .reminders
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn try_add_natural_reminder(
    input: String,
    app: AppHandle,
    state: State<'_, Arc<PetState>>,
) -> Option<ReminderItem> {
    let (trigger_at, text) = parse_natural_reminder(&input)?;
    let item = add_reminder(&state, trigger_at, text);
    if let Some(hub) = app.get_webview_window("hub") {
        let _ = hub.emit("reminders-updated", ());
    }
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.emit("reminders-updated", ());
    }
    Some(item)
}

#[tauri::command]
pub fn add_reminder_manual(
    trigger_at_unix: u64,
    text: String,
    app: AppHandle,
    state: State<'_, Arc<PetState>>,
) -> ReminderItem {
    let item = add_reminder(&state, trigger_at_unix, text.trim().to_string());
    if let Some(hub) = app.get_webview_window("hub") {
        let _ = hub.emit("reminders-updated", ());
    }
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.emit("reminders-updated", ());
    }
    item
}

#[tauri::command]
pub fn delete_reminder(id: String, app: AppHandle, state: State<'_, Arc<PetState>>) {
    if let Ok(mut list) = state.reminders.lock() {
        list.retain(|r| r.id != id);
        save_reminders(&list);
    }
    if let Some(hub) = app.get_webview_window("hub") {
        let _ = hub.emit("reminders-updated", ());
    }
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.emit("reminders-updated", ());
    }
}

#[tauri::command]
pub fn get_shelf_items(state: State<'_, Arc<PetState>>) -> Vec<ShelfItem> {
    state
        .shelf_items
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn add_shelf_item(
    kind: String,
    title: String,
    content: String,
    state: State<'_, Arc<PetState>>,
) -> ShelfItem {
    let item = ShelfItem {
        id: Uuid::new_v4().to_string(),
        kind,
        title,
        content,
        created_at: now_unix_secs(),
    };
    if let Ok(mut list) = state.shelf_items.lock() {
        list.insert(0, item.clone());
        while list.len() > MAX_SHELF_ITEMS {
            list.pop();
        }
        save_shelf(&list);
    }
    item
}

#[tauri::command]
pub fn remove_shelf_item(id: String, state: State<'_, Arc<PetState>>) {
    if let Ok(mut list) = state.shelf_items.lock() {
        list.retain(|i| i.id != id);
        save_shelf(&list);
    }
}

#[tauri::command]
pub fn clear_shelf(state: State<'_, Arc<PetState>>) {
    if let Ok(mut list) = state.shelf_items.lock() {
        list.clear();
        save_shelf(&list);
    }
}

#[tauri::command]
pub fn get_daily_stats(state: State<'_, Arc<PetState>>) -> DailyStatsPayload {
    DailyStatsPayload {
        pomodoro_count: state.today_pomodoro_count.load(Ordering::Relaxed),
        coding_mins: state.today_coding_secs.load(Ordering::Relaxed) / 60,
        slacking_mins: state.today_slacking_secs.load(Ordering::Relaxed) / 60,
        cpu: state.latest_cpu.load(Ordering::Relaxed),
        ram: state.latest_ram.load(Ordering::Relaxed),
    }
}

#[tauri::command]
pub fn get_full_settings(app: AppHandle, state: State<'_, Arc<PetState>>) -> AppConfig {
    if let Some(win) = app.get_webview_window("main") {
        build_app_config(&win, &state)
    } else {
        load_config()
    }
}

fn valid_background(data: &str) -> bool {
    if data.is_empty() { return true; }
    let Some(body) = data.strip_prefix("data:image/jpeg;base64,") else { return false; };
    body.starts_with("/9j/") && body.len() - body.trim_end_matches('=').len() <= 2
        && body.trim_end_matches('=').bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'+' | b'/'))
}

fn validate_theme(theme: &crate::core::config::HubTheme) -> Result<(), String> {
    if theme.background.len() > 240_000
        || !valid_background(&theme.background)
        || !(85..=125).contains(&theme.font_scale)
        || !matches!(theme.density.as_str(), "compact" | "standard" | "cozy")
        || !matches!(theme.mode.as_str(), "skin" | "preset" | "custom")
        || !matches!(theme.base.as_str(), "ink" | "gray" | "cream")
        || !matches!(theme.preset.as_str(), "ocean" | "night" | "clay" | "mint" | "graphite"
            | "porcelain" | "glacier" | "bloom" | "mist" | "cream")
        || theme.accent.len() != 7 || !theme.accent.starts_with('#')
        || !theme.accent.bytes().skip(1).all(|b| b.is_ascii_hexdigit())
        || theme.radius > 24 || !(10..=100).contains(&theme.opacity)
        || theme.blur > 20
    {
        return Err("请检查主题背景、字号和密度范围".into());
    }
    Ok(())
}

fn active_keys(cfg: &AppConfig) -> [&str; 7] {
    [&cfg.shortcut_chat, if cfg.capture_enabled { &cfg.shortcut_snip } else { "" },
     &cfg.shortcut_privacy, &cfg.shortcut_ghost, &cfg.shortcut_hide, &cfg.screen_watch.shortcut_watch, &cfg.stt.shortcut_ptt]
}

fn shortcut_failures(before: &AppConfig, after: &AppConfig, register: impl FnOnce() -> Vec<String>) -> Vec<String> {
    if active_keys(before) == active_keys(after) { Vec::new() } else { register() }
}

// Theme edits must not submit other tabs' drafts or re-register global shortcuts.
#[tauri::command]
pub fn set_hub_theme(
    theme: crate::core::config::HubTheme,
    app: AppHandle,
    state: State<'_, Arc<PetState>>,
) -> Result<(), String> {
    let main = app.get_webview_window("main").ok_or("桌宠窗口不可用")?;
    validate_theme(&theme)?;
    state.appearance.lock().map_err(|_| "外观设置不可用")?.hub_theme = theme;
    persist_config(&main, &state);
    Ok(())
}

#[tauri::command]
pub fn update_settings(
    mut cfg: AppConfig,
    app: AppHandle,
    state: State<'_, Arc<PetState>>,
) -> Result<Vec<String>, String> {
    validate_theme(&cfg.appearance.hub_theme)?;
    let previous = get_full_settings(app.clone(), state.clone());
    cfg.secure()?;
    if previous.bridge != cfg.bridge {
        crate::bridge::configure(&app, &state, cfg.bridge)?;
    }
    cfg.screen_watch.normalize();
    if state.watch.config() != cfg.screen_watch {
        state.watch.configure(cfg.screen_watch.clone());
        let _ = app.emit_to("main", "watch-cancel", ());
    }
    state
        .gravity_enabled
        .store(cfg.gravity_enabled, Ordering::Relaxed);
    *state.stage.lock().unwrap() = cfg.stage;
    crate::desktop::hub_window::set_stage_topmost(&app, app.get_webview_window("hub").is_none());
    state.capture_enabled.store(cfg.capture_enabled, Ordering::Relaxed);
    state.alarm_report_enabled.store(cfg.alarm_report_enabled, Ordering::Relaxed);
    state
        .double_copy_enabled
        .store(cfg.double_copy_enabled, Ordering::Relaxed);
    state
        .music_dance_enabled
        .store(cfg.music_dance_enabled, Ordering::Relaxed);
    state.use_skin_voice.store(cfg.use_skin_voice, Ordering::Relaxed);
    state.tts_enabled.store(cfg.tts_enabled, Ordering::Relaxed);
    state
        .tts_rate
        .store(cfg.tts_rate.clamp(-50, 50), Ordering::Relaxed);
    let clamped_speed = if cfg.tts_speed.is_finite() {
        cfg.tts_speed.clamp(0.5, 2.0)
    } else {
        1.05
    };
    let clamped_volume = if cfg.tts_volume.is_finite() {
        cfg.tts_volume.clamp(0.0, 1.0)
    } else {
        0.85
    };
    state
        .tts_speed_bits
        .store(clamped_speed.to_bits(), Ordering::Relaxed);
    state
        .tts_volume_bits
        .store(clamped_volume.to_bits(), Ordering::Relaxed);
    state
        .tts_mute_when_music
        .store(cfg.tts_mute_when_music, Ordering::Relaxed);
    state
        .auto_chat_enabled
        .store(cfg.auto_chat_enabled, Ordering::Relaxed);
    state
        .mouse_follow_enabled
        .store(cfg.mouse_follow_enabled, Ordering::Relaxed);
    state
        .hide_on_fullscreen
        .store(cfg.hide_on_fullscreen, Ordering::Relaxed);

    // 律动与作息调校字段实时热更新
    let eff_music_mode = if matches!(
        cfg.music_mode.as_str(),
        "auto" | "chill_only" | "off"
    ) {
        cfg.music_mode.clone()
    } else {
        "auto".to_string()
    };
    if let Ok(mut g) = state.music_mode.lock() {
        *g = eff_music_mode.clone();
    }
    state.music_dance_enabled.store(
        eff_music_mode != "off" && cfg.music_dance_enabled,
        Ordering::Relaxed,
    );
    state
        .drum_bpm_threshold
        .store(cfg.drum_bpm_threshold.clamp(90, 200), Ordering::Relaxed);
    let clamped_entry = if cfg.music_entry_delay_secs.is_finite() {
        cfg.music_entry_delay_secs.clamp(2.0, 12.0)
    } else {
        5.0
    };
    state
        .music_entry_delay_bits
        .store(clamped_entry.to_bits(), Ordering::Relaxed);
    let clamped_motion = if cfg.motion_intensity.is_finite() {
        cfg.motion_intensity.clamp(0.2, 1.5)
    } else {
        1.0
    };
    state
        .motion_intensity_bits
        .store(clamped_motion.to_bits(), Ordering::Relaxed);
    let clamped_scale = if cfg.global_scale.is_finite() {
        cfg.global_scale.clamp(0.7, 1.4)
    } else {
        1.0
    };
    state
        .global_scale_bits
        .store(clamped_scale.to_bits(), Ordering::Relaxed);
    if let Ok(mut appearance) = state.appearance.lock() {
        *appearance = cfg.appearance.clone();
        appearance.bubble_scale = appearance.bubble_scale.clamp(80, 150);
    }
    state
        .show_hw_capsule
        .store(cfg.show_hw_capsule, Ordering::Relaxed);
    if let Ok(mut g) = state.music_badge_mode.lock() {
        *g = if matches!(cfg.music_badge_mode.as_str(), "hover" | "always" | "hidden") {
            cfg.music_badge_mode.clone()
        } else {
            "hover".to_string()
        };
    }
    let rest_m = cfg.idle_rest_mins.clamp(1, 15);
    let sleep_m = cfg.idle_sleep_mins.clamp(5, 60).max(rest_m + 1);
    state.idle_rest_mins.store(rest_m, Ordering::Relaxed);
    state.idle_sleep_mins.store(sleep_m, Ordering::Relaxed);
    state
        .late_night_sleep_enabled
        .store(cfg.late_night_sleep_enabled, Ordering::Relaxed);
    state
        .ide_focus_enabled
        .store(cfg.ide_focus_enabled, Ordering::Relaxed);
    state
        .ide_focus_delay_secs
        .store(cfg.ide_focus_delay_secs.clamp(3, 60), Ordering::Relaxed);
    if let Ok(mut g) = state.poke_tolerance.lock() {
        *g = if matches!(
            cfg.poke_tolerance.as_str(),
            "gentle" | "standard" | "feisty"
        ) {
            cfg.poke_tolerance.clone()
        } else {
            "standard".to_string()
        };
    }
    state
        .ambient_vfx_enabled
        .store(cfg.ambient_vfx_enabled, Ordering::Relaxed);

    *state.stt.lock().unwrap() = cfg.stt.clone();
    *state.tts_profiles.lock().unwrap() = cfg.tts_profiles.clone();
    if let Ok(mut g) = state.shortcut_chat.lock() {
        *g = cfg.shortcut_chat.clone();
    }
    if let Ok(mut g) = state.shortcut_snip.lock() {
        *g = cfg.shortcut_snip.clone();
    }
    if let Ok(mut g) = state.shortcut_privacy.lock() {
        *g = cfg.shortcut_privacy.clone();
    }
    if let Ok(mut g) = state.shortcut_ghost.lock() {
        *g = cfg.shortcut_ghost.clone();
    }
    if let Ok(mut g) = state.shortcut_hide.lock() {
        *g = cfg.shortcut_hide.clone();
    }
    if let Ok(mut g) = state.privacy_keywords.lock() {
        *g = cfg.privacy_keywords.clone();
    }

    if let Some(win) = app.get_webview_window("main") {
        // 关闭全屏自动隐藏开关时，若窗口当前正处于全屏隐藏态则立即恢复
        if !cfg.hide_on_fullscreen && state.is_fullscreen_hidden.swap(false, Ordering::Relaxed) {
            crate::core::actors::sync_visibility(&win);
        }
        if cfg.logical_size != state.logical_size.load(Ordering::Relaxed) {
            apply_pet_size(&win, &state, cfg.logical_size);
        }
        persist_config(&win, &state);
        let _ = win.emit("settings-updated", ());
    } else {
        save_config(&cfg);
    }

    Ok(shortcut_failures(&previous, &cfg, || register_all_shortcuts(&app, state.inner().clone())))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_settings_paths_require_valid_theme() {
        let mut theme = crate::core::config::HubTheme::default();
        assert!(validate_theme(&theme).is_ok());
        theme.background = "https://example.org/bg.jpg".into();
        assert!(validate_theme(&theme).is_err());
        theme.background = "data:image/jpeg;base64,invalid".into();
        assert!(validate_theme(&theme).is_err());
        theme.background.clear();
        theme.radius = 25;
        assert!(validate_theme(&theme).is_err());
        theme.radius = 14;
        theme.font_scale = 126;
        assert!(validate_theme(&theme).is_err());
    }

    #[test]
    fn shortcuts_only_register_effective_changes_and_report_errors() {
        let a = AppConfig::default();
        let mut b = a.clone();
        b.tts_enabled = !b.tts_enabled;
        assert!(shortcut_failures(&a, &b, || panic!()).is_empty());
        b.screen_watch.shortcut_watch.clear();
        let errors = shortcut_failures(&a, &b, || vec!["Alt+S 占用".into(), "Alt+G 无效".into()]);
        assert_eq!(errors, ["Alt+S 占用", "Alt+G 无效"]);
        b.screen_watch = a.screen_watch.clone();
        b.capture_enabled = true;
        assert_ne!(active_keys(&a), active_keys(&b));
    }
}
