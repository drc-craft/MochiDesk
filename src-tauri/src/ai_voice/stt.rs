use super::net::{check_external_api_rate_limit, shared_client};
use crate::{core::secret_store::reveal, PetState};
use reqwest::{
    multipart::{Form, Part},
    Url,
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SttConfig {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub language: String,
    pub shortcut_ptt: String,
    pub auto_send: bool,
}

impl std::fmt::Debug for SttConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SttConfig [redacted]")
    }
}

impl Default for SttConfig {
    fn default() -> Self {
        Self {
            base_url: "https://api.siliconflow.cn/v1".into(),
            api_key: String::new(),
            model: "FunAudioLLM/SenseVoiceSmall".into(),
            language: "zh".into(),
            shortcut_ptt: "Alt+M".into(),
            auto_send: true,
        }
    }
}

fn endpoint(base: &str) -> Result<(Url, bool), String> {
    let url = Url::parse(base.trim()).map_err(|_| "请检查语音输入地址")?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(url.scheme() == "https" || local && url.scheme() == "http")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.host().is_none()
    {
        return Err("请使用 HTTPS 或本机回环地址，不要在地址中填写密钥".into());
    }
    Ok((url, local))
}

pub struct Plan {
    url: String,
    key: String,
    pub source: String,
    cfg: SttConfig,
}

fn matching(url: &Url, base: &str, key: &str) -> bool {
    !key.trim().is_empty() && endpoint(base).is_ok_and(|(other, _)| other.origin() == url.origin())
}

pub fn prepare(state: &PetState, cfg: SttConfig) -> Result<Plan, String> {
    let (url, local) = endpoint(&cfg.base_url)?;
    if cfg.model.trim().is_empty() {
        return Err("请填写语音识别模型".into());
    }
    let (key, source) = if !cfg.api_key.trim().is_empty() {
        (
            reveal(&cfg.api_key, &cfg.base_url)?,
            "使用独立语音输入密钥".into(),
        )
    } else if local {
        (String::new(), "本机服务 · 免密钥".into())
    } else {
        let skin = state.skin.lock().unwrap().id.clone();
        let tts = state.tts_profiles.lock().unwrap().clone();
        let ai = state.ai_config.lock().unwrap().profiles.clone();
        let mut candidates = tts
            .resolve(&skin)
            .into_iter()
            .chain(&tts.items)
            .map(|p| (&p.base_url, &p.api_key))
            .chain(
                ai.resolve(&skin)
                    .into_iter()
                    .chain(&ai.items)
                    .map(|p| (&p.base_url, &p.api_key)),
            );
        let (base, secret) = candidates
            .find(|(base, key)| matching(&url, base, key))
            .ok_or(
            "请填写硅基流动密钥，或使用本机 Whisper / SenseVoice 服务。也可在聊天框按 Win+H 听写。",
        )?;
        let provider = match url.host_str() {
            Some("api.siliconflow.cn") => "硅基流动",
            host => host.unwrap_or_default(),
        };
        (
            reveal(secret, base)?,
            format!("当前将自动复用{provider}密钥"),
        )
    };
    Ok(Plan {
        url: format!(
            "{}/audio/transcriptions",
            url.as_str().trim_end_matches('/')
        ),
        key,
        source,
        cfg,
    })
}

impl Plan {
    pub async fn transcribe(self, wav: Vec<u8>) -> Result<String, String> {
        check_external_api_rate_limit("stt")?;
        // Never follow redirects with microphone data.
        let client = shared_client(&self.url, 15, false, true)?;
        let file = Part::bytes(wav)
            .file_name("speech.wav")
            .mime_str("audio/wav")
            .map_err(|_| "音频封装失败")?;
        let mut form = Form::new()
            .part("file", file)
            .text("model", self.cfg.model.trim().to_owned());
        if !self.cfg.language.trim().is_empty() {
            form = form.text("language", self.cfg.language.trim().to_owned());
        }
        let mut req = client.post(self.url).multipart(form);
        if !self.key.is_empty() {
            req = req.bearer_auth(self.key.trim());
        }
        let resp = req
            .send()
            .await
            .map_err(|_| "语音识别连接失败，请检查网络或服务地址")?;
        if !resp.status().is_success() {
            return Err(format!(
                "语音识别失败（HTTP {}），请检查模型与密钥",
                resp.status().as_u16()
            ));
        }
        #[derive(Deserialize)]
        struct Transcript {
            text: String,
        }
        let body: Transcript = resp.json().await.map_err(|_| "识别服务未返回有效文字")?;
        let text = body.text.trim();
        if text.is_empty() {
            return Err("没听清，请再说一次".into());
        }
        Ok(text.to_owned())
    }
}

