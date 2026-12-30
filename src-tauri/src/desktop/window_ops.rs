//! 窗口物理坐标、DPI 停靠吸附、重力掉落、缩放锚点、聊天条及控制台/截屏子窗管理。

use crate::core::config::{DockMode, DEFAULT_LOGICAL_SIZE, MAX_LOGICAL_SIZE, MIN_LOGICAL_SIZE};
use crate::core::state::{
    current_window_logical_height, persist_config, top_safe_area_for, PetState, PrivacyModePayload,
    DEFAULT_MARGIN_LOGICAL, EDGE_SNAP_DIST_LOGICAL,
    TASKBAR_FLUSH_RATIO, TASKBAR_SNAP_DIST_LOGICAL,
};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

pub fn sync_privacy_state(window: &WebviewWindow, state: &PetState) {
    let manual = state.manual_privacy.load(Ordering::Relaxed);
    let auto_window = state.window_privacy.load(Ordering::Relaxed);
    let active = manual || auto_window;
    if active { crate::ai_voice::theatre::cancel(window.app_handle()); }
    if let Some(item) = state.tray_item(|h| &h.privacy_item) {
        let _ = item.set_checked(manual);
    }
    let _ = window.emit(
        "privacy-mode-changed",
        PrivacyModePayload {
            active,
            manual,
            auto_window,
        },
    );
}

pub fn toggle_user_visibility(window: &WebviewWindow, state: &PetState) {
    let next_hidden = !state.is_user_hidden.load(Ordering::Relaxed);
    state.is_user_hidden.store(next_hidden, Ordering::Relaxed);
    crate::desktop::tray::refresh_hide_label(state);
    crate::core::actors::sync_visibility(window);
}

pub fn toggle_ghost_mode(window: &WebviewWindow, state: &PetState) {
    let next = !state.ghost_mode.load(Ordering::Relaxed);
    state.ghost_mode.store(next, Ordering::Relaxed);
    if let Some(item) = state.tray_item(|h| &h.ghost_item) {
        let _ = item.set_checked(next);
    }
    // 强制脏标记让穿透轮询线程立即刷新，根除关闭幽灵态后卡死穿透
    state
        .force_sync_cursor_ignore
        .store(true, Ordering::Relaxed);
    let _ = window.set_ignore_cursor_events(next);
    let _ = window.emit("ghost-mode-changed", next);
    if !next {
        let _ = window.emit_to(window.label(), "force-resync-mask", ());
    }
}

pub use super::chat_layout::toggle_chat_bar_internal;

pub use super::hub_window::open_hub_window_internal;

/// 动态创建全屏透明框选截屏遮罩窗口（保持桌宠正常显示，取消零闪烁）。
pub fn open_snipper_window_internal(app: &AppHandle) -> Result<(), String> {
    if !app
        .state::<Arc<PetState>>()
        .capture_enabled
        .load(Ordering::Relaxed)
    {
        return Err("请先在扩展中心启用划词速递与截屏 OCR".into());
    }
    let monitor = app
        .get_webview_window("main")
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());

    let win = if let Some(win) = app.get_webview_window("snipper") {
        win
    } else {
        WebviewWindowBuilder::new(
            app,
            "snipper",
            WebviewUrl::App("index.html?view=snipper".into()),
        )
        .title("MochiDesk 截屏")
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .visible(false)
        .build()
        .map_err(|e| format!("创建截屏框选遮罩失败: {e}"))?
    };
    if let Some(mon) = monitor {
        win.set_position(*mon.position())
            .map_err(|e| e.to_string())?;
        win.set_size(*mon.size()).map_err(|e| e.to_string())?;
    } else {
        win.set_fullscreen(true).map_err(|e| e.to_string())?;
    }
    win.show().map_err(|e| e.to_string())?;
    let _ = win.set_focus();
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.emit("snip-started", ());
    }
    Ok(())
}

