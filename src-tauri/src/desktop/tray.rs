//! 系统托盘、原生右键菜单构建、统一菜单事件分发与全局快捷键注册模块。

use crate::core::config::{DockMode, DEFAULT_LOGICAL_SIZE};
use crate::perception::sensors::{now_unix_ms, control_timer};
use crate::core::state::{
    persist_config, PetState, TrayHandles, SIZE_PRESETS,
};
use crate::desktop::window_ops::{
    apply_dock_mode, apply_pet_size, force_revive_main_window, open_hub_window_internal,
    open_snipper_window_internal, sync_privacy_state, toggle_chat_bar_internal,
    toggle_ghost_mode, toggle_user_visibility,
};
use std::str::FromStr;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

fn current_status_label(state: &PetState) -> String {
    let cpu = state.latest_cpu.load(Ordering::Relaxed);
    let ram = state.latest_ram.load(Ordering::Relaxed);
    format!("⚡ CPU {cpu}% · RAM {ram}%")
}

pub fn refresh_tray_status(state: &PetState) {
    let status_text = current_status_label(state);
    let item = {
        let Ok(mut guard) = state.tray_handles.lock() else { return };
        let Some(handles) = guard.as_mut() else { return };
        if handles.last_status == status_text {
            return;
        }
        handles.status_item.clone()
    };
    if item.set_text(&status_text).is_ok() {
        if let Ok(mut guard) = state.tray_handles.lock() {
            if let Some(handles) = guard.as_mut() {
                handles.last_status = status_text;
            }
        }
    }
}

pub fn refresh_hide_label(state: &PetState) {
    let hidden = state.is_user_hidden.load(Ordering::Relaxed);
    let item = {
        let Ok(mut guard) = state.tray_handles.lock() else { return };
        let Some(handles) = guard.as_mut() else { return };
        if handles.last_hidden == hidden {
            return;
        }
        handles.hide_item.clone()
    };
    let label = if hidden { "召唤桌宠 (Alt+H)" } else { "隐藏桌宠 (Alt+H)" };
    if item.set_text(label).is_ok() {
        if let Ok(mut guard) = state.tray_handles.lock() {
            if let Some(handles) = guard.as_mut() {
                handles.last_hidden = hidden;
            }
        }
    }
}

/// 角色悬浮窗极简右键菜单（附「姿势预览切换」调试子菜单）。
pub fn build_context_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let chat_item = MenuItem::with_id(app, "ctx:open_chat", "找桌宠聊天", true, None::<&str>)?;
    let chitchat_item =
        MenuItem::with_id(app, "ctx:chitchat", "让桌宠搭句话", true, None::<&str>)?;

    let pose_submenu = Submenu::new(app, "姿势预览切换", true)?;
    let state = app.state::<Arc<PetState>>();
    let poses = state.skin.lock().ok().and_then(|s| s.pack.as_ref().map(|p| p.manifest.poses.clone()));
    let reset = MenuItem::with_id(app, "ctx:act:auto", "恢复自动状态", true, None::<&str>)?;
    pose_submenu.append(&reset)?;
    for (key, pose) in poses.unwrap_or_default() {
        if pose.menu_visible {
            let label = pose.label.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| key.replace(['_', '-'], " "));
            let item = MenuItem::with_id(app, format!("ctx:act:pose:{key}"), label, true, None::<&str>)?;
            pose_submenu.append(&item)?;
        }
    }

    let sep = PredefinedMenuItem::separator(app)?;
    let hub_item = MenuItem::with_id(app, "ctx:open_hub", "MochiDesk 控制台...", true, None::<&str>)?;
    let hide_item = MenuItem::with_id(
        app,
        "ctx:toggle_hide",
        "隐藏到托盘 (Alt+H)",
        true,
        None::<&str>,
    )?;

    let menu = Menu::with_items(app, &[&chat_item, &chitchat_item])?;
    if state.capture_enabled.load(Ordering::Relaxed) && state.stage.lock().unwrap().capture {
        let snip = MenuItem::with_id(app, "ctx:open_snip", "框选截屏", true, None::<&str>)?;
        menu.append(&snip)?;
    }
    menu.append_items(&[&pose_submenu, &sep, &hub_item, &hide_item])?;
    Ok(menu)
}

