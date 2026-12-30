use super::providers::{Driver, TtsProfile};
// 硅基流动 TTS 语音合成、文本清洗、CosyVoice2 情绪指令拼接与本地 SHA-256 磁盘缓存模块。
// 自定义克隆音色的上传/列表/删除接口已抽离至 `crate::tts_voice_clone`。

use crate::ai_voice::net::{
    build_http_client as build_safe_http_client, check_external_api_rate_limit,
};
use crate::ai_voice::tts_voice_clone::translate_sf_error;
use crate::core::config::data_dir;
use reqwest::header::CONTENT_TYPE;
use serde_json::json;
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex as StdMutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tokio::sync::Mutex as AsyncMutex;

pub use crate::ai_voice::tts_voice_clone::{
    delete_custom_voice_impl, list_custom_voices_impl, upload_custom_voice_impl, CustomVoiceItem,
};

// TTS 严格冷却保护：两次真实网络请求之间最小间隔 2.5s
const TTS_NET_COOLDOWN: Duration = Duration::from_millis(2500);

static TTS_FLIGHT_LOCK: OnceLock<AsyncMutex<()>> = OnceLock::new();
static LAST_TTS_NET_AT: OnceLock<StdMutex<Option<Instant>>> = OnceLock::new();

// ======================= 纯 Rust SHA-256（FIPS 180-4，零新增依赖） =======================

const SHA256_K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

