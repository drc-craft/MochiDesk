#[cfg(test)]
mod tests {
    use super::super::*;
    #[test]
    fn stage_options_default_and_round_trip_independently() {
        let mut cfg: AppConfig = serde_json::from_str(r#"{"captureEnabled":true}"#).unwrap();
        assert!(cfg.capture_enabled && cfg.stage.always_on_top);
        assert!(!cfg.stage.watch && !cfg.stage.capture && !cfg.stage.alarm && !cfg.stage.theatre_voice);
        cfg.stage.always_on_top = false;
        cfg.stage.watch = true;
        cfg.stage.theatre_voice = true;
        let saved = serde_json::to_value(&cfg).unwrap();
        assert_eq!(saved["stage"]["theatreVoice"], true);
        let restored: AppConfig = serde_json::from_value(saved).unwrap();
        assert!(!restored.stage.always_on_top && restored.stage.watch && !restored.stage.capture);
    }

    #[test]
    fn obsolete_skeleton_setting_is_ignored() {
        let cfg: AppConfig = serde_json::from_str(
            r#"{"iki_mode_enabled":true,"ikiModeEnabled":false,"bubbleScale":135}"#,
        ).unwrap();
        assert_eq!(cfg.appearance.bubble_scale, 135);
        let saved = serde_json::to_value(cfg).unwrap();
        assert!(saved.get("iki_mode_enabled").is_none());
        assert!(saved.get("ikiModeEnabled").is_none());
    }

    #[test]
    fn new_install_opts_into_companionship_only() {
        let cfg = AppConfig::default();
        assert!(!cfg.capture_enabled && !cfg.alarm_report_enabled);
        assert!(!cfg.double_copy_enabled);
        assert!(cfg.music_dance_enabled && cfg.gravity_enabled);
        assert!(!cfg.auto_chat_enabled);
    }

    #[test]
    fn empty_config_matches_extension_and_gravity_defaults() {
        let empty: AppConfig = serde_json::from_str("{}").unwrap();
        let expected = AppConfig::default();
        assert_eq!(empty.double_copy_enabled, expected.double_copy_enabled);
        assert_eq!(empty.capture_enabled, expected.capture_enabled);
        assert_eq!(empty.alarm_report_enabled, expected.alarm_report_enabled);
        assert_eq!(empty.gravity_enabled, expected.gravity_enabled);
    }

    #[test]
    fn missing_switches_match_fresh_install() {
        let mut cfg: AppConfig = serde_json::from_str(
            r#"{"doubleCopyEnabled":false,"ideFocusEnabled":false,"pokeTolerance":"gentle"}"#,
        ).unwrap();
        assert!(!cfg.capture_enabled && !cfg.alarm_report_enabled);
        assert!(cfg.gravity_enabled);
        let enabled: AppConfig = serde_json::from_value(serde_json::json!({
            "captureEnabled":true, "alarmReportEnabled":true, "doubleCopyEnabled":true,
            "gravityEnabled":false
        })).unwrap();
        assert!(enabled.capture_enabled && enabled.alarm_report_enabled);
        assert!(enabled.double_copy_enabled && !enabled.gravity_enabled);
        cfg.capture_enabled = false;
        cfg.alarm_report_enabled = false;
        let saved = serde_json::to_value(cfg).unwrap();
        assert_eq!(saved["captureEnabled"], false);
        assert_eq!(saved["alarmReportEnabled"], false);
        assert_eq!(saved["doubleCopyEnabled"], false);
        assert_eq!(saved["ideFocusEnabled"], false);
        assert_eq!(saved["pokeTolerance"], "gentle");
    }

    #[test]
    fn optional_appearance_round_trip() {
        let old: AppConfig = serde_json::from_str("{}").unwrap();
        assert_eq!(old.appearance.hub_theme, HubTheme::default());
        let custom: AppConfig = serde_json::from_str(
            r##"{"hubTheme":{"mode":"custom","radius":8,"accent":"#123456"}}"##,
        ).unwrap();
        let raw = serde_json::to_value(&custom).unwrap();
        assert_eq!(raw["hubTheme"]["opacity"], 82);
        assert_eq!(raw["hubTheme"]["fontScale"], 100);
        assert_eq!(raw["hubTheme"]["density"], "standard");
        let themed: HubTheme = serde_json::from_str(
            r#"{"density":"cozy","fontScale":115,"blur":12,"background":"example"}"#,
        ).unwrap();
        let encoded = serde_json::to_value(&themed).unwrap();
        assert_eq!(encoded["fontScale"], 115);
        assert_eq!(serde_json::from_value::<HubTheme>(encoded).unwrap(), themed);
        assert_eq!(raw["hubTheme"]["accent"], "#123456");
        let restored: AppConfig = serde_json::from_value(raw).unwrap();
        assert_eq!(restored.appearance.hub_theme, custom.appearance.hub_theme);
        assert_eq!(old.appearance.bubble_scale, 100);
        assert!(old.appearance.show_chat_button);
        assert_eq!(old.appearance.cursor_override, "skin");
        let cfg: AppConfig = serde_json::from_str(
            r#"{"bubbleScale":135,"showChatButton":false,"cursorOverride":"sparkles"}"#,
        ).unwrap();
        let saved = serde_json::to_value(cfg).unwrap();
        assert_eq!(saved["bubbleScale"], 135);
        assert_eq!(saved["cursorOverride"], "sparkles");
        assert_eq!(saved["showChatButton"], false);
    }

    #[test]
    fn migrate_once_and_preserve_both_copies() {
        let dir = std::env::temp_dir().join(format!("mochi-test-{}", uuid::Uuid::new_v4()));
        let old = dir.join(".star-cat-pet/config.json");
        let new = dir.join(".mochidesk/config.json");
        publish(&old, br#"{"logicalSize":360}"#).unwrap();
        let cfg: AppConfig = read_compatible(&dir, "config.json");
        assert_eq!(cfg.logical_size, 360);
        assert_eq!(cfg.active_skin_id, "gemini_classic");
        assert!(!new.exists()); // sensitive config is published after encryption
        publish(&new, br#"{"logicalSize":440}"#).unwrap();
        assert_eq!(
            read_compatible::<AppConfig>(&dir, "config.json").logical_size,
            440
        );
        assert_eq!(fs::read(&old).unwrap(), br#"{"logicalSize":360}"#);
        publish(&new, b"{").unwrap();
        assert_eq!(
            read_compatible::<AppConfig>(&dir, "config.json").logical_size,
            360
        );
        assert_eq!(fs::read(&new).unwrap(), b"{");
        let legacy = dir.join(".star-cat-pet");
        publish(
            &legacy.join("ai_config.json"),
            br#"{"apiKey":"fixture","customPersona":"demo"}"#,
        )
        .unwrap();
        publish(
            &legacy.join("memories.json"),
            br#"[{"id":"a","content":"example","createdAt":42,"pinned":true}]"#,
        )
        .unwrap();
        let ai: AiConfig = read_compatible(&dir, "ai_config.json");
        assert_eq!(ai.api_key, "fixture");
        assert_eq!(ai.custom_persona, "demo");
        let memories: Vec<MemoryItem> = read_compatible(&dir, "memories.json");
        assert!(memories[0].pinned);
        assert!(!dir.join(".mochidesk/ai_config.json").exists());
        for name in ["memories.json"] {
            assert_eq!(
                fs::read(legacy.join(name)).unwrap(),
                fs::read(dir.join(".mochidesk").join(name)).unwrap()
            );
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
