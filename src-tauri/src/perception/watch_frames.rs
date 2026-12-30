use base64::{engine::general_purpose::STANDARD, Engine};
use image::{codecs::jpeg::JpegEncoder, imageops, RgbImage};
use regex::Regex;
use std::sync::OnceLock;

pub fn hash(img: &RgbImage) -> u64 {
    let mini = imageops::resize(
        &imageops::grayscale(img),
        9,
        8,
        imageops::FilterType::Triangle,
    );
    let mut bits = 0;
    for y in 0..8 {
        for x in 0..8 {
            bits = (bits << 1) | u64::from(mini[(x, y)][0] > mini[(x + 1, y)][0]);
        }
    }
    bits
}

pub fn changed(old: u64, new: u64) -> bool {
    (old ^ new).count_ones() >= 3
}

fn pair(prev: &RgbImage, now: &RgbImage) -> RgbImage {
    let half = |img: &RgbImage| {
        let s = (478. / img.height() as f64)
            .min(960. / img.width() as f64)
            .min(1.);
        imageops::thumbnail(
            img,
            ((img.width() as f64 * s) as u32).max(1),
            ((img.height() as f64 * s) as u32).max(1),
        )
    };
    let (a, b) = (half(prev), half(now));
    let mut out = RgbImage::new(a.width().max(b.width()), a.height() + 4 + b.height());
    imageops::replace(&mut out, &a, 0, 0);
    for x in 0..out.width() {
        for y in a.height()..a.height() + 4 {
            out.put_pixel(x, y, image::Rgb([255, 186, 32]))
        }
    }
    imageops::replace(&mut out, &b, 0, (a.height() + 4).into());
    out
}
pub fn encode(prev: Option<&RgbImage>, now: &RgbImage) -> Result<String, String> {
    let combined = prev.map(|p| pair(p, now));
    let mut bytes = vec![];
    JpegEncoder::new_with_quality(&mut bytes, 75)
        .encode_image(combined.as_ref().unwrap_or(now))
        .map_err(|_| "编码失败")?;
    Ok(format!("data:image/jpeg;base64,{}", STANDARD.encode(bytes)))
}
fn sensitive(text: &str) -> bool {
    static PATTERN: OnceLock<Regex> = OnceLock::new();
    PATTERN
        .get_or_init(|| {
            Regex::new(r"(?i)sk[-‐‑–—]|bearer|password|密码|验证码|身份证|银行卡|privatekey")
                .unwrap()
        })
        .is_match(&text.split_whitespace().collect::<String>())
}
pub fn guard(img: &RgbImage) -> Result<(), String> {
    let mut buf = std::io::Cursor::new(Vec::new());
    img.write_to(&mut buf, image::ImageFormat::Png)
        .map_err(|_| "OCR 编码失败")?;
    // Capture workers are ordinary Rust threads with no inherited COM apartment.
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }
        .ok()
        .map_err(|_| "无法初始化离线 OCR，已阻止上传")?;
    let result = super::ocr::run_windows_native_ocr(buf.get_ref());
    unsafe { CoUninitialize() };
    let text = result.map_err(|_| "离线 OCR 不可用，已阻止上传")?;
    if sensitive(&text) {
        return Err("检测到敏感信息，已阻止上传".into());
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn distance() {
        let a = RgbImage::from_fn(9, 8, |x, _| image::Rgb([x as u8 * 30; 3]));
        assert_eq!(hash(&a), 0);
        assert_eq!(hash(&imageops::flip_horizontal(&a)), u64::MAX);
        assert!(!changed(0, 3));
        assert!(changed(0, 7));
    }
    #[test]
    fn bounds() {
        for (w, h) in [(768, 432), (1, 768), (768, 768), (1500, 900)] {
            let p = pair(&RgbImage::new(w, h), &RgbImage::new(h, w));
            assert!(p.width().max(p.height()) <= 960);
        }
    }
    #[test]
    fn secrets() {
        for s in [
            "sK-123",
            "Bearer",
            "PassWord",
            "密 码",
            "验证码",
            "身份证",
            "银行卡",
            "PRIVATE KEY",
        ] {
            assert!(sensitive(s))
        }
        assert!(!sensitive("比分 12:9"));
    }
}
