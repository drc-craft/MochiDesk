use super::*;
use crate::{
    core::{actors::Actors, config::DockMode},
    desktop::window_ops,
};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use tauri::{Manager, PhysicalPosition};

#[derive(Default, Serialize)]
pub(super) struct Rect {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}
#[derive(Default, Serialize)]
pub(super) struct ActorInfo {
    pub id: &'static str,
    pub skin: String,
    pub name: String,
    pub preset: String,
    pub poses: Vec<String>,
    pub busy: bool,
    #[serde(skip)]
    pub replaceable_speech: bool,
    pub rect: Rect,
    pub scale: f64,
    // Slot reuse must never transfer an existing lease to the next occupant.
    #[serde(skip)]
    pub flag: Arc<AtomicBool>,
}

impl Desktop {
    fn info(&self, s: &PetState) -> Option<ActorInfo> {
        if s.retired.load(Acquire) {
            return None;
        }
        let w = self.0.get_webview_window(s.label)?;
        let pos = w.outer_position().ok()?;
        let size = w.outer_size().ok()?;
        let scale = w.scale_factor().ok()?;
        let active = s.skin.lock().unwrap_or_else(|e| e.into_inner());
        let manifest = active.pack.as_ref().map(|p| &p.manifest);
        let label = |v: &String| {
            if public_label(v) {
                v.clone()
            } else {
                String::new()
            }
        };
        let mut info = ActorInfo {
            id: s.label,
            skin: label(&active.id),
            name: manifest.map(|m| label(&m.name)).unwrap_or_default(),
            preset: active
                .memory_persona
                .as_ref()
                .map(|p| label(&p.0))
                .unwrap_or_default(),
            poses: manifest
                .into_iter()
                .flat_map(|m| m.poses.keys())
                .filter(|k| public_label(k))
                .cloned()
                .collect(),
            busy: s.playback_paused()
                || self.private()
                || manifest.is_none()
                || s.ghost_mode.load(Acquire)
                || s.is_dragging.load(Acquire)
                || s.is_chat_bar_open.load(Acquire)
                || s.menu_open.load(Acquire)
                || (s.label == "main"
                    && (s.bridge.streams.load(Acquire) > 0
                        || s.bridge.menu.load(Acquire))),
            replaceable_speech: false,
            rect: Rect {
                x: pos.x,
                y: pos.y,
                width: size.width,
                height: size.height,
            },
            scale,
            flag: s.leased.clone(),
        };
        // Only performance requests may supersede main's own bridge line.
        if s.label == "main" && s.is_tts_speaking.load(Acquire) {
            info.replaceable_speech = !info.busy && s.bridge.own_speech.load(Acquire);
            info.busy = true;
        }
        Some(info)
    }
    pub(super) fn read_stage(&self) -> Snapshot {
        let main = self.info(&self.1).unwrap_or_else(|| ActorInfo {
            id: "main",
            busy: true,
            ..Default::default()
        });
        let mut snapshot = Snapshot {
            id: main.skin.clone(),
            name: main.name.clone(),
            poses: main.poses.clone(),
            busy: main.busy,
            sleeping: self.1.is_sleepy.load(Acquire),
            privacy: self.private(),
            paused: self.1.playback_paused(),
            actors: vec![main],
        };
        for s in self.0.state::<Actors>().companions().into_iter().flatten() {
            if let Some(info) = self.info(&s) {
                snapshot.actors.push(info)
            }
        }
        snapshot
    }
    pub(super) fn move_actor(&self, a: &ActorInfo, x: i32, y: i32) -> bool {
        let Ok(s) = self.0.state::<Actors>().resolve(a.id) else {
            return false;
        };
        let Some(w) = self.0.get_webview_window(a.id) else {
            return false;
        };
        let Some(area) = window_ops::get_monitor_work_area_phys(&w) else {
            return false;
        };
        let Some((x, y)) = clamp(area, &a.rect, x, y) else {
            return false;
        };
        if !Arc::ptr_eq(&s.leased, &a.flag)
            || !s.leased.load(Acquire)
            || s.retired.load(Acquire)
            || s.is_dragging.load(Acquire)
            || s.playback_paused()
            || self.private()
        {
            return false;
        }
        s.peek.lock().unwrap().cancel();
        s.chat_motion.fetch_add(1, SeqCst);
        s.roam_epoch.fetch_add(1, SeqCst);
        s.perch_epoch.fetch_add(1, SeqCst);
        if w.set_position(PhysicalPosition::new(x, y)).is_err() {
            return false;
        }
        *s.dock_mode.lock().unwrap() = DockMode::Free;
        let _ = w.emit_to(a.id, "dock-mode-changed", DockMode::Free);
        true
    }
}

fn clamp((left, top, w, h): (i32, i32, i32, i32), r: &Rect, x: i32, y: i32) -> Option<(i32, i32)> {
    fn axis(start: i32, len: i32, size: u32, v: i32) -> Option<i32> {
        if size == 0 || i32::try_from(size).ok()? > len {
            return None;
        }
        Some(v.clamp(start, start.checked_add(len - size as i32)?))
    }
    Some((axis(left, w, r.width, x)?, axis(top, h, r.height, y)?))
}

#[derive(Debug, Clone)]
pub(super) enum Event {
    Signal(&'static str),
    Touch(&'static str, &'static str),
}
impl Event {
    pub fn touch(actor: &'static str, kind: &str) -> Option<Self> {
        let kind = ["head", "poke", "angry", "comfort"]
            .into_iter()
            .find(|k| *k == kind)?;
        matches!(actor, "main" | "pet-2" | "pet-3" | "pet-4").then_some(Self::Touch(actor, kind))
    }
    pub fn data(&self) -> (&'static str, Value) {
        match self {
            Self::Signal(k) => (k, json!({"type":k})),
            Self::Touch(actor, kind) => {
                ("touch", json!({"type":"touch","actor":actor,"kind":kind}))
            }
        }
    }
}
#[test]
fn physical_seating() {
    let r = Rect {
        width: 450,
        height: 625,
        ..Default::default()
    };
    assert_eq!(
        clamp((-1920, -40, 1920, 1040), &r, i32::MAX, i32::MIN),
        Some((-450, -40))
    );
    assert_eq!(
        clamp((-1920, -40, 1920, 1040), &r, -3000, 9999),
        Some((-1920, 375))
    );
    assert_eq!(clamp((0, 0, 400, 600), &r, 0, 0), None);
}