pub(super) fn sha256_hex(data: &[u8]) -> String {
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = Vec::with_capacity(data.len() + 72);
    msg.extend_from_slice(data);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    let mut w = [0u32; 64];
    for chunk in msg.chunks_exact(64) {
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(SHA256_K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = String::with_capacity(64);
    for word in h {
        use std::fmt::Write;
        let _ = write!(&mut out, "{word:08x}");
    }
    out
}

// ======================= 文本清洗、音色解析与情绪拼接 =======================

/// 判断字符是否属于不适合朗读的 Emoji / 符号象形字 / 变体选择符。
fn is_emoji_or_symbol(ch: char) -> bool {
    let code = ch as u32;
    matches!(
        code,
        0x200D          // ZWJ
        | 0xFE0E..=0xFE0F // 变体选择符
        | 0x20E3        // 组合键帽
        | 0x2190..=0x21FF // 箭头
        | 0x2300..=0x23FF // 杂项技术符号
        | 0x25A0..=0x27BF // 几何图形、杂项符号与装饰符（含星芒、爱心、火花）
        | 0x2B00..=0x2BFF // 补充箭头/星形
        | 0x1F000..=0x1FAFF // 全部 Emoji 区块
    )
}

/// 剥离成对括号及其中的动作描写（支持全角/半角圆括号与方括号）。
fn strip_bracketed_actions(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut stack = Vec::new();
    for ch in raw.chars() {
        let close = match ch {
            '[' => Some(']'), '【' => Some('】'), '(' => Some(')'), '（' => Some('）'),
            _ => None,
        };
        if let Some(end) = close {
            stack.push((end, out.len()));
        } else if stack.last().is_some_and(|&(end, _)| end == ch) {
            out.truncate(stack.pop().unwrap().1);
            continue;
        }
        out.push(ch);
    }
    out
}

#[test]
fn unmatched_actions_keep_speech() {
    assert_eq!(strip_bracketed_actions("嗨（挥手）[未完【笑】继续"), "嗨[未完继续");
}

/// 自动剔除隐藏标签、括号动作描写、Emoji 与常见颜文字，避免机械朗读符号。
pub fn sanitize_for_speech(raw: &str) -> String {
    let mut text = strip_bracketed_actions(raw);

    const KAOMOJI_PATTERNS: &[&str] = &[
        "^ ◡ ^", "^◡^", "^ ω ^", "^ω^", "^_^", "^-^", "^o^", "^O^", ">_<", ">w<", "<_<", ">_>",
        "=w=", "=^.^=", "=^ω^=", "T_T", "TAT", "QwQ", "QAQ", "qvq", "o_o", "O_O", "0_0", "ovo",
        "OvO", "owo", "OwO", "uwu", "UwU", ":3", ";3", ":-)", ":)", ":(", ":-D", ":D", "XD", "xD",
    ];
    for pat in KAOMOJI_PATTERNS {
        text = text.replace(pat, " ");
    }

    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        if is_emoji_or_symbol(ch) {
            continue;
        }
        if matches!(
            ch,
            '*' | '`'
                | '#'
                | '~'
                | '>'
                | '_'
                | '^'
                | '◡'
                | 'ω'
                | '≧'
                | '≦'
                | '▽'
                | '￣'
                | '・'
                | '✧'
                | '✦'
                | '♪'
                | '♫'
                | '♬'
                | '♡'
                | '♥'
                | '❤'
                | '✨'
                | '💢'
                | '🐾'
                | '|'
        ) {
            continue;
        }
        out.push(ch);
    }

    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// 硅基流动 `voice` 规则：不含 `:` 的预置短名自动拼接为 `{model}:{voice}`；含 `:` 原样传入。
pub fn resolve_siliconflow_voice(model: &str, voice: &str) -> String {
    let m = model.trim();
    let v = voice.trim();
    if v.contains(':') || m.is_empty() {
        v.to_string()
    } else {
        format!("{m}:{v}")
    }
}

/// CosyVoice2 细粒度情绪控制：拼接 `"{emotion_prompt}<|endofprompt|>{clean_text}"`。
pub fn build_cosyvoice_input(
    model: &str,
    clean_text: &str,
    emotion_prompt: Option<&str>,
) -> String {
    let ep = emotion_prompt.map(|s| s.trim()).unwrap_or("");
    if !ep.is_empty() && model.to_lowercase().contains("cosyvoice2") {
        format!("{ep}<|endofprompt|>{clean_text}")
    } else {
        clean_text.to_string()
    }
}

pub fn normalize_api_base(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    trimmed
        .strip_suffix("/audio/speech")
        .unwrap_or(trimmed)
        .trim_end_matches('/')
        .to_string()
}

/// 本地磁盘缓存目录：优先 app_data_dir/tts_cache，回退 ~/.mochidesk/tts_cache。
pub fn tts_cache_dir(app: &AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_data_dir()
        .map(|p| {
            let current = p.join("tts_cache");
            let old = p.with_file_name("com.starcatpet.desktop").join("tts_cache");
            if !current.exists() && old.is_dir() {
                old
            } else {
                current
            }
        })
        .unwrap_or_else(|_| data_dir().join("tts_cache"));
    let _ = fs::create_dir_all(&dir);
    dir
}

fn prune_tts_cache(dir: &std::path::Path, limit: u64, target: u64) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut files = Vec::new();
    let mut total = 0;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("mp3") {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_file() {
            total += meta.len();
            if let Ok(time) = meta.modified() {
                files.push((time, path, meta.len()));
            }
        }
    }
    if total <= limit {
        return;
    }
    files.sort_unstable_by_key(|file| file.0);
    for (_, path, size) in files {
        if total < target {
            break;
        }
        if fs::remove_file(path).is_ok() {
            total -= size;
        }
    }
}

#[test]
fn cache_prunes_oldest_only_after_limit() {
    use std::time::SystemTime;
    let dir = std::env::temp_dir().join(format!("mochidesk-tts-test-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    for (i, name) in ["z.mp3", "b.mp3", "a.mp3"].iter().enumerate() {
        let file = fs::File::create(dir.join(name)).unwrap();
        file.set_len(10).unwrap();
        file.set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(1000 + i as u64 * 10))
            .unwrap();
    }
    fs::write(dir.join("voice.mp3.tmp"), [0; 40]).unwrap();
    prune_tts_cache(&dir, 30, 20);
    assert!(dir.join("z.mp3").exists());
    prune_tts_cache(&dir, 29, 20);
    assert!(!dir.join("z.mp3").exists() && !dir.join("b.mp3").exists());
    assert!(dir.join("a.mp3").exists() && dir.join("voice.mp3.tmp").exists());
    fs::remove_dir_all(dir).unwrap();
}

/// 清理本地 TTS MP3 缓存，返回已删除的文件数量。
pub fn clear_tts_cache_impl(app: &AppHandle) -> Result<u64, String> {
    let dir = tts_cache_dir(app);
    let mut removed = 0u64;
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("mp3")
                && fs::remove_file(&path).is_ok()
            {
                removed += 1;
            }
        }
    }
    Ok(removed)
}

