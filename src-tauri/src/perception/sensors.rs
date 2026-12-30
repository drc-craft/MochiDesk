//! 硬件状态监控、番茄钟计时与时间工具模块。
//! 前台窗口分类、IDE 专注与全屏独占监控已抽离至 `crate::desktop::window_monitor`。

use crate::{refresh_tray_status, PetState};
use serde::Serialize;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use sysinfo::System;
use tauri::{Emitter, WebviewWindow};

pub use crate::desktop::window_monitor::{
    classify_foreground_window, start_fullscreen_monitor, start_window_and_idle_monitor,
};

// 硬件监控采样周期（3 秒）
const HARDWARE_POLL_SECS: u64 = 3;
// 硬件滞回阈值：触发与恢复分离，防止临界值反复横跳
const CPU_HIGH_THRESHOLD: f32 = 85.0;
const CPU_RECOVER_THRESHOLD: f32 = 70.0;
const RAM_HIGH_THRESHOLD: f32 = 88.0;
const RAM_RECOVER_THRESHOLD: f32 = 82.0;
// 同类硬件告警冷却锁（10 分钟）
const HARDWARE_ALERT_COOLDOWN_SECS: u64 = 600;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HardwareStatsPayload {
    pub cpu: u32,
    pub ram: u32,
    pub overloaded: bool,
    pub reason: Option<String>,
    pub alert_triggered: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PomodoroTickPayload {
    pub paused: bool,
    pub active: bool,
    pub remaining_secs: u64,
}

pub fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn now_unix_secs() -> u64 {
    now_unix_ms() / 1000
}

/// 记录一次用户活跃行为；若原本处于犯困或休憩/熟睡分层则立即唤醒回 active。
pub fn mark_user_active(window: &WebviewWindow, state: &PetState) {
    state.last_activity_ms.store(now_unix_ms(), Ordering::Relaxed);
    if state.is_sleepy.swap(false, Ordering::Relaxed) {
        let _ = window.emit("idle-sleep-state", false);
    }
    let _ = window.emit("idle-tier-changed", "active");
}

/// 启动每 3 秒一次的系统硬件状态监控（带滞回与 10 分钟告警冷却锁）。
pub fn start_hardware_monitor(window: WebviewWindow, state: Arc<PetState>) {
    tauri::async_runtime::spawn(async move {
        let mut sys = System::new();
        sys.refresh_cpu_usage();
        sys.refresh_memory();

        let mut high_cpu_streak: u8 = 0;
        let mut overloaded = false;
        let mut last_reason: Option<String> = None;
        let mut last_cpu_alert_sec: u64 = 0;
        let mut last_ram_alert_sec: u64 = 0;

        loop {
            tokio::time::sleep(Duration::from_secs(HARDWARE_POLL_SECS)).await;

            sys.refresh_cpu_usage();
            sys.refresh_memory();

            let cpu_f = sys.global_cpu_usage().clamp(0.0, 100.0);
            let total_mem = sys.total_memory().max(1);
            let used_mem = sys.used_memory().min(total_mem);
            let ram_f = (used_mem as f64 / total_mem as f64 * 100.0) as f32;

            let cpu_u32 = cpu_f.round() as u32;
            let ram_u32 = ram_f.round() as u32;
            state.latest_cpu.store(cpu_u32, Ordering::Relaxed);
            state.latest_ram.store(ram_u32, Ordering::Relaxed);

            refresh_tray_status(&state);

            if cpu_f > CPU_HIGH_THRESHOLD {
                high_cpu_streak = high_cpu_streak.saturating_add(1);
            } else {
                high_cpu_streak = 0;
            }

            let now_sec = now_unix_secs();
            let mut alert_triggered = false;

            if !overloaded {
                if high_cpu_streak >= 2 {
                    overloaded = true;
                    last_reason = Some("cpu".to_string());
                    if now_sec.saturating_sub(last_cpu_alert_sec) >= HARDWARE_ALERT_COOLDOWN_SECS {
                        last_cpu_alert_sec = now_sec;
                        alert_triggered = true;
                    }
                } else if ram_f >= RAM_HIGH_THRESHOLD {
                    overloaded = true;
                    last_reason = Some("ram".to_string());
                    if now_sec.saturating_sub(last_ram_alert_sec) >= HARDWARE_ALERT_COOLDOWN_SECS {
                        last_ram_alert_sec = now_sec;
                        alert_triggered = true;
                    }
                }
            } else if cpu_f < CPU_RECOVER_THRESHOLD && ram_f < RAM_RECOVER_THRESHOLD {
                overloaded = false;
                last_reason = None;
            } else if high_cpu_streak >= 2 && last_reason.as_deref() != Some("cpu") {
                last_reason = Some("cpu".to_string());
                if now_sec.saturating_sub(last_cpu_alert_sec) >= HARDWARE_ALERT_COOLDOWN_SECS {
                    last_cpu_alert_sec = now_sec;
                    alert_triggered = true;
                }
            } else if ram_f >= RAM_HIGH_THRESHOLD && last_reason.as_deref() != Some("ram") {
                last_reason = Some("ram".to_string());
                if now_sec.saturating_sub(last_ram_alert_sec) >= HARDWARE_ALERT_COOLDOWN_SECS {
                    last_ram_alert_sec = now_sec;
                    alert_triggered = true;
                }
            }

            let _ = window.emit(
                "hardware-stats",
                HardwareStatsPayload {
                    cpu: cpu_u32,
                    ram: ram_u32,
                    overloaded,
                    reason: last_reason.clone(),
                    alert_triggered,
                },
            );
        }
    });
}

use crate::core::state::{Pomodoro, POMODORO_DURATION_SECS};

fn change_timer(timer: Pomodoro, action: &str, now: u64) -> Pomodoro {
    match (action, timer) {
        ("reset", _) => Pomodoro::Idle,
        ("pause", Pomodoro::Running(end)) if end > now => Pomodoro::Paused(end - now),
        ("pause", Pomodoro::Paused(left)) => Pomodoro::Running(now + left),
        ("pause", _) => timer,
        (_, Pomodoro::Idle) => Pomodoro::Running(now + POMODORO_DURATION_SECS),
        _ => Pomodoro::Idle,
    }
}

fn tick(window: &WebviewWindow, timer: Pomodoro, now: u64) {
    let _ = window.emit("pomodoro-tick", PomodoroTickPayload {
        active: timer != Pomodoro::Idle,
        paused: matches!(timer, Pomodoro::Paused(_)),
        remaining_secs: match timer {
            Pomodoro::Idle => 0,
            Pomodoro::Paused(left) => left,
            Pomodoro::Running(end) => end.saturating_sub(now),
        },
    });
}

pub fn control_timer(window: &WebviewWindow, state: &PetState, action: &str) -> bool {
    let mut timer = state.pomodoro.lock().unwrap();
    let now = now_unix_secs();
    let before = *timer;
    *timer = change_timer(before, action, now);
    tick(window, *timer, now);
    let active = *timer != Pomodoro::Idle;
    drop(timer);
    if active && before == Pomodoro::Idle {
        let _ = window.emit("pomodoro-started", ());
    }
    refresh_tray_status(state);
    active
}

pub fn start_pomodoro_ticker(window: WebviewWindow, state: Arc<PetState>) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(1)).await;
            let mut timer = state.pomodoro.lock().unwrap();
            let Pomodoro::Running(end) = *timer else { continue; };
            let now = now_unix_secs();
            if now >= end {
                *timer = Pomodoro::Idle;
                state.today_pomodoro_count.fetch_add(1, Ordering::Relaxed);
                let _ = window.emit("pomodoro-finished", ());
                refresh_tray_status(&state);
            }
            tick(&window, *timer, now);
        }
    });
}

#[test]
fn paused_time_does_not_count_down() {
    let paused = change_timer(Pomodoro::Running(130), "pause", 100);
    assert_eq!(paused, Pomodoro::Paused(30));
    assert_eq!(change_timer(paused, "pause", 500), Pomodoro::Running(530));
    assert_eq!(change_timer(paused, "reset", 500), Pomodoro::Idle);
}
