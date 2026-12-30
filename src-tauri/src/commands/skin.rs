use crate::{
    core::{
        skin_loader::{authorize, scan, Pack, CLASSIC},
        state::persist_config,
    },
    desktop::hit_test,
    PetState,
};

use tauri::{AppHandle, Emitter, Manager};

#[tauri::command]
pub fn list_skins(app: AppHandle) -> Vec<(String, String)> {
    scan(&app)
        .into_iter()
        .map(|(id, p)| (id, p.manifest.name))
        .collect()
}

fn apply_skin(active: &mut crate::core::skin_loader::ActiveSkin, pack: &Pack) {
    super::life::reload(active, pack);
    active.id = pack.manifest.id.clone();
    active.masks.clear();
    active.pack = Some(pack.clone());
}

pub(crate) fn load(
    app: &AppHandle,
    state: &PetState,
    requested: Option<String>,
    activate: bool,
) -> Result<Pack, String> {
    let mut active = state.skin.lock().map_err(|_| "皮肤锁不可用")?;
    let mut packs = scan(app);
    let pack = match requested {
        Some(id) => packs.remove(&id),
        None => packs.remove(&active.id).or_else(|| packs.remove(CLASSIC)),
    }
    .ok_or("皮肤清单或默认动作不可用")?;
    authorize(app, &pack)?;
    if activate {
        apply_skin(&mut active, &pack);
        drop(active);
        if state.label != "main" { return Ok(pack); }
        // Wait for fallback resolution before assigning the pre-skin library.
        if let Err(error) = crate::ai_voice::memory::Store::active(state).migrate() {
            eprintln!("迁移长期记忆失败: {error}");
        }
    }
    Ok(pack)
}

#[tauri::command]
pub fn get_skin(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: crate::core::actors::Actor,
    id: Option<String>,
) -> Result<Pack, String> {
    let activate = id.is_none() && window.label() == state.label;
    load(&app, &state, id, activate)
}

#[tauri::command]
pub fn set_skin(app: AppHandle, state: crate::core::actors::Actor, id: String) -> Result<(), String> {
    switch(&app, &state, id)
}

pub(crate) fn switch(app: &AppHandle, state: &PetState, id: String) -> Result<(), String> {
    crate::ai_voice::theatre::cancel(app);
    load(app, state, Some(id), true)?;
    if state.label == "main" {
        if let Some(window) = app.get_webview_window("main") { persist_config(&window, state); }
        let _ = app.emit_to("hub", "skin-changed", ());
    }
    let _ = app.emit_to("hub", "actors-changed", ());
    app.emit_to(state.label, "skin-changed", ()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn read_skin_mask(
    state: crate::core::actors::Actor,
    id: String,
    pose: String,
) -> Result<String, String> {
    hit_test::read_skin_mask(&state, &id, &pose)
}

#[tauri::command]
pub async fn import_mochipack(
    app: AppHandle,
    window: tauri::WebviewWindow,
    path: Option<std::path::PathBuf>,
) -> Result<Option<String>, String> {
    use crate::core::{mochipack::Package, skin_loader::ActiveSkin};
    use rfd::{FileDialog, MessageButtons, MessageDialog, MessageDialogResult};
    static IMPORT: std::sync::Mutex<()> = std::sync::Mutex::new(());
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = IMPORT.try_lock().map_err(|_| "已有角色包正在导入")?;
        let Some(path) = path.or_else(|| {
            FileDialog::new()
                .set_parent(&window)
                .add_filter("MochiDesk 角色包", &["mochipack"])
                .pick_file()
        }) else {
            return Ok(None);
        };
        let package = Package::open(&path)?;
        let base = app
            .path()
            .app_data_dir()
            .map_err(|e| e.to_string())?
            .join("skins");
        let overwrite = package.exists(&base)?;
        if MessageDialog::new()
            .set_parent(&window)
            .set_title("MochiDesk · 导入角色包")
            .set_description(package.description(overwrite))
            .set_buttons(MessageButtons::OkCancel)
            .show()
            != MessageDialogResult::Ok
        {
            return Ok(None);
        }
        let state = app.state::<std::sync::Arc<PetState>>();
        let mut active = state.skin.lock().map_err(|_| "皮肤锁不可用")?;
        package.install(&base, overwrite, |pack| {
            authorize(&app, &pack)?;
            let mut next = ActiveSkin::new(&package.id);
            apply_skin(&mut next, &pack);
            let old = std::mem::replace(&mut *active, next);
            if let Err(e) = app.emit_to("main", "skin-changed", ()) {
                *active = old;
                return Err(e.to_string());
            }
            Ok(())
        })?;
        drop(active);
        let _ = app.emit_to("hub", "skin-changed", ());
        if let Some(main) = app.get_webview_window("main") {
            persist_config(&main, &state);
        }
        Ok(Some(package.name))
    })
    .await
    .map_err(|e| e.to_string())?
}