/// 硅基流动 TTS 合成（含文本清洗、CosyVoice2 情绪指令、单飞锁、2.5s 冷却、熔断与本地 SHA-256 磁盘缓存）。
#[allow(clippy::too_many_arguments)]
pub async fn synthesize_speech_impl(
    app: &AppHandle,
    text: &str,
    emotion_prompt: Option<&str>,
    profile: &TtsProfile,
    speed: f32,
    priority: bool,
) -> Result<Vec<u8>, String> {
    let cleaned = sanitize_for_speech(text);
    if cleaned.is_empty() {
        return Err("清洗后文本为空，无需朗读".to_string());
    }
    let sf = profile.driver == Driver::Siliconflow;
    let secret = crate::core::secret_store::reveal(&profile.api_key, &profile.base_url)?;
    let key = secret.trim();
    if sf && key.is_empty() {
        return Err("请填写硅基流动密钥".into());
    }
    let model_trimmed = match profile.model.trim() {
        "" if sf => "FunAudioLLM/CosyVoice2-0.5B",
        v => v,
    };
    let resolved_voice = if sf {
        resolve_siliconflow_voice(
            model_trimmed,
            if profile.voice.trim().is_empty() {
                "diana"
            } else {
                profile.voice.trim()
            },
        )
    } else {
        profile.voice.clone()
    };
    let clamped_speed = if speed.is_finite() {
        speed.clamp(0.5, 2.0)
    } else {
        1.05
    };
    let truncated_clean: String = cleaned.chars().take(420).collect();
    let final_input = if sf {
        build_cosyvoice_input(model_trimmed, &truncated_clean, emotion_prompt)
    } else {
        truncated_clean
    };

    // 本地 SHA-256 持久化缓存：相同参数与文本 0ms / 0 费用直出（不占单飞锁与熔断配额）
    let cache_key = sha256_hex(
        json!([
            profile.driver,
            profile.id,
            profile.base_url,
            profile.method,
            profile.extra,
            model_trimmed,
            resolved_voice,
            clamped_speed,
            final_input
        ])
        .to_string()
        .as_bytes(),
    );
    // A priority request cancels the old network future before taking the flight lock.
    static CANCEL: OnceLock<tokio::sync::watch::Sender<u64>> = OnceLock::new();
    let cancel = CANCEL.get_or_init(|| tokio::sync::watch::channel(0).0);
    let flight = TTS_FLIGHT_LOCK.get_or_init(|| AsyncMutex::new(()));
    if priority { cancel.send_modify(|n| *n = n.wrapping_add(1)); }
    let mut generation = cancel.subscribe();
    let cache_path = tts_cache_dir(app).join(format!("{cache_key}.mp3"));
    if let Ok(cached) = fs::read(&cache_path) {
        if !cached.is_empty() {
            return Ok(cached);
        }
    }

    let _flight_guard = if priority {
        flight.lock().await
    } else {
        flight.try_lock().map_err(|_| "语音合成进行中")?
    };
    if generation.has_changed().unwrap_or(true) { return Err("语音已被替换".into()); }
    let last_at_store = LAST_TTS_NET_AT.get_or_init(|| StdMutex::new(None));
    if !priority {
        if let Ok(guard) = last_at_store.lock() {
            if let Some(prev) = *guard {
                if prev.elapsed() < TTS_NET_COOLDOWN {
                    return Err("TTS 冷却中（2.5s）".to_string());
                }
            }
        }
    }

    // 全局 10s/6次 熔断保护
    check_external_api_rate_limit("tts")?;
    if let Ok(mut guard) = last_at_store.lock() {
        *guard = Some(Instant::now());
    }

    let custom = profile.driver == Driver::CustomHttp;
    let endpoint = if custom {
        profile.base_url.trim().to_owned()
    } else {
        format!("{}/audio/speech", normalize_api_base(&profile.base_url))
    };
    let client = build_safe_http_client(&endpoint, 15, false)?;
    let mut request = if custom {
        custom_request(&client, profile, &final_input)?
    } else {
        client.post(&endpoint).json(&json!({
            "model":model_trimmed,"input":final_input,"voice":resolved_voice,
            "response_format":"mp3","speed":clamped_speed
        }))
    };
    if !key.is_empty() {
        request = request.bearer_auth(key);
    }
    let resp = tokio::select! {
        _ = generation.changed() => return Err("语音已被替换".into()),
        response = request.send() => response.map_err(|_| "语音服务请求失败")?,
    };

    if !resp.status().is_success() {
        let code = resp.status();
        if !sf {
            return Err(format!("语音服务 HTTP {}", code.as_u16()));
        }
        let body = resp.text().await.unwrap_or_default();
        return Err(translate_sf_error(code.as_u16(), &body));
    }

    // 严格校验 Content-Type，防止把 HTML/JSON 错误体送进前端解码
    let content_type = resp
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    if !content_type.contains("audio/") && !content_type.contains("application/octet-stream") {
        return Err("语音服务未返回音频".into());
    }

    let bytes = tokio::select! {
        _ = generation.changed() => return Err("语音已被替换".into()),
        body = resp.bytes() => body.map_err(|_| "读取音频响应失败")?,
    };
    if bytes.is_empty() {
        return Err("TTS 接口返回了空音频".to_string());
    }

    cache_audio(&cache_path, &bytes);
    Ok(bytes.to_vec())
}