#[test]
fn stt_defaults_and_origin_scope() {
    let cfg: SttConfig = serde_json::from_str("{}").unwrap();
    assert!(cfg.auto_send);
    assert_eq!(cfg.shortcut_ptt, "Alt+M");
    let (url, _) = endpoint(&cfg.base_url).unwrap();
    assert!(matching(
        &url,
        "https://api.siliconflow.cn/other",
        "fixture"
    ));
    assert!(!matching(
        &url,
        "https://api.siliconflow.cn:8443",
        "fixture"
    ));
    assert!(!matching(
        &url,
        "https://api.siliconflow.cn.example.org",
        "fixture"
    ));
    assert!(endpoint("http://localhost.example.org").is_err());
    assert!(endpoint("http://127.0.0.1:8000/v1").unwrap().1);
}

#[test]
fn prefers_same_origin_voice_then_ai_but_never_reuses_for_loopback() {
    use crate::core::config::{AiConfig, AppConfig};
    let mut cfg = AppConfig::default();
    cfg.tts_cloud_api_key = "tts-fixture".into();
    cfg.tts_cloud_base_url = cfg.stt.base_url.clone();
    cfg.migrate_voice();
    let mut ai = AiConfig {
        api_key: "ai-fixture".into(),
        base_url: cfg.stt.base_url.clone(),
        ..Default::default()
    };
    ai.migrate();
    let state = PetState::from_configs(&cfg, ai);
    assert_eq!(prepare(&state, cfg.stt.clone()).unwrap().key, "tts-fixture");
    state.tts_profiles.lock().unwrap().items.clear();
    assert_eq!(prepare(&state, cfg.stt.clone()).unwrap().key, "ai-fixture");
    cfg.stt.base_url = "http://127.0.0.1:8000/v1".into();
    assert!(prepare(&state, cfg.stt).unwrap().key.is_empty());
}

#[tokio::test]
async fn sends_multipart_to_local_transcriber() {
    use std::{
        io::{Read, Write},
        net::TcpListener,
        time::Duration,
    };
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!(
        "http://{}/v1/audio/transcriptions",
        listener.local_addr().unwrap()
    );
    let server = std::thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let mut data = Vec::new();
        let mut buf = [0u8; 4096];
        loop {
            let n = socket.read(&mut buf).unwrap();
            assert!(n > 0);
            data.extend_from_slice(&buf[..n]);
            let request = String::from_utf8_lossy(&data);
            if let Some((head, body)) = request.split_once("\r\n\r\n") {
                let len = head
                    .lines()
                    .find_map(|l| {
                        l.to_lowercase()
                            .strip_prefix("content-length: ")?
                            .parse::<usize>()
                            .ok()
                    })
                    .unwrap();
                if body.len() >= len {
                    break;
                }
            }
        }
        let req = String::from_utf8(data).unwrap();
        assert!(req.starts_with("POST /v1/audio/transcriptions "));
        assert!(req.contains("speech.wav") && req.contains("audio/wav") && req.contains("RIFF"));
        assert!(req.contains("SenseVoiceSmall") && req.contains("language") && req.contains("zh"));
        assert!(!req.to_lowercase().contains("authorization:"));
        let body = r#"{"text":"  你好  "}"#;
        write!(
            socket,
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        )
        .unwrap();
    });
    let plan = Plan {
        url,
        key: String::new(),
        source: String::new(),
        cfg: SttConfig::default(),
    };
    assert_eq!(plan.transcribe(b"RIFF".to_vec()).await.unwrap(), "你好");
    server.join().unwrap();
}