/// 读取当前窗口所在显示器的真实工作区物理像素矩形 (left, top, width, height)。
pub fn get_monitor_work_area_phys(window: &WebviewWindow) -> Option<(i32, i32, i32, i32)> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        };
        if let Ok(hwnd) = window.hwnd() {
            let hmon = unsafe { MonitorFromWindow(hwnd.0 as _, MONITOR_DEFAULTTONEAREST) };
            if !hmon.is_null() {
                let mut mi = MONITORINFO {
                    cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                    rcMonitor: windows_sys::Win32::Foundation::RECT {
                        left: 0,
                        top: 0,
                        right: 0,
                        bottom: 0,
                    },
                    rcWork: windows_sys::Win32::Foundation::RECT {
                        left: 0,
                        top: 0,
                        right: 0,
                        bottom: 0,
                    },
                    dwFlags: 0,
                };
                if unsafe { GetMonitorInfoW(hmon, &mut mi) } != 0 {
                    let rc = mi.rcWork;
                    return Some((rc.left, rc.top, rc.right - rc.left, rc.bottom - rc.top));
                }
            }
        }
    }
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())?;
    let area = monitor.work_area();
    Some((
        area.position.x,
        area.position.y,
        area.size.width as i32,
        area.size.height as i32,
    ))
}

#[cfg(windows)]
pub fn get_hwnd_rect(hwnd_raw: isize) -> Option<(i32, i32, i32, i32)> {
    use windows_sys::Win32::Foundation::{HWND, RECT};
    use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowRect;

    if hwnd_raw == 0 {
        return None;
    }
    let mut r = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    let ok = unsafe { GetWindowRect(hwnd_raw as HWND, &mut r) };
    if ok != 0 {
        Some((r.left, r.top, r.right - r.left, r.bottom - r.top))
    } else {
        None
    }
}

pub fn clamp_window_to_monitor(window: &WebviewWindow) {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return;
    };
    let (Ok(pos), Ok(size)) = (window.outer_position(), window.inner_size()) else {
        return;
    };

    let area = monitor.work_area();
    let min_x = area.position.x;
    let min_y = area.position.y;
    let max_x = (area.position.x + area.size.width as i32 - size.width as i32).max(min_x);
    let max_y = (area.position.y + area.size.height as i32 - size.height as i32).max(min_y);

    let target_x = pos.x.clamp(min_x, max_x);
    let target_y = pos.y.clamp(min_y, max_y);
    if target_x != pos.x || target_y != pos.y {
        let _ = window.set_position(PhysicalPosition::new(target_x, target_y));
    }
}

pub fn move_to_primary_bottom_right(window: &WebviewWindow) {
    let Ok(Some(monitor)) = window.primary_monitor() else {
        return;
    };
    let Ok(size) = window.inner_size() else {
        return;
    };
    let scale = window.scale_factor().unwrap_or(1.0);
    let margin = (DEFAULT_MARGIN_LOGICAL * scale).round() as i32;
    let area = monitor.work_area();

    let x = area.position.x + area.size.width as i32 - size.width as i32 - margin;
    let y = area.position.y + area.size.height as i32 - size.height as i32 - margin;
    let _ = window.set_position(PhysicalPosition::new(
        x.max(area.position.x),
        y.max(area.position.y),
    ));
}

pub fn apply_dock_mode(window: &WebviewWindow, state: &PetState, mode: DockMode, snap_pos: bool) {
    state.perch_epoch.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut guard) = state.dock_mode.lock() {
        *guard = mode;
    }

    if snap_pos {
        let monitor = window
            .current_monitor()
            .ok()
            .flatten()
            .or_else(|| window.primary_monitor().ok().flatten());
        if let (Some(monitor), Ok(pos), Ok(size)) =
            (monitor, window.outer_position(), window.inner_size())
        {
            let area = monitor.work_area();
            let scale = window.scale_factor().unwrap_or(1.0);
            let sprite_logical = state.logical_size.load(Ordering::Relaxed);
            let safe_area = top_safe_area_for(sprite_logical) as f64;
            let foot_offset =
                ((safe_area + sprite_logical as f64 * TASKBAR_FLUSH_RATIO) * scale).round() as i32;

            match mode {
                DockMode::Taskbar => {
                    let target_y = area.position.y + area.size.height as i32 - foot_offset;
                    let max_x = (area.position.x + area.size.width as i32 - size.width as i32)
                        .max(area.position.x);
                    let target_x = pos.x.clamp(area.position.x, max_x);
                    let _ = window.set_position(PhysicalPosition::new(target_x, target_y));
                }
                DockMode::EdgeLeft => {
                    let target_x = area.position.x;
                    let max_y = (area.position.y + area.size.height as i32 - size.height as i32)
                        .max(area.position.y);
                    let target_y = pos.y.clamp(area.position.y, max_y);
                    let _ = window.set_position(PhysicalPosition::new(target_x, target_y));
                }
                DockMode::EdgeRight => {
                    let target_x = area.position.x + area.size.width as i32 - size.width as i32;
                    let max_y = (area.position.y + area.size.height as i32 - size.height as i32)
                        .max(area.position.y);
                    let target_y = pos.y.clamp(area.position.y, max_y);
                    let _ = window.set_position(PhysicalPosition::new(target_x, target_y));
                }
                DockMode::WindowTop => {}
                DockMode::Free => {
                    clamp_window_to_monitor(window);
                }
            }
        }
    }

    let _ = window.emit_to(window.label(), "dock-mode-changed", mode);
    persist_config(window, state);
}