fn cache_audio(cache_path: &std::path::Path, bytes: &[u8]) {
    // 原子写入本地缓存，避免并发半写入
    let tmp_path = cache_path.with_extension("mp3.tmp");
    if fs::write(&tmp_path, bytes).is_ok() && fs::rename(&tmp_path, cache_path).is_ok() {
        if let Some(dir) = cache_path.parent() {
            prune_tts_cache(dir, 200 * 1024 * 1024, 160 * 1024 * 1024);
        }
    }
}

fn custom_request(
    client: &reqwest::Client,
    p: &TtsProfile,
    text: &str,
) -> Result<reqwest::RequestBuilder, String> {
    let mut fields: serde_json::Map<String, serde_json::Value> = if p.extra.trim().is_empty() {
        Default::default()
    } else {
        serde_json::from_str(&p.extra).map_err(|_| "附加参数须为 JSON 对象")?
    };
    fields.insert("text".into(), json!(text));
    match p.method.as_str() {
        "GET" => Ok(client.get(p.base_url.trim()).query(&fields)),
        "POST" | "" => Ok(client.post(p.base_url.trim()).json(&fields)),
        _ => Err("仅支持 GET 或 POST".into()),
    }
}

#[test]
fn custom_get_and_post_preserve_parameters() {
    let client = reqwest::Client::new();
    let mut p = TtsProfile {
        driver: Driver::CustomHttp,
        base_url: "http://127.0.0.1:9880/tts".into(),
        method: "GET".into(),
        extra: r#"{"text":"old","ref_audio_path":"a b.wav","text_lang":"zh"}"#.into(),
        ..Default::default()
    };
    let req = custom_request(&client, &p, "你好")
        .unwrap()
        .build()
        .unwrap();
    assert_eq!(req.method(), "GET");
    assert!(req
        .url()
        .query_pairs()
        .any(|(k, v)| k == "text" && v == "你好"));
    p.method = "POST".into();
    let req = custom_request(&client, &p, "hello")
        .unwrap()
        .build()
        .unwrap();
    assert_eq!(req.method(), "POST");
    let body: serde_json::Value =
        serde_json::from_slice(req.body().unwrap().as_bytes().unwrap()).unwrap();
    assert_eq!(body["ref_audio_path"], "a b.wav");
    assert_eq!(body["text"], "hello");
}
