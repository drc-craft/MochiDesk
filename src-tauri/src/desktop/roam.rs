//! Physical pixels only. A perch epoch identifies ONE attachment, never a window handle alone.
use super::{
    behavior, hit_test, perch,
    window_ops::{apply_dock_mode, get_hwnd_rect, get_monitor_work_area_phys},
};
use crate::core::{
    config::DockMode,
    state::{top_safe_area_for, PetState},
};
use std::{
    sync::{
        atomic::Ordering::{Relaxed, SeqCst},
        Arc,
    },
    time::{Duration, Instant},
};
use tauri::{Emitter, PhysicalPosition, WebviewWindow};

type Point = (i32, i32);
type Area = (i32, i32, i32, i32);

#[derive(Clone, Copy)]
struct Floor {
    left: i32,
    right: i32,
    y: i32,
    scale: f64,
}

impl Floor {
    fn new((x, y, w, h): Area, width: i32, height: i32, scale: f64) -> Option<Self> {
        if width > w || height > h || width <= 0 || height <= 0 {
            return None;
        }
        let pad = ((12. * scale).round() as i32).min((w - width) / 2);
        Some(Self {
            left: x + pad,
            right: x + w - width - pad,
            y: y + h - height,
            scale,
        })
    }
    fn path(self, x: i32, random: u32) -> (i32, i32, Duration) {
        let start = x.clamp(self.left, self.right);
        let dist = ((140 + random % 221) as f64 * self.scale).round() as i32;
        let (l, r) = (start - self.left, self.right - start);
        let left = if l.min(r) >= dist {
            random & 1 == 0
        } else {
            l > r
        };
        let end = if left {
            start - dist.min(l)
        } else {
            start + dist.min(r)
        };
        let speed = (50 + (random / 221) % 21) as f64 * self.scale;
        (
            start,
            end,
            Duration::from_secs_f64((end - start).abs() as f64 / speed),
        )
    }
}

fn can_release(seat: Option<(u64, Instant)>, epoch: u64, now: Instant) -> bool {
    seat.is_some_and(|(owner, deadline)| owner == epoch && now >= deadline)
}

pub(super) fn release_due(s: &PetState) -> bool {
    s.auto_perch
        .lock()
        .is_ok_and(|seat| can_release(*seat, s.perch_epoch.load(SeqCst), Instant::now()))
}

fn near((x, y): Point, (left, top, w, h): Area, scale: f64) -> bool {
    let pad = (36. * scale).round() as i32;
    x >= left - pad && x <= left + w + pad && y >= top - pad && y <= top + h + pad
}

#[derive(Clone, Copy, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Motion {
    active: bool,
    mode: &'static str,
    facing_left: bool,
}

fn approaching(win: &WebviewWindow, scale: f64) -> bool {
    let rect = win.hwnd().ok().and_then(|h| get_hwnd_rect(h.0 as isize));
    hit_test::get_cursor_pos()
        .zip(rect)
        .is_some_and(|(p, r)| near(p, r, scale))
}

fn emit(w: &WebviewWindow, active: bool, mode: &'static str, facing_left: bool) {
    let _ = w.emit_to(w.label(),
        "roam-state",
        Motion {
            active,
            mode,
            facing_left,
        },
    );
}

#[tauri::command]
pub async fn life_roam(
    window: WebviewWindow,
    state: crate::core::actors::Actor,
    cancel: bool,
    quiet_ide: bool,
    cooldown_minutes: Option<u16>,
) -> Result<(), String> {
    if window.label() != state.label {
        return Err("actor window only".into());
    }
    let generation = state.roam_epoch.fetch_add(1, SeqCst).wrapping_add(1);
    if !cancel {
        let cooldown =
            Duration::from_secs(60 * u64::from(cooldown_minutes.unwrap_or(15).clamp(1, 1440)));
        run(&window, &state, generation, quiet_ide, cooldown).await;
    }
    if state.roam_epoch.load(SeqCst) == generation {
        emit(&window, false, "pause", false);
    }
    Ok(())
}