/// 按加速度落到首个可见窗沿或任务栏，触发 Q 弹落地回弹。
fn spawn_gravity_fall(window: WebviewWindow, state: Arc<PetState>) {
    let epoch = state.perch_epoch.load(Ordering::SeqCst);
    tauri::async_runtime::spawn(async move {
        let (Some((_, top, _, height)), Ok(start_pos)) =
            (get_monitor_work_area_phys(&window), window.outer_position())
        else {
            return;
        };
        let scale = window.scale_factor().unwrap_or(1.0);
        let sprite_logical = state.logical_size.load(Ordering::Relaxed);
        let safe_area = top_safe_area_for(sprite_logical) as f64;
        let foot_offset =
            ((safe_area + sprite_logical as f64 * TASKBAR_FLUSH_RATIO) * scale).round() as i32;
        let target_y = top + height - foot_offset;
        if state.perch_epoch.load(Ordering::SeqCst) != epoch {
            return;
        }
        let mut y = start_pos.y as f64;
        let mut vy = 0.0f64;
        let gravity = 2800.0 * scale;
        let dt = 0.016f64;

        loop {
            tokio::time::sleep(Duration::from_millis(16)).await;
            vy += gravity * dt;
            let next_y = (y + vy * dt).min(target_y as f64);
            let (win, s) = (window.clone(), state.clone());
            let (tx, rx) = tokio::sync::oneshot::channel();
            if window
                .run_on_main_thread(move || {
                    if s.perch_epoch.load(Ordering::SeqCst) != epoch
                        || s.playback_paused()
                        || s.is_dragging.load(Ordering::Relaxed)
                        || s.is_chat_bar_open.load(Ordering::Relaxed)
                        || !s.gravity_enabled.load(Ordering::Relaxed)
                        || s.logical_size.load(Ordering::Relaxed) != sprite_logical
                        || s.peek.lock().is_ok_and(|p| p.origin().is_some())
                    {
                        return;
                    }
                    let Ok(pos) = win.outer_position() else {
                        return;
                    };
                    #[cfg(windows)]
                    {
                        let height = sprite_logical as f64 * scale;
                        let safe = safe_area * scale;
                        let band = super::perch::Band::fall(
                            y.round() + safe,
                            next_y.round() + safe,
                            height,
                        );
                        let center = pos.x + (height / 2.).round() as i32;
                        if super::perch::attach(&win, &s, center, band, scale, epoch) {
                            s.force_sync_cursor_ignore.store(true, Ordering::Relaxed);
                            super::encounter::meet(&win, &s);
                            let _ = win.emit_to(win.label(), "gravity-landed", ());
                            return;
                        }
                    }
                    let _ = win.set_position(PhysicalPosition::new(pos.x, next_y.round() as i32));
                    s.force_sync_cursor_ignore.store(true, Ordering::Relaxed);
                    if next_y >= target_y as f64 {
                        apply_dock_mode(&win, &s, DockMode::Taskbar, false);
                        super::encounter::meet(&win, &s);
                        let _ = win.emit_to(win.label(), "gravity-landed", ());
                    } else {
                        let _ = tx.send(());
                    }
                })
                .is_err()
                || rx.await.is_err()
            {
                return;
            }
            y = next_y;
        }
    });
}

fn edge_snap(left: f64, right: f64, bottom: f64) -> Option<DockMode> {
    // Distances are signed CSS pixels. A negative gap means the drag crossed the edge.
    if left <= EDGE_SNAP_DIST_LOGICAL {
        Some(DockMode::EdgeLeft)
    } else if right <= EDGE_SNAP_DIST_LOGICAL {
        Some(DockMode::EdgeRight)
    } else if bottom <= TASKBAR_SNAP_DIST_LOGICAL {
        Some(DockMode::Taskbar)
    } else {
        None
    }
}

