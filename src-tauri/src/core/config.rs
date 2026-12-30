use crate::ai_voice::providers::{Profiles,AiProfile,TtsProfile};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

// 默认角色逻辑尺寸（顶部气泡安全区至少 124px）
pub const DEFAULT_LOGICAL_SIZE: u32 = 260;
pub const MIN_LOGICAL_SIZE: u32 = 160;
pub const MAX_LOGICAL_SIZE: u32 = 560;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum DockMode {
    #[default]
    Free,
    Taskbar,
    EdgeLeft,
    EdgeRight,
    WindowTop,
}

pub fn default_privacy_keywords() -> Vec<String> {
    vec![
        "1password".to_string(),
        "bitwarden".to_string(),
        "keepass".to_string(),
        "密码".to_string(),
        "登录".to_string(),
    ]
}

fn default_true() -> bool {
    true
}

fn default_tts_cloud_base_url() -> String {
    "https://api.siliconflow.cn/v1".to_string()
}

fn default_tts_cloud_model() -> String {
    "FunAudioLLM/CosyVoice2-0.5B".to_string()
}

fn default_tts_cloud_voice() -> String {
    "diana".to_string()
}

fn default_tts_speed() -> f32 {
    1.05
}

fn default_tts_volume() -> f32 {
    0.85
}

fn default_shortcut_chat() -> String {
    "Alt+Space".to_string()
}

fn default_shortcut_snip() -> String {
    "Alt+S".to_string()
}

fn default_shortcut_privacy() -> String {
    "Alt+P".to_string()
}

fn default_shortcut_ghost() -> String {
    "Alt+G".to_string()
}

fn default_shortcut_hide() -> String {
    "Alt+H".to_string()
}

fn default_music_mode() -> String {
    "auto".to_string()
}

fn default_drum_bpm_threshold() -> u32 {
    135
}

fn default_music_entry_delay_secs() -> f32 {
    5.0
}

fn default_motion_intensity() -> f32 {
    1.0
}

fn default_global_scale() -> f32 {
    1.0
}

fn default_music_badge_mode() -> String {
    "hover".to_string()
}

fn default_idle_rest_mins() -> u32 {
    3
}

fn default_idle_sleep_mins() -> u32 {
    15
}

