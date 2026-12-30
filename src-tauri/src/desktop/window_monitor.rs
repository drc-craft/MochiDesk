//! Win32 前台窗口分类、IDE 连续工作专注感知、分层闲置/久坐与全屏独占隐身监控模块。

use crate::perception::sensors::now_unix_ms;
use crate::{sync_privacy_state, PetState};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

// 闲置分层默认兜底阈值（运行时动态读取 PetState）
const IDLE_ACTIVE_WAKE_MS: u64 = 5_000;
// 前台窗口与工作陪伴检测周期（1.5 秒，避免高频空转）
const WINDOW_POLL_MS: u64 = 1500;
const WINDOW_POLL_SECS_F64: f64 = WINDOW_POLL_MS as f64 / 1000.0;
// IDE 连续工作专注感知闲置上限（触发秒数动态读取 PetState）
const IDE_ACTIVE_IDLE_LIMIT_MS: u64 = 25_000;
const IDE_INACTIVE_EXIT_IDLE_MS: u64 = 45_000;
// 暖心工作陪伴提示间隔（25 分钟）
const WORK_COMPANION_CHEER_INTERVAL_SECS: f64 = 25.0 * 60.0;
const WORK_ACTIVE_IDLE_LIMIT_MS: u64 = 15_000;
// 摸鱼抓包触发时长（15 分钟）与冷却锁（20 分钟）
const SLACKING_CATCH_SECS: f64 = 900.0;
const SLACKING_COOLDOWN_SECS: u64 = 1200;
// 久坐护主提醒：连续活跃满 60 分钟（期间无 >= 5 分钟休息），冷却 60 分钟
const SEDENTARY_TRIGGER_SECS: f64 = 3600.0;
const SEDENTARY_RESET_IDLE_SECS: u64 = 300;
const SEDENTARY_COOLDOWN_SECS: u64 = 3600;
// 全屏独占应用检测周期（3 秒）
const FULLSCREEN_POLL_SECS: u64 = 3;

/// 使用极轻量 Win32 GetLastInputInfo + GetTickCount 获取系统全局键鼠空闲毫秒数（零钩子、零隐私风险）。
#[cfg(windows)]
fn get_system_idle_ms() -> u64 {
    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

    unsafe {
        let mut lii = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        if GetLastInputInfo(&mut lii) == 0 {
            return 0;
        }
        let now_tick = GetTickCount();
        now_tick.wrapping_sub(lii.dwTime) as u64
    }
}

#[cfg(not(windows))]
fn get_system_idle_ms() -> u64 {
    0
}

pub fn classify_foreground_window() -> String {
    match super::behavior::foreground() {
        "media" | "game" => "摸鱼娱乐",
        "ide" | "office" | "browser" => "编码/工作",
        _ => "日常桌面",
    }.into()
}

