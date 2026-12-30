//! 256×256 位图掩码与免穿透热区轮询模块（自适应 30ms/70ms 穿透检测 + Win32 光标与按键读取）。

use crate::core::state::PetState;
use crate::desktop::window_ops::get_hwnd_rect;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tauri::{Emitter, WebviewWindow};

#[cfg(windows)]
pub fn get_cursor_pos() -> Option<(i32, i32)> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;

    let mut pt = POINT { x: 0, y: 0 };
    let ok = unsafe { GetCursorPos(&mut pt) };
    if ok != 0 {
        Some((pt.x, pt.y))
    } else {
        None
    }
}

#[cfg(not(windows))]
pub fn get_cursor_pos() -> Option<(i32, i32)> {
    None
}

#[cfg(windows)]
pub fn is_shift_down() -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_SHIFT};
    unsafe { (GetAsyncKeyState(VK_SHIFT as i32) as u16) & 0x8000 != 0 }
}

#[cfg(not(windows))]
pub fn is_shift_down() -> bool {
    false
}

#[cfg(windows)]
pub fn is_lbutton_down() -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
    unsafe { (GetAsyncKeyState(VK_LBUTTON as i32) as u16) & 0x8000 != 0 }
}

#[cfg(not(windows))]
pub fn is_lbutton_down() -> bool {
    true
}

/// 极轻量自适应穿透检测循环：
/// - 缓存 HWND 直接走纯 Win32 GetWindowRect（零跨线程 UI 调度开销）；
/// - 优先命中前端上报的免穿透物理矩形热区（overlay_phys_rects），再查 256×256 1-bit 掩码；
/// One cursor sample for the whole stage. Moving windows can cross a stationary cursor.
pub fn spawn_hit_test_loop(window: WebviewWindow, state: Arc<PetState>) {
    use tauri::Manager;
    tauri::async_runtime::spawn(async move {
        let actors = window.state::<crate::core::actors::Actors>();
        let mut main = Probe::default();
        let mut probes: [Probe; 3] = Default::default();
        let mut sleep_ms = 70;
        loop {
            tokio::time::sleep(Duration::from_millis(sleep_ms)).await;
            let cursor = get_cursor_pos();
            sleep_ms = main.poll(&window, &state, cursor);
            for (probe, slot) in probes.iter_mut().zip(actors.companions()) {
                if let Some(actor) = slot {
                    if let Some(w) = window.app_handle().get_webview_window(actor.label) {
                        sleep_ms = sleep_ms.min(probe.poll(&w, &actor, cursor));
                    }
                } else {
                    *probe = Probe::default();
                }
            }
        }
    });
}

