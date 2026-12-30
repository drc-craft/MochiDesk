use crate::perception::sensors::now_unix_ms;
use crate::PetState;
use serde::Serialize;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tauri::{Emitter, WebviewWindow};

const MAX_CLIPBOARD_ITEMS: usize = 15;
const DOUBLE_COPY_WINDOW_MS: u64 = 450;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardEntry {
    pub id: u64,
    pub text: String,
    pub time_ms: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DoubleCopyPayload {
    pub text: String,
}

#[cfg(windows)]
fn get_clipboard_seq() -> u32 {
    use windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber;
    unsafe { GetClipboardSequenceNumber() }
}

#[cfg(not(windows))]
fn get_clipboard_seq() -> u32 {
    0
}

#[cfg(windows)]
fn is_ctrl_down() -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL};
    unsafe { (GetAsyncKeyState(VK_CONTROL as i32) as u16) & 0x8000 != 0 }
}

#[cfg(not(windows))]
fn is_ctrl_down() -> bool {
    false
}

/// 读取当前剪贴板纯文本（严格只读，UTF-16）。
#[cfg(windows)]
pub fn read_clipboard_text() -> Option<String> {
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
    };
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

    const CF_UNICODETEXT: u32 = 13;
    unsafe {
        if IsClipboardFormatAvailable(CF_UNICODETEXT) == 0 {
            return None;
        }
        if OpenClipboard(std::ptr::null_mut()) == 0 {
            return None;
        }
        let result = (|| {
            let handle = GetClipboardData(CF_UNICODETEXT);
            if handle.is_null() {
                return None;
            }
            let ptr = GlobalLock(handle) as *const u16;
            if ptr.is_null() {
                return None;
            }
            let units = std::slice::from_raw_parts(ptr, (GlobalSize(handle) / 2).min(4001));
            let text = units
                .iter()
                .position(|&c| c == 0)
                .map(|len| String::from_utf16_lossy(&units[..len]));
            GlobalUnlock(handle);
            text
        })();
        CloseClipboard();
        result
    }
}

#[cfg(not(windows))]
pub fn read_clipboard_text() -> Option<String> {
    None
}

/// 将文本写回 Windows 剪贴板（用于时光机秒还原与一键复制）。
#[cfg(windows)]
pub fn write_clipboard_text_os(window: &WebviewWindow, text: &str) -> Result<(), String> {
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
    };
    use windows_sys::Win32::System::Memory::{
        GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE,
    };

    const CF_UNICODETEXT: u32 = 13;
    let mut utf16: Vec<u16> = text.encode_utf16().collect();
    utf16.push(0);
    let byte_len = utf16.len() * 2;
    use tauri::Manager;
    use windows_sys::Win32::Foundation::GlobalFree;
    let owner = window
        .get_webview_window("main")
        .and_then(|main| main.hwnd().ok())
        .or_else(|| window.hwnd().ok())
        .filter(|hwnd| !hwnd.0.is_null())
        .ok_or("无法获取剪贴板所有者窗口句柄")?;

    unsafe {
        if OpenClipboard(owner.0) == 0 {
            return Err("无法打开系统剪贴板".to_string());
        }
        let hmem = GlobalAlloc(GMEM_MOVEABLE, byte_len);
        if hmem.is_null() {
            CloseClipboard();
            return Err("分配剪贴板内存失败".to_string());
        }
        let dst = GlobalLock(hmem) as *mut u16;
        if dst.is_null() {
            GlobalFree(hmem);
            CloseClipboard();
            return Err("锁定剪贴板内存失败".to_string());
        }
        std::ptr::copy_nonoverlapping(utf16.as_ptr(), dst, utf16.len());
        GlobalUnlock(hmem);
        if EmptyClipboard() == 0 || SetClipboardData(CF_UNICODETEXT, hmem).is_null() {
            GlobalFree(hmem);
            CloseClipboard();
            return Err("写入剪贴板失败，系统未接收文本".to_string());
        }
        CloseClipboard();
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn write_clipboard_text_os(_window: &WebviewWindow, _text: &str) -> Result<(), String> {
    Ok(())
}

/// 启动每 300ms 检测一次的纯内存剪贴板时光机（遇密码窗自动跳过）+ 零键码双击 Ctrl+C 彩蛋。
pub fn start_clipboard_monitor(window: WebviewWindow, state: Arc<PetState>) {
    tauri::async_runtime::spawn(async move {
        let mut last_seq = None;
        let mut last_change_ms: u64 = 0;
        let mut last_double_fire_ms: u64 = 0;
        let mut next_id: u64 = 1;

        loop {
            tokio::time::sleep(Duration::from_millis(300)).await;
            if !state.capture_enabled.load(Ordering::Relaxed)
                && !state.double_copy_enabled.load(Ordering::Relaxed)
            {
                last_seq = None;
                last_change_ms = 0;
                continue;
            }
            let seq = get_clipboard_seq();
            if !last_seq.replace(seq).is_some_and(|prev| prev != seq) {
                continue;
            }

            // 密码管理器或手动隐私捂眼期间严禁记录剪贴板
            if state.window_privacy.load(Ordering::Relaxed)
                || state.manual_privacy.load(Ordering::Relaxed)
                || state
                    .privacy_keywords
                    .lock()
                    .map_or(true, |keys| crate::desktop::behavior::sample(&keys, true).1)
            {
                continue;
            }

            let now_ms = now_unix_ms();
            let double = state.double_copy_enabled.load(Ordering::Relaxed)
                && is_ctrl_down()
                && now_ms.saturating_sub(last_change_ms) <= DOUBLE_COPY_WINDOW_MS
                && now_ms.saturating_sub(last_double_fire_ms) > 1200;
            last_change_ms = now_ms;
            if !double && !state.capture_enabled.load(Ordering::Relaxed) {
                continue;
            }
            let text_opt = read_clipboard_text()
                .filter(|_| get_clipboard_seq() == seq)
                .map(|s| s.trim().to_string());
            if let Some(text) = text_opt {
                if !text.is_empty() {
                    if let Some(mut hist) = state
                        .clipboard_history
                        .lock()
                        .ok()
                        .filter(|_| state.capture_enabled.load(Ordering::Relaxed))
                    {
                        // 若与最新条目完全一致则只更新时间，否则置顶入栈
                        if hist.front().map(|e| e.text.as_str()) != Some(text.as_str()) {
                            hist.push_front(ClipboardEntry {
                                id: next_id,
                                text: text.clone(),
                                time_ms: now_ms,
                            });
                            next_id += 1;
                            while hist.len() > MAX_CLIPBOARD_ITEMS {
                                hist.pop_back();
                            }
                        }
                    }

                    // 零键码双击 Ctrl+C 检测：450ms 内连续两次剪贴板序号变化且 Ctrl 按住
                    if double && state.double_copy_enabled.load(Ordering::Relaxed) {
                        last_double_fire_ms = now_ms;
                        let snippet: String = text.chars().take(2000).collect();
                        let _ = window
                            .emit("double-copy-detected", DoubleCopyPayload { text: snippet });
                    }
                }
            }
        }
    });
}