/// 系统托盘完整兜底菜单（保留召唤/隐藏、控制台、尺寸、幽灵/隐私救援与退出）。
fn build_tray_menu(
    app: &AppHandle,
    state: &PetState,
) -> tauri::Result<(
    Menu<tauri::Wry>,
    MenuItem<tauri::Wry>,
    CheckMenuItem<tauri::Wry>,
    CheckMenuItem<tauri::Wry>,
    MenuItem<tauri::Wry>,
    CheckMenuItem<tauri::Wry>,
    Vec<(u32, CheckMenuItem<tauri::Wry>)>,
)> {
    let status_item = MenuItem::with_id(
        app,
        "tray:status_line",
        current_status_label(state),
        false,
        None::<&str>,
    )?;
    let sep1 = PredefinedMenuItem::separator(app)?;

    let hide_label = if state.is_user_hidden.load(Ordering::Relaxed) {
        "召唤桌宠 (Alt+H)"
    } else {
        "隐藏桌宠 (Alt+H)"
    };
    let hide_item = MenuItem::with_id(app, "tray:toggle_hide", hide_label, true, None::<&str>)?;
    let hub_item = MenuItem::with_id(app, "tray:open_hub", "MochiDesk 控制台...", true, None::<&str>)?;
    let summon_item =
        MenuItem::with_id(app, "tray:summon", "召唤回主屏右下角", true, None::<&str>)?;
    let sep_mid = PredefinedMenuItem::separator(app)?;

    let privacy_item = CheckMenuItem::with_id(
        app,
        "tray:privacy_mode",
        "隐私捂眼模式 (Alt+P)",
        true,
        state.manual_privacy.load(Ordering::Relaxed),
        None::<&str>,
    )?;
    let ghost_active = state.ghost_mode.load(Ordering::Relaxed);
    let ghost_label = if ghost_active {
        "幽灵穿透模式 (按 Alt+G 或托盘恢复)"
    } else {
        "幽灵穿透模式 (Alt+G)"
    };
    let ghost_item = CheckMenuItem::with_id(
        app,
        "tray:ghost_mode",
        ghost_label,
        true,
        ghost_active,
        None::<&str>,
    )?;
    let autostart_enabled = app.autolaunch().is_enabled().unwrap_or(false);
    let autostart_item = CheckMenuItem::with_id(
        app,
        "tray:autostart",
        "开机自动召唤",
        true,
        autostart_enabled,
        None::<&str>,
    )?;

    let cur_size = state.logical_size.load(Ordering::Relaxed);
    let size_submenu = Submenu::new(app, "挂件尺寸", true)?;
    let mut size_items = Vec::new();
    for (preset, label) in SIZE_PRESETS {
        let item = CheckMenuItem::with_id(
            app,
            format!("tray:size:{preset}"),
            *label,
            true,
            cur_size == *preset,
            None::<&str>,
        )?;
        size_submenu.append(&item)?;
        size_items.push((*preset, item));
    }
    size_submenu.append(&PredefinedMenuItem::separator(app)?)?;
    size_submenu.append(&MenuItem::with_id(
        app,
        "tray:size:reset",
        "重置默认 (260px)",
        true,
        None::<&str>,
    )?)?;

    let reload = MenuItem::with_id(app, "tray:hot_reload", "刷新皮肤和台词", true, None::<&str>)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "tray:quit", "退出 MochiDesk", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &status_item,
            &sep1,
            &hide_item,
            &hub_item,
            &summon_item,
            &sep_mid,
            &privacy_item,
            &ghost_item,
            &autostart_item,
            &size_submenu,
            &reload,
            &sep2,
            &quit_item,
        ],
    )?;

    Ok((
        menu,
        status_item,
        privacy_item,
        ghost_item,
        hide_item,
        autostart_item,
        size_items,
    ))
}