/// 启动每 1.5 秒一次的前台窗口感知、IDE 连续工作专注态与分层闲置/久坐监控。
pub fn start_window_and_idle_monitor(window: WebviewWindow, state: Arc<PetState>) {
    tauri::async_runtime::spawn(async move {
        let mut work_cheer_accum_secs: f64 = 0.0;
        let mut coding_secs_frac: f64 = 0.0;
        let mut slacking_secs_frac: f64 = 0.0;

        let mut slacking_streak_secs: f64 = 0.0;
        let mut last_slack_alert_sec: u64 = 0;
        let mut continuous_active_secs: f64 = 0.0;
        let mut last_sedentary_sec: u64 = 0;

        let mut heartbeat = crate::core::life_runtime::Heartbeat::new(crate::core::config::data_dir());
        let mut sample_behavior = true;
        let mut next_visit = 0;
        let mut was_idle = false;
        let mut ide_streak_ms: u64 = 0;
        let mut last_work_focused = false;
        let mut last_idle_tier: &'static str = "active";

        loop {
            tokio::time::sleep(Duration::from_millis(WINDOW_POLL_MS)).await;

            let now_ms = now_unix_ms();
            let now_sec = now_ms / 1000;

            let sys_idle_ms = get_system_idle_ms();
            if sys_idle_ms < 300_000 {
                heartbeat.active(now_sec);
            }
            sample_behavior = !sample_behavior;
            let app_idle_ms = now_ms.saturating_sub(state.last_activity_ms.load(Ordering::Relaxed));
            let idle_ms = sys_idle_ms.min(app_idle_ms);

            // 动态读取作息阈值（分钟 -> 毫秒）
            let rest_ms =
                state.idle_rest_mins.load(Ordering::Relaxed).clamp(1, 15) as u64 * 60_000;
            let sleep_ms = (state.idle_sleep_mins.load(Ordering::Relaxed).clamp(5, 60) as u64
                * 60_000)
                .max(rest_ms + 60_000);
            let tier: &'static str = if idle_ms >= sleep_ms {
                "deep_sleep"
            } else if idle_ms >= rest_ms {
                "rest"
            } else {
                "active"
            };
            if tier != last_idle_tier {
                last_idle_tier = tier;
                let _ = window.emit("idle-tier-changed", tier);
            }

            let is_deep_sleep = tier == "deep_sleep";
            if is_deep_sleep {
                if !state.is_sleepy.swap(true, Ordering::Relaxed) {
                    let _ = window.emit("idle-sleep-state", true);
                }
            } else if idle_ms < IDLE_ACTIVE_WAKE_MS
                && state.is_sleepy.swap(false, Ordering::Relaxed)
            {
                let _ = window.emit("idle-sleep-state", false);
            }

            // 久坐护主：连续 5 分钟无操作清零，否则累计活跃满 60 分钟提醒一次
            if idle_ms >= SEDENTARY_RESET_IDLE_SECS * 1000 {
                continuous_active_secs = 0.0;
            } else {
                continuous_active_secs += WINDOW_POLL_SECS_F64;
                if continuous_active_secs >= SEDENTARY_TRIGGER_SECS
                    && now_sec.saturating_sub(last_sedentary_sec) >= SEDENTARY_COOLDOWN_SECS
                {
                    continuous_active_secs = 0.0;
                    last_sedentary_sec = now_sec;
                    let _ = window.emit("sedentary-reminder", ());
                }
            }

            let keywords = state.privacy_keywords.lock().map(|v| v.clone()).unwrap_or_default();
            let (category, is_privacy_win) = super::behavior::sample(
                &keywords, state.window_privacy.load(Ordering::Relaxed));
            let prev_privacy_win = state.window_privacy.swap(is_privacy_win, Ordering::Relaxed);
            if prev_privacy_win != is_privacy_win {
                sync_privacy_state(&window, &state);
            }

            // Emit only after privacy evaluation, even if auto-hide on fullscreen is disabled.
            let resumed = was_idle && sys_idle_ms < 5_000;
            was_idle = sys_idle_ms >= 120_000;
            if (sample_behavior || resumed) && state.skin.lock().is_ok_and(|s| s.pack.is_some()) {
                let blocked = is_privacy_win || state.manual_privacy.load(Ordering::Relaxed)
                    || state.playback_paused() || is_foreground_fullscreen(0);
                if !blocked && sys_idle_ms < 5000 && (resumed || now_sec >= next_visit) {
                    next_visit = now_sec + 120;
                    let store = crate::ai_voice::memory::Store::active(&state);
                    if store.visit(now_sec) {
                        let cfg = state.ai_for_skin(&store.id);
                        crate::ai_voice::reflection::schedule(window.app_handle().clone(), store, cfg);
                    }
                }
                let actors = window.state::<crate::core::actors::Actors>();
                for actor in std::iter::once(state.clone()).chain(actors.companions().into_iter().flatten()) {
                    let _ = window.emit_to(actor.label, "behavior-context", (
                        category, sys_idle_ms, heartbeat.previous, blocked, heartbeat.first_seen_unix,
                        super::roam::release_due(&actor),
                    ));
                }
            }

            let is_slacking = matches!(category, "media" | "game");
            let is_work = matches!(category, "office" | "browser" | "ide");
            let is_ide = category == "ide";

            // IDE 连续工作专注感知（受开关与触发秒数控制，离开或闲置 >=45s 退出）
            let ide_enabled = state.ide_focus_enabled.load(Ordering::Relaxed);
            let ide_enter_ms =
                state.ide_focus_delay_secs.load(Ordering::Relaxed).clamp(3, 60) as u64 * 1000;
            if !ide_enabled {
                ide_streak_ms = 0;
                if last_work_focused {
                    last_work_focused = false;
                    state.is_work_focused.store(false, Ordering::Relaxed);
                    let _ = window.emit("work-focus-state", false);
                }
            } else if is_ide && idle_ms < IDE_ACTIVE_IDLE_LIMIT_MS {
                ide_streak_ms = ide_streak_ms.saturating_add(WINDOW_POLL_MS);
                if ide_streak_ms >= ide_enter_ms && !last_work_focused {
                    last_work_focused = true;
                    state.is_work_focused.store(true, Ordering::Relaxed);
                    let _ = window.emit("work-focus-state", true);
                }
            } else if !is_ide || idle_ms >= IDE_INACTIVE_EXIT_IDLE_MS {
                ide_streak_ms = 0;
                if last_work_focused {
                    last_work_focused = false;
                    state.is_work_focused.store(false, Ordering::Relaxed);
                    let _ = window.emit("work-focus-state", false);
                }
            }

            // 工作活跃统计与 25 分钟暖心陪伴气泡
            if is_work && idle_ms < WORK_ACTIVE_IDLE_LIMIT_MS {
                coding_secs_frac += WINDOW_POLL_SECS_F64;
                if coding_secs_frac >= 1.0 {
                    let whole = coding_secs_frac.floor() as u64;
                    coding_secs_frac -= whole as f64;
                    state.today_coding_secs.fetch_add(whole, Ordering::Relaxed);
                }
                work_cheer_accum_secs += WINDOW_POLL_SECS_F64;
                if work_cheer_accum_secs >= WORK_COMPANION_CHEER_INTERVAL_SECS {
                    work_cheer_accum_secs = 0.0;
                    let _ = window.emit("work-companion-cheer", ());
                }
            } else if is_slacking {
                work_cheer_accum_secs = 0.0;
            }

            // 摸鱼抓包
            if is_slacking {
                slacking_streak_secs += WINDOW_POLL_SECS_F64;
                slacking_secs_frac += WINDOW_POLL_SECS_F64;
                if slacking_secs_frac >= 1.0 {
                    let whole = slacking_secs_frac.floor() as u64;
                    slacking_secs_frac -= whole as f64;
                    state.today_slacking_secs.fetch_add(whole, Ordering::Relaxed);
                }
                if slacking_streak_secs >= SLACKING_CATCH_SECS
                    && now_sec.saturating_sub(last_slack_alert_sec) >= SLACKING_COOLDOWN_SECS
                {
                    last_slack_alert_sec = now_sec;
                    slacking_streak_secs = 0.0;
                    let _ = window.emit("slacking-caught", ());
                }
            } else {
                slacking_streak_secs = 0.0;
            }
        }
    });
}