#[derive(Clone, Copy)]
struct Trip {
    generation: u64,
    epoch: u64,
    size: u32,
    area: Area,
    scale: f64,
    quiet_ide: bool,
}

fn can_roam(ghost: bool, locked: bool) -> bool {
    !ghost && !locked
}

fn needs_landing(mode: DockMode, y: i32, floor: i32) -> bool {
    mode == DockMode::Free && y < floor
}

#[test]
fn ghost_and_lock_block_patrol() {
    assert!(!can_roam(true, false));
    assert!(!can_roam(false, true));
    assert!(can_roam(false, false));
}

#[test]
fn only_airborne_free_pet_needs_landing() {
    assert!(needs_landing(DockMode::Free, -450, -200));
    assert!(!needs_landing(DockMode::Free, 300, 300));
    assert!(!needs_landing(DockMode::WindowTop, 50, 300));
}

pub(crate) fn interrupt(w: &WebviewWindow, s: &PetState) {
    s.roam_epoch.fetch_add(1, SeqCst);
    emit(w, false, "pause", false);
}

impl Trip {
    fn allowed(self, s: &PetState, mode: DockMode) -> bool {
        s.roam_epoch.load(SeqCst) == self.generation
            && s.perch_epoch.load(SeqCst) == self.epoch
            && s.logical_size.load(Relaxed) == self.size
            && can_roam(s.ghost_mode.load(Relaxed), s.interactive_lock.load(Relaxed))
            && !s.leased.load(SeqCst) && !s.playback_paused()
            && !s.is_dragging.load(Relaxed)
            && !hit_test::is_lbutton_down()
            && !s.manual_privacy.load(Relaxed)
            && !s.window_privacy.load(Relaxed)
            && !s.is_chat_bar_open.load(Relaxed)
            && !(self.quiet_ide && s.is_work_focused.load(Relaxed))
            && s.dock_mode.lock().is_ok_and(|d| *d == mode)
            && s.peek.lock().is_ok_and(|p| p.origin().is_none())
    }

    // Recheck ownership on the GUI thread so queued frames cannot steal a drag.
    async fn frame<T: Send + 'static>(
        self,
        w: &WebviewWindow,
        s: &Arc<PetState>,
        mode: DockMode,
        op: impl FnOnce(&WebviewWindow, &Arc<PetState>) -> Option<T> + Send + 'static,
    ) -> Option<T> {
        if !self.allowed(s, mode) {
            return None;
        }
        let (tx, rx) = tokio::sync::oneshot::channel();
        let (win, state) = (w.clone(), s.clone());
        w.run_on_main_thread(move || {
            if self.allowed(&state, mode)
                && win.scale_factor().ok() == Some(self.scale)
                && get_monitor_work_area_phys(&win) == Some(self.area)
            {
                let _ = tx.send(op(&win, &state));
            }
        })
        .ok()?;
        rx.await.ok()?
    }
}

