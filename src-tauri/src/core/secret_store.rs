use super::config::{AiConfig, AppConfig};
use base64::{engine::general_purpose::STANDARD, Engine};
const PREFIX: &str = "dpapi:";
const FAILED: &str = "本机密钥保护失败，请在原 Windows 账户下重试或重新输入密钥";

#[cfg(windows)]
fn transform(input: &[u8], url: &str, encrypt: bool) -> Result<Vec<u8>, String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::*};
    fn blob(bytes: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB {
            cbData: bytes.len() as u32,
            pbData: bytes.as_ptr().cast_mut(),
        }
    }
    let scope = format!("MochiDesk/v1/{}", url.trim().trim_end_matches('/'));
    let entropy = blob(scope.as_bytes());
    let src = blob(input);
    let mut dest = blob(&[]);
    dest.pbData = null_mut();
    // DPAPI owns the returned buffer until LocalFree. No machine scope or interactive prompts.
    unsafe {
        let ok = if encrypt {
            CryptProtectData(
                &src,
                null(),
                &entropy,
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut dest,
            )
        } else {
            CryptUnprotectData(
                &src,
                null_mut(),
                &entropy,
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut dest,
            )
        };
        if ok == 0 || dest.pbData.is_null() {
            return Err(FAILED.into());
        }
        let result = std::slice::from_raw_parts(dest.pbData, dest.cbData as usize).to_vec();
        LocalFree(dest.pbData.cast());
        Ok(result)
    }
}
#[cfg(not(windows))]
fn transform(_: &[u8], _: &str, _: bool) -> Result<Vec<u8>, String> {
    Err(FAILED.into())
}

fn seal(key: &mut String, url: &str) -> Result<bool, String> {
    if key.is_empty() || key.starts_with(PREFIX) {
        return Ok(false);
    }
    let bytes = transform(key.as_bytes(), url, true)?;
    *key = format!("{PREFIX}{}", STANDARD.encode(bytes));
    Ok(true)
}
pub fn reveal(value: &str, url: &str) -> Result<String, String> {
    let Some(encoded) = value.strip_prefix(PREFIX) else {
        return Ok(value.into());
    };
    let bytes = STANDARD.decode(encoded).map_err(|_| FAILED)?;
    String::from_utf8(transform(&bytes, url, false)?).map_err(|_| FAILED.into())
}

impl AiConfig {
    pub fn secure(&mut self) -> Result<bool, String> {
        let mut dirty = self.profiles.items.is_empty() || !self.api_key.is_empty();
        self.migrate();
        self.api_key.clear();
        for p in &mut self.profiles.items {
            dirty |= seal(&mut p.api_key, &p.base_url)?;
        }
        Ok(dirty)
    }
}
impl AppConfig {
    pub fn secure(&mut self) -> Result<bool, String> {
        let mut dirty = self.tts_profiles.items.is_empty() || !self.tts_cloud_api_key.is_empty();
        dirty |= seal(&mut self.stt.api_key, &self.stt.base_url)?;
        self.migrate_voice();
        self.tts_cloud_api_key.clear();
        for p in &mut self.tts_profiles.items {
            dirty |= seal(&mut p.api_key, &p.base_url)?;
        }
        Ok(dirty)
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[test]
    fn migrate_keys_and_roundtrip() {
        let mut ai:AiConfig=serde_json::from_str(r#"{"apiKey":"fixture","baseUrl":"http://localhost:1234/v1","model":"abc","customPersona":"demo"}"#).unwrap();
        assert!(ai.secure().unwrap());
        let raw = serde_json::to_string(&ai).unwrap();
        assert!(!raw.contains("fixture") && raw.contains(PREFIX));
        let mut restored: AiConfig = serde_json::from_str(&raw).unwrap();
        assert!(!restored.secure().unwrap());
        let p = restored.profiles.resolve("").unwrap();
        assert_eq!(reveal(&p.api_key, &p.base_url).unwrap(), "fixture");
        assert!(reveal(&p.api_key, "https://example.org").is_err());
        assert_eq!(restored.custom_persona, "demo");
        let mut cfg: AppConfig = serde_json::from_str(
            r#"{"tts_cloud_api_key":"sample","ttsCloudVoice":"special"}"#,
        )
        .unwrap();
        cfg.stt.api_key = "speech-fixture".into();
        cfg.secure().unwrap();
        assert!(!serde_json::to_string(&cfg).unwrap().contains("speech-fixture"));
        assert_eq!(reveal(&cfg.stt.api_key, &cfg.stt.base_url).unwrap(), "speech-fixture");
        assert!(!serde_json::to_string(&cfg)
            .unwrap()
            .contains("sample"));
        let t = cfg.tts_profiles.resolve("").unwrap();
        assert_eq!(t.voice, "special");
        assert_eq!(reveal(&t.api_key, &t.base_url).unwrap(), "sample");
        cfg.tts_profiles
            .bindings
            .insert("other".into(), "offline".into());
        assert_eq!(cfg.tts_profiles.resolve("other").unwrap().id, "offline");
    }
}

pub fn backup(bytes: &[u8]) -> Result<Vec<u8>, String> {
    transform(bytes, "invalid-backup", true)
}
