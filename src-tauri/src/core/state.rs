//! 全局运行时状态、窗口几何常量、HitMask 位图结构与前后端共享 Payload 定义。

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Pomodoro {
    Idle,
    Running(u64), // Unix deadline
    Paused(u64),  // Remaining seconds
}

use crate::perception::clipboard::ClipboardEntry;
use crate::core::config::{
    load_reminders, load_shelf, save_config, AiConfig, AppConfig, DockMode, ReminderItem, ShelfItem,
};
use crate::perception::sensors::now_unix_ms;
use serde::Serialize;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::menu::{CheckMenuItem, MenuItem};
use tauri::WebviewWindow;

// 动态顶部透明气泡安全区高度：随桌宠尺寸等比放大，至少保留 124px（防高气泡削顶）
pub fn top_safe_area_for(pet_size: u32) -> u32 {
    ((pet_size as f64 * 0.36).round() as u32).max(124)
}

// 动态脚底单行胶囊聊天条高度：严格对齐前端 getChatBarHeightPx
pub fn ui_scale_for(pet_size: u32) -> f64 {
    (pet_size as f64 / 260.0).clamp(0.85, 1.48)
}

pub fn chat_bar_height_for(pet_size: u32) -> u32 {
    (64.0 * ui_scale_for(pet_size)).round() as u32
}

// 精灵画布底边锚点比例（pose_edge_peek 等底部停靠姿态 100% 贴齐任务栏顶边零缝隙）
pub const TASKBAR_FLUSH_RATIO: f64 = 1.0;
pub const DRAG_THRESHOLD_LOGICAL: f64 = 7.0;
pub const DEFAULT_MARGIN_LOGICAL: f64 = 18.0;
pub const TASKBAR_SNAP_DIST_LOGICAL: f64 = 16.0;
pub const EDGE_SNAP_DIST_LOGICAL: f64 = 28.0;
pub const POMODORO_DURATION_SECS: u64 = 25 * 60;
pub const MAX_TEXT_INSPECT_BYTES: u64 = 4 * 1024 * 1024;
pub const MAX_SHELF_ITEMS: usize = 12;

pub const SIZE_PRESETS: &[(u32, &str)] = &[
    (180, "迷你 180px"),
    (260, "标准 260px"),
    (340, "舒适 340px"),
    (440, "大号 440px"),
    (540, "特大 540px"),
];

#[derive(Clone)]
pub struct HitMaskData {
    pub width: usize,
    pub height: usize,
    // 1-bit 位打包掩码（256×256 仅占 8192 字节，60Hz 查询零开销）
    pub packed: Vec<u8>,
}

impl HitMaskData {
    #[inline]
    pub fn is_solid(&self, x: usize, y: usize) -> bool {
        let idx = y * self.width + x;
        let byte_idx = idx >> 3;
        if let Some(byte) = self.packed.get(byte_idx) {
            (byte & (1u8 << (idx & 7))) != 0
        } else {
            false
        }
    }
}

impl Default for HitMaskData {
    fn default() -> Self {
        let w = 256usize;
        let h = 256usize;
        let mut packed = vec![0u8; (w * h).div_ceil(8)];
        for y in 0..h {
            for x in 0..w {
                let dx = (x as f32 + 0.5) / w as f32 - 0.5;
                let dy = (y as f32 + 0.5) / h as f32 - 0.62;
                if dx * dx + dy * dy <= 0.26 * 0.26 {
                    let idx = y * w + x;
                    packed[idx >> 3] |= 1u8 << (idx & 7);
                }
            }
        }
        Self {
            width: w,
            height: h,
            packed,
        }
    }
}

#[derive(Clone, Copy)]
pub struct DragAnchor {
    pub start_cursor_x: i32,
    pub start_cursor_y: i32,
    pub start_win_x: i32,
    pub start_win_y: i32,
    pub moved_past_threshold: bool,
}

pub struct TrayHandles {
    pub last_status: String,
    pub last_hidden: bool,
    pub status_item: MenuItem<tauri::Wry>,
    pub privacy_item: CheckMenuItem<tauri::Wry>,
    pub ghost_item: CheckMenuItem<tauri::Wry>,
    pub hide_item: MenuItem<tauri::Wry>,
    pub autostart_item: CheckMenuItem<tauri::Wry>,
    pub size_items: Vec<(u32, CheckMenuItem<tauri::Wry>)>,
}

