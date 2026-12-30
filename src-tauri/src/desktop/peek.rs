use super::window_ops::get_monitor_work_area_phys;
use crate::core::state::PetState;
use std::sync::{atomic::Ordering, Arc};
use tauri::{PhysicalPosition, WebviewWindow};

type Point = (i32, i32);

#[derive(Default)]
pub struct Peek {
    saved: Option<Point>,
    generation: u64,
}

impl Peek {
    pub fn cancel(&mut self) {
        self.generation += 1;
        self.saved = None;
    }

    pub fn origin(&self) -> Option<Point> {
        self.saved
    }

    fn target(
        &mut self,
        from: Point,
        edge: &str,
        area: (i32, i32, i32, i32),
        size: (i32, i32),
    ) -> Option<Point> {
        self.generation += 1;
        if edge.is_empty() {
            return self.saved;
        }
        let (x, y) = *self.saved.get_or_insert(from);
        Some(match edge {
            "left_edge" => (area.0, y),
            "right_edge" => (area.0 + (area.2 - size.0).max(0), y),
            _ => (x, area.1 + area.3 - size.1),
        })
    }
}

pub fn animate(window: WebviewWindow, state: Arc<PetState>, edge: &str) {
    if (!edge.is_empty() && state.leased.load(Ordering::Acquire)) || state.is_dragging.load(Ordering::Relaxed) {
        return;
    }
    let (Ok(pos), Some(area)) = (window.outer_position(), get_monitor_work_area_phys(&window))
    else {
        return;
    };
    // The bottom-edge stage ends at the client boundary even with chat visible.
    let Ok(size) = window.inner_size() else {
        return;
    };
    let foot = size.height as i32;
    let chat = state.is_chat_bar_open.load(Ordering::Relaxed);
    let original_y = state
        .pre_chat_window_y
        .lock()
        .ok()
        .and_then(|v| *v)
        .unwrap_or(pos.y);
    let from = (pos.x, pos.y);
    let (to, generation) = {
        let Ok(mut peek) = state.peek.lock() else {
            return;
        };
        let Some(mut to) = peek.target((pos.x, original_y), edge, area, (size.width as i32, foot)) else {
            return;
        };
        if chat && edge != "bottom_edge" {
            to.1 = to.1.clamp(area.1, (area.1 + area.3 - foot).max(area.1));
        }
        (to, peek.generation)
    };
    crate::desktop::roam::interrupt(&window, &state);
    state.chat_motion.fetch_add(1, Ordering::SeqCst);
    if !chat {
        if let Ok(mut saved) = state.pre_chat_window_y.lock() {
            *saved = None;
        }
    }
    let restoring = edge.is_empty();
    tauri::async_runtime::spawn(async move {
        for step in 1..=18 {
            let t = step as f64 / 18.;
            let ease = t * t * (3. - 2. * t);
            let lerp = |a: i32, b: i32| (a as f64 + (b - a) as f64 * ease).round() as i32;
            let point = PhysicalPosition::new(lerp(from.0, to.0), lerp(from.1, to.1));
            let win = window.clone();
            let shared = state.clone();
            if state
                .peek
                .lock()
                .map_or(true, |p| p.generation != generation)
            {
                break;
            }
            // Serialize with begin_drag and recheck queued frames on the UI thread.
            let _ = window.run_on_main_thread(move || {
                let Ok(mut peek) = shared.peek.lock() else {
                    return;
                };
                if peek.generation != generation {
                    return;
                }
                shared.force_sync_cursor_ignore.store(true, Ordering::Relaxed);
                if win.set_position(point).is_ok() && restoring && step == 18 {
                    peek.saved = None;
                }
            });
            tokio::time::sleep(std::time::Duration::from_millis(16)).await;
        }
    });
}

#[test]
fn edges_preserve_original_until_drag() {
    let mut p = Peek::default();
    let area = (-1920, -200, 1920, 1040);
    let original = (-800, 200);
    let left = p.target(original, "left_edge", area, (320, 450)).unwrap();
    assert_eq!(left, (-1920, 200));
    let right = p.target(left, "right_edge", area, (320, 450)).unwrap();
    assert_eq!(right, (-320, 200));
    let bottom = p.target(right, "bottom_edge", area, (320, 450)).unwrap();
    assert_eq!(bottom, (-800, 390));
    assert_eq!(p.target(bottom, "", area, (320, 450)), Some(original));
    let token = p.generation;
    p.cancel();
    assert_ne!(p.generation, token);
    assert_eq!(p.target((-400, 90), "", area, (320, 450)), None);
}