async fn run(
    w: &WebviewWindow,
    s: &Arc<PetState>,
    generation: u64,
    quiet_ide: bool,
    cooldown: Duration,
) -> Option<()> {
    let epoch = s.perch_epoch.load(SeqCst);
    let scale = w.scale_factor().ok()?;
    let area = get_monitor_work_area_phys(w)?;
    let size = s.logical_size.load(Relaxed);
    let mut trip = Trip {
        generation,
        epoch,
        scale,
        area,
        size,
        quiet_ide,
    };
    let mode = *s.dock_mode.lock().ok()?;
    if !trip.allowed(s, mode) || (quiet_ide && behavior::foreground() == "ide") {
        return None;
    }
    let inner = w.inner_size().ok()?;
    let (width, height) = (inner.width as i32, inner.height as i32);
    let floor = Floor::new(area, width, height, scale)?;
    let jumping = mode == DockMode::WindowTop;
    if jumping {
        trip.frame(w, s, mode, move |win, state| {
            if !release_due(state) || approaching(win, scale) {
                return None;
            }
            apply_dock_mode(win, state, DockMode::Free, false);
            Some(())
        })
        .await?;
        trip.epoch = epoch.wrapping_add(1);
    } else if mode != DockMode::Free {
        return None;
    }
    let origin = w.outer_position().ok()?;
    let random = uuid::Uuid::new_v4().as_u128() as u32;
    let half = width / 2;
    let foot = ((top_safe_area_for(size) as f64 + size as f64 * 0.79) * scale).round() as i32;
    let seat = if !jumping && random % 3 != 0 {
        [0, 2, -2, 4, -4].into_iter().find_map(|dx| {
            let center = origin.x + half + dx * half;
            let t = perch::ledge(center, area.1 + foot, floor.y + foot, scale)?;
            let (x, _) = t.position(size, scale)?;
            (floor.left..=floor.right).contains(&x).then_some(t)
        })
    } else {
        None
    };
    let (start, end, duration) = floor.path(origin.x, random);
    let result = async {
        let mut pos = (origin.x, origin.y);
        let mut check = Instant::now();
        for walking in [false, true] {
            if walking && (jumping || seat.is_some() || start == end) {
                break;
            }
            let from = pos;
            let span = if walking {
                duration
            } else if seat.is_none() && (origin.y - floor.y).abs() <= 2 && start == origin.x {
                Duration::ZERO
            } else {
                Duration::from_millis(550)
            };
            let began = Instant::now();
            emit(
                w,
                true,
                if walking { "walk" } else { "perch" },
                walking && end < start,
            );
            loop {
                if quiet_ide && check.elapsed() >= Duration::from_millis(200) {
                    if behavior::foreground() == "ide" {
                        return None;
                    }
                    check = Instant::now();
                }
                let t = if span.is_zero() {
                    1.
                } else {
                    (began.elapsed().as_secs_f64() / span.as_secs_f64()).min(1.)
                };
                let progress = if walking { t } else { t * t * (3. - 2. * t) };
                let result = trip
                    .frame(w, s, DockMode::Free, move |win, state| {
                        if approaching(win, scale) {
                            return Some(None);
                        }
                        let dest = if let Some(target) = seat {
                            let (x, y) = target.position(size, scale)?;
                            if !(floor.left..=floor.right).contains(&x)
                                || !(area.1..=floor.y).contains(&y)
                            {
                                return None;
                            }
                            (x, y)
                        } else {
                            (if walking { end } else { start }, floor.y)
                        };
                        let mix = |a: i32, b: i32| a + ((b - a) as f64 * progress).round() as i32;
                        let next = (mix(from.0, dest.0), mix(from.1, dest.1));
                        if next != pos {
                            win.set_position(PhysicalPosition::new(next.0, next.1))
                                .ok()?;
                            state.force_sync_cursor_ignore.store(true, Relaxed);
                        }
                        let landed = !walking && !span.is_zero() && t >= 1.;
                        if seat.is_none() && (walking || landed)
                            && super::encounter::approach(win, state, if walking { end - start } else { 0 })
                        {
                            return None;
                        }
                        if let Some(target) = seat.filter(|_| t >= 1.) {
                            if target.exposed(size, scale)
                                && perch::follow(win, state, target, scale, epoch)
                            {
                                *state.auto_perch.lock().ok()? =
                                    Some((epoch.wrapping_add(1), Instant::now() + cooldown));
                                super::encounter::meet(win, state);
                            }
                        }
                        Some(Some(next))
                    })
                    .await?;
                let Some(next) = result else {
                    emit(w, true, "pause", false);
                    if pos.1 < floor.y {
                        return None;
                    }
                    let until = Instant::now() + Duration::from_secs(2);
                    while Instant::now() < until && trip.allowed(s, DockMode::Free) {
                        tokio::time::sleep(Duration::from_millis(20)).await;
                    }
                    return Some(());
                };
                pos = next;
                if t >= 1. {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(16)).await;
            }
        }
        Some(())
    }
    .await;

    // A failed ledge lookup, lost exposure or approaching cursor ends horizontal
    // motion immediately. Settle vertically even when patrol itself was cancelled.
    if jumping || seat.is_some() || origin.y < floor.y {
        settle(w, s, trip, floor).await;
    }
    result
}

