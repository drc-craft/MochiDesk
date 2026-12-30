use crate::core::config::{save_reminders, ReminderItem};
use crate::perception::sensors::now_unix_secs;
use crate::PetState;
use chrono::{Datelike, Local, NaiveTime, TimeZone};
use serde::Serialize;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use uuid::Uuid;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ReminderFiredPayload {
    pub id: String,
    pub text: String,
}

/// 将阿拉伯数字或常用中文数字（如 “十”、“三十”、“两”、“十五”）解析为 u64。
fn parse_cn_or_ascii_u64(raw: &str) -> Option<u64> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    if s.chars().all(|c| c.is_ascii_digit()) {
        return s.parse::<u64>().ok();
    }

    let digit = |c: char| -> Option<u64> {
        match c {
            '零' | '〇' => Some(0),
            '一' => Some(1),
            '二' | '两' => Some(2),
            '三' => Some(3),
            '四' => Some(4),
            '五' => Some(5),
            '六' => Some(6),
            '七' => Some(7),
            '八' => Some(8),
            '九' => Some(9),
            _ => None,
        }
    };

    if s == "十" {
        return Some(10);
    }
    if let Some((tens_s, ones_s)) = s.split_once('十') {
        let tens = if tens_s.is_empty() {
            1
        } else {
            let mut chars = tens_s.chars();
            let d = digit(chars.next()?)?;
            if chars.next().is_some() {
                return None;
            }
            d
        };
        let ones = if ones_s.is_empty() {
            0
        } else {
            let mut chars = ones_s.chars();
            let d = digit(chars.next()?)?;
            if chars.next().is_some() {
                return None;
            }
            d
        };
        return Some(tens * 10 + ones);
    }

    // 单字中文数字
    let mut chars = s.chars();
    let d = digit(chars.next()?)?;
    if chars.next().is_none() {
        return Some(d);
    }
    None
}

fn is_number_char(c: char) -> bool {
    c.is_ascii_digit()
        || matches!(c, '零' | '〇' | '一' | '二' | '两' | '三' | '四' | '五' | '六' | '七' | '八' | '九' | '十')
}

/// 从 marker 前提取阿拉伯数字或中文数字，返回 (数值, marker 后文本)。
fn extract_number_before<'a>(s: &'a str, marker: &str) -> Option<(u64, &'a str)> {
    let pos = s.find(marker)?;
    let prefix = s[..pos].trim_end();
    let token: String = prefix
        .chars()
        .rev()
        .take_while(|c| is_number_char(*c))
        .collect::<String>()
        .chars()
        .rev()
        .collect();
    if token.is_empty() {
        return None;
    }
    let value = parse_cn_or_ascii_u64(&token)?;
    let after = &s[pos + marker.len()..];
    Some((value, after))
}

/// 解析自然语言闹钟：支持秒/秒钟/s/半分钟/分钟/分/小时/半小时 与 HH:MM（含中文数字）。
pub fn parse_natural_reminder(input: &str) -> Option<(u64, String)> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return None;
    }

    let has_intent = trimmed.contains("提醒")
        || trimmed.contains("闹钟")
        || trimmed.contains("叫我")
        || trimmed.contains("秒后")
        || trimmed.contains("秒钟后")
        || trimmed.contains("s后")
        || trimmed.contains("S后")
        || trimmed.contains("分钟后")
        || trimmed.contains("分后")
        || trimmed.contains("小时后")
        || trimmed.contains("半小时后")
        || trimmed.contains("半分钟后");
    if !has_intent {
        return None;
    }

    let now_sec = now_unix_secs();

    // 1. “半分钟后”
    if let Some(idx) = trimmed.find("半分钟后") {
        let rest = clean_reminder_body(&trimmed[idx + "半分钟后".len()..]);
        return Some((now_sec + 30, rest));
    }

    // 2. “X秒钟后” / “X秒后” / “Xs后”
    for unit in ["秒钟后", "秒后", "s后", "S后"] {
        if let Some((secs, rest)) = extract_number_before(trimmed, unit) {
            if secs > 0 {
                return Some((now_sec + secs, clean_reminder_body(rest)));
            }
        }
    }

    // 3. “半小时后”
    if let Some(idx) = trimmed.find("半小时后") {
        let rest = clean_reminder_body(&trimmed[idx + "半小时后".len()..]);
        return Some((now_sec + 1800, rest));
    }

    // 4. “X小时后” / “X小时Y分后”
    if let Some((hours, after_h)) = extract_number_before(trimmed, "小时") {
        let mut total_secs = hours * 3600;
        let mut rest_raw = after_h;
        if let Some((mins, after_m)) = extract_number_before(after_h, "分钟") {
            total_secs += mins * 60;
            rest_raw = after_m;
        } else if let Some((mins, after_m)) = extract_number_before(after_h, "分") {
            total_secs += mins * 60;
            rest_raw = after_m;
        }
        if total_secs > 0 && rest_raw.contains('后') {
            let after_after = rest_raw.split_once('后').map(|(_, r)| r).unwrap_or(rest_raw);
            return Some((now_sec + total_secs, clean_reminder_body(after_after)));
        }
    }

    // 5. “X分钟后” / “X分后”
    for unit in ["分钟后", "分后"] {
        if let Some((mins, rest)) = extract_number_before(trimmed, unit) {
            if mins > 0 {
                return Some((now_sec + mins * 60, clean_reminder_body(rest)));
            }
        }
    }

    // 6. “HH:MM” / “HH：MM” / “HH点MM”
    if let Some((hour, min, rest)) = extract_clock_time(trimmed) {
        if hour < 24 && min < 60 {
            let now_local = Local::now();
            let naive_time = NaiveTime::from_hms_opt(hour, min, 0)?;
            let mut target_dt = Local
                .with_ymd_and_hms(
                    now_local.year(),
                    now_local.month(),
                    now_local.day(),
                    hour,
                    min,
                    0,
                )
                .single()?;
            if target_dt.timestamp() as u64 <= now_sec {
                let next_date = now_local.date_naive().succ_opt()?;
                let next_naive = next_date.and_time(naive_time);
                target_dt = Local.from_local_datetime(&next_naive).single()?;
            }
            return Some((target_dt.timestamp().max(0) as u64, clean_reminder_body(rest)));
        }
    }

    None
}