use std::sync::Arc;

// Legacy PetState references resolve to the main actor in global services.
pub type PetState = ActorState;
pub struct ActorState {
    pub label: &'static str,
    pub global_scale_bits: AtomicU32,
    pub retired: AtomicBool,
    shared: Arc<SharedState>,
    pub skin: Mutex<crate::core::skin_loader::ActiveSkin>,
    pub hit_mask: Mutex<HitMaskData>,
    pub overlay_phys_rects: Mutex<Vec<(i32, i32, i32, i32)>>,
    pub leased: Arc<AtomicBool>,
    pub menu_open: AtomicBool,
    pub observed: Mutex<Option<std::time::Instant>>,
    pub greeted: Mutex<Option<std::time::Instant>>,
    pub is_dragging: AtomicBool,
    pub is_chat_bar_open: AtomicBool,
    pub interactive_lock: AtomicBool,
    pub chat_animating: AtomicU64,
    pub chat_motion: AtomicU64,
    pub pre_chat_window_y: Mutex<Option<i32>>,
    pub peek: Mutex<crate::desktop::peek::Peek>,
    pub force_sync_cursor_ignore: AtomicBool,
    pub logical_size: AtomicU32,
    pub drag_anchor: Mutex<Option<DragAnchor>>,
    pub auto_perch: Mutex<Option<(u64, std::time::Instant)>>,
    pub roam_epoch: AtomicU64,
    pub perch_epoch: AtomicU64,
    pub dock_mode: Mutex<DockMode>,
}

impl std::ops::Deref for ActorState {
    type Target = SharedState;
    fn deref(&self) -> &SharedState { &self.shared }
}

pub struct SharedState {
    pub stage: Mutex<super::config::StageOptions>,
    pub bridge: crate::bridge::Bridge,
    pub watch: crate::perception::screen_watch::Watch,
    pub use_skin_voice: AtomicBool,
    pub ghost_mode: AtomicBool,
    pub manual_privacy: AtomicBool,
    pub window_privacy: AtomicBool,
    pub gravity_enabled: AtomicBool,
    pub double_copy_enabled: AtomicBool,
    pub capture_enabled: AtomicBool,
    pub alarm_report_enabled: AtomicBool,
    pub music_dance_enabled: AtomicBool,
    pub tts_enabled: AtomicBool,
    pub tts_rate: AtomicI32,
    pub tts_speed_bits: AtomicU32,
    pub tts_volume_bits: AtomicU32,
    pub tts_mute_when_music: AtomicBool,
    pub auto_chat_enabled: AtomicBool,
    pub mouse_follow_enabled: AtomicBool,
    pub hide_on_fullscreen: AtomicBool,
    // 律动与作息调校字段
    pub music_mode: Mutex<String>,
    pub drum_bpm_threshold: AtomicU32,
    pub music_entry_delay_bits: AtomicU32,
    pub motion_intensity_bits: AtomicU32,
    pub appearance: Mutex<super::config::Appearance>,
    pub show_hw_capsule: AtomicBool,
    pub music_badge_mode: Mutex<String>,
    pub idle_rest_mins: AtomicU32,
    pub idle_sleep_mins: AtomicU32,
    pub late_night_sleep_enabled: AtomicBool,
    pub ide_focus_enabled: AtomicBool,
    pub ide_focus_delay_secs: AtomicU32,
    pub poke_tolerance: Mutex<String>,
    pub ambient_vfx_enabled: AtomicBool,
    pub stt: Mutex<crate::ai_voice::stt::SttConfig>,
    pub tts_profiles: Mutex<crate::ai_voice::providers::Profiles<crate::ai_voice::providers::TtsProfile>>,
    pub shortcut_chat: Mutex<String>,
    pub shortcut_snip: Mutex<String>,
    pub shortcut_privacy: Mutex<String>,
    pub shortcut_ghost: Mutex<String>,
    pub shortcut_hide: Mutex<String>,
    pub privacy_keywords: Mutex<Vec<String>>,
    pub is_fullscreen_hidden: AtomicBool,
    pub is_user_hidden: AtomicBool,
    pub is_tts_speaking: AtomicBool,
    pub is_work_focused: AtomicBool,
    pub pomodoro: Mutex<Pomodoro>,
    pub today_coding_secs: AtomicU64,
    pub today_slacking_secs: AtomicU64,
    pub today_pomodoro_count: AtomicU64,
    pub last_activity_ms: AtomicU64,
    pub is_sleepy: AtomicBool,
    pub latest_cpu: AtomicU32,
    pub latest_ram: AtomicU32,
    pub ai_config: Mutex<AiConfig>,
    pub clipboard_history: Mutex<VecDeque<ClipboardEntry>>,
    pub reminders: Mutex<Vec<ReminderItem>>,
    pub shelf_items: Mutex<Vec<ShelfItem>>,
    pub tray_handles: Mutex<Option<TrayHandles>>,
}

