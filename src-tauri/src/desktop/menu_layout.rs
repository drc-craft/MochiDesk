//! The menu owns its hit surface. Never resize or translate the pet HWND.
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

#[tauri::command]
pub async fn set_menu_layout(
    app: AppHandle,
    window: tauri::WebviewWindow,
    open: bool,
) -> Result<(), String> {
    let label = match window.label() {
        owner @ ("pet-2" | "pet-3" | "pet-4") => format!("menu-{owner}"),
        menu if menu.starts_with("menu-pet-") && !open => menu.to_owned(),
        "main" | "menu" => "menu".to_owned(),
        _ => return Err("无效菜单窗口".into()),
    };
    if let Some(menu) = app.get_webview_window(&label) {
        if !open {
            menu.hide().map_err(|e| e.to_string())?;
        }
    } else if open {
        WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html?view=menu".into()))
            .title("MochiDesk")
            .inner_size(194., 320.)
            .visible(false)
            .focused(false)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .resizable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .build()
            .map_err(|e| e.to_string())?;
    }
    let owner = label.strip_prefix("menu-").unwrap_or("main");
    if let Ok(actor) = app.state::<crate::core::actors::Actors>().resolve(owner) {
        actor.menu_open.store(open, std::sync::atomic::Ordering::Release);
    }
    if label != "menu" {
        if open && app.get_webview_window(window.label()).is_none() {
            if let Some(menu) = app.get_webview_window(&label) {
                let _ = menu.destroy();
            }
        }
        return Ok(());
    }
    app.state::<std::sync::Arc<crate::PetState>>()
        .bridge
        .menu
        .store(open, std::sync::atomic::Ordering::Release);
    Ok(())
}
