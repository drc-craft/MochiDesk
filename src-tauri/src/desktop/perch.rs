use super::window_ops::apply_dock_mode;
use crate::core::{
    config::DockMode,
    state::{top_safe_area_for, PetState},
};
use std::{
    mem::{size_of, zeroed},
    sync::{atomic::Ordering, Arc},
    time::Duration,
};
use tauri::{PhysicalPosition, WebviewWindow};
use windows_sys::Win32::{
    Foundation::{HWND, RECT},
    Graphics::{
        Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS},
        Gdi::*,
    },
    UI::WindowsAndMessaging::*,
};

#[derive(Clone, Copy)]
pub(super) struct Target {
    handle: isize,
    pid: u32,
    offset: i32,
}

// Occluders include maximized windows, taskbars and tool windows even though
// none of them can be a ledge. All coordinates below are physical pixels.
fn visible_frame(hwnd: HWND) -> Option<(RECT, u32)> {
    unsafe {
        let mut pid = 0;
        if IsWindowVisible(hwnd) == 0
            || IsIconic(hwnd) != 0
            || GetWindowThreadProcessId(hwnd, &mut pid) == 0
            || pid == std::process::id()
            || hwnd == GetShellWindow()
            || hwnd == GetDesktopWindow()
        {
            return None;
        }
        let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        if ex & WS_EX_LAYERED != 0 {
            let mut alpha = 255;
            let mut flags = 0;
            if ex & WS_EX_TRANSPARENT != 0
                || (GetLayeredWindowAttributes(hwnd, std::ptr::null_mut(), &mut alpha, &mut flags)
                    != 0
                    && flags & LWA_ALPHA != 0
                    && alpha == 0)
            {
                return None;
            }
        }
        let mut cloaked = 0u32;
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED as u32,
            (&mut cloaked as *mut u32).cast(),
            4,
        );
        if cloaked != 0 {
            return None;
        }
        let mut r: RECT = zeroed();
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS as u32,
            (&mut r as *mut RECT).cast(),
            size_of::<RECT>() as u32,
        ) < 0
            && GetWindowRect(hwnd, &mut r) == 0
        {
            return None;
        }
        (r.right > r.left && r.bottom > r.top).then_some((r, pid))
    }
}

fn top_in_monitor(r: RECT, m: RECT, scale: f64) -> bool {
    r.top >= m.top + (24. * scale) as i32 && r.top < m.bottom - (32. * scale) as i32
}

fn eligible(hwnd: HWND, r: RECT, scale: f64) -> bool {
    unsafe {
        if IsZoomed(hwnd) != 0
            || GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) != 0
        {
            return false;
        }
        let mut class = [0u16; 64];
        let len = GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32);
        if [
            "WorkerW",
            "Progman",
            "Shell_TrayWnd",
            "Shell_SecondaryTrayWnd",
        ]
        .iter()
        .any(|name| {
            class[..len as usize]
                .iter()
                .copied()
                .eq(name.encode_utf16())
        }) {
            return false;
        }
        let mut info: MONITORINFO = zeroed();
        info.cbSize = size_of::<MONITORINFO>() as u32;
        // The top margin also excludes borderless fullscreen windows.
        GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONULL), &mut info) != 0
            && top_in_monitor(r, info.rcMonitor, scale)
    }
}

fn bounds(hwnd: HWND, scale: f64) -> Option<(RECT, u32)> {
    visible_frame(hwnd).filter(|(r, _)| eligible(hwnd, *r, scale))
}

pub(super) struct Band {
    min: f64,
    max: f64,
    falling: bool,
}
impl Band {
    pub(super) fn release(top: f64, height: f64) -> Self {
        Self {
            min: top + height * 0.58,
            max: top + height * 1.06,
            falling: false,
        }
    }
    pub(super) fn fall(top: f64, next_top: f64, height: f64) -> Self {
        Self {
            min: top + height * 0.79,
            max: next_top + height * 0.92,
            falling: true,
        }
    }
}

fn seat_x(r: RECT, x: i32, scale: f64) -> i32 {
    let margin = if r.right - r.left >= (220. * scale) as i32 {
        (110. * scale) as i32
    } else {
        16
    };
    x.clamp(r.left + 16, r.right - margin)
}

struct Probe {
    x: i32,
    scale: f64,
    band: Band,
    above: Vec<RECT>,
    found: Option<(i32, Target)>,
}

impl Probe {
    fn landing_x(&self, r: RECT) -> Option<i32> {
        if self.x < r.left + 16
            || self.x > r.right - 16
            || !(self.band.min..=self.band.max).contains(&(r.top as f64))
            || self.found.is_some_and(|(top, _)| top <= r.top)
        {
            return None;
        }
        let y = r.top + 4;
        let covered = |x| {
            self.above
                .iter()
                .any(|a| a.left <= x && x < a.right && a.top <= y && y < a.bottom)
        };
        if covered(self.x) {
            return None;
        }
        let adjusted = seat_x(r, self.x, self.scale);
        Some(if covered(adjusted) { self.x } else { adjusted })
    }
}