impl PetState {
    // 仅从锁内取出句柄副本，菜单调用必须在返回后执行。
    pub fn tray_item<T>(&self, select: impl FnOnce(&TrayHandles) -> &T) -> Option<T>
    where
        T: Clone,
    {
        let guard = self.tray_handles.lock().ok()?;
        Some(select(guard.as_ref()?).clone())
    }

    pub fn playback_paused(&self) -> bool {
        self.is_user_hidden.load(Ordering::Relaxed)
            || self.is_fullscreen_hidden.load(Ordering::Relaxed)
    }

    pub fn from_configs(cfg: &AppConfig, ai_cfg: AiConfig) -> Self {
        let shared = Arc::new(SharedState {
            stage: Mutex::new(cfg.stage),
            bridge: crate::bridge::Bridge::new(cfg.bridge),
            use_skin_voice: AtomicBool::new(cfg.use_skin_voice),
            watch: crate::perception::screen_watch::Watch::new(cfg.screen_watch.clone()),
            ghost_mode: AtomicBool::new(false),
            manual_privacy: AtomicBool::new(false),
            window_privacy: AtomicBool::new(false),
            gravity_enabled: AtomicBool::new(cfg.gravity_enabled),
            double_copy_enabled: AtomicBool::new(cfg.double_copy_enabled),
            capture_enabled: AtomicBool::new(cfg.capture_enabled),
            alarm_report_enabled: AtomicBool::new(cfg.alarm_report_enabled),
            music_dance_enabled: AtomicBool::new(cfg.music_dance_enabled),
            tts_enabled: AtomicBool::new(cfg.tts_enabled),
            tts_rate: AtomicI32::new(cfg.tts_rate),
            tts_speed_bits: AtomicU32::new(cfg.tts_speed.to_bits()),
            tts_volume_bits: AtomicU32::new(cfg.tts_volume.to_bits()),
            tts_mute_when_music: AtomicBool::new(cfg.tts_mute_when_music),
            auto_chat_enabled: AtomicBool::new(cfg.auto_chat_enabled),
            mouse_follow_enabled: AtomicBool::new(cfg.mouse_follow_enabled),
            hide_on_fullscreen: AtomicBool::new(cfg.hide_on_fullscreen),
            music_mode: Mutex::new(cfg.music_mode.clone()),
            drum_bpm_threshold: AtomicU32::new(cfg.drum_bpm_threshold),
            music_entry_delay_bits: AtomicU32::new(cfg.music_entry_delay_secs.to_bits()),
            motion_intensity_bits: AtomicU32::new(cfg.motion_intensity.to_bits()),
            appearance: Mutex::new(cfg.appearance.clone()),
            show_hw_capsule: AtomicBool::new(cfg.show_hw_capsule),
            music_badge_mode: Mutex::new(cfg.music_badge_mode.clone()),
            idle_rest_mins: AtomicU32::new(cfg.idle_rest_mins),
            idle_sleep_mins: AtomicU32::new(cfg.idle_sleep_mins),
            late_night_sleep_enabled: AtomicBool::new(cfg.late_night_sleep_enabled),
            ide_focus_enabled: AtomicBool::new(cfg.ide_focus_enabled),
            ide_focus_delay_secs: AtomicU32::new(cfg.ide_focus_delay_secs),
            poke_tolerance: Mutex::new(cfg.poke_tolerance.clone()),
            ambient_vfx_enabled: AtomicBool::new(cfg.ambient_vfx_enabled),
            stt: Mutex::new(cfg.stt.clone()),
            tts_profiles: Mutex::new(cfg.tts_profiles.clone()),
            shortcut_chat: Mutex::new(cfg.shortcut_chat.clone()),
            shortcut_snip: Mutex::new(cfg.shortcut_snip.clone()),
            shortcut_privacy: Mutex::new(cfg.shortcut_privacy.clone()),
            shortcut_ghost: Mutex::new(cfg.shortcut_ghost.clone()),
            shortcut_hide: Mutex::new(cfg.shortcut_hide.clone()),
            privacy_keywords: Mutex::new(cfg.privacy_keywords.clone()),
            is_fullscreen_hidden: AtomicBool::new(false),
            is_user_hidden: AtomicBool::new(false),
            is_tts_speaking: AtomicBool::new(false),
            is_work_focused: AtomicBool::new(false),
            pomodoro: Mutex::new(Pomodoro::Idle),
            today_coding_secs: AtomicU64::new(0),
            today_slacking_secs: AtomicU64::new(0),
            today_pomodoro_count: AtomicU64::new(0),
            last_activity_ms: AtomicU64::new(now_unix_ms()),
            is_sleepy: AtomicBool::new(false),
            latest_cpu: AtomicU32::new(0),
            latest_ram: AtomicU32::new(0),
            ai_config: Mutex::new(ai_cfg),
            clipboard_history: Mutex::new(VecDeque::new()),
            reminders: Mutex::new(load_reminders()),
            shelf_items: Mutex::new(load_shelf()),
            tray_handles: Mutex::new(None),
        });
        Self::actor("main", shared, &cfg.active_skin_id, cfg.logical_size, cfg.dock_mode, cfg.global_scale)
    }

