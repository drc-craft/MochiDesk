//! 窗口交互、拖拽停靠、掩码同步、番茄钟、截屏与控制台子窗相关的 Tauri IPC 命令集。

use crate::core::config::{DockMode, MAX_LOGICAL_SIZE, MIN_LOGICAL_SIZE};
use crate::desktop::hit_test::{get_cursor_pos, is_shift_down};
use crate::perception::ocr::{capture_screen_region_png, png_to_data_url, run_windows_native_ocr};
use crate::perception::sensors::{mark_user_active, control_timer};
use crate::core::state::{
    DragAnchor, DragUpdatePayload, InitialStatePayload,
    PetState, SnipResultPayload, DRAG_THRESHOLD_LOGICAL,
};
use crate::desktop::tray::build_context_menu;
use crate::desktop::window_ops::{
    apply_dock_mode, apply_pet_size, detect_and_apply_snap,
    force_revive_main_window,
    open_snipper_window_internal, toggle_chat_bar_internal,
};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow};

#[tauri::command]
pub fn get_initial_state(state: crate::core::actors::Actor) -> InitialStatePayload {
    let privacy = state.manual_privacy.load(Ordering::Relaxed)
        || state.window_privacy.load(Ordering::Relaxed);
    let dock_mode = state.dock_mode.lock().map(|g| *g).unwrap_or(DockMode::Free);
    InitialStatePayload {
        playback_paused: state.playback_paused(),
        ghost_mode: state.ghost_mode.load(Ordering::Relaxed),
        logical_size: state.logical_size.load(Ordering::Relaxed),
        privacy_mode: privacy,
        gravity_enabled: state.gravity_enabled.load(Ordering::Relaxed),
        double_copy_enabled: state.double_copy_enabled.load(Ordering::Relaxed),
        music_dance_enabled: state.music_dance_enabled.load(Ordering::Relaxed),
        tts_enabled: state.label == "main" && state.tts_enabled.load(Ordering::Relaxed),
        tts_speed: state.get_tts_speed(),
        tts_volume: state.get_tts_volume(),
        tts_mute_when_music: state.tts_mute_when_music.load(Ordering::Relaxed),
        auto_chat_enabled: state.label == "main" && state.auto_chat_enabled.load(Ordering::Relaxed),
        mouse_follow_enabled: state.mouse_follow_enabled.load(Ordering::Relaxed),
        hide_on_fullscreen: state.hide_on_fullscreen.load(Ordering::Relaxed),
        music_mode: state
            .music_mode
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "auto".to_string()),
        drum_bpm_threshold: state.drum_bpm_threshold.load(Ordering::Relaxed),
        music_entry_delay_secs: state.get_music_entry_delay_secs(),
        motion_intensity: state.get_motion_intensity(),
        global_scale: state.get_global_scale(),
        appearance: state.appearance.lock().unwrap().clone(),
        show_hw_capsule: state.show_hw_capsule.load(Ordering::Relaxed),
        music_badge_mode: state
            .music_badge_mode
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "hover".to_string()),
        idle_rest_mins: state.idle_rest_mins.load(Ordering::Relaxed),
        idle_sleep_mins: state.idle_sleep_mins.load(Ordering::Relaxed),
        late_night_sleep_enabled: state.late_night_sleep_enabled.load(Ordering::Relaxed),
        ide_focus_enabled: state.ide_focus_enabled.load(Ordering::Relaxed),
        ide_focus_delay_secs: state.ide_focus_delay_secs.load(Ordering::Relaxed),
        poke_tolerance: state
            .poke_tolerance
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "standard".to_string()),
        stage: *state.stage.lock().unwrap(),
        watch_enabled: state.watch.config().enabled,
        alarm_report_enabled: state.alarm_report_enabled.load(Ordering::Relaxed),
        capture_enabled: state.capture_enabled.load(Ordering::Relaxed),
        shortcut_snip: state.shortcut_snip.lock().unwrap().clone(),
        shortcut_hide: state.shortcut_hide.lock().unwrap().clone(),
        ambient_vfx_enabled: state.ambient_vfx_enabled.load(Ordering::Relaxed),
        dock_mode,
        cpu: state.latest_cpu.load(Ordering::Relaxed),
        ram: state.latest_ram.load(Ordering::Relaxed),
    }
}

