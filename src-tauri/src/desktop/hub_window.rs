use tauri::{Emitter, AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Keep the console accessible even when four actors overlap its controls.
pub fn set_stage_topmost(app: &AppHandle, topmost: bool) {
    let topmost = topmost && app.state::<std::sync::Arc<crate::PetState>>().stage.lock().unwrap().always_on_top;
    let actors = app.state::<crate::core::actors::Actors>();
    for label in std::iter::once("main").chain(actors.labels()) {
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.set_always_on_top(topmost);
        }
    }
}

/// Win32 强制将控制台窗口拉至前台并置顶一瞬后恢复普通层，确保不被桌宠遮挡且直接获得输入焦点。
#[cfg(windows)]
fn force_window_foreground(win: &WebviewWindow) {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, SetForegroundWindow, SetWindowPos, HWND_NOTOPMOST, HWND_TOPMOST,
        SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
    };
    if let Ok(hwnd) = win.hwnd() {
        let h = hwnd.0 as HWND;
        unsafe {
            SetWindowPos(
                h,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            );
            SetWindowPos(
                h,
                HWND_NOTOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            );
            BringWindowToTop(h);
            SetForegroundWindow(h);
        }
    }
}

#[cfg(not(windows))]
fn force_window_foreground(_win: &WebviewWindow) {}

/// 动态创建「MochiDesk 控制台」独立窗口（关闭即彻底销毁释放内存，打开时强制置顶聚焦盖在桌宠上方）。
pub fn open_hub_window_internal(app: &AppHandle) -> Result<(), String> {
    open_hub_tab(app, None)
}

pub fn open_hub_tab(app: &AppHandle, tab: Option<String>) -> Result<(), String> {
    let alarm = tab.as_deref() == Some("alarm");
    if let Some(win) = app.get_webview_window("hub") {
        if alarm { let _ = win.emit("hub-alarm", ()); }
        if matches!(win.is_visible(), Ok(false)) { return Ok(()); }
        set_stage_topmost(app, false);
        let alive = win.unminimize().is_ok() && win.show().is_ok();
        if alive {
            let _ = win.set_focus();
            force_window_foreground(&win);
            return Ok(());
        }
        let _ = win.destroy();
    }
    let hub_win = WebviewWindowBuilder::new(
        app,
        "hub",
        WebviewUrl::App((if alarm { "index.html?view=hub&tab=alarm" } else { "index.html?view=hub" }).into()),
    )
    // Let WebView2 deliver HTML File drops to the character card editor.
    .disable_drag_drop_handler()
    .title("MochiDesk 控制台")
    .icon(tauri::include_image!("icons/32x32.png"))
    .map_err(|e| e.to_string())?
    .background_color(tauri::window::Color(17, 24, 34, 255))
    .visible(false)
    .focused(false)
    .inner_size(980.0, 680.0)
    .min_inner_size(680.0, 480.0)
    .resizable(true)
    .center()
    .decorations(true)
    .always_on_top(false)
    .skip_taskbar(false)
    .build()
    .map_err(|e| format!("创建MochiDesk 控制台失败: {e}"))?;

    set_stage_topmost(app, false);
    let fallback = hub_win.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(3));
        if matches!(fallback.is_visible(), Ok(false)) {
            let _ = fallback.show();
            let _ = fallback.set_focus();
        }
    });

    let app_for_event = app.clone();
    hub_win.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            set_stage_topmost(&app_for_event, true);
        }
    });
    Ok(())
}
