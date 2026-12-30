use super::net::{build_http_client, check_external_api_rate_limit};
use crate::core::{
    config::{AiConfig, AppConfig},
    state::PetState,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Profiles<T> {
    pub active: String,
    pub bindings: HashMap<String, String>,
    pub items: Vec<T>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct AiProfile {
    pub id: String,
    pub name: String,
    #[serde(alias = "base_url")]
    pub base_url: String,
    #[serde(alias = "api_key")]
    pub api_key: String,
    pub model: String,
    #[serde(alias = "is_vision_model")]
    pub is_vision_model: bool,
}
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum Driver {
    #[default]
    #[serde(alias = "edge_tts")]
    WebSpeech,
    Siliconflow,
    OpenaiCompat,
    CustomHttp,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct TtsProfile {
    pub id: String,
    pub name: String,
    pub driver: Driver,
    #[serde(alias = "base_url")]
    pub base_url: String,
    #[serde(alias = "api_key")]
    pub api_key: String,
    pub model: String,
    pub voice: String,
    pub method: String,
    pub extra: String,
}

pub trait Identity {
    fn id(&self) -> &str;
}
impl Identity for AiProfile {
    fn id(&self) -> &str {
        &self.id
    }
}
impl Identity for TtsProfile {
    fn id(&self) -> &str {
        &self.id
    }
}
impl<T: Identity> Profiles<T> {
    pub fn resolve(&self, skin: &str) -> Option<&T> {
        let find = |id: &String| self.items.iter().find(|p| p.id() == id);
        self.bindings
            .get(skin)
            .and_then(find)
            .or_else(|| find(&self.active))
            .or_else(|| self.items.first())
    }
}
impl AiConfig {
    pub fn migrate(&mut self) {
        if self.profiles.items.is_empty() {
            self.profiles.active = "default".into();
            self.profiles.items.push(AiProfile {
                id: "default".into(),
                name: format!("默认 · {}", self.provider),
                base_url: self.base_url.clone(),
                api_key: std::mem::take(&mut self.api_key),
                model: self.model.clone(),
                is_vision_model: self.is_vision_model,
            });
        }
    }
}
impl AppConfig {
    pub fn migrate_voice(&mut self) {
        if !self.tts_profiles.items.is_empty() {
            return;
        }
        let legacy = !self.tts_cloud_api_key.is_empty()
            || self.tts_cloud_base_url != AppConfig::default().tts_cloud_base_url
            || self.tts_cloud_model != AppConfig::default().tts_cloud_model
            || self.tts_cloud_voice != AppConfig::default().tts_cloud_voice;
        if legacy {
            self.tts_profiles.items.push(TtsProfile {
                id: "legacy".into(),
                name: "原有语音".into(),
                driver: Driver::Siliconflow,
                base_url: self.tts_cloud_base_url.clone(),
                api_key: std::mem::take(&mut self.tts_cloud_api_key),
                model: self.tts_cloud_model.clone(),
                voice: self.tts_cloud_voice.clone(),
                method: "POST".into(),
                extra: "{}".into(),
            });
        }
        self.tts_profiles.items.push(TtsProfile {
            id: "offline".into(),
            name: "本机离线语音".into(),
            method: "POST".into(),
            extra: "{}".into(),
            ..Default::default()
        });
        self.tts_profiles.active = self.tts_profiles.items[0].id.clone();
    }
}
impl PetState {
    pub fn selected_ai(&self) -> AiConfig {
        let skin = self.skin.lock().unwrap().id.clone();
        self.ai_for_skin(&skin)
    }

    pub fn ai_for_skin(&self, skin: &str) -> AiConfig {
        let mut cfg = self.ai_config.lock().unwrap().clone();
        if let Some(p) = cfg.profiles.resolve(skin) {
            cfg.base_url = p.base_url.clone();
            cfg.model = p.model.clone();
            cfg.api_key = p.api_key.clone();
            cfg.is_vision_model = p.is_vision_model;
        }
        cfg
    }
}

#[tauri::command]
pub async fn fetch_ai_models(base_url: String, api_key: String) -> Result<Vec<String>, String> {
    let root = base_url
        .trim()
        .trim_end_matches('/')
        .trim_end_matches("/chat/completions");
    let url = format!("{root}/models");
    check_external_api_rate_limit("models")?;
    let mut req = build_http_client(&url, 15, false)?.get(&url);
    if !api_key.trim().is_empty() {
        req = req.bearer_auth(crate::core::secret_store::reveal(&api_key, &base_url)?.trim());
    }
    let resp = req.send().await.map_err(|_| "无法连接模型服务")?;
    if !resp.status().is_success() {
        return Err(format!("模型列表 HTTP {}", resp.status().as_u16()));
    }
    #[derive(Deserialize)]
    struct Model {
        id: String,
    }
    #[derive(Deserialize)]
    struct Models {
        data: Vec<Model>,
    }
    let mut ids: Vec<_> = resp
        .json::<Models>()
        .await
        .map_err(|_| "模型列表格式不兼容，请手动输入")?
        .data
        .into_iter()
        .map(|m| m.id)
        .collect();
    ids.sort();
    ids.dedup();
    Ok(ids)
}

#[test]
fn free_profiles_only_seed_empty_installations() {
    let mut cfg = AppConfig::default();
    cfg.migrate_voice();
    assert_eq!(cfg.tts_profiles.active, "offline");
    assert_eq!(cfg.tts_profiles.items.len(), 1);
    assert_eq!(cfg.tts_profiles.resolve("").unwrap().driver, Driver::WebSpeech);
    let before = serde_json::to_value(&cfg.tts_profiles).unwrap();
    cfg.migrate_voice();
    assert_eq!(before, serde_json::to_value(&cfg.tts_profiles).unwrap());
}

#[test]
fn legacy_voice_preserves_settings() {
    let mut profile = serde_json::json!({"id":"old","driver":"edge_tts","voice":"custom","name":"原名",
        "method":"POST","apiKey":"","model":"","baseUrl":"","extra":"{}"});
    let loaded: TtsProfile = serde_json::from_value(profile.clone()).unwrap();
    profile["driver"] = "web_speech".into();
    assert_eq!(serde_json::to_value(loaded).unwrap(), profile);
}