#[tauri::command]
pub fn update_hit_mask(
    width: usize,
    height: usize,
    mask_base64: String,
    state: crate::core::actors::Actor,
) {
    if width != 256 || height != 256 {
        return;
    }
    let expected_bytes = (width * height).div_ceil(8);
    let Ok(packed) = BASE64.decode(mask_base64.as_bytes()) else {
        return;
    };
    if packed.len() != expected_bytes {
        return;
    }
    if let Ok(mut guard) = state.hit_mask.lock() {
        guard.width = width;
        guard.height = height;
        guard.packed = packed;
        state.force_sync_cursor_ignore.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
pub fn notify_user_activity(window: WebviewWindow, state: crate::core::actors::Actor) {
    mark_user_active(&window, &state);
}

#[tauri::command]
pub fn set_tts_speaking(speaking: bool, bridge_own: Option<bool>, state: crate::core::actors::Actor) {
    if state.label != "main" { return; }
    state.bridge.own_speech.store(speaking && bridge_own == Some(true), Ordering::Release);
    state.is_tts_speaking.store(speaking, Ordering::Release);
}

#[tauri::command]
pub fn resize_pet_by_delta(delta: i32, window: WebviewWindow, state: crate::core::actors::Actor) {
    let current = state.logical_size.load(Ordering::Relaxed) as i32;
    let next = (current + delta).clamp(MIN_LOGICAL_SIZE as i32, MAX_LOGICAL_SIZE as i32) as u32;
    if next != current as u32 {
        apply_pet_size(&window, &state, next);
    }
}

#[tauri::command]
pub fn set_pet_size(size: u32, app: AppHandle, state: crate::core::actors::Actor) {
    if let Some(win) = app.get_webview_window(state.label) {
        apply_pet_size(&win, &state, size);
    }
}

#[tauri::command]
pub fn set_dock_mode(mode: DockMode, window: WebviewWindow, state: crate::core::actors::Actor) {
    apply_dock_mode(&window, &state, mode, true);
}

#[tauri::command]
pub fn set_chat_bar_open(open: bool, window: WebviewWindow, state: crate::core::actors::Actor) {
    if window.label() != "main" { return; }
    toggle_chat_bar_internal(&window, &state, open);
}

#[tauri::command]
pub fn set_interactive_lock(locked: bool, window: WebviewWindow, state: crate::core::actors::Actor) {
    state.interactive_lock.store(locked, Ordering::Relaxed);
    state.force_sync_cursor_ignore.store(true, Ordering::Relaxed);
    if locked && !state.ghost_mode.load(Ordering::Relaxed) {
        let _ = window.set_ignore_cursor_events(false);
    } else {
        let _ = window.emit_to(window.label(), "force-resync-mask", ());
    }
}

#[tauri::command]
pub fn update_overlay_hit_rects(rects: Vec<[i32; 4]>, state: crate::core::actors::Actor) {
    if let Ok(mut guard) = state.overlay_phys_rects.lock() {
        state.force_sync_cursor_ignore.store(true, Ordering::Relaxed);
        guard.clear();
        for r in rects {
            if r[2] > 0 && r[3] > 0 {
                guard.push((r[0], r[1], r[2], r[3]));
            }
        }
    }
}

#[tauri::command]
pub fn set_peek_preview_dock(active: bool, edge: Option<String>, window: WebviewWindow, state: crate::core::actors::Actor) {
    let anchor = if active { edge.as_deref().unwrap_or("bottom_edge") } else { "" };
    crate::desktop::peek::animate(window, state.0.clone(), anchor);
}

#[tauri::command]
pub fn toggle_pomodoro(window: WebviewWindow, state: crate::core::actors::Actor, action: Option<String>) -> bool {
    control_timer(&window, &state, action.as_deref().unwrap_or("toggle"))
}

#[tauri::command]
pub async fn open_hub_window(app: AppHandle, tab: Option<String>) -> Result<(), String> {
    crate::desktop::hub_window::open_hub_tab(&app, tab)
}

#[tauri::command]
pub async fn open_snipper_window(app: AppHandle) -> Result<(), String> {
    open_snipper_window_internal(&app)
}

#[tauri::command]
pub fn cancel_screen_snip(app: AppHandle) {
    if let Some(win) = app.get_webview_window("snipper") {
        let _ = win.destroy();
    }
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.emit("snip-cancelled", ());
    }
}

#[tauri::command]
pub async fn complete_screen_snip(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    app: AppHandle,
    state: crate::core::actors::Actor,
) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("snipper") {
        let _ = win.destroy();
    }

    let is_vision = state.selected_ai().is_vision_model;

    let png = tokio::task::spawn_blocking(move || capture_screen_region_png(x, y, width, height))
        .await
        .map_err(|e| format!("后台截图异常: {e}"))??;

    // 第二阶段：后台离线 OCR 或 Vision Base64 编码
    let result = tokio::task::spawn_blocking(move || -> Result<SnipResultPayload, String> {
        if is_vision {
            Ok(SnipResultPayload {
                mode: "vision".to_string(),
                text: String::new(),
                image_data_url: Some(png_to_data_url(&png)),
            })
        } else {
            let text = run_windows_native_ocr(&png)?;
            Ok(SnipResultPayload {
                mode: "ocr".to_string(),
                text,
                image_data_url: None,
            })
        }
    })
    .await
    .map_err(|e| format!("后台 OCR 异常: {e}"))??;

    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.emit("snip-result", result);
    }
    Ok(())
}