pub fn detect_and_apply_snap(window: &WebviewWindow, state: &Arc<PetState>) {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        apply_dock_mode(window, state, DockMode::Free, false);
        return;
    };
    let (Ok(pos), Ok(size)) = (window.outer_position(), window.inner_size()) else {
        apply_dock_mode(window, state, DockMode::Free, false);
        return;
    };

    let scale = window.scale_factor().unwrap_or(1.0);
    let area = monitor.work_area();
    let sprite_logical = state.logical_size.load(Ordering::Relaxed);
    let safe_area = top_safe_area_for(sprite_logical) as f64;
    let foot_y = pos.y as f64 + (safe_area + sprite_logical as f64 * TASKBAR_FLUSH_RATIO) * scale;
    let taskbar_top_y = (area.position.y + area.size.height as i32) as f64;

    let dist_left = (pos.x - area.position.x) as f64 / scale;
    let dist_right =
        ((area.position.x + area.size.width as i32) - (pos.x + size.width as i32)) as f64 / scale;
    let dist_taskbar_above = (taskbar_top_y - foot_y) / scale;

    #[cfg(windows)]
    {
        let sprite_top_phys = pos.y as f64 + safe_area * scale;
        let sprite_h_phys = sprite_logical as f64 * scale;
        let band = super::perch::Band::release(sprite_top_phys, sprite_h_phys);
        let epoch = state.perch_epoch.load(Ordering::SeqCst);
        if super::perch::attach(
            window,
            state,
            pos.x + size.width as i32 / 2,
            band,
            scale,
            epoch,
        ) {
            super::encounter::meet(window, state);
            return;
        }
    }
    if let Some(mode) = edge_snap(dist_left, dist_right, dist_taskbar_above) {
        apply_dock_mode(window, state, mode, true);
        super::encounter::meet(window, state);
    } else {
        if !state.gravity_enabled.load(Ordering::Relaxed) {
            apply_dock_mode(window, state, DockMode::Free, true);
            super::encounter::meet(window, state);
            return;
        }
        apply_dock_mode(window, state, DockMode::Free, false);
        spawn_gravity_fall(window.clone(), state.clone());
    }
}

pub fn apply_pet_size(window: &WebviewWindow, state: &PetState, target_logical: u32) {
    let new_logical = target_logical.clamp(MIN_LOGICAL_SIZE, MAX_LOGICAL_SIZE);
    let scale = window.scale_factor().unwrap_or(1.0);
    let old_logical = state.logical_size.load(Ordering::Relaxed);
    let old_safe = top_safe_area_for(old_logical) as f64;
    let old_pos = window.outer_position().ok();
    let old_size = window.inner_size().ok();
    let dock_mode = state.dock_mode.lock().map(|g| *g).unwrap_or(DockMode::Free);

    let anchor_center_x = old_pos
        .zip(old_size)
        .map(|(p, s)| p.x as f64 + s.width as f64 * 0.5);
    let anchor_center_y = old_pos
        .zip(old_size)
        .map(|(p, s)| p.y as f64 + s.height as f64 * 0.5);
    let anchor_right_x = old_pos
        .zip(old_size)
        .map(|(p, s)| p.x as f64 + s.width as f64);
    let saved_y = state.pre_chat_window_y.lock().ok().and_then(|y| *y);
    let anchor_foot_y = old_pos.map(|p| {
        if dock_mode == DockMode::WindowTop {
            return (saved_y.unwrap_or(p.y) - super::perch::seat_y(0, old_logical, scale)) as f64;
        }
        saved_y.unwrap_or(p.y) as f64
            + (old_safe + old_logical as f64 * TASKBAR_FLUSH_RATIO) * scale
    });

    state.logical_size.store(new_logical, Ordering::Relaxed);
    state.global_scale_bits.store(
        (new_logical as f32 / DEFAULT_LOGICAL_SIZE as f32).to_bits(),
        Ordering::Relaxed,
    );
    let w_f = new_logical as f64;
    let h_f = current_window_logical_height(state);
    let new_safe = top_safe_area_for(new_logical) as f64;
    let _ = window.set_size(LogicalSize::new(w_f, h_f));

    let new_w_phys = w_f * scale;
    let new_h_phys = h_f * scale;
    let new_foot_offset = if dock_mode == DockMode::WindowTop {
        -super::perch::seat_y(0, new_logical, scale) as f64
    } else {
        (new_safe + w_f * TASKBAR_FLUSH_RATIO) * scale
    };

    match dock_mode {
        DockMode::EdgeLeft => {
            if let (Some(p), Some(cy)) = (old_pos, anchor_center_y) {
                let _ = window.set_position(PhysicalPosition::new(
                    p.x,
                    (cy - new_h_phys * 0.5).round() as i32,
                ));
            }
        }
        DockMode::EdgeRight => {
            if let (Some(rx), Some(cy)) = (anchor_right_x, anchor_center_y) {
                let _ = window.set_position(PhysicalPosition::new(
                    (rx - new_w_phys).round() as i32,
                    (cy - new_h_phys * 0.5).round() as i32,
                ));
            }
        }
        DockMode::Taskbar | DockMode::WindowTop | DockMode::Free => {
            if let (Some(cx), Some(fy)) = (anchor_center_x, anchor_foot_y) {
                let _ = window.set_position(PhysicalPosition::new(
                    (cx - new_w_phys * 0.5).round() as i32,
                    (fy - new_foot_offset).round() as i32,
                ));
            }
        }
    }

    if dock_mode == DockMode::Taskbar && !state.is_chat_bar_open.load(Ordering::Relaxed) {
        apply_dock_mode(window, state, DockMode::Taskbar, true);
    } else if state.is_chat_bar_open.load(Ordering::Relaxed) {
        super::chat_layout::resize_open_chat(window, state);
        persist_config(window, state);
    } else {
        clamp_window_to_monitor(window);
        persist_config(window, state);
    }

    let _ = window.emit_to(window.label(), "size-changed", new_logical);
    if state.label != "main" { return; }
    if let Some(items) = state.tray_item(|h| &h.size_items) {
        for (preset, item) in items {
            let _ = item.set_checked(preset == new_logical);
        }
    }
    if let Some(hub) = window.app_handle().get_webview_window("hub") {
        let _ = hub.emit_to(hub.label(), "size-changed", new_logical);
    }
}