fn default_ide_focus_delay_secs() -> u32 {
    12
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct StageOptions {
    #[serde(default = "default_true")]
    pub always_on_top: bool,
    #[serde(default = "default_true")]
    pub rhythm: bool,
    pub watch: bool,
    pub capture: bool,
    pub alarm: bool,
    pub theatre_voice: bool,
}

impl Default for StageOptions {
    fn default() -> Self {
        Self { always_on_top: true, rhythm: true, watch: false, capture: false, alarm: false, theatre_voice: false }
    }
}

fn default_poke_tolerance() -> String {
    "standard".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AppConfig {
    pub stage: StageOptions,
    #[serde(default)]
    pub bridge: crate::bridge::Config,
    #[serde(default)]
    pub screen_watch: crate::perception::screen_watch::ScreenWatchConfig,
    #[serde(flatten)]
    pub appearance: Appearance,
    pub stt: crate::ai_voice::stt::SttConfig,
    pub tts_profiles: Profiles<TtsProfile>,
    pub active_skin_id: String,
    pub use_skin_voice: bool,
    pub logical_size: u32,
    pub window_x: Option<i32>,
    pub window_y: Option<i32>,
    pub dock_mode: DockMode,
    #[serde(default = "default_true")]
    pub gravity_enabled: bool,
    #[serde(default)]
    pub double_copy_enabled: bool,
    #[serde(default)]
    pub capture_enabled: bool,
    #[serde(default)]
    pub alarm_report_enabled: bool,
    #[serde(default = "default_true")]
    pub music_dance_enabled: bool,
    // 默认静音，仅当用户主动开启并填入有效云端 TTS Key 时发声
    #[serde(default)]
    pub tts_enabled: bool,
    #[serde(default)]
    pub tts_rate: i32, // 兼容旧配置 (-50..=50 %)
    #[serde(default = "default_tts_speed")]
    pub tts_speed: f32, // 0.5..=2.0，默认 1.05
    #[serde(default = "default_tts_volume")]
    pub tts_volume: f32, // 0.0..=1.0，默认 0.85
    #[serde(default = "default_true")]
    pub tts_mute_when_music: bool, // 听歌时自动避让静音（被动气泡）
    #[serde(default)]
    pub auto_chat_enabled: bool, // 闲置 30 分钟偶尔主动搭话
    #[serde(default = "default_true")]
    pub mouse_follow_enabled: bool, // 眼神/头部骨骼跟随鼠标
    #[serde(default)]
    pub hide_on_fullscreen: bool, // 前台全屏应用/游戏时自动隐藏桌宠（默认关闭）
    // === 律动与作息调校 ===
    #[serde(default = "default_music_mode")]
    pub music_mode: String, // "auto" | "chill_only" | "off"
    #[serde(default = "default_drum_bpm_threshold")]
    pub drum_bpm_threshold: u32, // 90..=200 BPM
    #[serde(default = "default_music_entry_delay_secs")]
    pub music_entry_delay_secs: f32, // 2.0..=12.0 秒
    #[serde(default = "default_motion_intensity")]
    pub motion_intensity: f32, // 0.2..=1.5
    #[serde(default = "default_global_scale")]
    pub global_scale: f32, // 0.7..=1.4
    #[serde(default)]
    pub show_hw_capsule: bool, // 底部 CPU/RAM 胶囊（默认关闭）
    #[serde(default = "default_music_badge_mode")]
    pub music_badge_mode: String, // "hover" | "always" | "hidden"
    #[serde(default = "default_idle_rest_mins")]
    pub idle_rest_mins: u32, // 1..=15 分钟
    #[serde(default = "default_idle_sleep_mins")]
    pub idle_sleep_mins: u32, // 5..=60 分钟
    #[serde(default = "default_true")]
    pub late_night_sleep_enabled: bool, // 23:30 ~ 07:00 偏爱睡觉
    #[serde(default = "default_true")]
    pub ide_focus_enabled: bool, // IDE 专注陪伴
    #[serde(default = "default_ide_focus_delay_secs")]
    pub ide_focus_delay_secs: u32, // 3..=60 秒
    #[serde(default = "default_poke_tolerance")]
    pub poke_tolerance: String, // "gentle" | "standard" | "feisty"
    #[serde(default = "default_true")]
    pub ambient_vfx_enabled: bool, // 程序化氛围粒子小特效（默认开启）
    #[serde(default = "default_tts_cloud_base_url")]
    #[serde(skip_serializing, alias="tts_cloud_base_url")]
    pub tts_cloud_base_url: String,
    #[serde(default)]
    #[serde(skip_serializing, alias="tts_cloud_api_key")]
    pub tts_cloud_api_key: String,
    #[serde(default = "default_tts_cloud_model")]
    #[serde(skip_serializing, alias="tts_cloud_model")]
    pub tts_cloud_model: String,
    #[serde(default = "default_tts_cloud_voice")]
    #[serde(skip_serializing, alias="tts_cloud_voice")]
    pub tts_cloud_voice: String,
    #[serde(default = "default_shortcut_chat")]
    pub shortcut_chat: String,
    #[serde(default = "default_shortcut_snip")]
    pub shortcut_snip: String,
    #[serde(default = "default_shortcut_privacy")]
    pub shortcut_privacy: String,
    #[serde(default = "default_shortcut_ghost")]
    pub shortcut_ghost: String,
    #[serde(default = "default_shortcut_hide")]
    pub shortcut_hide: String,
    #[serde(default = "default_privacy_keywords")]
    pub privacy_keywords: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Appearance {
    pub hub_theme: HubTheme,
    pub cursor_override: String,
    pub bubble_scale: u32,
    pub show_chat_button: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct HubTheme {
    pub mode: String,
    pub preset: String,
    pub accent: String,
    pub base: String,
    pub radius: u8,
    pub opacity: u8,
    pub density: String,
    pub font_scale: u8,
    pub background: String,
    pub blur: u8,
}

impl Default for HubTheme {
    fn default() -> Self {
        Self {
            mode: "skin".into(),
            preset: "ocean".into(),
            accent: "#38bdf8".into(),
            base: "ink".into(),
            radius: 14,
            opacity: 82,
            density: "standard".into(),
            font_scale: 100,
            background: String::new(),
            blur: 8,
        }
    }
}

impl Default for Appearance {
    fn default() -> Self {
        Self { hub_theme: HubTheme::default(), cursor_override: "skin".into(), bubble_scale: 100, show_chat_button: true }
    }
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            bridge: Default::default(),
            screen_watch: Default::default(),
            stt: Default::default(),
            tts_profiles: Profiles::default(),
            active_skin_id: "gemini_classic".into(),
            use_skin_voice: false,
            logical_size: DEFAULT_LOGICAL_SIZE,
            window_x: None,
            window_y: None,
            dock_mode: DockMode::Free,
            gravity_enabled: true,
            double_copy_enabled: false,
            stage: StageOptions::default(),
            capture_enabled: false,
            alarm_report_enabled: false,
            music_dance_enabled: true,
            tts_enabled: false,
            tts_rate: 0,
            tts_speed: default_tts_speed(),
            tts_volume: default_tts_volume(),
            tts_mute_when_music: true,
            auto_chat_enabled: false,
            mouse_follow_enabled: true,
            hide_on_fullscreen: false,
            music_mode: default_music_mode(),
            drum_bpm_threshold: default_drum_bpm_threshold(),
            music_entry_delay_secs: default_music_entry_delay_secs(),
            motion_intensity: default_motion_intensity(),
            appearance: Appearance::default(),
            global_scale: default_global_scale(),
            show_hw_capsule: false,
            music_badge_mode: default_music_badge_mode(),
            idle_rest_mins: default_idle_rest_mins(),
            idle_sleep_mins: default_idle_sleep_mins(),
            late_night_sleep_enabled: true,
            ide_focus_enabled: true,
            ide_focus_delay_secs: default_ide_focus_delay_secs(),
            poke_tolerance: default_poke_tolerance(),
            ambient_vfx_enabled: true,
            tts_cloud_base_url: default_tts_cloud_base_url(),
            tts_cloud_api_key: String::new(),
            tts_cloud_model: default_tts_cloud_model(),
            tts_cloud_voice: default_tts_cloud_voice(),
            shortcut_chat: default_shortcut_chat(),
            shortcut_snip: default_shortcut_snip(),
            shortcut_privacy: default_shortcut_privacy(),
            shortcut_ghost: default_shortcut_ghost(),
            shortcut_hide: default_shortcut_hide(),
            privacy_keywords: default_privacy_keywords(),
        }
    }
}

/// AI 接口配置（默认预置 DeepSeek，绝不硬编码任何 API Key）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AiConfig {
    pub profiles: Profiles<AiProfile>,
    #[serde(skip_serializing, alias="provider")]
    pub provider: String,
    #[serde(skip_serializing, alias="base_url")]
    pub base_url: String,
    #[serde(skip_serializing, alias="api_key")]
    pub api_key: String,
    #[serde(skip_serializing, alias="model")]
    pub model: String,
    #[serde(skip_serializing, alias="is_vision_model")]
    pub is_vision_model: bool,
    pub custom_persona: String,
}

impl Default for AiConfig {
    fn default() -> Self {
        Self {
            profiles: Profiles::default(),
            provider: "deepseek".to_string(),
            base_url: "https://api.deepseek.com/v1".to_string(),
            api_key: String::new(),
            model: "deepseek-chat".to_string(),
            is_vision_model: false,
            custom_persona: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryItem {
    pub id: String,
    pub content: String,
    pub created_at: u64,
    #[serde(default)]
    pub pinned: bool,
    // Older records have no provenance. Preserve them as potentially handwritten.
    #[serde(default = "default_true")]
    pub manual: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderItem {
    pub id: String,
    pub text: String,
    pub trigger_at_unix: u64,
    pub created_at_unix: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShelfItem {
    pub id: String,
    pub kind: String, // "file" | "text"
    pub title: String,
    pub content: String,
    pub created_at: u64,
}

fn home() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn data_dir() -> PathBuf {
    home().join(".mochidesk")
}

static WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub(crate) fn publish(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let tmp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    fs::create_dir_all(path.parent().unwrap())?;
    let result = (|| {
        let mut file = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}

pub(crate) fn atomic_write_json<T: Serialize>(filename: &str, value: &T) {
    let _ = try_write(filename,value);
}
pub(crate) fn try_write<T: Serialize>(filename: &str, value: &T) -> Result<(), String> {
    let _guard = WRITE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = data_dir().join(filename);
    let result = serde_json::to_vec_pretty(value)
        .map_err(std::io::Error::other)
        .and_then(|bytes| publish(&path, &bytes));
    result.map_err(|_|{eprintln!("保存 {filename} 失败");"配置保存失败，请检查目录权限".into()})
}

fn read_compatible<T: for<'de> Deserialize<'de> + Default>(
    home: &std::path::Path,
    filename: &str,
) -> T {
    let _guard = WRITE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = home.join(".mochidesk").join(filename);
    match fs::read(&path) {
        Ok(bytes) => {
            if let Ok(value) = serde_json::from_slice(&bytes) {
                return value;
            }
            let backup = path.with_extension(format!("{}.invalid", uuid::Uuid::new_v4()));
            let backup_result = if matches!(filename,"config.json"|"ai_config.json"){
                super::secret_store::backup(&bytes).map_err(std::io::Error::other).and_then(|b|publish(&backup,&b))
            } else {publish(&backup,&bytes)};
            if let Err(err) = backup_result {
                eprintln!("备份 {filename} 失败: {err}");
            }
            eprintln!("{filename} 无法解析，尝试兼容读取");
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => (),
        Err(err) => eprintln!("读取 {filename} 失败: {err}"),
    }
    let Ok(bytes) = fs::read(home.join(".star-cat-pet").join(filename)) else {
        return T::default();
    };
    let Ok(value) = serde_json::from_slice(&bytes) else {
        return T::default();
    };
    if !path.exists() && !matches!(filename,"config.json"|"ai_config.json") {
        if let Err(err) = publish(&path, &bytes) {
            eprintln!("迁移 {filename} 失败，使用旧文件: {err}");
        }
    }
    value
}

fn read_json_or_default<T: for<'de> Deserialize<'de> + Default>(filename: &str) -> T {
    read_compatible(&home(), filename)
}

pub fn load_config() -> AppConfig {
    let mut cfg: AppConfig = read_json_or_default("config.json");
    cfg.screen_watch.normalize();
    cfg.logical_size = cfg.logical_size.clamp(MIN_LOGICAL_SIZE, MAX_LOGICAL_SIZE);
    cfg.tts_rate = cfg.tts_rate.clamp(-50, 50);
    if !cfg.tts_speed.is_finite() {
        cfg.tts_speed = default_tts_speed();
    }
    cfg.tts_speed = cfg.tts_speed.clamp(0.5, 2.0);
    if !cfg.tts_volume.is_finite() {
        cfg.tts_volume = default_tts_volume();
    }
    cfg.tts_volume = cfg.tts_volume.clamp(0.0, 1.0);
    if cfg.tts_cloud_base_url.trim().is_empty() {
        cfg.tts_cloud_base_url = default_tts_cloud_base_url();
    }
    if cfg.tts_cloud_model.trim().is_empty() {
        cfg.tts_cloud_model = default_tts_cloud_model();
    }
    if cfg.tts_cloud_voice.trim().is_empty() {
        cfg.tts_cloud_voice = default_tts_cloud_voice();
    }
    if cfg.privacy_keywords.is_empty() {
        cfg.privacy_keywords = default_privacy_keywords();
    }
    if !matches!(
        cfg.music_mode.as_str(),
        "auto" | "chill_only" | "off"
    ) {
        cfg.music_mode = default_music_mode();
    }
    cfg.drum_bpm_threshold = cfg.drum_bpm_threshold.clamp(90, 200);
    if !cfg.music_entry_delay_secs.is_finite() {
        cfg.music_entry_delay_secs = default_music_entry_delay_secs();
    }
    cfg.music_entry_delay_secs = cfg.music_entry_delay_secs.clamp(2.0, 12.0);
    if !cfg.motion_intensity.is_finite() {
        cfg.motion_intensity = default_motion_intensity();
    }
    cfg.motion_intensity = cfg.motion_intensity.clamp(0.2, 1.5);
    if !cfg.global_scale.is_finite() {
        cfg.global_scale = default_global_scale();
    }
    cfg.global_scale = cfg.global_scale.clamp(0.7, 1.4);
    if !matches!(cfg.music_badge_mode.as_str(), "hover" | "always" | "hidden") {
        cfg.music_badge_mode = default_music_badge_mode();
    }
    cfg.idle_rest_mins = cfg.idle_rest_mins.clamp(1, 15);
    cfg.idle_sleep_mins = cfg.idle_sleep_mins.clamp(5, 60).max(cfg.idle_rest_mins + 1);
    cfg.ide_focus_delay_secs = cfg.ide_focus_delay_secs.clamp(3, 60);
    if !matches!(
        cfg.poke_tolerance.as_str(),
        "gentle" | "standard" | "feisty"
    ) {
        cfg.poke_tolerance = default_poke_tolerance();
    }
    if cfg.secure().expect("无法加密语音配置，已保留原文件") { save_config(&cfg); }
    cfg
}

pub fn save_config(cfg: &AppConfig) {
    atomic_write_json("config.json", cfg);
}

pub fn load_ai_config() -> AiConfig {
    let mut cfg: AiConfig = read_json_or_default("ai_config.json");
    if cfg.secure().expect("无法加密 AI 配置，已保留原文件") { let _ = save_ai_config(&cfg); }
    cfg
}

pub fn save_ai_config(cfg: &AiConfig)->Result<(),String> {
    try_write("ai_config.json", cfg)
}

pub fn memory_guard() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn load_memories() -> Vec<MemoryItem> {
    read_json_or_default("memories.json")
}


pub fn load_reminders() -> Vec<ReminderItem> {
    read_json_or_default("reminders.json")
}

pub fn save_reminders(items: &[ReminderItem]) {
    atomic_write_json("reminders.json", &items);
}

pub fn load_shelf() -> Vec<ShelfItem> {
    read_json_or_default("shelf.json")
}

pub fn save_shelf(items: &[ShelfItem]) {
    atomic_write_json("shelf.json", &items);
}

#[cfg(test)]
#[path="config_tests.rs"]
mod config_tests;
