//! 硅基流动自定义克隆音色管理模块（上传克隆、拉取列表、删除与错误文案翻译）。

use crate::ai_voice::net::{build_http_client as build_safe_http_client, check_external_api_rate_limit};
use crate::ai_voice::tts::normalize_api_base;
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use reqwest::header::CONTENT_TYPE;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use uuid::Uuid;

const MAX_CLONE_AUDIO_BYTES: usize = 20 * 1024 * 1024; // 20 MB

/// 硅基流动自定义克隆音色条目。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomVoiceItem {
    pub model: String,
    pub custom_name: String,
    pub text: String,
    pub uri: String,
}

pub fn translate_sf_error(status: u16, body: &str) -> String {
    let lower = body.to_lowercase();


    if status == 401 || lower.contains("invalid api key") || lower.contains("unauthorized") {
        return "API Key 无效或已过期，请检查硅基流动密钥".to_string();
    }
    if lower.contains("real-name")
        || lower.contains("verify")
        || lower.contains("identity")
        || lower.contains("实名")
        || status == 403
    {
        return format!("账号权限不足或未完成硅基流动实名认证（HTTP {status}）");
    }
    if lower.contains("duration") || lower.contains("too short") || lower.contains("too long") {
        return "参考音频时长不符合要求，请截取 8~10 秒清晰人声干声".to_string();
    }
    if lower.contains("format") || lower.contains("decode") || lower.contains("invalid audio") {
        return "音频格式无法解析，请使用标准的 .mp3 或 .wav 文件（建议单声道/无背景音乐）"
            .to_string();
    }
    if lower.contains("already exist") || lower.contains("duplicate") {
        return "音色代号已存在，请换一个英文或拼音代号再试".to_string();
    }
    format!("硅基流动接口返回错误（HTTP {status}）")
}

fn append_text_field(body: &mut Vec<u8>, boundary: &str, name: &str, value: &str) {
    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(
        format!("Content-Disposition: form-data; name=\"{name}\"\r\n\r\n").as_bytes(),
    );
    body.extend_from_slice(value.as_bytes());
    body.extend_from_slice(b"\r\n");
}

fn append_file_field(
    body: &mut Vec<u8>,
    boundary: &str,
    name: &str,
    filename: &str,
    mime: &str,
    content: &[u8],
) {
    let safe_name = filename.replace('"', "_");
    body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
    body.extend_from_slice(
        format!(
            "Content-Disposition: form-data; name=\"{name}\"; filename=\"{safe_name}\"\r\n\
             Content-Type: {mime}\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(content);
    body.extend_from_slice(b"\r\n");
}

fn detect_audio_mime(filename: &str) -> &'static str {
    let lower = filename.to_lowercase();
    if lower.ends_with(".wav") {
        "audio/wav"
    } else if lower.ends_with(".ogg") {
        "audio/ogg"
    } else if lower.ends_with(".flac") {
        "audio/flac"
    } else {
        "audio/mpeg"
    }
}

/// 上传参考音频至硅基流动克隆专属音色，返回 `speech:...` URI。
#[allow(clippy::too_many_arguments)]
pub async fn upload_custom_voice_impl(
    api_key: &str,
    base_url: &str,
    model: &str,
    custom_name: &str,
    reference_text: &str,
    audio_file_path: Option<&str>,
    audio_base64: Option<&str>,
    audio_file_name: Option<&str>,
) -> Result<String, String> {
    let secret=crate::core::secret_store::reveal(api_key,base_url)?;
    let key = secret.trim();
    if key.is_empty() {
        return Err("请先填写硅基流动 API Key".to_string());
    }
    let cname = custom_name.trim();
    if cname.is_empty()
        || cname.len() > 64
        || !cname
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err("音色代号仅支持 1~64 位英文字母、数字、下划线或连字符".to_string());
    }
    let ref_text = reference_text.trim();
    if ref_text.is_empty() {
        return Err("请填写参考音频中对应的准确文字".to_string());
    }

    let (file_bytes, file_name) =
        if let Some(path_str) = audio_file_path.map(str::trim).filter(|s| !s.is_empty()) {
            let p = Path::new(path_str);
            let bytes = fs::read(p).map_err(|_| "读取本地音频文件失败".to_string())?;
            let name = p
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("voice.mp3")
                .to_string();
            (bytes, name)
        } else if let Some(b64) = audio_base64.map(str::trim).filter(|s| !s.is_empty()) {
            let stripped = b64.split_once(',').map(|(_, rest)| rest).unwrap_or(b64);
            let bytes = BASE64
                .decode(stripped.as_bytes())
                .map_err(|_| "解析上传音频数据失败".to_string())?;
            let name = audio_file_name
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("voice.mp3")
                .to_string();
            (bytes, name)
        } else {
            return Err("请先选择本地 .mp3 或 .wav 参考音频文件".to_string());
        };

    if file_bytes.is_empty() {
        return Err("所选音频文件为空".to_string());
    }
    if file_bytes.len() > MAX_CLONE_AUDIO_BYTES {
        return Err("音频文件超过 20MB，请截取 8~10 秒干声后再上传".to_string());
    }

    let model_trimmed = if model.trim().is_empty() {
        "FunAudioLLM/CosyVoice2-0.5B"
    } else {
        model.trim()
    };

    let boundary = format!("----MochiDeskVoice{}", Uuid::new_v4().simple());
    let mut body = Vec::with_capacity(file_bytes.len() + 1024);
    append_text_field(&mut body, &boundary, "model", model_trimmed);
    append_text_field(&mut body, &boundary, "customName", cname);
    append_text_field(&mut body, &boundary, "text", ref_text);
    append_file_field(
        &mut body,
        &boundary,
        "file",
        &file_name,
        detect_audio_mime(&file_name),
        &file_bytes,
    );
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());

    let endpoint = format!("{}/uploads/audio/voices", normalize_api_base(base_url));
    check_external_api_rate_limit("upload_voice")?;
    let client = build_safe_http_client(&endpoint, 15, false)?;

    let resp = client
        .post(&endpoint)
        .bearer_auth(key)
        .header(
            CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(body)
        .send()
        .await
        .map_err(|_| "上传克隆音频失败".to_string())?;

    if !resp.status().is_success() {
        let code = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(translate_sf_error(code.as_u16(), &err_body));
    }

    let val: Value = resp
        .json()
        .await
        .map_err(|_| "解析克隆响应失败".to_string())?;
    let uri = val
        .get("uri")
        .and_then(|v| v.as_str())
        .or_else(|| val.pointer("/result/uri").and_then(|v| v.as_str()))
        .or_else(|| val.pointer("/data/uri").and_then(|v| v.as_str()))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "接口未返回有效的音色 URI".to_string())?;

    Ok(uri.to_string())
}