/// 检测当前前台窗口是否完全覆盖所在显示器物理分辨率（排除桌面、任务栏、系统截屏遮罩与桌宠自身）。
#[cfg(windows)]
fn is_foreground_fullscreen(self_hwnd_raw: isize) -> bool {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetForegroundWindow, GetWindowRect, GetWindowLongW, GWL_STYLE,
        IsWindowVisible, IsZoomed, WS_CAPTION,
    };

    unsafe {
        let fg = GetForegroundWindow();
        if fg.is_null() || (fg as isize) == self_hwnd_raw || IsWindowVisible(fg) == 0 {
            return false;
        }

        // A captioned maximized window can span the monitor with an auto-hidden taskbar.
        if (IsZoomed(fg) != 0 && GetWindowLongW(fg, GWL_STYLE) as u32 & WS_CAPTION == WS_CAPTION)
            || super::behavior::is_overlay(fg)
        {
            return false;
        }

        let mut class_buf = [0u16; 128];
        let class_len = GetClassNameW(fg, class_buf.as_mut_ptr(), class_buf.len() as i32);
        if class_len > 0 {
            let class_name = String::from_utf16_lossy(&class_buf[..class_len as usize]);
            if matches!(
                class_name.as_str(),
                "Progman"
                    | "WorkerW"
                    | "Shell_TrayWnd"
                    | "Shell_SecondaryTrayWnd"
                    | "Windows.UI.Core.CoreWindow"
            ) {
                return false;
            }
        }

        let mut win_rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if GetWindowRect(fg, &mut win_rect) == 0 {
            return false;
        }

        let hmon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
        if hmon.is_null() {
            return false;
        }
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            rcMonitor: RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
            rcWork: RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            },
            dwFlags: 0,
        };
        if GetMonitorInfoW(hmon, &mut mi) == 0 {
            return false;
        }

        let m = mi.rcMonitor;
        win_rect.left <= m.left + 2
            && win_rect.top <= m.top + 2
            && win_rect.right >= m.right - 2
            && win_rect.bottom >= m.bottom - 2
    }
}