#[tauri::command]
pub fn is_shift_pressed() -> bool {
    is_shift_down()
}

#[tauri::command]
pub fn step_taskbar_walk(
    dx_logical: f64,
    window: WebviewWindow,
    state: crate::core::actors::Actor,
) -> bool {
    let dock_mode = state.dock_mode.lock().map(|g| *g).unwrap_or(DockMode::Free);
    if dock_mode != DockMode::Taskbar
        || state.is_dragging.load(Ordering::Relaxed)
    {
        return false;
    }
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let (Some(monitor), Ok(pos), Ok(size)) =
        (monitor, window.outer_position(), window.inner_size())
    else {
        return false;
    };

    let scale = window.scale_factor().unwrap_or(1.0);
    let area = monitor.work_area();
    let min_x = area.position.x;
    let max_x = (area.position.x + area.size.width as i32 - size.width as i32).max(min_x);
    let raw_next = pos.x + (dx_logical * scale).round() as i32;
    let clamped = raw_next.clamp(min_x, max_x);
    let _ = window.set_position(PhysicalPosition::new(clamped, pos.y));
    clamped != raw_next || clamped == min_x || clamped == max_x
}

#[tauri::command]
pub fn popup_context_menu(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    if window.label() != "main" { return Err("请使用伴宠菜单".into()); }
    let menu = build_context_menu(&app).map_err(|e| e.to_string())?;
    window.popup_menu(&menu).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_dragging(dragging: bool, window: WebviewWindow, state: crate::core::actors::Actor) {
    if dragging {
        crate::ai_voice::theatre::cancel(window.app_handle());
        state.perch_epoch.fetch_add(1, Ordering::SeqCst);
        state.is_dragging.store(true, Ordering::Relaxed);
        mark_user_active(&window, &state);
        let _ = window.set_ignore_cursor_events(false);
    } else {
        finish_drag(&window, &state, get_cursor_pos());
    }
}

#[tauri::command]
pub fn begin_drag(
    offset: Option<(f64, f64)>,
    window: WebviewWindow,
    state: crate::core::actors::Actor,
) -> Result<(i32, i32), String> {
    crate::ai_voice::theatre::cancel(window.app_handle());
    mark_user_active(&window, &state);
    crate::desktop::roam::interrupt(&window, &state);
    let cursor = get_cursor_pos().ok_or_else(|| "无法读取系统光标坐标".to_string())?;
    if let Ok(mut peek) = state.peek.lock() {
        peek.cancel();
    }
    state.perch_epoch.fetch_add(1, Ordering::SeqCst);
    let (dx, dy) = offset.unwrap_or_default();
    let scale = window.scale_factor().unwrap_or(1.0);
    let win_pos = window.outer_position().map_err(|e| e.to_string())?;
    state.chat_motion.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut anchor) = state.pre_chat_window_y.lock() {
        *anchor = None;
    }
    state.is_dragging.store(true, Ordering::Relaxed);
    let _ = window.set_ignore_cursor_events(false);
    if let Ok(mut anchor) = state.drag_anchor.lock() {
        *anchor = Some(DragAnchor {
            start_cursor_x: cursor.0 - (dx * scale).round() as i32,
            start_cursor_y: cursor.1 - (dy * scale).round() as i32,
            start_win_x: win_pos.x,
            start_win_y: win_pos.y,
            moved_past_threshold: false,
        });
    }
    Ok(cursor)
}

