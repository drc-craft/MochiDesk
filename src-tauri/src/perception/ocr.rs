use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use image::{ImageBuffer, Rgba};
use std::io::Cursor;

/// 使用 Win32 GDI 截取指定物理坐标矩形，返回 PNG 字节流。
#[cfg(windows)]
pub fn capture_screen_region_png(x: i32, y: i32, width: i32, height: i32) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
        GetDIBits, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
        SRCCOPY,
    };

    if width <= 4 || height <= 4 {
        return Err("选区太小啦，请拉大一点再松手～".to_string());
    }

    unsafe {
        let screen_dc = GetDC(std::ptr::null_mut());
        if screen_dc.is_null() {
            return Err("无法获取屏幕 DC".to_string());
        }
        let mem_dc = CreateCompatibleDC(screen_dc);
        let hbm = CreateCompatibleBitmap(screen_dc, width, height);
        if mem_dc.is_null() || hbm.is_null() {
            if !hbm.is_null() {
                DeleteObject(hbm as _);
            }
            if !mem_dc.is_null() {
                DeleteDC(mem_dc);
            }
            ReleaseDC(std::ptr::null_mut(), screen_dc);
            return Err("创建截图位图失败".to_string());
        }

        let old_obj = SelectObject(mem_dc, hbm as _);
        let blt_ok = BitBlt(mem_dc, 0, 0, width, height, screen_dc, x, y, SRCCOPY);
        if blt_ok == 0 {
            SelectObject(mem_dc, old_obj);
            DeleteObject(hbm as _);
            DeleteDC(mem_dc);
            ReleaseDC(std::ptr::null_mut(), screen_dc);
            return Err("BitBlt 截图失败".to_string());
        }

        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height, // 负值表示自顶向下扫描
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: [std::mem::zeroed()],
        };

        let mut bgra = vec![0u8; (width as usize) * (height as usize) * 4];
        let lines = GetDIBits(
            mem_dc,
            hbm,
            0,
            height as u32,
            bgra.as_mut_ptr() as *mut _,
            &mut bmi,
            DIB_RGB_COLORS,
        );

        SelectObject(mem_dc, old_obj);
        DeleteObject(hbm as _);
        DeleteDC(mem_dc);
        ReleaseDC(std::ptr::null_mut(), screen_dc);

        if lines == 0 {
            return Err("提取截图句柄像素失败".to_string());
        }

        // BGRA -> RGBA
        for px in bgra.chunks_exact_mut(4) {
            px.swap(0, 2);
            px[3] = 255;
        }

        let img_buf: ImageBuffer<Rgba<u8>, Vec<u8>> =
            ImageBuffer::from_raw(width as u32, height as u32, bgra)
                .ok_or_else(|| "构造截图缓冲失败".to_string())?;
        let mut png_bytes = Vec::new();
        img_buf
            .write_to(&mut Cursor::new(&mut png_bytes), image::ImageFormat::Png)
            .map_err(|e| format!("PNG 编码失败: {e}"))?;
        Ok(png_bytes)
    }
}

#[cfg(not(windows))]
pub fn capture_screen_region_png(_x: i32, _y: i32, _width: i32, _height: i32) -> Result<Vec<u8>, String> {
    Err("仅 Windows 支持区域截屏".to_string())
}

/// 将 PNG 字节转为 data URL。
pub fn png_to_data_url(png: &[u8]) -> String {
    format!("data:image/png;base64,{}", BASE64.encode(png))
}

/// 调用 Windows 10/11 原生离线 Windows.Media.Ocr API 提取中英文文本。
#[cfg(windows)]
pub fn run_windows_native_ocr(png_bytes: &[u8]) -> Result<String, String> {
    use windows::Graphics::Imaging::BitmapDecoder;
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::{DataWriter, InMemoryRandomAccessStream};

    let stream = InMemoryRandomAccessStream::new().map_err(|e| format!("创建内存流失败: {e}"))?;
    let writer = DataWriter::CreateDataWriter(&stream).map_err(|e| format!("创建写入器失败: {e}"))?;
    writer
        .WriteBytes(png_bytes)
        .map_err(|e| format!("写入 PNG 流失败: {e}"))?;
    writer
        .StoreAsync()
        .map_err(|e| format!("StoreAsync 创建失败: {e}"))?
        .join()
        .map_err(|e| format!("StoreAsync 执行失败: {e}"))?;
    writer
        .FlushAsync()
        .map_err(|e| format!("FlushAsync 创建失败: {e}"))?
        .join()
        .map_err(|e| format!("FlushAsync 执行失败: {e}"))?;
    writer.DetachStream().ok();
    stream.Seek(0).map_err(|e| format!("Seek 失败: {e}"))?;

    let decoder = BitmapDecoder::CreateAsync(&stream)
        .map_err(|e| format!("BitmapDecoder 创建失败: {e}"))?
        .join()
        .map_err(|e| format!("BitmapDecoder 解码失败: {e}"))?;
    let bitmap = decoder
        .GetSoftwareBitmapAsync()
        .map_err(|e| format!("获取位图失败: {e}"))?
        .join()
        .map_err(|e| format!("位图异步转换失败: {e}"))?;

    let engine = OcrEngine::TryCreateFromUserProfileLanguages()
        .map_err(|e| format!("初始化系统离线 OCR 引擎失败（请检查 Windows 语言包）: {e}"))?;
    let result = engine
        .RecognizeAsync(&bitmap)
        .map_err(|e| format!("OCR 识别启动失败: {e}"))?
        .join()
        .map_err(|e| format!("OCR 识别失败: {e}"))?;

    let text = result
        .Text()
        .map_err(|e| format!("提取 OCR 文本失败: {e}"))?
        .to_string_lossy()
        .trim()
        .to_string();
    Ok(text)
}

#[cfg(not(windows))]
pub fn run_windows_native_ocr(_png_bytes: &[u8]) -> Result<String, String> {
    Err("仅 Windows 支持原生离线 OCR".to_string())
}