#[derive(Default)]
struct Probe {
    owner: std::sync::Weak<PetState>,
    hwnd: Option<isize>,
    last_ignore: Option<bool>,
    last_point: Option<(i32, i32, i32, i32)>,
}
impl Probe {
    fn poll(
        &mut self,
        window: &WebviewWindow,
        state: &Arc<PetState>,
        cursor_opt: Option<(i32, i32)>,
    ) -> u64 {
        if self.owner.as_ptr() != Arc::as_ptr(state) {
            *self = Self {
                owner: Arc::downgrade(state),
                ..Default::default()
            };
        }
        let Self {
            hwnd, last_ignore, ..
        } = self;
        let forced = state
            .force_sync_cursor_ignore
            .swap(false, Ordering::Relaxed);
        let prev = self.last_point.take();
        let mut dragging = state.is_dragging.load(Ordering::Relaxed);

        // 物理左键兜底监测：只要松开鼠标左键立即结束拖拽，根治偶发卡死在“被拎起”姿势
        if dragging && !is_lbutton_down() {
            dragging = false;
            let (w, s) = (window.clone(), state.clone());
            let _ = window.run_on_main_thread(move || {
                if !is_lbutton_down() && crate::commands::window::finish_drag(&w, &s, cursor_opt) {
                    let _ = w.emit_to(w.label(), "drag-ended", ());
                }
            });
        }

        if state.is_fullscreen_hidden.load(Ordering::Relaxed)
            || state.is_user_hidden.load(Ordering::Relaxed)
            || state.ghost_mode.load(Ordering::Relaxed)
        {
            if forced || *last_ignore != Some(true) {
                *last_ignore = Some(true);
                let _ = window.set_ignore_cursor_events(true);
                let _ = window.emit_to(window.label(), "hover-state", false);
            }
            return 70;
        }

        if state.interactive_lock.load(Ordering::Relaxed) {
            if forced || *last_ignore != Some(false) {
                *last_ignore = Some(false);
                let _ = window.set_ignore_cursor_events(false);
            }
            return 35;
        }

        #[cfg(windows)]
        let rect_opt = get_hwnd_rect(
            *hwnd.get_or_insert_with(|| window.hwnd().map(|h| h.0 as isize).unwrap_or(0)),
        );
        #[cfg(not(windows))]
        let rect_opt = window
            .outer_position()
            .ok()
            .zip(window.inner_size().ok())
            .map(|(p, s)| (p.x, p.y, s.width as i32, s.height as i32));

        let mut near_window = dragging;
        let ignore = if dragging {
            false
        } else if let (Some((cx, cy)), Some((wx, wy, ww, wh))) = (cursor_opt, rect_opt) {
            let pad = 120;
            near_window =
                cx >= wx - pad && cy >= wy - pad && cx < wx + ww + pad && cy < wy + wh + pad;
            let rx = cx - wx;
            let ry = cy - wy;
            self.last_point = Some((rx, ry, ww, wh));
            if !forced && prev == self.last_point && last_ignore.is_some() {
                return if near_window { 30 } else { 70 };
            }
            !hits(state, rx, ry, ww, wh)
        } else {
            true
        };

        if forced || *last_ignore != Some(ignore) {
            *last_ignore = Some(ignore);
            let _ = window.set_ignore_cursor_events(ignore);
            let _ = window.emit_to(window.label(), "hover-state", !ignore);
        }
        if near_window {
            30
        } else {
            70
        }
    }
}

// Cursor, window dimensions and DOM overlays have already been converted to physical pixels.
fn hits(state: &PetState, rx: i32, ry: i32, width: i32, height: i32) -> bool {
    if rx < 0 || ry < 0 || rx >= width || ry >= height {
        return false;
    }
    if state.overlay_phys_rects.lock().is_ok_and(|rects| {
        rects
            .iter()
            .any(|&(x, y, w, h)| rx >= x - 2 && rx < x + w + 2 && ry >= y - 2 && ry < y + h + 2)
    }) {
        return true;
    }
    state.hit_mask.lock().is_ok_and(|mask| {
        mask.is_solid(
            rx as usize * mask.width / width as usize,
            ry as usize * mask.height / height as usize,
        )
    })
}

#[test]
fn same_physical_cursor_uses_each_actors_bounds_overlay_and_bitmap() {
    let main = PetState::from_configs(&Default::default(), Default::default());
    let other = main.companion("pet-2", "test");
    other.hit_mask.lock().unwrap().packed.fill(0);
    assert!(hits(&main, 210, 380, 420, 620));
    assert!(!hits(&other, 210, 380, 420, 620));
    other
        .overlay_phys_rects
        .lock()
        .unwrap()
        .push((0, 0, 80, 80));
    assert!(hits(&other, 10, 12, 420, 620));
    assert!(!hits(&main, 10, 12, 420, 620));
    assert!(!hits(&other, -1, 0, 420, 620));
    assert!(!hits(&other, 10, 12, 10, 12));
}

/// 仅在动作或皮肤变化时读取。前端负责按实际 DOM 对齐后回传 1-bit 位图。
pub fn read_skin_mask(state: &crate::PetState, id: &str, key: &str) -> Result<String, String> {
    use base64::Engine;
    let mut active = state.skin.lock().map_err(|_| "皮肤锁不可用")?;
    if id != active.id {
        return Err("皮肤已切换".into());
    }
    if let Some(data) = active.masks.get(key) {
        return Ok(data.clone());
    }
    let pack = active.pack.as_ref().ok_or("皮肤尚未加载")?;
    let pose = pack.manifest.poses.get(key).ok_or("未知动作")?;
    let path =
        crate::core::skin_loader::file(&pack.root, pose.mask(), "png").ok_or("掩码不存在")?;
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let data = base64::engine::general_purpose::STANDARD.encode(bytes);
    active.masks.insert(key.into(), data.clone());
    Ok(data)
}