#[tauri::command]
pub fn update_drag(
    window: WebviewWindow,
    state: crate::core::actors::Actor,
) -> Result<DragUpdatePayload, String> {
    if !state.is_dragging.load(Ordering::Relaxed) {
        return Ok(DragUpdatePayload {
            dragging: false,
            logical_dx: 0.0,
            logical_dy: 0.0,
        });
    }
    let Some(cursor) = get_cursor_pos() else {
        return Ok(DragUpdatePayload {
            dragging: false,
            logical_dx: 0.0,
            logical_dy: 0.0,
        });
    };
    let scale = window.scale_factor().unwrap_or(1.0);

    let mut anchor_guard = state.drag_anchor.lock().map_err(|e| e.to_string())?;
    let Some(anchor) = anchor_guard.as_mut() else {
        return Ok(DragUpdatePayload {
            dragging: false,
            logical_dx: 0.0,
            logical_dy: 0.0,
        });
    };

    let phys_dx = cursor.0 - anchor.start_cursor_x;
    let phys_dy = cursor.1 - anchor.start_cursor_y;
    let logical_dx = phys_dx as f64 / scale;
    let logical_dy = phys_dy as f64 / scale;
    let distance = (logical_dx * logical_dx + logical_dy * logical_dy).sqrt();

    if distance >= DRAG_THRESHOLD_LOGICAL && !anchor.moved_past_threshold {
        anchor.moved_past_threshold = true;
        if let Ok(mut dock) = state.dock_mode.lock() {
            if *dock != DockMode::Free {
                *dock = DockMode::Free;
                let _ = window.emit_to(window.label(), "dock-mode-changed", DockMode::Free);
            }
        }
    }

    if anchor.moved_past_threshold {
        let new_x = anchor.start_win_x + phys_dx;
        let new_y = anchor.start_win_y + phys_dy;
        let _ = window.set_position(PhysicalPosition::new(new_x, new_y));
    }

    Ok(DragUpdatePayload {
        dragging: anchor.moved_past_threshold,
        logical_dx,
        logical_dy,
    })
}

#[tauri::command]
pub fn end_drag(window: WebviewWindow, state: crate::core::actors::Actor) {
    finish_drag(&window, &state, get_cursor_pos());
}

// Both pointerup and the native button watchdog may observe the same release.
pub(crate) fn finish_drag(window: &WebviewWindow, state: &Arc<PetState>, cursor: Option<(i32, i32)>) -> bool {
    if state.retired.load(Ordering::SeqCst) || !state.is_dragging.swap(false, Ordering::SeqCst) {
        return false;
    }
    let anchor = state.drag_anchor.lock().ok().and_then(|mut a| a.take());
    // The final animation frame may have been cancelled by pointerup.
    if let (Some(a), Some((x, y))) = (anchor, cursor) {
        let _ = window.set_position(PhysicalPosition::new(
            a.start_win_x + x - a.start_cursor_x,
            a.start_win_y + y - a.start_cursor_y,
        ));
    }
    detect_and_apply_snap(window, state);
    true
}

#[tauri::command]
pub fn summon_to_bottom_right(window: WebviewWindow, state: crate::core::actors::Actor) {
    if window.label() != "main" { return; }
    force_revive_main_window(&window, &state);
}
