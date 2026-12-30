use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{ColorType, ImageFormat, RgbImage};
use std::collections::VecDeque;
use std::fs::{self, File};
use std::io::BufWriter;
use std::path::{Path, PathBuf};

fn format_bytes(bytes: u64) -> String {
    if bytes < 1024 {
        format!("{bytes} B")
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else {
        format!("{:.2} MB", bytes as f64 / (1024.0 * 1024.0))
    }
}

fn sibling_output_path(input: &Path, suffix: &str, ext: &str) -> PathBuf {
    let parent = input.parent().unwrap_or_else(|| Path::new("."));
    let stem = input
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("image");
    parent.join(format!("{stem}{suffix}.{ext}"))
}

/// 轻量压缩图片：最长边超过 2048px 等比缩放，透明区域铺白底，输出同目录 <stem>_min.jpg。
pub fn compress_image_file_impl(path: &str) -> Result<String, String> {
    let p = Path::new(path);
    let orig_size = fs::metadata(p).map(|m| m.len()).unwrap_or(0);
    let img = image::open(p).map_err(|e| format!("解码图片失败: {e}"))?;

    let resized = if img.width() > 2048 || img.height() > 2048 {
        img.resize(2048, 2048, FilterType::Lanczos3)
    } else {
        img
    };

    let rgba = resized.to_rgba8();
    let (w, h) = rgba.dimensions();
    let mut rgb = RgbImage::new(w, h);
    for (x, y, px) in rgba.enumerate_pixels() {
        let a = px[3] as f32 / 255.0;
        let inv = 1.0 - a;
        let r = (px[0] as f32 * a + 255.0 * inv).round().clamp(0.0, 255.0) as u8;
        let g = (px[1] as f32 * a + 255.0 * inv).round().clamp(0.0, 255.0) as u8;
        let b = (px[2] as f32 * a + 255.0 * inv).round().clamp(0.0, 255.0) as u8;
        rgb.put_pixel(x, y, image::Rgb([r, g, b]));
    }

    let out_path = sibling_output_path(p, "_min", "jpg");
    let file = File::create(&out_path).map_err(|e| format!("创建压缩文件失败: {e}"))?;
    let mut writer = BufWriter::new(file);
    let mut encoder = JpegEncoder::new_with_quality(&mut writer, 82);
    encoder
        .encode(&rgb, w, h, ColorType::Rgb8.into())
        .map_err(|e| format!("JPEG 压缩失败: {e}"))?;
    drop(writer);

    let new_size = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
    let out_name = out_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("min.jpg");
    Ok(format!(
        "瘦身完成！{} → {}（已存为 {}）",
        format_bytes(orig_size),
        format_bytes(new_size),
        out_name
    ))
}

fn color_dist(a: [u8; 3], b: [u8; 3]) -> f32 {
    let dr = a[0] as f32 - b[0] as f32;
    let dg = a[1] as f32 - b[1] as f32;
    let db = a[2] as f32 - b[2] as f32;
    (dr * dr + dg * dg + db * db).sqrt()
}

/// 四角容差 BFS 泛洪抠除纯色背景（带 1px 边缘柔和抗锯齿羽化），输出同目录 <stem>_nobg.png。
pub fn remove_image_solid_bg_impl(path: &str) -> Result<String, String> {
    let p = Path::new(path);
    let mut rgba = image::open(p)
        .map_err(|e| format!("解码图片失败: {e}"))?
        .to_rgba8();
    let (w, h) = rgba.dimensions();
    if w == 0 || h == 0 {
        return Err("图片尺寸为空".to_string());
    }

    let sample_rgb = |x: u32, y: u32| -> [u8; 3] {
        let px = rgba.get_pixel(x, y);
        [px[0], px[1], px[2]]
    };

    let corners = [
        sample_rgb(0, 0),
        sample_rgb(w - 1, 0),
        sample_rgb(0, h - 1),
        sample_rgb(w - 1, h - 1),
    ];

    let matches_bg = |rgb: [u8; 3], tol: f32| -> bool {
        corners.iter().any(|c| color_dist(rgb, *c) <= tol)
    };

    const SOLID_TOL: f32 = 28.0;
    const FEATHER_TOL: f32 = 42.0;

    let total = (w as usize) * (h as usize);
    let mut visited = vec![false; total];
    let mut queue = VecDeque::<(u32, u32)>::new();

    for x in 0..w {
        for y in [0u32, h - 1] {
            let idx = (y as usize) * (w as usize) + (x as usize);
            if !visited[idx] && matches_bg(sample_rgb(x, y), SOLID_TOL) {
                visited[idx] = true;
                queue.push_back((x, y));
            }
        }
    }
    for y in 0..h {
        for x in [0u32, w - 1] {
            let idx = (y as usize) * (w as usize) + (x as usize);
            if !visited[idx] && matches_bg(sample_rgb(x, y), SOLID_TOL) {
                visited[idx] = true;
                queue.push_back((x, y));
            }
        }
    }

    let mut bg_mask = vec![false; total];
    while let Some((x, y)) = queue.pop_front() {
        let idx = (y as usize) * (w as usize) + (x as usize);
        bg_mask[idx] = true;
        rgba.get_pixel_mut(x, y)[3] = 0;

        let neighbors = [
            (x.wrapping_sub(1), y, x > 0),
            (x + 1, y, x + 1 < w),
            (x, y.wrapping_sub(1), y > 0),
            (x, y + 1, y + 1 < h),
        ];
        for (nx, ny, valid) in neighbors {
            if !valid {
                continue;
            }
            let nidx = (ny as usize) * (w as usize) + (nx as usize);
            if visited[nidx] {
                continue;
            }
            let px = rgba.get_pixel(nx, ny);
            let rgb = [px[0], px[1], px[2]];
            if px[3] <= 10 || matches_bg(rgb, SOLID_TOL) {
                visited[nidx] = true;
                queue.push_back((nx, ny));
            }
        }
    }

    for y in 0..h {
        for x in 0..w {
            let idx = (y as usize) * (w as usize) + (x as usize);
            if bg_mask[idx] {
                continue;
            }
            let touches_bg = (x > 0 && bg_mask[idx - 1])
                || (x + 1 < w && bg_mask[idx + 1])
                || (y > 0 && bg_mask[idx - w as usize])
                || (y + 1 < h && bg_mask[idx + w as usize]);
            if !touches_bg {
                continue;
            }
            let px = rgba.get_pixel_mut(x, y);
            let rgb = [px[0], px[1], px[2]];
            let min_d = corners
                .iter()
                .map(|c| color_dist(rgb, *c))
                .fold(f32::MAX, f32::min);
            if min_d <= FEATHER_TOL {
                let ratio = ((min_d - SOLID_TOL) / (FEATHER_TOL - SOLID_TOL)).clamp(0.12, 1.0);
                px[3] = ((px[3] as f32) * ratio).round() as u8;
            }
        }
    }

    let out_path = sibling_output_path(p, "_nobg", "png");
    rgba.save_with_format(&out_path, ImageFormat::Png)
        .map_err(|e| format!("保存透明图失败: {e}"))?;
    let out_name = out_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("nobg.png");
    Ok(format!("抠除纯色背景完成！已保存为 {out_name}（未覆盖原图）"))
}