    pub fn companion(&self, label: &'static str, skin: &str) -> Self {
        Self::actor(label, self.shared.clone(), skin, self.logical_size.load(Ordering::Relaxed), DockMode::Free, self.get_global_scale())
    }

    fn actor(label: &'static str, shared: Arc<SharedState>, skin: &str, size: u32, dock: DockMode, scale: f32) -> Self {
        Self {
            global_scale_bits: AtomicU32::new(scale.to_bits()),
            label, shared, retired: AtomicBool::new(false),
            skin: Mutex::new(crate::core::skin_loader::ActiveSkin::new(skin)),
            hit_mask: Mutex::new(HitMaskData::default()),
            overlay_phys_rects: Mutex::new(Vec::new()),
            leased: Default::default(),
            menu_open: AtomicBool::new(false),
            observed: Mutex::default(),
            greeted: Mutex::default(),
            is_dragging: AtomicBool::new(false),
            is_chat_bar_open: AtomicBool::new(false),
            interactive_lock: AtomicBool::new(false),
            chat_animating: Default::default(),
            chat_motion: AtomicU64::new(0),
            pre_chat_window_y: Mutex::new(None),
            peek: Mutex::default(),
            force_sync_cursor_ignore: AtomicBool::new(false),
            logical_size: AtomicU32::new(size),
            drag_anchor: Mutex::new(None),
            auto_perch: Default::default(),
            roam_epoch: Default::default(),
            perch_epoch: Default::default(),
            dock_mode: Mutex::new(if dock == DockMode::WindowTop { DockMode::Free } else { dock }),
        }
    }

    pub fn get_tts_speed(&self) -> f32 {
        f32::from_bits(self.tts_speed_bits.load(Ordering::Relaxed)).clamp(0.5, 2.0)
    }

    pub fn get_tts_volume(&self) -> f32 {
        f32::from_bits(self.tts_volume_bits.load(Ordering::Relaxed)).clamp(0.0, 1.0)
    }

    pub fn get_music_entry_delay_secs(&self) -> f32 {
        f32::from_bits(self.music_entry_delay_bits.load(Ordering::Relaxed)).clamp(2.0, 12.0)
    }

    pub fn get_motion_intensity(&self) -> f32 {
        f32::from_bits(self.motion_intensity_bits.load(Ordering::Relaxed)).clamp(0.2, 1.5)
    }