pub fn handle_menu_action(app: &AppHandle, state: &Arc<PetState>, action_id: &str) {
    let Some(window) = app.get_webview_window("main") else {
        if action_id == "quit" {
            app.exit(0);
        }
        return;
    };

    if let Some(action) = action_id.strip_prefix("act:") {
        let _ = window.emit_to("main", "tray-set-state", action);
        return;
    }

    if let Some(size_str) = action_id.strip_prefix("size:") {
        let target = if size_str == "reset" {
            DEFAULT_LOGICAL_SIZE
        } else {
            size_str.parse::<u32>().unwrap_or(DEFAULT_LOGICAL_SIZE)
        };
        apply_pet_size(&window, state, target);
        return;
    }

    if let Some(dock_str) = action_id.strip_prefix("dock:") {
        let mode = match dock_str {
            "taskbar" => DockMode::Taskbar,
            "edge_left" => DockMode::EdgeLeft,
            "edge_right" => DockMode::EdgeRight,
            _ => DockMode::Free,
        };
        apply_dock_mode(&window, state, mode, true);
        return;
    }

    match action_id {
        "open_chat" => {
            toggle_chat_bar_internal(&window, state, true);
        }
        "pet_cat" => {
            let _ = window.emit_to("main", "menu-pet-cat", ());
        }
        "chitchat" => {
            let _ = window.emit_to("main", "menu-chitchat", ());
        }
        "open_hub" => {
            // 严禁在 Windows 同步菜单事件回调线程中直接 build WebView2 窗口（防跨线程死锁）
            let app_clone = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(err) = open_hub_window_internal(&app_clone) {
                    eprintln!("[MochiDesk] {err}");
                }
            });
        }
        "open_snip" => {
            let app_clone = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(err) = open_snipper_window_internal(&app_clone) {
                    eprintln!("[MochiDesk] {err}");
                }
            });
        }
        "toggle_tts" => {
            let next = !state.tts_enabled.load(Ordering::Relaxed);
            state.tts_enabled.store(next, Ordering::Relaxed);
            if !next {
                let _ = window.emit("tts-stop", ());
            }
            persist_config(&window, state);
            let _ = window.emit("settings-updated", ());
        }
        "hot_reload" => {
            let now = now_unix_ms();
            let _ = window.emit_to("main", "hot-reload-assets", now);
            let _ = window.emit_to("hub", "hot-reload-assets", now);
        }
        "gravity" => {
            let next = !state.gravity_enabled.load(Ordering::Relaxed);
            state.gravity_enabled.store(next, Ordering::Relaxed);
            persist_config(&window, state);
            let _ = window.emit("settings-updated", ());
        }
        "autostart" => {
            let autolaunch = app.autolaunch();
            let cur = autolaunch.is_enabled().unwrap_or(false);
            let res = if cur {
                autolaunch.disable()
            } else {
                autolaunch.enable()
            };
            if res.is_ok() {
                let next = !cur;
                if let Some(item) = state.tray_item(|h| &h.autostart_item) {
                    let _ = item.set_checked(next);
                }
            }
        }
        "pomodoro" => {
            control_timer(&window, state, "toggle");
        }
        "toggle_hide" => {
            toggle_user_visibility(&window, state);
        }
        "privacy_mode" => {
            let next = !state.manual_privacy.load(Ordering::Relaxed);
            state.manual_privacy.store(next, Ordering::Relaxed);
            sync_privacy_state(&window, state);
        }
        "ghost_mode" => {
            toggle_ghost_mode(&window, state);
        }
        "summon" => {
            // 一键复活救援保障：强制退出幽灵穿透、关闭扩展面板、复位尺寸坐标并重算 hitMask
            force_revive_main_window(&window, state);
        }
        "quit" => {
            persist_config(&window, state);
            app.exit(0);
        }
        _ => {}
    }
}

