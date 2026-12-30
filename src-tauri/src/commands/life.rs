use crate::{
    core::{
        config,
        life_manifest::Life,
        skin_loader::{self, ActiveSkin, Pack},
    },
    PetState,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{fs, sync::Arc};
use tauri::{Emitter, State};

fn read(pack: &Pack) -> Result<Option<Life>, String> {
    if !pack
        .root
        .join("life.json")
        .try_exists()
        .map_err(|e| e.to_string())?
    {
        return Ok(None);
    }
    let path =
        skin_loader::file(&pack.root, "life.json", "json").ok_or("invalid life.json path")?;
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    Life::parse(
        serde_json::from_slice(&bytes).map_err(|e| e.to_string())?,
        &pack.manifest,
    )
    .map(|life| Some(with_walk(life, &pack.manifest)))
}

// Some installations ship the walking asset independently of life.json.
fn with_walk(mut life: Life, skin: &crate::core::skin_manifest::SkinManifest) -> Life {
    if skin.poses.contains_key("walk_move")
        && !life.intents.values().any(|pool| pool.pose_ids.iter().any(|id| id == "walk_move"))
    {
        life.intents.entry("walk_move".into()).or_insert_with(|| crate::core::life_manifest::Intent {
            description: "散步".into(),
            pose_ids: vec!["walk_move".into()],
        });
    }
    life
}

pub(super) fn reload(active: &mut ActiveSkin, pack: &Pack) {
    if active.id != pack.manifest.id { active.session_preset = None; }
    active.memory_persona = None;
    active.life = match read(pack) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("[{}] life.json rejected: {e}", pack.manifest.id);
            active.life.take().filter(|old| {
                active.pack.as_ref().is_some_and(|p| p.root == pack.root)
                    && old.validate(&pack.manifest).is_ok()
            })
        }
    }
}