    pub fn get_global_scale(&self) -> f32 {
        f32::from_bits(self.global_scale_bits.load(Ordering::Relaxed)).clamp(0.7, 1.4)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InitialStatePayload {
    pub playback_paused: bool,
    pub ghost_mode: bool,
    pub logical_size: u32,
    pub privacy_mode: bool,
    pub gravity_enabled: bool,
    pub double_copy_enabled: bool,
    pub music_dance_enabled: bool,
    pub tts_enabled: bool,
    pub tts_speed: f32,
    pub tts_volume: f32,
    pub tts_mute_when_music: bool,
    pub auto_chat_enabled: bool,
    pub mouse_follow_enabled: bool,
    pub hide_on_fullscreen: bool,
    pub music_mode: String,
    pub drum_bpm_threshold: u32,
    pub music_entry_delay_secs: f32,
    pub motion_intensity: f32,
    pub global_scale: f32,
    #[serde(flatten)]
    pub appearance: super::config::Appearance,
    pub show_hw_capsule: bool,
    pub music_badge_mode: String,
    pub idle_rest_mins: u32,
    pub idle_sleep_mins: u32,
    pub late_night_sleep_enabled: bool,
    pub ide_focus_enabled: bool,
    pub ide_focus_delay_secs: u32,
    pub poke_tolerance: String,
    pub stage: super::config::StageOptions,
    pub watch_enabled: bool,
    pub alarm_report_enabled: bool,
    pub capture_enabled: bool,
    pub shortcut_snip: String,
    pub shortcut_hide: String,
    pub ambient_vfx_enabled: bool,
    pub dock_mode: DockMode,
    pub cpu: u32,
    pub ram: u32,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ChitchatContextPayload {
    pub time_period: String,
    pub window_category: String,
    pub random_memories: Vec<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PrivacyModePayload {
    pub active: bool,
    pub manual: bool,
    pub auto_window: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DragUpdatePayload {
    pub dragging: bool,
    pub logical_dx: f64,
    pub logical_dy: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DroppedFileInfo {
    pub kind: String,
    pub name: String,
    pub size_text: String,
    pub width: Option<usize>,
    pub height: Option<usize>,
    pub lines: Option<usize>,
    pub chars: Option<usize>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SnipResultPayload {
    pub mode: String, // "ocr" | "vision"
    pub text: String,
    pub image_data_url: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DailyStatsPayload {
    pub pomodoro_count: u64,
    pub coding_mins: u64,
    pub slacking_mins: u64,
    pub cpu: u32,
    pub ram: u32,
}

pub fn current_window_logical_height(state: &PetState) -> f64 {
    let s = state.logical_size.load(Ordering::Relaxed);
    let safe = top_safe_area_for(s);
    let extra = if state.is_chat_bar_open.load(Ordering::Relaxed) {
        chat_bar_height_for(s)
    } else {
        0
    };
    (s + safe + extra) as f64
}

pub fn build_app_config(window: &WebviewWindow, state: &PetState) -> AppConfig {
    let pos = state.peek.lock().ok().and_then(|peek| peek.origin())
        .map(|(x, y)| tauri::PhysicalPosition::new(x, y))
        .or_else(|| window.outer_position().ok());
    let dock_mode = state.dock_mode.lock().map(|g| *g).unwrap_or(DockMode::Free);
    AppConfig {
        stage: *state.stage.lock().unwrap(),
        bridge: state.bridge.config(),
        use_skin_voice: state.use_skin_voice.load(Ordering::Relaxed),
        active_skin_id: state.skin.lock().unwrap().id.clone(),
        logical_size: state.logical_size.load(Ordering::Relaxed),
        window_x: pos.map(|p| p.x),
        window_y: state.pre_chat_window_y.lock().ok().and_then(|g| *g).or_else(|| pos.map(|p| p.y)),
        dock_mode: if dock_mode == DockMode::WindowTop { DockMode::Free } else { dock_mode },
        gravity_enabled: state.gravity_enabled.load(Ordering::Relaxed),
        double_copy_enabled: state.double_copy_enabled.load(Ordering::Relaxed),
        capture_enabled: state.capture_enabled.load(Ordering::Relaxed),
        alarm_report_enabled: state.alarm_report_enabled.load(Ordering::Relaxed),
        music_dance_enabled: state.music_dance_enabled.load(Ordering::Relaxed),
        tts_enabled: state.tts_enabled.load(Ordering::Relaxed),
        tts_rate: state.tts_rate.load(Ordering::Relaxed),
        tts_speed: state.get_tts_speed(),
        tts_volume: state.get_tts_volume(),
        tts_mute_when_music: state.tts_mute_when_music.load(Ordering::Relaxed),
        auto_chat_enabled: state.auto_chat_enabled.load(Ordering::Relaxed),
        mouse_follow_enabled: state.mouse_follow_enabled.load(Ordering::Relaxed),
        hide_on_fullscreen: state.hide_on_fullscreen.load(Ordering::Relaxed),
        music_mode: state
            .music_mode
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "auto".to_string()),
        drum_bpm_threshold: state.drum_bpm_threshold.load(Ordering::Relaxed),
        music_entry_delay_secs: state.get_music_entry_delay_secs(),
        motion_intensity: state.get_motion_intensity(),
        global_scale: state.get_global_scale(),
        appearance: state.appearance.lock().unwrap().clone(),
        show_hw_capsule: state.show_hw_capsule.load(Ordering::Relaxed),
        music_badge_mode: state
            .music_badge_mode
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "hover".to_string()),
        idle_rest_mins: state.idle_rest_mins.load(Ordering::Relaxed),
        idle_sleep_mins: state.idle_sleep_mins.load(Ordering::Relaxed),
        late_night_sleep_enabled: state.late_night_sleep_enabled.load(Ordering::Relaxed),
        ide_focus_enabled: state.ide_focus_enabled.load(Ordering::Relaxed),
        ide_focus_delay_secs: state.ide_focus_delay_secs.load(Ordering::Relaxed),
        poke_tolerance: state
            .poke_tolerance
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "standard".to_string()),
        ambient_vfx_enabled: state.ambient_vfx_enabled.load(Ordering::Relaxed),
        screen_watch: state.watch.config(),
        stt: state.stt.lock().unwrap().clone(),
        tts_profiles: state.tts_profiles.lock().unwrap().clone(),
        tts_cloud_api_key: String::new(),
        tts_cloud_base_url: String::new(),
        tts_cloud_model: String::new(),
        tts_cloud_voice: String::new(),
        shortcut_chat: state
            .shortcut_chat
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "Alt+Space".to_string()),
        shortcut_snip: state
            .shortcut_snip
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "Alt+S".to_string()),
        shortcut_privacy: state
            .shortcut_privacy
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "Alt+P".to_string()),
        shortcut_ghost: state
            .shortcut_ghost
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "Alt+G".to_string()),
        shortcut_hide: state
            .shortcut_hide
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "Alt+H".to_string()),
        privacy_keywords: state
            .privacy_keywords
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default(),
    }
}

pub fn persist_config(window: &WebviewWindow, state: &PetState) {
    enqueue_config(window, state, None);
}

type Saved = tokio::sync::oneshot::Sender<()>;

pub async fn persist_landing(window: &WebviewWindow, state: &PetState) {
    let (tx, rx) = tokio::sync::oneshot::channel();
    enqueue_config(window, state, Some(tx));
    let _ = rx.await;
}

fn enqueue_config(window: &WebviewWindow, state: &PetState, done: Option<Saved>) {
    if state.label != "main" {
        return;
    }
    // Serialize disk flushes in snapshot order. Only the patrol task awaits its receipt.
    type Job = (AppConfig, Option<Saved>);
    static WRITER: std::sync::OnceLock<std::sync::mpsc::Sender<Job>> = std::sync::OnceLock::new();
    let writer = WRITER.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::channel::<Job>();
        std::thread::spawn(move || {
            while let Ok((config, receipt)) = rx.recv() {
                save_config(&config);
                if let Some(receipt) = receipt {
                    let _ = receipt.send(());
                }
            }
        });
        tx
    });
    if writer.send((build_app_config(window, state), done)).is_err() {
        eprintln!("configuration writer stopped");
    }
}