/// 解析 AI 标签 [reminder:+20m|喝水] / [reminder:+15s|检查] / [reminder:16:30|开会]。
pub fn parse_ai_reminder_tag(spec: &str) -> Option<(u64, String)> {
    let (time_part, msg_part) = spec.split_once('|')?;
    let time_part = time_part.trim();
    let msg = msg_part.trim();
    if msg.is_empty() {
        return None;
    }

    let now_sec = now_unix_secs();
    if let Some(rel) = time_part.strip_prefix('+') {
        if let Some(s) = rel.strip_suffix('s').and_then(|v| v.parse::<u64>().ok()) {
            return Some((now_sec + s, msg.to_string()));
        }
        if let Some(m) = rel.strip_suffix('m').and_then(|v| v.parse::<u64>().ok()) {
            return Some((now_sec + m * 60, msg.to_string()));
        }
        if let Some(h) = rel.strip_suffix('h').and_then(|v| v.parse::<u64>().ok()) {
            return Some((now_sec + h * 3600, msg.to_string()));
        }
        return None;
    }
    if let Some((h, m, _)) = extract_clock_time(time_part) {
        let fake = format!("{h:02}:{m:02}提醒{msg}");
        return parse_natural_reminder(&fake);
    }
    None
}

fn extract_clock_time(s: &str) -> Option<(u32, u32, &str)> {
    let chars: Vec<(usize, char)> = s.char_indices().collect();
    for i in 0..chars.len() {
        let ch = chars[i].1;
        if ch == ':' || ch == '：' || ch == '点' {
            let sep_byte = chars[i].0;
            let sep_end = sep_byte + ch.len_utf8();
            let h_str: String = s[..sep_byte]
                .chars()
                .rev()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
                .chars()
                .rev()
                .collect();
            let m_part = &s[sep_end..];
            let m_digits: String = m_part.chars().take_while(|c| c.is_ascii_digit()).collect();
            if h_str.is_empty() {
                continue;
            }
            let hour = h_str.parse::<u32>().ok()?;
            let min = if m_digits.is_empty() && ch == '点' {
                0
            } else {
                m_digits.parse::<u32>().ok()?
            };
            let rest_start = sep_end + m_digits.len();
            let rest = s[rest_start..].trim_start_matches('分');
            if hour < 24 && min < 60 {
                return Some((hour, min, rest));
            }
        }
    }
    None
}

fn clean_reminder_body(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    for prefix in ["提醒我", "提醒一下", "提醒", "叫我", "帮我记一下", "定个闹钟"] {
        if let Some(rest) = s.strip_prefix(prefix) {
            s = rest.trim().to_string();
        }
    }
    if s.is_empty() {
        "时间到啦，记得休息一下！".to_string()
    } else {
        s
    }
}

pub fn add_reminder(state: &PetState, trigger_at_unix: u64, text: String) -> ReminderItem {
    let item = ReminderItem {
        id: Uuid::new_v4().to_string(),
        text,
        trigger_at_unix,
        created_at_unix: now_unix_secs(),
    };
    if let Ok(mut list) = state.reminders.lock() {
        list.push(item.clone());
        list.sort_by_key(|r| r.trigger_at_unix);
        save_reminders(&list);
    }
    item
}

/// 每 1000ms 检查一次闹钟到期状态，降低后台空转开销。
pub fn start_reminder_scheduler(app: AppHandle, window: WebviewWindow, state: Arc<PetState>) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(1000)).await;
            // 暂停期间保留整个队列，重新启用时补发到期提醒。
            if !state.alarm_report_enabled.load(std::sync::atomic::Ordering::Relaxed) {
                continue;
            }
            let now_sec = now_unix_secs();

            let due: Vec<ReminderItem> = {
                let Ok(mut list) = state.reminders.lock() else {
                    continue;
                };
                let (fired, pending): (Vec<_>, Vec<_>) =
                    list.drain(..).partition(|r| r.trigger_at_unix <= now_sec);
                *list = pending;
                if !fired.is_empty() {
                    save_reminders(&list);
                }
                fired
            };

            for item in due {
                let _ = window.emit(
                    "reminder-fired",
                    ReminderFiredPayload {
                        id: item.id,
                        text: item.text.clone(),
                    },
                );
                if let Some(hub) = app.get_webview_window("hub") {
                    let _ = hub.emit("reminders-updated", ());
                }
            }
        }
    });
}
