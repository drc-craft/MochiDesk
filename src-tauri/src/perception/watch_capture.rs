use image::RgbImage;
use windows_sys::Win32::{
    Foundation::{HWND, POINT, RECT},
    Graphics::Gdi::*,
    Storage::Xps::PrintWindow,
    UI::WindowsAndMessaging::*,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Target {
    hwnd: usize,
    pid: u32,
}

pub fn foreground() -> Option<Target> {
    unsafe {
        let h = GetForegroundWindow();
        let mut pid = 0;
        GetWindowThreadProcessId(h, &mut pid);
        (pid != 0 && pid != std::process::id()).then_some(Target {
            hwnd: h as usize,
            pid,
        })
    }
}

impl Target {
    pub fn title(self) -> Result<String, String> {
        unsafe {
            let h = self.hwnd as HWND;
            let mut pid = 0;
            GetWindowThreadProcessId(h, &mut pid);
            let mut buf = [0; 1024];
            let n = GetWindowTextW(h, buf.as_mut_ptr(), 1024);
            if pid != self.pid
                || n <= 0
                || n >= 1023
                || IsWindowVisible(h) == 0
                || IsIconic(h) != 0
                || h == GetShellWindow()
                || h == GetDesktopWindow()
            {
                return Err("目标不可见、已最小化或关闭".into());
            }
            Ok(String::from_utf16_lossy(&buf[..n as usize]))
        }
    }
}

// BitBlt cannot guarantee isolation for covered surfaces. Refuse any overlap,
// including transparent windows, before and after copying the client DC.
unsafe fn clear_view(h: HWND, r: &RECT) -> bool {
    if GetForegroundWindow() != h {
        return false;
    }
    let mut other = GetWindow(h, GW_HWNDPREV);
    for _ in 0..512 {
        if other.is_null() {
            return true;
        }
        let mut b: RECT = std::mem::zeroed();
        if IsWindowVisible(other) != 0
            && IsIconic(other) == 0
            && (GetWindowRect(other, &mut b) == 0
                || (b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top))
        {
            return false;
        }
        other = GetWindow(other, GW_HWNDPREV);
    }
    false
}

struct Surface {
    dc: HDC,
    bmp: HBITMAP,
    old: HGDIOBJ,
    bits: *mut u8,
}
impl Drop for Surface {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.dc, self.old);
            DeleteObject(self.bmp);
            DeleteDC(self.dc);
        }
    }
}
impl Surface {
    unsafe fn new(w: i32, h: i32) -> Result<Self, String> {
        let dc = CreateCompatibleDC(std::ptr::null_mut());
        if dc.is_null() {
            return Err("创建绘图上下文失败".into());
        }
        let mut info: BITMAPINFO = std::mem::zeroed();
        info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as _;
        info.bmiHeader.biWidth = w;
        info.bmiHeader.biHeight = -h;
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        let mut bits = std::ptr::null_mut();
        let bmp = CreateDIBSection(
            dc,
            &info,
            DIB_RGB_COLORS,
            &mut bits,
            std::ptr::null_mut(),
            0,
        );
        let old = SelectObject(dc, bmp);
        let surface = Self {
            dc,
            bmp,
            old,
            bits: bits.cast(),
        };
        if bits.is_null() || old.is_null() {
            return Err("分配窗口缓冲失败".into());
        }
        PatBlt(dc, 0, 0, w, h, BLACKNESS);
        Ok(surface)
    }
}

pub fn capture(target: Target) -> Result<RgbImage, String> {
    unsafe {
        let h = target.hwnd as HWND;
        let mut r: RECT = std::mem::zeroed();
        let mut c: RECT = std::mem::zeroed();
        let mut p: POINT = std::mem::zeroed();
        if GetWindowRect(h, &mut r) == 0
            || GetClientRect(h, &mut c) == 0
            || ClientToScreen(h, &mut p) == 0
        {
            return Err("窗口尺寸不可用".into());
        }
        let (w, height) = (r.right - r.left, r.bottom - r.top);
        let (cw, ch) = (c.right, c.bottom);
        let (x, y) = (p.x - r.left, p.y - r.top);
        if cw < 8
            || ch < 8
            || x < 0
            || y < 0
            || x + cw > w
            || y + ch > height
            || w as i64 * height as i64 > 34_000_000
        {
            return Err("窗口尺寸超出范围".into());
        }
        let src = Surface::new(w, height)?;
        let scale = (768.0 / cw.max(ch) as f64).min(1.);
        let (a, b) = (
            ((cw as f64 * scale).round() as i32).max(1),
            ((ch as f64 * scale).round() as i32).max(1),
        );
        let dst = Surface::new(a, b)?;
        SetStretchBltMode(dst.dc, HALFTONE);
        SetBrushOrgEx(dst.dc, 0, 0, std::ptr::null_mut());
        for primary in [true, false] {
            if primary {
                if PrintWindow(h, src.dc, 2) == 0 {
                    continue;
                }
            } else {
                let area = RECT {
                    left: p.x,
                    top: p.y,
                    right: p.x + cw,
                    bottom: p.y + ch,
                };
                if !clear_view(h, &area) {
                    break;
                }
                let dc = GetDC(h);
                if dc.is_null() {
                    break;
                }
                let ok = BitBlt(src.dc, x, y, cw, ch, dc, 0, 0, SRCCOPY);
                GdiFlush();
                ReleaseDC(h, dc);
                if ok == 0 || !clear_view(h, &area) {
                    break;
                }
            }
            if StretchBlt(dst.dc, 0, 0, a, b, src.dc, x, y, cw, ch, SRCCOPY) == 0 {
                continue;
            }
            GdiFlush();
            let bytes = std::slice::from_raw_parts(dst.bits, (a * b * 4) as usize);
            if bytes.chunks_exact(4).all(|v| v[..3].iter().all(|&z| z < 5)) {
                continue;
            }
            if bytes
                .chunks_exact(4)
                .all(|v| v[..3].iter().all(|&z| z > 250))
            {
                break;
            }
            return Ok(RgbImage::from_fn(a as _, b as _, |i, j| {
                let k = ((j * a as u32 + i) * 4) as usize;
                image::Rgb([bytes[k + 2], bytes[k + 1], bytes[k]])
            }));
        }
        Err("画面空白、受保护或窗口被遮挡".into())
    }
}
