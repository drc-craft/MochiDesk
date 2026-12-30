//! One permanent main actor and three session-only slots. No window handles in the registry.
use super::state::{top_safe_area_for, ActorState};
use crate::{commands::skin, desktop::window_ops};
use std::sync::{
    atomic::{AtomicU8, Ordering},
    Arc, Mutex,
};
use tauri::{
    ipc::{CommandArg, CommandItem, InvokeError},
    AppHandle, Emitter, Manager, PhysicalPosition, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

const LABELS: [&str; 3] = ["pet-2", "pet-3", "pet-4"];
type Slot = Option<Arc<ActorState>>;
pub struct Actors {
    main: Arc<ActorState>,
    slots: Mutex<[Slot; 3]>,
    occupied: AtomicU8,
}
impl Actors {
    pub fn new(main: Arc<ActorState>) -> Self {
        Self {
            main,
            occupied: AtomicU8::new(0),
            slots: Mutex::new(Default::default()),
        }
    }
    // The audio callback needs labels only. Never acquire a registry lock on that path.
    pub fn labels(&self) -> impl Iterator<Item = &'static str> {
        let bits = self.occupied.load(Ordering::Acquire);
        LABELS
            .into_iter()
            .enumerate()
            .filter_map(move |(i, label)| (bits & (1 << i) != 0).then_some(label))
    }
    pub fn companions(&self) -> [Slot; 3] {
        if self.occupied.load(Ordering::Acquire) == 0 {
            return Default::default();
        }
        self.slots.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
    pub(crate) fn resolve(&self, label: &str) -> Result<Arc<ActorState>, String> {
        match label {
            "main" | "hub" | "menu" | "snipper" => Ok(self.main.clone()),
            _ => self
                .companions()
                .into_iter()
                .flatten()
                .find(|a| a.label == label)
                .ok_or("伴宠已离开".into()),
        }
    }
    fn reserve(&self, id: &str) -> Result<Arc<ActorState>, String> {
        let mut slots = self.slots.lock().unwrap_or_else(|e| e.into_inner());
        let index = slots
            .iter()
            .position(Option::is_none)
            .ok_or("同台最多 4 只桌宠（含主宠）")?;
        let actor = Arc::new(self.main.companion(LABELS[index], id));
        slots[index] = Some(actor.clone());
        self.occupied.fetch_or(1 << index, Ordering::Release);
        Ok(actor)
    }
    fn release(&self, actor: &Arc<ActorState>) {
        let mut slots = self.slots.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(index) = slots
            .iter()
            .position(|s| s.as_ref().is_some_and(|a| Arc::ptr_eq(a, actor)))
        {
            actor.retired.store(true, Ordering::SeqCst);
            actor.perch_epoch.fetch_add(1, Ordering::SeqCst);
            actor.roam_epoch.fetch_add(1, Ordering::SeqCst);
            if let Ok(mut peek) = actor.peek.lock() {
                peek.cancel();
            }
            slots[index] = None;
            self.occupied.fetch_and(!(1 << index), Ordering::Release);
        }
    }
}

// Tauri injects the invoking WebView. A stale companion must never fall back to main.
pub struct Actor(pub Arc<ActorState>);
impl std::ops::Deref for Actor {
    type Target = Arc<ActorState>;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl<'a> CommandArg<'a, tauri::Wry> for Actor {
    fn from_command(item: CommandItem<'a, tauri::Wry>) -> Result<Self, InvokeError> {
        let win = WebviewWindow::from_command(item)?;
        let actors = win.state::<Actors>();
        Ok(Self(actors.resolve(win.label())?))
    }
}

/// Do not let a future companion callback start a paid conversation or consume main's memory.
pub struct MainOnly;
impl<'a> CommandArg<'a, tauri::Wry> for MainOnly {
    fn from_command(item: CommandItem<'a, tauri::Wry>) -> Result<Self, InvokeError> {
        if Actor::from_command(item)?.label != "main" {
            return Err("伴宠仅使用本地互动".into());
        }
        Ok(Self)
    }
}

pub fn sync_visibility(main: &WebviewWindow) {
    let app = main.app_handle();
    let actors = app.state::<Actors>();
    crate::desktop::hub_window::set_stage_topmost(app, app.get_webview_window("hub").is_none());
    if actors.main.playback_paused() { crate::ai_voice::theatre::cancel(app); }
    let _ = app.emit("fullscreen-paused", actors.main.playback_paused());
    sync_window(main, &actors.main);
    for actor in actors.companions().into_iter().flatten() {
        if let Some(w) = app.get_webview_window(actor.label) {
            sync_window(&w, &actor);
        }
    }
}

fn sync_window(w: &WebviewWindow, actor: &ActorState) {
    actor
        .force_sync_cursor_ignore
        .store(true, Ordering::Relaxed);
    if actor.playback_paused() {
        actor.menu_open.store(false, Ordering::Release);
        let menu = if actor.label == "main" {
            "menu".to_owned()
        } else {
            format!("menu-{}", actor.label)
        };
        if let Some(m) = w.app_handle().get_webview_window(&menu) {
            let _ = m.hide();
        }
        let _ = w.hide();
    } else {
        let _ = w.show();
        let _ = w.emit_to(actor.label, "force-resync-mask", ());
    }
}

#[tauri::command]
pub fn list_actors(actors: State<'_, Actors>) -> Vec<(&'static str, String)> {
    std::iter::once(actors.main.clone())
        .chain(actors.companions().into_iter().flatten())
        .map(|a| (a.label, a.skin.lock().unwrap_or_else(|e| e.into_inner()).id.clone()))
        .collect()
}

#[tauri::command]
pub async fn summon_actor(
    app: AppHandle,
    actors: State<'_, Actors>,
    id: String,
) -> Result<(), String> {
    let actor = actors.reserve(&id)?;
    let result = create(&app, &actor, id);
    if result.is_err() {
        actors.release(&actor);
    }
    let _ = app.emit_to("hub", "actors-changed", ());
    result
}

fn create(app: &AppHandle, actor: &Arc<ActorState>, id: String) -> Result<(), String> {
    skin::load(app, actor, Some(id), true)?;
    let size = actor.logical_size.load(Ordering::Relaxed);
    let label = actor.label;
    let topmost = app.get_webview_window("hub").is_none()
        && actor.stage.lock().unwrap_or_else(|e| e.into_inner()).always_on_top;
    let w = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title("MochiDesk")
        .inner_size(size.into(), (size + top_safe_area_for(size)).into())
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .always_on_top(topmost)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;
    let handle = app.clone();
    let weak = Arc::downgrade(actor);
    w.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            crate::ai_voice::theatre::cancel(&handle);
            if let Some(menu) = handle.get_webview_window(&format!("menu-{label}")) {
                let _ = menu.destroy();
            }
            if let Some(a) = weak.upgrade() {
                handle.state::<Actors>().release(&a);
            }
            let _ = handle.emit_to("hub", "actors-changed", ());
        }
    });
    if let Some(main) = app.get_webview_window("main") {
        if let (Ok(pos), Ok(dim), Some((left, top, width, height))) = (
            main.outer_position(),
            main.inner_size(),
            window_ops::get_monitor_work_area_phys(&main),
        ) {
            // Work area, outer position and inner dimensions are all physical pixels.
            let step = dim.width.min((width / 4).max(1) as u32) as i32;
            let offset = LABELS.iter().position(|&l| l == label).unwrap() as i32 + 1;
            let x = left
                + (pos.x - left - offset * step)
                    .rem_euclid((width - dim.width as i32 + step).max(1));
            let _ = w.set_position(PhysicalPosition::new(
                x,
                pos.y.min(top + height - dim.height as i32),
            ));
        }
    }
    window_ops::clamp_window_to_monitor(&w);
    sync_window(&w, actor);
    Ok(())
}

