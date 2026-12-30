//! MochiDesk Rust 后端主入口：仅负责模块装配、Tauri 插件与命令注册及后台监控启动。

mod ai_voice;
mod bridge;
mod commands;
mod core;
mod desktop;
mod perception;

pub use crate::core::state::PetState;
pub use crate::desktop::tray::refresh_tray_status;
pub use crate::desktop::window_ops::sync_privacy_state;

use crate::core::config::{load_ai_config, load_config};
use crate::core::state::top_safe_area_for;
use crate::desktop::hit_test::spawn_hit_test_loop;
use crate::desktop::reminders::start_reminder_scheduler;
use crate::desktop::tray::{handle_menu_action, register_all_shortcuts, setup_tray};
use crate::desktop::window_ops::{clamp_window_to_monitor, move_to_primary_bottom_right};
use crate::perception::clipboard::start_clipboard_monitor;
use crate::perception::media::start_wasapi_beat_monitor;
use crate::perception::sensors::{
    start_fullscreen_monitor, start_hardware_monitor, start_pomodoro_ticker,
    start_window_and_idle_monitor,
};
use std::sync::Arc;
use tauri::{LogicalSize, Manager, PhysicalPosition};
use tauri_plugin_autostart::MacosLauncher;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let cfg = load_config();
    let ai_cfg = load_ai_config();
    let pet_state = Arc::new(PetState::from_configs(&cfg, ai_cfg));
    let ctx_state = pet_state.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .manage(core::actors::Actors::new(pet_state.clone()))
        .manage(ai_voice::theatre::Theatre::default())
        .manage(pet_state.clone())
        .on_menu_event(move |app, event| {
            if let Some(action_id) = event.id().as_ref().strip_prefix("ctx:") {
                handle_menu_action(app, &ctx_state, action_id);
            }
        })
        .invoke_handler(tauri::generate_handler![
            ai_voice::theatre::stop_theatre,
            desktop::encounter::observe_main,
            ai_voice::theatre::play_theatre,
            ai_voice::theatre::theatre_ack,
            commands::life::actor_cast,
            commands::life::change_actor_preset,
            core::actors::list_actors,
            core::actors::summon_actor,
            core::actors::dismiss_actor,
            core::actors::change_actor_skin,
            core::actors::hide_actors,
            perception::screen_watch::watch_peek_once,
            perception::screen_watch::toggle_watch_current_window,
            perception::screen_watch::get_screen_watch_status,
            perception::screen_watch::watch_finished,
            bridge::bridge_leased,
            bridge::bridge_status,
            bridge::reset_bridge_token,
            commands::skin::import_mochipack,
            commands::skin::list_skins,
            commands::skin::get_skin,
            commands::life::get_life,
            desktop::roam::life_roam,
            commands::life::save_life_overrides,
            commands::life::reset_life_overrides,
            commands::skin::set_skin,
            commands::skin::read_skin_mask,
            commands::window::get_initial_state,
            commands::window::update_hit_mask,
            commands::window::update_overlay_hit_rects,
            commands::window::notify_user_activity,
            commands::window::set_tts_speaking,
            commands::window::resize_pet_by_delta,
            commands::window::set_pet_size,
            commands::window::set_dock_mode,
            desktop::menu_layout::set_menu_layout,
            commands::window::set_chat_bar_open,
            commands::window::set_interactive_lock,
            commands::window::set_peek_preview_dock,
            commands::window::toggle_pomodoro,
            commands::window::open_hub_window,
            commands::window::open_snipper_window,
            commands::window::cancel_screen_snip,
            commands::window::complete_screen_snip,
            commands::ai_media::ai_chat_ready,
            commands::ai_media::ai_chat_stream,
            commands::ai_media::test_ai_connection,
            commands::ai_media::generate_daily_report,
            ai_voice::providers::fetch_ai_models,
            commands::ai_media::get_ai_config,
            commands::ai_media::save_ai_config_cmd,
            commands::notebook::clear_chat_history,
            commands::notebook::notebook,
            commands::notebook::take_nudge,
            commands::notebook::note_event,
            commands::notebook::offline_turn,
            commands::ai_media::get_memories,
            commands::ai_media::add_memory,
            commands::ai_media::update_memory,
            commands::ai_media::delete_memory,
            commands::ai_media::toggle_memory_pin,
            commands::ai_media::batch_delete_memories,
            commands::ai_media::clear_unpinned_memories,
            commands::ai_media::dedup_memories_with_ai,
            commands::ai_media::get_chitchat_context,
            commands::voice::ptt_start,
            commands::voice::ptt_stop_and_transcribe,
            commands::voice::ptt_cancel,
            commands::voice::test_stt_ready,
            commands::ai_media::synthesize_speech,
            commands::ai_media::clear_tts_cache,
            commands::ai_media::upload_custom_voice,
            commands::ai_media::list_custom_voices,
            commands::ai_media::delete_custom_voice,
            commands::ai_media::toggle_tts_enabled,
            commands::ai_media::compress_image_file,
            commands::ai_media::remove_image_solid_bg,
            commands::ai_media::get_clipboard_history,
            commands::ai_media::write_clipboard_text,
            commands::ai_media::get_media_info,
            commands::ai_media::media_control,
            commands::settings::get_reminders,
            commands::settings::try_add_natural_reminder,
            commands::settings::add_reminder_manual,
            commands::settings::delete_reminder,
            commands::settings::get_shelf_items,
            commands::settings::add_shelf_item,
            commands::settings::remove_shelf_item,
            commands::settings::clear_shelf,
            commands::window::is_shift_pressed,
            commands::settings::get_daily_stats,
            commands::export::export_json_file,
            commands::settings::get_full_settings,
            commands::settings::set_hub_theme,
            commands::settings::update_settings,
            commands::ai_media::inspect_dropped_file,
            commands::window::step_taskbar_walk,
            commands::window::popup_context_menu,
            commands::window::set_dragging,
            commands::window::begin_drag,
            commands::window::update_drag,
            commands::window::end_drag,
            commands::window::summon_to_bottom_right,
        ])
        .setup(move |app| {
            let state = pet_state.clone();
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_always_on_top(cfg.stage.always_on_top);
                let s = cfg.logical_size;
                let _ = window.set_size(LogicalSize::new(
                    s as f64,
                    (s + top_safe_area_for(s)) as f64,
                ));
                if let (Some(wx), Some(wy)) = (cfg.window_x, cfg.window_y) {
                    let _ = window.set_position(PhysicalPosition::new(wx, wy));
                } else {
                    move_to_primary_bottom_right(&window);
                }
                clamp_window_to_monitor(&window);

                crate::core::skin_loader::watch_skin(window.clone(), state.clone());
                perception::screen_watch::start(app.handle().clone(), state.clone());
                spawn_hit_test_loop(window.clone(), state.clone());
                start_hardware_monitor(window.clone(), state.clone());
                start_window_and_idle_monitor(window.clone(), state.clone());
                start_fullscreen_monitor(app.handle().clone(), window.clone(), state.clone());
                start_pomodoro_ticker(window.clone(), state.clone());
                start_clipboard_monitor(window.clone(), state.clone());
                start_wasapi_beat_monitor(app.handle().clone(), window.clone(), state.clone());
                start_reminder_scheduler(app.handle().clone(), window, state.clone());
            }
            bridge::setup(app.handle(), &state);
            setup_tray(app.handle(), state.clone())?;
            for failure in register_all_shortcuts(app.handle(), state) { eprintln!("{failure}"); }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("启动 MochiDesk 失败")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<Arc<PetState>>().bridge.stop();
            }
        });
}
