#[cfg(test)]
use super::skin_manifest::{Anchor, Media};
use super::skin_manifest::{Pose, SkinManifest, ZoneKey};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager};

pub const CLASSIC: &str = "gemini_classic";

fn cursor_file(root: &Path, value: &str) -> Option<PathBuf> {
    ["png", "webp", "cur"]
        .iter()
        .find_map(|ext| file(root, value, ext))
}

#[derive(Clone, Serialize)]
pub struct Pack {
    pub root: PathBuf,
    pub manifest: SkinManifest,
    pub dialogues: serde_json::Value,
}

pub struct ActiveSkin {
    pub id: String,
    pub pack: Option<Pack>,
    pub life: Option<super::life_manifest::Life>,
    // Derived from the validated overrides. Keep the original manifest for reset/export.
    pub session_preset: Option<String>,
    pub memory_persona: Option<(String, String)>,
    pub masks: BTreeMap<String, String>,
}

impl ActiveSkin {
    pub fn new(id: &str) -> Self {
        Self {
            id: id.into(),
            pack: None,
            life: None,
            session_preset: None,
            memory_persona: None,
            masks: BTreeMap::new(),
        }
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

// 清单只允许包内相对路径。规范化后再次检查，排除逃逸包目录的链接。
pub fn file(root: &Path, relative: &str, ext: &str) -> Option<PathBuf> {
    if relative.contains(['\\', ':'])
        || relative
            .split('/')
            .any(|s| s.is_empty() || s == "." || s == "..")
    {
        return None;
    }
    let path = root.join(relative).canonicalize().ok()?;
    (path.starts_with(root) && path.is_file() && path.extension()?.to_str()? == ext).then_some(path)
}

// A malformed override must not discard the pose or mask a valid inherited zone.
fn sanitize_zones(owner: &mut serde_json::Value) {
    let Some(fields) = owner.as_object_mut() else { return };
    let Some(mut zones) = fields.remove("zones") else { return };
    let Some(entries) = zones.as_object_mut() else { return };
    entries.retain(|key, rect| {
        if serde_json::from_value::<ZoneKey>(key.as_str().into()).is_err() {
            return false;
        }
        rect.is_null() || serde_json::from_value::<[f32; 4]>(rect.clone())
            .is_ok_and(|[x, y, right, bottom]| {
                0.0 <= x && x < right && right <= 1.0 && 0.0 <= y && y < bottom && bottom <= 1.0
            })
    });
    if !entries.is_empty() {
        fields.insert("zones".into(), zones);
    }
}

pub(super) fn parse_manifest(mut raw: serde_json::Value, strict: bool) -> Option<SkinManifest> {
    let count = raw.get("poses")?.as_object()?.len();
    if let Some(mut interaction) = raw.as_object_mut()?.remove("interaction") {
        sanitize_zones(&mut interaction);
        if interaction.get("zones").is_some() {
            raw["interaction"] = interaction;
        }
    }
    // 兼容省略 kind 的视频条目，损坏的非默认动作由 fallback 接管。
    raw.get_mut("poses")?.as_object_mut()?.retain(|_, v| {
        sanitize_zones(v);
        if v.get("kind").is_none() && v.get("video").is_some() {
            v["kind"] = "video".into();
        }
        serde_json::from_value::<Pose>(v.clone()).is_ok()
    });
    let mut manifest: SkinManifest = serde_json::from_value(raw).ok()?;
    if manifest.name.trim().is_empty() {
        manifest.name = manifest.id.clone();
    }
    if !valid_id(&manifest.id) || manifest.canvas_size.contains(&0)
        || !(0.5..=2.0).contains(&manifest.persona.tts_speed)
        || !manifest.poses.contains_key(&manifest.default_pose)
        || (strict && (manifest.poses.len() != count || manifest.poses.keys().any(|k| !valid_id(k))))
    { return None; }
    Some(manifest)
}

pub(super) fn read_pack(base: &Path, id: &str) -> Option<Pack> {
    if !valid_id(id) {
        return None;
    }
    let root = base.join(id).canonicalize().ok()?;
    if root.parent()? != base {
        return None;
    }
    let raw: serde_json::Value =
        serde_json::from_slice(&fs::read(file(&root, "skin.json", "json")?).ok()?).ok()?;
    let mut manifest = parse_manifest(raw, false)?;
    if manifest.id != id { return None; }
    manifest.theme.badge_icon = manifest.theme.badge_icon.filter(|v| {
        matches!(v.as_str(), "cat_paw" | "whale_water" | "star_sparkle" | "mochi_dango")
            || file(&root, v, "png").is_some()
    });
    manifest.theme.cursor = manifest.theme.cursor.filter(|value| {
        matches!(
            value.as_str(),
            "cat_paw" | "water_bubble" | "sparkles" | "default"
        ) || cursor_file(&root, value).is_some()
    });
    manifest.poses.retain(|name, p| {
        let (src, ext) = p.source();
        valid_id(name) && file(&root, src, ext).is_some() && file(&root, p.mask(), "png").is_some()
    });
    manifest.poses.get(&manifest.default_pose)?;
    let dialogues = file(&root, "dialogues.json", "json")
        .and_then(|p| fs::read(p).ok())
        .and_then(|v| serde_json::from_slice(&v).ok())
        .unwrap_or_default();
    Some(Pack {
        root,
        manifest,
        dialogues,
    })
}

pub fn scan(app: &AppHandle) -> BTreeMap<String, Pack> {
    let bundled = if cfg!(debug_assertions) {
        Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../skins"))
    } else {
        app.path().resource_dir().ok().map(|p| p.join("skins"))
    };
    let user = app.path().app_data_dir().ok().map(|p| p.join("skins"));
    let mut packs = BTreeMap::new();
    for dir in [bundled, user].into_iter().flatten() {
        let Ok(base) = dir.canonicalize() else {
            continue;
        };
        let Ok(entries) = fs::read_dir(&base) else {
            continue;
        };
        for entry in entries.flatten() {
            let Some(id) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if let Some(pack) = read_pack(&base, &id) {
                packs.insert(id, pack);
            }
        }
    }
    packs
}

pub fn authorize(app: &AppHandle, pack: &Pack) -> Result<(), String> {
    let scope = app.asset_protocol_scope();
    if let Some(path) = pack.manifest.theme.badge_icon.as_deref()
        .and_then(|v| file(&pack.root, v, "png"))
    {
        scope.allow_file(path).map_err(|e| e.to_string())?;
    }
    if let Some(path) = pack
        .manifest
        .theme
        .cursor
        .as_deref()
        .and_then(|v| cursor_file(&pack.root, v))
    {
        scope.allow_file(path).map_err(|e| e.to_string())?;
    }
    for pose in pack.manifest.poses.values() {
        let (src, ext) = pose.source();
        let path = file(&pack.root, src, ext).ok_or("皮肤资源不可用")?;
        scope.allow_file(path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 只轮询当前皮肤的清单、台词和行为文件，热更新不解码视频或触碰命中轮询。
pub fn watch_skin(window: tauri::WebviewWindow, state: std::sync::Arc<crate::PetState>) {
    use tauri::Emitter;
    tauri::async_runtime::spawn(async move {
        let actors = window.state::<crate::core::actors::Actors>();
        let mut previous = BTreeMap::new();
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            let companions = actors.companions();
            previous.retain(|&label, _| label == "main" || companions.iter().flatten().any(|a| a.label == label));
            for actor in std::iter::once(state.clone()).chain(companions.into_iter().flatten()) {
                let root = actor.skin.lock().ok().and_then(|s| s.pack.as_ref().map(|p| p.root.clone()));
                let Some(root) = root else { continue };
                let times = ["skin.json", "dialogues.json", "life.json"].map(|name| {
                    fs::metadata(root.join(name)).and_then(|m| m.modified()).ok()
                });
                if let Some((old_root, old_times)) = previous.insert(actor.label, (root.clone(), times)) {
                    if root == old_root && times != old_times {
                        let now = crate::perception::sensors::now_unix_ms();
                        let _ = window.emit_to(actor.label, "hot-reload-assets", now);
                        if actor.label == "main" {
                            let _ = window.emit_to("hub", "hot-reload-assets", now);
                        }
                    }
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn minimal_and_themed_packs() {
        let base = std::env::temp_dir().join(format!("mochi-skin-{}", uuid::Uuid::new_v4()));
        let dir = base.join("mini");
        fs::create_dir_all(&dir).unwrap();
        let base = base.canonicalize().unwrap();
        fs::write(dir.join("a.png"), []).unwrap();
        let mut raw = serde_json::json!({"id":"mini","defaultPose":"a",
            "poses":{"a":{"kind":"static","image":"a.png"}}});
        let load = |v: &serde_json::Value| {
            fs::write(dir.join("skin.json"), v.to_string()).unwrap();
            read_pack(&base, "mini").unwrap().manifest
        };
        let old = load(&raw);
        assert_eq!(old.name, "mini");
        assert!(old.poses["a"].menu_visible && old.theme.cursor.is_none());
        assert!(old.interaction.is_none() && old.poses["a"].zones.is_none());
        raw["interaction"] = serde_json::json!({"zones":{
            "head":[0,0,1,0.5],"tail":[0,0.6,1,1],"special":[0,0,1.1,1],"ear":null
        }});
        raw["poses"]["a"]["zones"] = serde_json::json!({
            "head":[0.1,0,0.9,0.4],"tail":null,"belly":[0,0.5,1,0.5],"special":[0,1]
        });
        let zoned = load(&raw);
        let defaults = zoned.interaction.unwrap().zones;
        assert_eq!(defaults.len(), 2);
        assert_eq!(defaults[&ZoneKey::Head], Some([0., 0., 1., 0.5]));
        let zones = zoned.poses["a"].zones.as_ref().unwrap();
        assert_eq!(zones.len(), 2);
        assert_eq!(zones[&ZoneKey::Head], Some([0.1, 0., 0.9, 0.4]));
        assert_eq!(zones[&ZoneKey::Tail], None);
        raw["interaction"]["zones"] = serde_json::json!({"head":[-1,0,1,1]});
        assert!(load(&raw).interaction.is_none());
        raw["theme"] = serde_json::json!({"badgeIcon":"a.png","cursor":"a.png","accentColor":"#38bdf8","particlePreset":"bubbles"});
        raw["poses"]["a"] = serde_json::json!({"kind":"static","image":"a.png",
            "label":"观察","anchor":"left_edge","category":"easter_egg","menuVisible":false});
        let new = load(&raw);
        assert_eq!(new.theme.badge_icon.as_deref(), Some("a.png"));
        assert_eq!(new.theme.cursor.as_deref(), Some("a.png"));
        assert_eq!(new.theme.accent_color.as_deref(), Some("#38bdf8"));
        assert_eq!(new.poses["a"].label.as_deref(), Some("观察"));
        assert!(matches!(new.poses["a"].anchor, Some(Anchor::LeftEdge)));
        assert!(!new.poses["a"].menu_visible);
        raw["theme"]["badgeIcon"] = "../a.png".into();
        assert!(load(&raw).theme.badge_icon.is_none());
        raw["theme"]["cursor"] = "../a.png".into();
        assert!(load(&raw).theme.cursor.is_none());
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn whale_has_all_videos_and_visible_masks() {
        let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("../skins").canonicalize().unwrap();
        let pack = read_pack(&base, "deepseek_whale").unwrap();
        let poses = &pack.manifest.poses;
        assert_eq!(poses.len(), 22 + usize::from(poses.contains_key("walk_move")));
        for (key, pose) in &pack.manifest.poses {
            assert!(matches!(pose.media, Media::Video { .. }), "{key}");
            let mask = image::open(file(&pack.root, pose.mask(), "png").unwrap()).unwrap().to_rgba8();
            assert_eq!(mask.dimensions(), (256, 256), "{key}");
            assert!(mask.pixels().any(|p| p[3] >= 135), "{key}");
            assert!(mask.pixels().any(|p| p[3] < 135), "{key}");
        }
    }

    #[test]
    fn classic_resolves_all_media_and_masks() {
        let base = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../skins")
            .canonicalize()
            .unwrap();
        let pack = read_pack(&base, CLASSIC).unwrap();
        let raw: SkinManifest =
            serde_json::from_slice(&fs::read(pack.root.join("skin.json")).unwrap()).unwrap();
        assert_eq!(raw.poses.len(), pack.manifest.poses.len());
        assert!(pack.dialogues.is_object());
        for pose in pack.manifest.poses.values() {
            let mask = file(&pack.root, pose.mask(), "png").unwrap();
            let image = image::open(mask).unwrap();
            if !matches!(pose.media, Media::Static { .. }) {
                assert_eq!((image.width(), image.height()), (256, 256));
                assert!(image.to_rgba8().pixels().any(|p| p[3] > 0));
            }
        }
        assert!(file(&pack.root, "../gemini_classic/skin.json", "json").is_none());
        assert!(file(&pack.root, "C:/x.png", "png").is_none());
        assert!(read_pack(&base, "../skins/gemini_classic").is_none());
    }
}