unsafe extern "system" fn visit(hwnd: HWND, data: isize) -> i32 {
    let p = unsafe { &mut *(data as *mut Probe) };
    if let Some((r, pid)) = visible_frame(hwnd) {
        if let Some(x) = p.landing_x(r).filter(|_| eligible(hwnd, r, p.scale)) {
            p.found = Some((
                r.top,
                Target {
                    handle: hwnd as isize,
                    pid,
                    offset: x - r.left,
                },
            ));
            // Release prefers Z order. A fall must find the first ledge crossed.
            if !p.band.falling {
                return 0;
            }
        }
        p.above.push(r);
    }
    1
}

pub(super) fn seat_y(top: i32, size: u32, scale: f64) -> i32 {
    // The seated silhouette meets the ledge at about 202/256 of the canvas.
    top - ((top_safe_area_for(size) as f64 + size as f64 * 0.79) * scale).round() as i32
}

pub(super) fn attach(
    window: &WebviewWindow,
    state: &Arc<PetState>,
    x: i32,
    band: Band,
    scale: f64,
    epoch: u64,
) -> bool {
    let mut probe = Probe {
        x,
        band,
        scale,
        above: Vec::new(),
        found: None,
    };
    unsafe {
        EnumWindows(Some(visit), (&mut probe as *mut Probe) as isize);
    }
    let Some((_, target)) = probe.found else {
        return false;
    };
    follow(window, state, target, scale, epoch)
}

pub(super) fn follow(
    window: &WebviewWindow,
    state: &Arc<PetState>,
    target: Target,
    scale: f64,
    epoch: u64,
) -> bool {
    let Ok(main) = window.hwnd() else {
        return false;
    };
    let main = main.0 as isize;
    let valid = move || unsafe { IsWindow(main as HWND) != 0 };
    if !valid()
        || state.leased.load(Ordering::Acquire)
        || state.is_dragging.load(Ordering::Relaxed)
        || state.perch_epoch.load(Ordering::SeqCst) != epoch
    {
        return false;
    }
    apply_dock_mode(window, state, DockMode::WindowTop, false);
    // A new drag during config persistence must never lend its epoch to this follower.
    let epoch = epoch.wrapping_add(1);
    let (win, shared) = (window.clone(), state.clone());
    tauri::async_runtime::spawn(async move {
        let animating = |s: &PetState| {
            let token = s.chat_animating.load(Ordering::SeqCst);
            token != 0 && token == s.chat_motion.load(Ordering::SeqCst)
        };
        let mut still = 0u8;
        let mut last = None;
        let mut dpi = scale;
        let mut check_dpi = false;
        let mut chat_was_open = false;
        while shared.perch_epoch.load(Ordering::SeqCst) == epoch && valid() {
            // A move across monitors can change the WebView scale after set_position.
            if check_dpi {
                dpi = win.scale_factor().unwrap_or(dpi);
                check_dpi = false;
            }
            let point = bounds(target.handle as HWND, dpi)
                .filter(|(r, pid)| *pid == target.pid && r.right - r.left >= 32)
                .map(|(r, _)| ((r.left + target.offset).min(r.right - 16), r.top));
            let size = shared.logical_size.load(Ordering::Relaxed);
            let paused = shared.leased.load(Ordering::Acquire)
                || animating(&shared)
                || (!shared.is_chat_bar_open.load(Ordering::Relaxed)
                    && shared.pre_chat_window_y.lock().is_ok_and(|y| y.is_some()))
                || shared.peek.lock().is_ok_and(|p| p.origin().is_some());
            let chat_open = shared.is_chat_bar_open.load(Ordering::Relaxed);
            if chat_was_open && !chat_open {
                last = None;
            }
            chat_was_open = chat_open;
            still = if last == Some((point, size, dpi)) {
                still.saturating_add(1)
            } else {
                0
            };
            if !paused && (point.is_none() || still == 0) {
                check_dpi = true;
                let (w, s) = (win.clone(), shared.clone());
                if win
                    .run_on_main_thread(move || {
                        if !valid()
                            || s.leased.load(Ordering::Acquire)
                            || (point.is_some() && animating(&s))
                            || s.perch_epoch.load(Ordering::SeqCst) != epoch
                            || s.is_dragging.load(Ordering::Relaxed)
                        {
                            return;
                        }
                        if let Some((center, top)) = point {
                            let dpi = w.scale_factor().unwrap_or(dpi);
                            let left = center - (size as f64 * dpi / 2.).round() as i32;
                            if size != s.logical_size.load(Ordering::Relaxed) {
                                return;
                            }
                            let mut y = seat_y(top, size, dpi);
                            if s.is_chat_bar_open.load(Ordering::Relaxed) {
                                if let Ok(mut saved) = s.pre_chat_window_y.lock() {
                                    *saved = Some(y);
                                }
                                if let (Some((_, t, _, h)), Ok(inner)) = (
                                    super::window_ops::get_monitor_work_area_phys(&w),
                                    w.inner_size(),
                                ) {
                                    y = y.clamp(t, (t + h - inner.height as i32).max(t));
                                }
                            }
                            let _ = w.set_position(PhysicalPosition::new(left, y));
                            s.force_sync_cursor_ignore.store(true, Ordering::Relaxed);
                        } else {
                            apply_dock_mode(&w, &s, DockMode::Free, true);
                        }
                    })
                    // A lease may have blocked a queued fall. Only a committed
                    // dock change (epoch bump) should end tracking on target loss.
                    .is_err()
                {
                    break;
                }
            }
            last = (!paused).then_some((point, size, dpi));
            tokio::time::sleep(Duration::from_millis(if still >= 6 || paused {
                80
            } else {
                16
            }))
            .await;
        }
    });
    true
}