/// 注册七组全局快捷键，空字符串表示已解除绑定。
pub fn register_all_shortcuts(app: &AppHandle, state: Arc<PetState>) -> Vec<String> {
    let gs = app.global_shortcut();
    let mut failures = Vec::new();
    if let Err(err) = gs.unregister_all() {
        return vec![format!("无法释放原快捷键 {err}")];
    }
    let parse = |key: &str, errors: &mut Vec<String>| {
        if key.trim().is_empty() { return None; }
        Shortcut::from_str(key).map_err(|_| errors.push(format!("{key} 格式无效"))).ok()
    };

    let sc_chat_str = state
        .shortcut_chat
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "Alt+Space".to_string());
    let sc_snip_str = state
        .shortcut_snip
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "Alt+S".to_string());
    let sc_priv_str = state
        .shortcut_privacy
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "Alt+P".to_string());
    let sc_ghost_str = state
        .shortcut_ghost
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "Alt+G".to_string());
    let sc_hide_str = state
        .shortcut_hide
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "Alt+H".to_string());

    if let Some(sc) = parse(&sc_chat_str, &mut failures) {
        let s = state.clone();
        if let Err(err) = gs.on_shortcut(sc, move |app, _, ev| {
            if ev.state == ShortcutState::Pressed {
                if let Some(win) = app.get_webview_window("main") {
                    let next = !s.is_chat_bar_open.load(Ordering::Relaxed);
                    toggle_chat_bar_internal(&win, &s, next);
                }
            }
        }) {
            failures.push(format!("{sc_chat_str} {err}"));
        }
    }

    if let Some(sc) = state.capture_enabled.load(Ordering::Relaxed)
        .then(|| parse(&sc_snip_str, &mut failures)).flatten()
    {
        if let Err(err) = gs.on_shortcut(sc, move |app, _, ev| {
            if ev.state == ShortcutState::Pressed {
                let app_clone = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = open_snipper_window_internal(&app_clone);
                });
            }
        }) {
            failures.push(format!("{sc_snip_str} {err}"));
        }
    }

    if let Some(sc) = parse(&sc_priv_str, &mut failures) {
        let s = state.clone();
        if let Err(err) = gs.on_shortcut(sc, move |app, _, ev| {
            if ev.state == ShortcutState::Pressed {
                if let Some(win) = app.get_webview_window("main") {
                    let next = !s.manual_privacy.load(Ordering::Relaxed);
                    s.manual_privacy.store(next, Ordering::Relaxed);
                    sync_privacy_state(&win, &s);
                }
            }
        }) {
            failures.push(format!("{sc_priv_str} {err}"));
        }
    }

    if let Some(sc) = parse(&sc_ghost_str, &mut failures) {
        let s = state.clone();
        if let Err(err) = gs.on_shortcut(sc, move |app, _, ev| {
            if ev.state == ShortcutState::Pressed {
                if let Some(win) = app.get_webview_window("main") {
                    toggle_ghost_mode(&win, &s);
                }
            }
        }) {
            failures.push(format!("{sc_ghost_str} {err}"));
        }
    }

    let ptt = state.stt.lock().unwrap().shortcut_ptt.clone();
    if let Some(sc) = parse(&ptt, &mut failures) {
        if let Some(vk) = crate::commands::voice::virtual_key(&ptt) {
            let s = state.clone();
            if let Err(err) = gs.on_shortcut(sc, move |app, _, ev| {
                if ev.state == ShortcutState::Pressed {
                    crate::commands::voice::shortcut(app, s.clone(), vk);
                }
            }) { failures.push(format!("{ptt} {err}")); }
        } else { failures.push(format!("{ptt} 不支持按住说话，请选择字母或功能键")); }
    }
    let watch_key = state.watch.config().shortcut_watch;
    if let Some(sc) = parse(&watch_key, &mut failures) {
        let s = state.clone();
        if let Err(err) = gs.on_shortcut(sc, move |app, _, ev| {
            if ev.state == ShortcutState::Pressed {
                crate::perception::screen_watch::toggle(app, &s);
            }
        }) { failures.push(format!("{watch_key} {err}")); }
    }
    if let Some(sc) = parse(&sc_hide_str, &mut failures) {
        let s = state;
        if let Err(err) = gs.on_shortcut(sc, move |app, _, ev| {
            if ev.state == ShortcutState::Pressed {
                if let Some(win) = app.get_webview_window("main") {
                    toggle_user_visibility(&win, &s);
                }
            }
        }) {
            failures.push(format!("{sc_hide_str} {err}"));
        }
    }
    failures
}

pub fn setup_tray(app: &AppHandle, state: Arc<PetState>) -> tauri::Result<()> {
    let (menu, status_item, privacy_item, ghost_item, hide_item, autostart_item, size_items) =
        build_tray_menu(app, &state)?;

    if let Ok(mut guard) = state.tray_handles.lock() {
        *guard = Some(TrayHandles {
            last_status: current_status_label(&state),
            last_hidden: state.is_user_hidden.load(Ordering::Relaxed),
            status_item,
            privacy_item,
            ghost_item,
            hide_item,
            autostart_item,
            size_items,
        });
    }

    let state_for_event = state.clone();
    let builder = TrayIconBuilder::new()
        .icon(tauri::include_image!("icons/32x32.png"))
        .menu(&menu)
        .tooltip("MochiDesk")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(move |tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(win) = app.get_webview_window("main") {
                    state_for_event.is_user_hidden.store(false, Ordering::Relaxed);
                    state_for_event
                        .is_fullscreen_hidden
                        .store(false, Ordering::Relaxed);
                    refresh_hide_label(&state_for_event);
                    let _ = win.unminimize();
                    crate::core::actors::sync_visibility(&win);
                    let _ = win.set_focus();
                }
            }
        })
        .on_menu_event(move |app, event| {
            if let Some(action_id) = event.id().as_ref().strip_prefix("tray:") {
                handle_menu_action(app, &state, action_id);
            }
        });


    builder.build(app)?;
    Ok(())
}
