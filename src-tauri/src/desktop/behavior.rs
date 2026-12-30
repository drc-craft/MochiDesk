//! The title and executable stay inside this module. Only coarse categories cross IPC.
const MEDIA: &[&str] = &[
    "bilibili",
    "哔哩哔哩",
    "youtube",
    "twitch",
    "斗鱼",
    "虎牙",
    "抖音",
    "爱奇艺",
    "腾讯视频",
    "优酷",
    "netflix",
    "spotify",
    "网易云音乐",
    "qq音乐",
];

pub fn classify_foreground(exe_stem_lower: &str, title_lower: &str) -> &'static str {
    match exe_stem_lower {
        "code" | "code - insiders" | "cursor" | "devenv" | "idea64" | "pycharm64"
        | "windowsterminal" | "powershell" | "pwsh" | "cmd" | "webstorm64" | "rustrover64"
        | "antigravity" | "goland64" | "clion64" | "rider64" | "studio64" | "sublime_text"
        | "nvim" | "vim" | "gvim" => "ide",
        "winword" | "excel" | "powerpnt" | "obsidian" | "notion" | "wps" | "et" | "wpp"
        | "figma" | "typora" => "office",
        "msedge" | "chrome" | "firefox" | "brave" | "arc" | "opera" | "vivaldi" => {
            if MEDIA.iter().any(|word| title_lower.contains(word)) {
                "media"
            } else {
                "browser"
            }
        }
        "vlc" | "mpv" | "potplayermini64" | "potplayermini" | "spotify" | "cloudmusic"
        | "qqmusic" | "wmplayer" | "mpc-hc64" | "bilibili" | "douyin" => "media",
        "cs2" | "dota2" | "league of legends" | "genshinimpact" | "yuanshen" | "starrail"
        | "zenlesszonezero" | "r5apex" | "tslgame" | "eldenring" | "cyberpunk2077" | "bg3"
        | "bg3_dx11" | "narakabladepoint" | "naraka" | "overwatch" | "minecraft"
        | "minecraft.windows" => "game",
        "javaw" if title_lower.starts_with("minecraft ") => "game",
        "steam"
            if !matches!(
                title_lower,
                "" | "steam"
                    | "steam settings"
                    | "steam 设置"
                    | "friends list"
                    | "好友列表"
                    | "steam library"
                    | "steam 商店"
            ) =>
        {
            "game"
        }
        exe if exe.strip_suffix("-win64-shipping").is_some_and(|stem| {
            !stem.is_empty()
                && ![
                    "editor",
                    "crashreport",
                    "launcher",
                    "tool",
                    "server",
                    "helper",
                ]
                .iter()
                .any(|s| stem.contains(s))
        }) =>
        {
            "game"
        }
        _ => "other",
    }
}

#[cfg(windows)]
fn executable(hwnd: windows_sys::Win32::Foundation::HWND) -> Option<String> {
    use windows_sys::Win32::{
        Foundation::CloseHandle,
        System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
        },
        UI::WindowsAndMessaging::GetWindowThreadProcessId,
    };
    unsafe {
        let mut pid = 0;
        if GetWindowThreadProcessId(hwnd, &mut pid) == 0 || pid == 0 {
            return None;
        }
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let mut buf = [0u16; 512];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut len);
        CloseHandle(handle);
        if ok == 0 {
            return None;
        }
        let path = String::from_utf16_lossy(&buf[..len as usize]).to_lowercase();
        Some(
            path.rsplit(['\\', '/'])
                .next()?
                .trim_end_matches(".exe")
                .to_owned(),
        )
    }
}

#[cfg(windows)]
pub(super) fn is_overlay(hwnd: windows_sys::Win32::Foundation::HWND) -> bool {
    matches!(
        executable(hwnd).as_deref(),
        Some(
            "screenclippinghost"
                | "snippingtool"
                | "screencapture"
                | "mochidesk"
                | "star-cat-pet"
                | "starcatpet"
                | "msedgewebview2"
        )
    )
}

#[cfg(windows)]
pub(crate) fn sample(keywords: &[String], previous_privacy: bool) -> (&'static str, bool) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW};
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_null() {
            return ("other", previous_privacy);
        }
        let mut buf = [0u16; 512];
        let n = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        let title = String::from_utf16_lossy(&buf[..n as usize]).to_lowercase();
        let mut class = [0u16; 64];
        let len = if title.is_empty() && previous_privacy {
            windows_sys::Win32::UI::WindowsAndMessaging::GetClassNameW(hwnd, class.as_mut_ptr(), 64)
        } else {
            0
        };
        let private = private_title(
            &title,
            &String::from_utf16_lossy(&class[..len as usize]),
            keywords,
            previous_privacy,
        );
        let exe = executable(hwnd).unwrap_or_default();
        (classify_foreground(&exe, &title), private)
    }
}

#[cfg(not(windows))]
pub(crate) fn sample(_: &[String], previous: bool) -> (&'static str, bool) {
    ("other", previous)
}

pub fn foreground() -> &'static str {
    sample(&[], false).0
}

fn private_title(title: &str, class: &str, keywords: &[String], previous: bool) -> bool {
    if title.is_empty() {
        return previous
            && !matches!(
                class,
                "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
            );
    }
    keywords
        .iter()
        .map(|s| s.trim())
        .any(|kw| !kw.is_empty() && title.contains(&kw.to_lowercase()))
}

#[test]
fn privacy_shell_and_keywords() {
    let words = ["  ".into(), " Vault ".into()];
    assert!(!private_title("normal text", "", &words, false));
    assert!(private_title("vault", "", &words, false));
    assert!(private_title("", "Unknown", &words, true));
    assert!(!private_title("", "WorkerW", &words, true));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn work_and_browser_media() {
        assert_eq!(classify_foreground("code", "youtube.rs"), "ide");
        assert_eq!(classify_foreground("excel", "报表"), "office");
        assert_eq!(classify_foreground("chrome", "github"), "browser");
        for browser in [
            "msedge", "chrome", "firefox", "brave", "arc", "opera", "vivaldi",
        ] {
            for keyword in MEDIA {
                assert_eq!(classify_foreground(browser, keyword), "media");
            }
        }
        assert_eq!(classify_foreground("vlc", ""), "media");
    }

    #[test]
    fn games_exclude_tools() {
        for exe in [
            "cs2",
            "dota2",
            "league of legends",
            "genshinimpact",
            "valorant-win64-shipping",
            "starrail",
            "zenlesszonezero",
            "b1-win64-shipping",
            "r5apex",
            "tslgame",
            "eldenring",
            "cyberpunk2077",
            "bg3",
            "narakabladepoint",
            "overwatch",
            "minecraft",
            "steam",
        ] {
            assert_eq!(classify_foreground(exe, "game window"), "game");
        }
        for exe in [
            "steamwebhelper",
            "ueeditor-win64-shipping",
            "launcher-win64-shipping",
            "notepad",
        ] {
            assert_eq!(classify_foreground(exe, "youtube"), "other");
        }
        assert_eq!(classify_foreground("steam", "steam"), "other");
    }
}