// Reuse the same Z-order and occlusion checks for autonomous landings.
pub(super) fn ledge(x: i32, min: i32, max: i32, scale: f64) -> Option<Target> {
    let mut probe = Probe {
        x,
        scale,
        above: vec![],
        found: None,
        band: Band {
            min: min as f64,
            max: max as f64,
            falling: false,
        },
    };
    unsafe {
        EnumWindows(Some(visit), (&mut probe as *mut Probe) as isize);
    }
    probe.found.map(|(_, target)| target)
}

impl Target {
    pub(super) fn exposed(self, size: u32, scale: f64) -> bool {
        let Some((x, _)) = self.position(size, scale) else {
            return false;
        };
        let Some((r, _)) = bounds(self.handle as HWND, scale) else {
            return false;
        };
        let center = x + (size as f64 * scale / 2.).round() as i32;
        ledge(center, r.top, r.top, scale)
            .is_some_and(|t| t.handle == self.handle && t.pid == self.pid)
    }

    pub(super) fn position(self, size: u32, scale: f64) -> Option<(i32, i32)> {
        let (r, pid) = bounds(self.handle as HWND, scale)?;
        if pid != self.pid || r.right - r.left < 32 {
            return None;
        }
        let center = (r.left + self.offset).min(r.right - 16);
        Some((
            center - (size as f64 * scale / 2.).round() as i32,
            seat_y(r.top, size, scale),
        ))
    }
}

#[test]
fn seat_tracks_physical_top_at_fractional_dpi() {
    for (size, dpi) in [(160, 1.), (240, 1.25), (320, 1.5)] {
        let top = -320;
        let y = seat_y(top, size, dpi);
        let foot = y + ((top_safe_area_for(size) + size) as f64 * dpi).round() as i32;
        assert!(((foot - top) as f64 - size as f64 * dpi * 0.21).abs() <= 1.);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(top: i32) -> RECT {
        RECT {
            left: 0,
            right: 1000,
            top,
            bottom: 900,
        }
    }
    fn probe() -> Probe {
        Probe {
            x: 500,
            scale: 1.5,
            band: Band::release(100., 400.),
            above: vec![],
            found: None,
        }
    }

    #[test]
    fn lower_body_includes_both_endpoints_and_keeps_side_insets() {
        let mut p = probe();
        for top in [332, 416, 468, 524] {
            assert_eq!(p.landing_x(rect(top)), Some(500));
        }
        for top in [331, 525] {
            assert_eq!(p.landing_x(rect(top)), None);
        }
        for x in [15, 985] {
            p.x = x;
            assert_eq!(p.landing_x(rect(416)), None);
        }
        p.x = 16;
        assert_eq!(p.landing_x(rect(416)), Some(16));
        p.x = 984;
        assert_eq!(p.landing_x(rect(416)), Some(835));
    }

    #[test]
    fn upper_window_blocks_lower_ledge_even_if_not_a_candidate() {
        let mut p = probe();
        p.above.push(rect(0));
        assert_eq!(p.landing_x(rect(416)), None);
        p.above[0].bottom = 420;
        assert_eq!(p.landing_x(rect(416)), Some(500));
        p.above[0] = RECT {
            right: 900,
            ..rect(0)
        };
        p.x = 980;
        assert_eq!(p.landing_x(rect(416)), Some(980));
    }

    #[test]
    fn partial_offscreen_browser_only_needs_vertical_clearance() {
        let m = rect(0);
        let browser = RECT {
            left: -75,
            right: 1050,
            top: 416,
            bottom: 960,
        };
        assert!(top_in_monitor(browser, m, 1.5));
        assert_eq!(probe().landing_x(browser), Some(500));
        for (top, ok) in [(35, false), (36, true), (851, true), (852, false)] {
            assert_eq!(top_in_monitor(RECT { top, ..browser }, m, 1.5), ok);
        }
    }

    #[test]
    fn fall_sweeps_fast_frames_and_prefers_first_visible_ledge() {
        let mut p = probe();
        p.band = Band::fall(100., 200., 200.);
        assert_eq!(p.landing_x(rect(385)), None);
        assert_eq!(p.landing_x(rect(384)), Some(500));
        p.found = Some((
            350,
            Target {
                handle: 1,
                pid: 2,
                offset: 500,
            },
        ));
        assert_eq!(p.landing_x(rect(360)), None);
        assert_eq!(p.landing_x(rect(300)), Some(500));
        p.above.push(rect(0));
        assert_eq!(p.landing_x(rect(300)), None);
    }
}