#[tauri::command]
pub async fn dismiss_actor(
    app: AppHandle,
    actors: State<'_, Actors>,
    label: Option<String>,
) -> Result<(), String> {
    if label
        .as_ref()
        .is_some_and(|s| !LABELS.contains(&s.as_str()))
    {
        return Err("只能遣返伴宠".into());
    }
    for a in actors.companions().into_iter().flatten() {
        if label.as_deref().is_none_or(|l| l == a.label) {
            let w = app.get_webview_window(a.label).ok_or("伴宠正在启动")?;
            crate::ai_voice::theatre::cancel(&app);
            w.destroy().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn change_actor_skin(
    app: AppHandle,
    actors: State<'_, Actors>,
    label: String,
    id: String,
) -> Result<(), String> {
    if !LABELS.contains(&label.as_str()) {
        return Err("请选择伴宠".into());
    }
    let actor = actors.resolve(&label)?;
    skin::switch(&app, &actor, id)
}

#[tauri::command]
pub fn hide_actors(app: AppHandle, actors: State<'_, Actors>) {
    if let Some(w) = app.get_webview_window("main") {
        if !actors.main.is_user_hidden.load(Ordering::Relaxed) {
            window_ops::toggle_user_visibility(&w, &actors.main);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn registry() -> Actors {
        Actors::new(Arc::new(ActorState::from_configs(
            &Default::default(),
            Default::default(),
        )))
    }

    #[test]
    fn legacy_callers_resolve_main_and_missing_companions_do_not() {
        let actors = registry();
        assert!(actors.companions().iter().all(Option::is_none));
        for label in ["main", "hub", "snipper", "menu"] {
            assert!(Arc::ptr_eq(&actors.resolve(label).unwrap(), &actors.main));
        }
        assert!(actors.resolve("pet-2").is_err());
    }

    #[test]
    fn concurrent_reservations_enforce_four_including_main() {
        let actors = Arc::new(registry());
        let tasks: Vec<_> = (0..12)
            .map(|_| {
                let a = actors.clone();
                std::thread::spawn(move || a.reserve("same").is_ok())
            })
            .collect();
        assert_eq!(
            tasks
                .into_iter()
                .map(|t| t.join().unwrap() as usize)
                .sum::<usize>(),
            3
        );
        assert!(actors.reserve("extra").err().unwrap().contains('4'));
        assert_eq!(actors.labels().collect::<Vec<_>>(), LABELS);
        for label in LABELS {
            assert_eq!(actors.resolve(label).unwrap().label, label);
        }
    }

    #[test]
    fn masks_geometry_and_skin_are_local_but_pause_is_shared() {
        let actors = registry();
        let a = actors.reserve("first").unwrap();
        let b = actors.reserve("second").unwrap();
        a.hit_mask.lock().unwrap().packed.fill(255);
        a.overlay_phys_rects.lock().unwrap().push((1, 2, 3, 4));
        a.logical_size.store(777, Ordering::Relaxed);
        a.is_dragging.store(true, Ordering::Relaxed);
        a.is_user_hidden.store(true, Ordering::Relaxed);
        assert_eq!(b.skin.lock().unwrap().id, "second");
        for other in [&b, &actors.main] {
            assert!(other.playback_paused());
            assert!(!other.hit_mask.lock().unwrap().is_solid(0, 0));
            assert!(other.overlay_phys_rects.lock().unwrap().is_empty());
            assert!(!other.is_dragging.load(Ordering::Relaxed));
            assert_ne!(other.logical_size.load(Ordering::Relaxed), 777);
        }
    }

    #[test]
    fn release_cancels_motion_frees_masks_and_protects_reused_slot() {
        let actors = registry();
        let a = actors.reserve("first").unwrap();
        let weak = Arc::downgrade(&a);
        actors.release(&a);
        assert!(a.retired.load(Ordering::SeqCst));
        assert_eq!(a.perch_epoch.load(Ordering::SeqCst), 1);
        assert!(actors.resolve(a.label).is_err());
        let replacement = actors.reserve("new").unwrap();
        actors.release(&a);
        assert!(Arc::ptr_eq(&actors.resolve(a.label).unwrap(), &replacement));
        drop(a);
        assert!(weak.upgrade().is_none());
    }
}