#[cfg(not(windows))]
fn is_foreground_fullscreen(_self_hwnd_raw: isize) -> bool {
    false
}

/// 启动每 3 秒一次的全屏独占应用自动隐身省电任务（默认关闭，仅在 hide_on_fullscreen 开启时生效）。
pub fn start_fullscreen_monitor(app: AppHandle, window: WebviewWindow, state: Arc<PetState>) {
    tauri::async_runtime::spawn(async move {
        let mut previous_workspaces = Vec::new();
        loop {
            tokio::time::sleep(Duration::from_secs(FULLSCREEN_POLL_SECS)).await;

            // 仅在显示器布局变化时重新夹紧，避免干扰拖拽、停靠。
            if !state.is_dragging.load(Ordering::Relaxed) {
                if let Ok(monitors) = window.available_monitors() {
                    let areas: Vec<_> = monitors.iter().map(|m| {
                        let a = m.work_area();
                        (a.position.x, a.position.y, a.size.width, a.size.height)
                    }).collect();
                    if !areas.is_empty() && previous_workspaces != areas {
                        crate::desktop::window_ops::clamp_window_to_monitor(&window);
                        for actor in app.state::<crate::core::actors::Actors>().companions().into_iter().flatten() {
                            if !actor.is_dragging.load(Ordering::Relaxed) {
                                if let Some(w) = app.get_webview_window(actor.label) {
                                    crate::desktop::window_ops::clamp_window_to_monitor(&w);
                                }
                            }
                        }
                        previous_workspaces = areas;
                    }
                }
            }
            let hidden_by_fs = state.is_fullscreen_hidden.load(Ordering::Relaxed);
            // 若开关关闭：若此前因全屏隐藏则立刻恢复显示
            if !state.hide_on_fullscreen.load(Ordering::Relaxed) {
                if hidden_by_fs {
                    state.is_fullscreen_hidden.store(false, Ordering::Relaxed);
                    crate::core::actors::sync_visibility(&window);
                }
                continue;
            }

            // 若用户按 Alt+H 手动隐藏了桌宠，绝不自动恢复显示
            if state.is_user_hidden.load(Ordering::Relaxed) {
                continue;
            }
            // 自家全屏透明截屏遮罩打开时跳过检测
            if app.get_webview_window("snipper").is_some() {
                continue;
            }

            #[cfg(windows)]
            let self_hwnd = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
            #[cfg(not(windows))]
            let self_hwnd = 0isize;

            let should_hide = is_foreground_fullscreen(self_hwnd);
            if should_hide != hidden_by_fs {
                state.is_fullscreen_hidden.store(should_hide, Ordering::Relaxed);
                crate::core::actors::sync_visibility(&window);
            }
        }
    });
}