#[derive(Serialize)]
pub struct Effective {
    skin_name: String,
    base: Life,
    skin_id: String,
    foreground: &'static str,
    source: &'static str,
    overrides: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    session_preset: Option<String>,
    pub(crate) life: Life,
}
fn filename(id: &str) -> String {
    format!("life_overrides/{id}.json")
}
pub(crate) fn resolve(active: &mut ActiveSkin, save: Option<Value>) -> Result<Effective, String> {
    let pack = active.pack.as_ref().ok_or("皮肤尚未加载")?;
    let skin = &pack.manifest;
    let path = filename(&skin.id);
    let base = active
        .life
        .clone()
        .unwrap_or_else(|| Life::compatible(skin));
    let mut result = Effective {
        skin_id: skin.id.clone(),
        foreground: match crate::desktop::behavior::foreground() {
            "office" => "other",
            category => category,
        },
        source: if active.life.is_some() {
            "skin"
        } else {
            "default"
        },
        overrides: json!({}),
        session_preset: None,
        skin_name: skin.name.clone(),
        base: base.clone(),
        life: base,
    };
    if let Some(patch) = save {
        result.life = result.life.merge(&patch, skin)?;
        config::try_write(&path, &patch)?;
        result.overrides = patch;
    } else {
        let load = || -> Result<_, String> {
            let file = config::data_dir().join(path);
            if !file.try_exists().map_err(|e| e.to_string())? {
                return Ok(None);
            }
            let patch = serde_json::from_slice(&fs::read(file).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
            Ok(Some((result.life.merge(&patch, skin)?, patch)))
        };
        match load() {
            Ok(Some((life, patch))) => {
                result.life = life;
                result.overrides = patch;
            }
            Ok(None) => (),
            Err(e) => eprintln!("[{}] life overrides rejected: {e}", skin.id),
        }
    }
    if let Some(key) = &active.session_preset {
        if result.life.presets.contains_key(key) {
            result.life.active_preset.clone_from(key);
            result.session_preset = Some(key.clone());
        } else {
            active.session_preset = None;
        }
    }
    let preset = &result.life.active_preset;
    active.memory_persona = result.life.presets.get(preset)
        .map(|p| (preset.clone(), p.persona_prompt.clone()));
    Ok(result)
}

#[tauri::command]
pub fn get_life(state: crate::core::actors::Actor) -> Result<Effective, String> {
    let mut active = state.skin.lock().map_err(|_| "皮肤锁不可用")?;
    resolve(&mut active, None)
}
#[tauri::command]
pub fn save_life_overrides(
    app: tauri::AppHandle,
    state: State<'_, Arc<PetState>>,
    skin_id: String,
    overrides: Value,
) -> Result<Effective, String> {
    let result = {
        let mut active = state.skin.lock().map_err(|_| "皮肤锁不可用")?;
        if active.id != skin_id {
            return Err("角色已切换".into());
        }
        resolve(&mut active, Some(overrides))?
    };
    app.emit("life-changed", ()).map_err(|e| e.to_string())?;
    Ok(result)
}
#[tauri::command]
pub fn reset_life_overrides(
    app: tauri::AppHandle,
    state: State<'_, Arc<PetState>>,
    skin_id: String,
) -> Result<Effective, String> {
    save_life_overrides(app, state, skin_id, json!({}))
}

#[derive(Serialize)]
pub struct CastMember {
    label: &'static str,
    id: String,
    preset: String,
    options: Vec<(String, String)>,
}

#[tauri::command]
pub fn actor_cast(actors: State<'_, crate::core::actors::Actors>) -> Vec<CastMember> {
    std::iter::once(actors.resolve("main").unwrap())
        .chain(actors.companions().into_iter().flatten())
        .map(|a| {
            let mut skin = a.skin.lock().unwrap();
            let life = resolve(&mut skin, None).ok().map(|v| v.life);
            CastMember {
                label: a.label, id: skin.id.clone(),
                preset: life.as_ref().map(|v| v.active_preset.clone()).unwrap_or_default(),
                options: life.into_iter().flat_map(|l| l.presets).map(|(id,p)| (id,p.name)).collect(),
            }
        }).collect()
}

fn select(active: &mut ActiveSkin, id: String, preset: String) -> Result<(), String> {
    if active.id != id || !resolve(active, None)?.life.presets.contains_key(&preset) {
        return Err("角色或预设已变化".into());
    }
    active.session_preset = Some(preset);
    Ok(())
}

#[tauri::command]
pub fn change_actor_preset(app: tauri::AppHandle, actors: State<'_, crate::core::actors::Actors>,
    label: String, id: String, preset: String) -> Result<(), String> {
    let actor = actors.resolve(&label)?;
    if actor.label == "main" { return Err("请选择伴宠".into()); }
    select(&mut actor.skin.lock().unwrap(), id, preset)?;
    let _ = app.emit_to("hub", "actors-changed", ());
    app.emit_to(actor.label, "life-changed", ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn session_preset_is_private_and_resets_on_switch() {
        let mut p = pack();
        p.manifest.id = uuid::Uuid::new_v4().to_string();
        let make = || {
            let mut a = ActiveSkin::new(&p.manifest.id);
            a.pack = Some(p.clone());
            a
        };
        let (mut a, mut b) = (make(), make());
        select(&mut a, p.manifest.id.clone(), "focus".into()).unwrap();
        assert!(select(&mut a, p.manifest.id.clone(), "unknown".into()).is_err());
        reload(&mut a, &p);
        let effective = resolve(&mut a, None).unwrap();
        assert_eq!(effective.life.active_preset, "focus");
        assert_eq!(effective.overrides, json!({}));
        assert_eq!(resolve(&mut b, None).unwrap().life.active_preset, "classic");
        assert!(!config::data_dir().join(filename(&p.manifest.id)).exists());
        p.manifest.id.push('x');
        reload(&mut a, &p);
        assert!(a.session_preset.is_none());
        fs::remove_dir_all(p.root).unwrap();
    }

    fn pack() -> Pack {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&root).unwrap();
        Pack {
            root: root.canonicalize().unwrap(),
            manifest: serde_json::from_value(json!({
                "id":"mini","defaultPose":"a","poses":{"a":{"kind":"static","image":"a.png"}}
            }))
            .unwrap(),
            dialogues: Value::Null,
        }
    }
    #[test]
    fn life_manifest_missing_invalid_and_hot_reload() {
        let p = pack();
        let mut active = ActiveSkin::new("mini");
        active.pack = Some(p.clone());
        let path = p.root.join("life.json");
        assert!(read(&p).unwrap().is_none());
        fs::write(&path, "{").unwrap();
        reload(&mut active, &p);
        assert!(active.life.is_none());
        fs::write(
            &path,
            serde_json::to_vec(&Life::compatible(&p.manifest)).unwrap(),
        )
        .unwrap();
        reload(&mut active, &p);
        assert!(active.life.is_some());
        fs::write(&path, "{}").unwrap();
        reload(&mut active, &p);
        assert_eq!(active.life.as_ref().unwrap().active_preset, "classic");
        let other = pack();
        fs::write(other.root.join("life.json"), "{}").unwrap();
        reload(&mut active, &other);
        assert!(active.life.is_none());
        fs::remove_dir_all(p.root).unwrap();
        fs::remove_dir_all(other.root).unwrap();
    }
    #[test]
    fn inactive_presets_and_references_are_checked_before_activation() {
        let p = pack();
        let skin = &p.manifest;
        let mut base = Life::compatible(skin);
        base.presets
            .insert("second".into(), base.presets["classic"].clone());
        let selected = base
            .merge(
                &json!({"active_preset":"second","presets":{"second":{"mute_audio":true}}}),
                skin,
            )
            .unwrap();
        assert_eq!(selected.active_preset, "second");
        assert!(selected.presets["second"].mute_audio);
        assert!(base
            .merge(&json!({"presets":{"second":{"angry_hits":1}}}), skin)
            .is_err());
        let mut doc = serde_json::to_value(&base).unwrap();
        doc["reactions"]["comfort"]["pose_id"] = "missing".into();
        assert!(Life::parse(doc, skin).is_err());
        let step = json!({"duration_seconds":1,"action":{"intent":"idle","pose_id":"missing"}});
        let r =
            json!({"name":"a","cooldown_minutes":5,"when":{"period":"night"},"steps":[step,step]});
        assert!(base.merge(&json!({"routines":[r]}), skin).is_err());
        fs::remove_dir_all(p.root).unwrap();
    }

    #[test]
    fn official_life_files_and_touch_zones_are_ready() {
        use crate::core::skin_manifest::{SkinManifest, ZoneKey};
        for id in ["gemini_classic", "deepseek_whale"] {
            let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../skins").join(id);
            let skin: SkinManifest =
                serde_json::from_slice(&fs::read(root.join("skin.json")).unwrap()).unwrap();
            let zones = &skin.interaction.as_ref().unwrap().zones;
            for key in [ZoneKey::Head, ZoneKey::Belly, ZoneKey::Tail] {
                let [x, y, right, bottom] = zones[&key].unwrap();
                assert!(0. <= x && x < right && right <= 1. && 0. <= y && y < bottom && bottom <= 1.);
            }
            let raw = serde_json::from_slice(&fs::read(root.join("life.json")).unwrap()).unwrap();
            let life = Life::parse(raw, &skin).unwrap();
            let life = with_walk(life, &skin);
            assert_eq!(life.active_preset, "classic");
            assert_eq!((life.presets.len(), life.routines.len(), life.lorebook.len()), (4, 3, 3));
            // Sparse overrides can reference any intent and pose from the previous built-in base.
            let legacy = Life::compatible(&skin);
            for (intent, pool) in legacy.intents {
                for pose in pool.pose_ids {
                    assert!(life.intents[&intent].pose_ids.contains(&pose), "{id} {intent}");
                }
            }
            life.merge(&json!({"active_preset":"aloof","presets":{"classic":{"warn_hits":1}},
                "lorebook":[{"when":{"period":"night"},"note":"旧版","suggest":{"intent":"sleep"}}]}),
                &skin).unwrap();
        }
    }

    #[test]
    fn bundled_skins_expose_every_pose_in_exportable_intents() {
        for id in ["gemini_classic", "deepseek_whale"] {
            let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../skins")
                .join(id)
                .join("skin.json");
            let skin: crate::core::skin_manifest::SkinManifest =
                serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
            let life = Life::compatible(&skin);
            let exported = serde_json::to_value(&life).unwrap();
            let parsed = Life::parse(exported, &skin).unwrap();
            for pose in skin.poses.keys() {
                assert!(
                    parsed
                        .intents
                        .values()
                        .any(|pool| pool.pose_ids.contains(pose)),
                    "{id} {pose}"
                );
            }
            assert_ne!(parsed.intents["sleep"].pose_ids[0], skin.default_pose);
        }
    }

    #[test]
    fn codex_legacy_and_sparse_validation() {
        let p = pack();
        let skin = &p.manifest;
        let mut old = serde_json::to_value(Life::compatible(skin)).unwrap();
        old.as_object_mut().unwrap().remove("codex");
        let base = Life::parse(old, skin).unwrap();
        assert!(base.codex.is_empty());
        let pair = json!({"user":"鲸".repeat(120),"assistant":"x".repeat(120)});
        let preset = json!({"example_dialogues":vec![pair;10], "persona_prompt":"鲸".repeat(2000)});
        assert!(base.merge(&json!({"presets":{"classic":preset}}), skin).is_ok());
        assert!(base.merge(&json!({"presets":{"classic":{"persona_prompt":"鲸".repeat(2001)}}}), skin).is_err());
        let entry = json!({"title":"饭","content":"大碗","triggers":["饭"],"suggest":{"intent":"idle"}});
        let life = base.merge(&json!({"codex":vec![entry.clone();40]}), skin).unwrap();
        assert!(life.codex[0].enabled);
        assert!(life.merge(&json!({"codex":[]}), skin).unwrap().codex.is_empty());
        assert!(base.merge(&json!({"codex":vec![entry.clone();41]}), skin).is_err());
        for (key, value) in [
            ("title", json!("x".repeat(61))), ("content", json!("x".repeat(401))),
            ("triggers", json!([" "])), ("triggers", json!(vec!["a";13])),
            ("triggers", json!(["x".repeat(33)])), ("triggers", json!([])),
            ("enabled", json!(1)), ("suggest", Value::Null),
            ("suggest", json!({"intent":"idle","pose_id":"missing"})),
        ] {
            let mut bad = entry.clone();
            bad[key] = value;
            assert!(base.merge(&json!({"codex":[bad]}), skin).is_err());
        }
    }

    #[test]
    fn official_presets_import_and_legacy_v1_defaults() {
        let mut p = pack();
        p.manifest.poses.insert(
            "wave".into(),
            serde_json::from_value(json!({
                "kind":"static", "image":"wave.png", "label":"挥手"
            }))
            .unwrap(),
        );
        let skin = &p.manifest;
        let base = Life::compatible(skin);
        assert_eq!(base.presets.len(), 4);
        for preset in base.presets.values() {
            assert_eq!(preset.example_dialogues.len(), 3);
        }
        let pair = json!({"user":"嗯？","assistant":" 在呢。 "});
        let patch =
            json!({"presets":{"classic":{"example_dialogues":[pair],"daily_rhythm":false}}});
        let edited = base.merge(&patch, skin).unwrap();
        let exported = serde_json::to_value(&edited).unwrap();
        let restored = Life::parse(exported.clone(), skin).unwrap();
        assert!(!restored.presets["classic"].daily_rhythm);
        assert_eq!(exported["presets"]["classic"]["example_dialogues"][0], pair);
        assert_eq!(serde_json::to_value(restored).unwrap(), exported);
        for invalid in [
            json!(vec![pair; 11]),
            json!([["a", "b"]]),
            json!([{"user":" ","assistant":"x"}]),
            json!([{"user":"x","assistant":"a".repeat(121)}]),
        ] {
            assert!(base
                .merge(
                    &json!({"presets":{"classic":{"example_dialogues":invalid}}}),
                    skin
                )
                .is_err());
        }
        assert_eq!(base.intents["wave"].description, "挥手");
        assert_eq!(base.intents["idle"].description, "待机");
        assert!(base.presets.values().all(|v| !v.persona_prompt.is_empty()));
        let mut doc = serde_json::to_value(&base).unwrap();
        doc["active_preset"] = json!("focus");
        doc["presets"]["focus"]["touch_lines"] = json!({"grudge":"还生气呢"});
        let imported = base.merge(&doc, skin).unwrap();
        assert!(!imported.presets["focus"].allow_roam);
        assert_eq!(imported.presets["focus"].touch_lines["grudge"], "还生气呢");
        for bad in [
            json!({"unknown":"x"}),
            json!({"head":"x".repeat(61)}),
            json!(null),
        ] {
            doc["presets"]["focus"]["touch_lines"] = bad;
            assert!(base.merge(&doc, skin).is_err());
        }
        doc["presets"] = json!({"classic":doc["presets"]["classic"]});
        doc["active_preset"] = json!("classic");
        for field in [
            "example_dialogues",
            "greeting_enabled",
            "break_reminders",
            "daily_rhythm",
            "presence_enabled",
            "touch_lines",
            "persona_prompt",
            "allow_roam",
            "late_night_sleep",
        ] {
            doc["presets"]["classic"]
                .as_object_mut()
                .unwrap()
                .remove(field);
        }
        let old = Life::parse(doc, skin).unwrap();
        let legacy = old
            .merge(&json!({"presets":{"classic":{"grudge_minutes":0}}}), skin)
            .unwrap();
        let preset = &legacy.presets["classic"];
        assert!(preset.example_dialogues.is_empty());
        assert!(
            preset.greeting_enabled
                && preset.break_reminders
                && preset.daily_rhythm
                && preset.presence_enabled
        );
        assert!(preset.allow_roam && !preset.late_night_sleep);
        assert!(preset.touch_lines.is_empty() && preset.persona_prompt.is_empty());
        assert_eq!(preset.grudge_minutes, 0);
        fs::remove_dir_all(p.root).unwrap();
    }

    #[test]
    fn life_manifest_override_and_validation() {
        let p = pack();
        let skin = &p.manifest;
        let base = Life::compatible(skin);
        let merged = base
            .merge(&json!({"presets":{"classic":{"warn_hits":1}}}), skin)
            .unwrap();
        assert_eq!(merged.presets["classic"].warn_hits, 1);
        assert_eq!(base.presets["classic"].warn_hits, 2);
        for bad in [
            json!({"warn_hits":4}),
            json!({"stay_quiet":true}),
            json!({"extra":1}),
            json!({"mute_audio":1}),
            json!({"idle_wait_seconds":0}),
        ] {
            assert!(base
                .merge(&json!({"presets":{"classic":bad}}), skin)
                .is_err())
        }
        let step = json!({"duration_seconds":120,"action":{"intent":"idle"}});
        let r = json!({"name":"t","cooldown_minutes":5,"when":{"mood":"calm"},"steps":[step,step]});
        assert!(base.merge(&json!({"routines":[r]}), skin).is_ok());
        let mut dup = r.clone();
        dup["name"] = " t ".into();
        assert!(base.merge(&json!({"routines":[r,dup]}), skin).is_err());
        dup["steps"] = json!([step, step, step]);
        assert!(base.merge(&json!({"routines":[dup]}), skin).is_err());
        for (pointer, value) in [
            ("/version", json!(2)),
            ("/active_preset", json!("missing")),
            ("/intents/idle/pose_ids", json!(["a", "a"])),
            ("/intents/idle/pose_ids", json!(["b"])),
            ("/reactions/idle", json!({"intent":"idle","pose_id":null})),
            (
                "/lorebook",
                json!([{"when":{"mood":"calm"},"note":"x","suggest":{"intent":"bad"}}]),
            ),
        ] {
            let mut doc = serde_json::to_value(&base).unwrap();
            *doc.pointer_mut(pointer).unwrap() = value;
            assert!(Life::parse(doc, skin).is_err(), "{pointer}");
        }
        fs::remove_dir_all(p.root).unwrap();
    }
}