/// 获取硅基流动账号下已克隆的自定义音色列表。
pub async fn list_custom_voices_impl(
    api_key: &str,
    base_url: &str,
) -> Result<Vec<CustomVoiceItem>, String> {
    let secret=crate::core::secret_store::reveal(api_key,base_url)?;
    let key = secret.trim();
    if key.is_empty() {
        return Err("请先填写硅基流动 API Key".to_string());
    }

    let endpoint = format!("{}/audio/voice/list", normalize_api_base(base_url));
    check_external_api_rate_limit("list_voices")?;
    let client = build_safe_http_client(&endpoint, 15, false)?;

    let resp = client
        .get(&endpoint)
        .bearer_auth(key)
        .send()
        .await
        .map_err(|_| "拉取自定义音色列表失败".to_string())?;

    if !resp.status().is_success() {
        let code = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(translate_sf_error(code.as_u16(), &err_body));
    }

    let val: Value = resp
        .json()
        .await
        .map_err(|_| "解析音色列表失败".to_string())?;
    let arr = val
        .get("result")
        .or_else(|| val.get("data"))
        .or_else(|| val.get("results"))
        .and_then(|v| v.as_array())
        .or_else(|| val.as_array());

    let Some(items) = arr else {
        return Ok(Vec::new());
    };

    let list = items
        .iter()
        .filter_map(|item| {
            let uri = item.get("uri")?.as_str()?.trim().to_string();
            if uri.is_empty() {
                return None;
            }
            let model = item
                .get("model")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let custom_name = item
                .get("customName")
                .or_else(|| item.get("custom_name"))
                .and_then(|v| v.as_str())
                .unwrap_or("custom")
                .to_string();
            let text = item
                .get("text")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            Some(CustomVoiceItem {
                model,
                custom_name,
                text,
                uri,
            })
        })
        .collect();

    Ok(list)
}

/// 删除硅基流动自定义音色。
pub async fn delete_custom_voice_impl(
    api_key: &str,
    base_url: &str,
    uri: &str,
) -> Result<(), String> {
    let secret=crate::core::secret_store::reveal(api_key,base_url)?;
    let key = secret.trim();
    if key.is_empty() {
        return Err("请先填写硅基流动 API Key".to_string());
    }
    let u = uri.trim();
    if u.is_empty() {
        return Err("音色 URI 不能为空".to_string());
    }

    let endpoint = format!("{}/audio/voice/deletions", normalize_api_base(base_url));
    check_external_api_rate_limit("delete_voice")?;
    let client = build_safe_http_client(&endpoint, 15, false)?;

    let resp = client
        .post(&endpoint)
        .bearer_auth(key)
        .json(&json!({ "uri": u }))
        .send()
        .await
        .map_err(|_| "删除自定义音色失败".to_string())?;

    if !resp.status().is_success() {
        let code = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(translate_sf_error(code.as_u16(), &err_body));
    }

    Ok(())
}
