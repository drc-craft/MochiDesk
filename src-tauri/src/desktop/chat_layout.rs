use super::window_ops::get_monitor_work_area_phys;
use crate::core::state::{chat_bar_height_for, current_window_logical_height, PetState};
use std::sync::{atomic::Ordering, Arc};
use tauri::{Emitter, LogicalSize, Manager, PhysicalPosition, WebviewWindow};

fn anchored_y(y: i32, top: i32, bottom: i32, height: i32) -> i32 {
    y.clamp(top, (bottom - height).max(top))
}

pub fn resize_open_chat(window: &WebviewWindow, state: &PetState) {
    let token = state.chat_motion.fetch_add(1, Ordering::SeqCst) + 1;
    let Some((left, top, w, h)) = get_monitor_work_area_phys(window) else {
        return;
    };
    let (Ok(p), Ok(s)) = (window.outer_position(), window.inner_size()) else {
        return;
    };
    let x = p.x.clamp(left, (left + w - s.width as i32).max(left));
    let extra = chat_bar_height_for(state.logical_size.load(Ordering::Relaxed)) as f64;
    let closed = s.height as i32 - (extra * window.scale_factor().unwrap_or(1.0)).round() as i32;
    if let Ok(mut saved) = state.pre_chat_window_y.lock() {
        *saved = Some(anchored_y(p.y, top, top + h, closed));
    }
    let y = anchored_y(p.y, top, top + h, s.height as i32);
    let win = window.clone();
    let _ = window.run_on_main_thread(move || {
        let state = win.state::<Arc<PetState>>();
        if state.chat_motion.load(Ordering::SeqCst) == token
            && state.is_chat_bar_open.load(Ordering::Relaxed)
        {
            let _ = win.set_position(PhysicalPosition::new(x, y));
            state
                .force_sync_cursor_ignore
                .store(true, Ordering::Relaxed);
        }
    });
}

pub fn toggle_chat_bar_internal(window: &WebviewWindow, state: &PetState, open: bool) {
    if open { crate::ai_voice::theatre::cancel(tauri::Manager::app_handle(window)); }
    if state.is_chat_bar_open.swap(open, Ordering::SeqCst) == open {
        if open {
            let _ = window.set_focus();
        }
        return;
    }
    let token = state.chat_motion.fetch_add(1, Ordering::SeqCst) + 1;
    state.chat_animating.store(token, Ordering::SeqCst);
    let w = state.logical_size.load(Ordering::Relaxed) as f64;
    let h = current_window_logical_height(state);
    let pos = window.outer_position().ok();
    let _ = window.set_size(LogicalSize::new(w, h));
    state
        .force_sync_cursor_ignore
        .store(true, Ordering::Relaxed);
    if open {
        let _ = window.set_ignore_cursor_events(false);
        let _ = window.set_focus();
    }
    let _ = window.emit_to(window.label(), "chat-bar-changed", open);
    // A live edge scene repositions itself after the frontend changes the stage inset.
    let origin = state.peek.lock().ok().and_then(|peek| peek.origin());
    if let Some((_, y)) = origin {
        *state.pre_chat_window_y.lock().unwrap() = open.then_some(y);
        state.chat_animating.store(0, Ordering::SeqCst);
        return;
    }
    let Some(p) = pos else {
        state.chat_animating.store(0, Ordering::SeqCst);
        return;
    };
    let original = *state.pre_chat_window_y.lock().unwrap().get_or_insert(p.y);
    let height = (h * window.scale_factor().unwrap_or(1.0)).round() as i32;
    let target = get_monitor_work_area_phys(window)
        .map(|(_, top, _, size)| anchored_y(original, top, top + size, height))
        .unwrap_or(original);

    // Keep the original anchor through interrupted open/close transitions.
    let win = window.clone();
    let state = window.state::<Arc<PetState>>().inner().clone();
    tauri::async_runtime::spawn(async move {
        for frame in 1..=10 {
            let (w, s) = (win.clone(), state.clone());
            if state.chat_motion.load(Ordering::SeqCst) != token {
                return;
            }
            let t = frame as f64 / 10.0;
            let y = p.y + ((target - p.y) as f64 * t * t * (3.0 - 2.0 * t)).round() as i32;
            if win
                .run_on_main_thread(move || {
                    if s.chat_motion.load(Ordering::SeqCst) != token {
                        return;
                    }
                    if !s.is_dragging.load(Ordering::Relaxed) {
                        if let Ok(now) = w.outer_position() {
                            let _ = w.set_position(PhysicalPosition::new(now.x, y));
                            s.force_sync_cursor_ignore.store(true, Ordering::Relaxed);
                        }
                    }
                    if frame == 10 {
                        if !open {
                            *s.pre_chat_window_y.lock().unwrap() = None;
                        }
                        s.chat_animating.store(0, Ordering::SeqCst);
                        let _ = w.emit_to(w.label(), "force-resync-mask", ());
                    }
                })
                .is_err()
            {
                let _ = state.chat_animating.compare_exchange(
                    token,
                    0,
                    Ordering::SeqCst,
                    Ordering::SeqCst,
                );
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(14)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_lift_by_missing_space() {
        assert_eq!(anchored_y(100, 0, 1080, 448), 100);
        assert_eq!(anchored_y(696, 0, 1080, 448), 632);
        assert_eq!(anchored_y(696, 0, 1080, 384), 696);
        assert_eq!(anchored_y(-576, -1080, 0, 672), -672);
    }
}