/// 永不失效的兜底复活复位开关（关闭幽灵、强制可点击、还原尺寸与位置、通知重算掩码）。
pub fn force_revive_main_window(window: &WebviewWindow, state: &PetState) {
    crate::desktop::roam::interrupt(window, state);
    if let Ok(mut peek) = state.peek.lock() {
        peek.cancel();
    }
    state.chat_motion.fetch_add(1, Ordering::SeqCst);
    state.is_chat_bar_open.store(false, Ordering::Relaxed);
    if let Ok(mut saved) = state.pre_chat_window_y.lock() {
        *saved = None;
    }
    state.ghost_mode.store(false, Ordering::Relaxed);
    state.is_user_hidden.store(false, Ordering::Relaxed);
    state.is_fullscreen_hidden.store(false, Ordering::Relaxed);
    if let Some(item) = state.tray_item(|h| &h.ghost_item) {
        let _ = item.set_checked(false);
    }
    crate::desktop::tray::refresh_hide_label(state);
    crate::core::actors::sync_visibility(window);
    state
        .force_sync_cursor_ignore
        .store(true, Ordering::Relaxed);
    let s = state.logical_size.load(Ordering::Relaxed);
    let _ = window.set_size(LogicalSize::new(
        s as f64,
        (s + top_safe_area_for(s)) as f64,
    ));
    move_to_primary_bottom_right(window);
    apply_dock_mode(window, state, DockMode::Free, false);
    let _ = window.set_ignore_cursor_events(false);
    let _ = window.emit("ghost-mode-changed", false);
    let _ = window.emit_to(window.label(), "chat-bar-changed", false);
    let _ = window.emit_to(window.label(), "force-resync-mask", ());
}

#[test]
fn explicit_edge_bands_include_overshoot_and_release_inside() {
    assert_eq!(edge_snap(28., 800., 30.), Some(DockMode::EdgeLeft));
    assert_eq!(edge_snap(800., 28., 30.), Some(DockMode::EdgeRight));
    assert_eq!(edge_snap(300., 300., 16.), Some(DockMode::Taskbar));
    assert_eq!(edge_snap(300., 300., -120.), Some(DockMode::Taskbar));
    assert_eq!(edge_snap(29., 400., 17.), None);
    assert_eq!(edge_snap(400., 29., 17.), None);
}