async fn settle(w: &WebviewWindow, s: &Arc<PetState>, trip: Trip, floor: Floor) -> Option<()> {
    let start = w.outer_position().ok()?.y;
    let generation = s.roam_epoch.load(SeqCst);
    for step in 1..=16 {
        let (win, state) = (w.clone(), s.clone());
        let (tx, rx) = tokio::sync::oneshot::channel();
        w.run_on_main_thread(move || {
            if state.perch_epoch.load(SeqCst) != trip.epoch
                || state.roam_epoch.load(SeqCst) != generation
                || state.leased.load(SeqCst) || state.is_dragging.load(Relaxed)
                || state.is_chat_bar_open.load(Relaxed)
                || state.logical_size.load(Relaxed) != trip.size
                || state.peek.lock().is_ok_and(|p| p.origin().is_some())
                || get_monitor_work_area_phys(&win) != Some(trip.area)
            {
                return;
            }
            let Ok(pos) = win.outer_position() else {
                return;
            };
            let Ok(mode) = state.dock_mode.lock().map(|m| *m) else {
                return;
            };
            if mode != DockMode::Free {
                return;
            }
            if needs_landing(mode, pos.y, floor.y) {
                let y =
                    start + ((floor.y - start) as f64 * (step as f64 / 16.).powi(2)).round() as i32;
                if win.set_position(PhysicalPosition::new(pos.x, y)).is_err() {
                    return;
                }
                state.force_sync_cursor_ignore.store(true, Relaxed);
                if y < floor.y {
                    let _ = tx.send(false);
                    return;
                }
            }
            super::encounter::meet(&win, &state);
            let _ = tx.send(true);
        })
        .ok()?;
        if rx.await.ok()? {
            crate::core::state::persist_landing(w, s).await;
            break;
        }
        tokio::time::sleep(Duration::from_millis(16)).await;
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn patrol_speed_distance_and_negative_monitor() {
        for scale in [1., 1.25, 1.5, 2.] {
            let f = Floor::new((-2400, -800, 2400, 1600), 400, 650, scale).unwrap();
            assert_eq!(f.y, 150);
            for random in [0, 1, 220, 2345, u32::MAX] {
                let (x, to, d) = f.path(-1400, random);
                let distance = (x - to).abs() as f64 / scale;
                assert!((139.5..=360.5).contains(&distance));
                assert!((49.99..=70.01).contains(&(distance / d.as_secs_f64())));
            }
        }
    }
    #[test]
    fn narrow_areas_clamp_and_reverse() {
        let f = Floor::new((100, 50, 400, 500), 300, 400, 1.).unwrap();
        assert_eq!(f.path(-1, 0).1, 188);
        assert_eq!(f.path(999, 1).1, 112);
        assert!(Floor::new((0, 0, 200, 300), 301, 300, 1.).is_none());
    }
    #[test]
    fn only_current_autonomous_seat_may_expire() {
        let now = Instant::now();
        let seat = Some((7, now + Duration::from_secs(60)));
        assert!(!can_release(seat, 7, now));
        let later = now + Duration::from_secs(60);
        assert!(can_release(seat, 7, later));
        assert!(!can_release(seat, 8, later));
        assert!(!can_release(None, 7, later));
    }
    #[test]
    fn cursor_padding_scales_without_sideways_motion() {
        let area = (-200, 10, 100, 200);
        assert!(near((-254, 10), area, 1.5));
        assert!(!near((-255, 10), area, 1.5));
    }
}
