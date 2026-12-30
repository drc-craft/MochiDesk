//! life.json v1. Only peer pose keys are accepted, never file paths.
use super::skin_manifest::SkinManifest;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};

macro_rules! record {
    ($name:ident { $($field:ident: $ty:ty),* }) => {
        #[derive(Clone,Serialize,Deserialize)]
        #[serde(deny_unknown_fields)]
        pub struct $name { $(pub $field: $ty),* }
    };
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Life {
    pub version: u8,
    pub active_preset: String,
    pub presets: BTreeMap<String, Preset>,
    pub intents: BTreeMap<String, Intent>,
    pub reactions: Reactions,
    pub lorebook: Vec<Lore>,
    pub routines: Vec<Routine>,
    #[serde(default)]
    pub codex: Vec<CodexEntry>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CodexEntry {
    pub title: String,
    pub triggers: Vec<String>,
    pub content: String,
    #[serde(default = "enabled")]
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub suggest: Option<Action>,
}
fn enabled() -> bool {
    true
}

record!(Example {
    user: String,
    assistant: String
});

fn examples(pairs: [(&str, &str); 3]) -> Vec<Example> {
    pairs
        .into_iter()
        .map(|(user, assistant)| Example {
            user: user.into(),
            assistant: assistant.into(),
        })
        .collect()
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Preset {
    #[serde(default = "enabled")]
    pub greeting_enabled: bool,
    #[serde(default = "enabled")]
    pub break_reminders: bool,
    #[serde(default = "enabled")]
    pub daily_rhythm: bool,
    #[serde(default = "enabled")]
    pub presence_enabled: bool,
    #[serde(default)]
    pub example_dialogues: Vec<Example>,
    #[serde(default)]
    pub persona_prompt: String,
    #[serde(default)]
    pub touch_lines: BTreeMap<String, String>,
    #[serde(default = "enabled")]
    pub allow_roam: bool,
    #[serde(default)]
    pub late_night_sleep: bool,
    pub name: String,
    pub idle_wait_seconds: u16,
    pub poke_window_seconds: u16,
    pub warn_hits: u16,
    pub angry_hits: u16,
    pub grudge_minutes: u16,
    pub head_pat_comfort: bool,
    pub roam_cooldown_minutes: u16,
    pub ide_do_not_disturb: bool,
    pub ai_proactive: bool,
    pub ai_interval_minutes: u16,
    pub mute_audio: bool,
    pub stay_quiet: bool,
}
record!(Intent {description:String, pose_ids:Vec<String>});
record!(Reactions {
    idle: Action,
    warn: Action,
    angry: Action,
    comfort: Action
});

macro_rules! optional_record {
    ($name:ident { $($field:ident: $ty:ty),* ; $($opt:ident: $value:ty),* }) => {
        #[derive(Clone,Serialize,Deserialize)]
        #[serde(deny_unknown_fields)]
        pub struct $name {
            $(pub $field: $ty,)*
            $(#[serde(skip_serializing_if="Option::is_none")] pub $opt:Option<$value>),*
        }
    };
}
optional_record!(Action { intent:String; pose_id:String });
optional_record!(When { ; foreground:String, period:String, mood:String });
optional_record!(Lore { when:When, note:String; suggest:Action });
optional_record!(Step { action:Action, duration_seconds:u16; line:String });
record!(Routine {name:String, when:When, cooldown_minutes:u16, steps:Vec<Step>});

fn key(k: &str) -> bool {
    k.len() <= 64
        && k.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && k.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
}
fn text(s: &str, limit: usize) -> bool {
    !s.trim().is_empty() && s.chars().count() <= limit
}
impl When {
    fn valid(&self) -> bool {
        (self.foreground.is_some() || self.period.is_some() || self.mood.is_some())
            && matches!(
                self.foreground.as_deref(),
                None | Some("ide" | "browser" | "media" | "game" | "other")
            )
            && matches!(
                self.period.as_deref(),
                None | Some("morning" | "afternoon" | "evening" | "night")
            )
            && matches!(
                self.mood.as_deref(),
                None | Some("calm" | "warned" | "angry")
            )
    }
}
impl Preset {
    fn valid(&self) -> bool {
        text(&self.name, 500)
            && self.example_dialogues.len() <= 10
            && self
                .example_dialogues
                .iter()
                .all(|e| text(&e.user, 120) && text(&e.assistant, 120))
            && self.persona_prompt.chars().count() <= 2000
            && self.touch_lines.iter().all(|(k, v)| {
                matches!(
                    k.as_str(),
                    "poke"
                        | "warn"
                        | "angry"
                        | "grudge"
                        | "comfort"
                        | "head"
                        | "belly"
                        | "tail"
                        | "special"
                ) && v.chars().count() <= 60
            })
            && (1..=3600).contains(&self.idle_wait_seconds)
            && (1..=60).contains(&self.poke_window_seconds)
            && self.warn_hits >= 1
            && self.warn_hits < self.angry_hits
            && self.angry_hits <= 50
            && self.grudge_minutes <= 1440
            && (1..=1440).contains(&self.roam_cooldown_minutes)
            && (5..=1440).contains(&self.ai_interval_minutes)
            && !(self.stay_quiet && self.ai_proactive)
    }
}

// Serde also accepts positional structs and explicit null for Option.
// Reject both representations before deserializing a v1 document.
fn shape(v: &Value, path: &str) -> bool {
    match v {
        Value::Null => false,
        Value::Array(items) => match path {
            "codex" | "routines" | "lorebook" | "steps" | "example_dialogues" => {
                items.iter().all(|i| i.is_object() && shape(i, ""))
            }
            "triggers" | "pose_ids" => items.iter().all(Value::is_string),
            _ => false,
        },
        Value::Object(m) => m.iter().all(|(k, x)| {
            shape(
                x,
                if matches!(path, "presets" | "intents") {
                    ""
                } else {
                    k
                },
            )
        }),
        _ => true,
    }
}
impl Life {
    pub fn parse(v: Value, skin: &SkinManifest) -> Result<Self, String> {
        if !shape(&v, "") {
            return Err("结构不正确，请检查空值和列表".into());
        }
        let life: Self = serde_json::from_value(v).map_err(|e| e.to_string())?;
        life.validate(skin)?;
        Ok(life)
    }
    pub fn validate(&self, skin: &SkinManifest) -> Result<(), String> {
        if self.version != 1
            || !self.presets.contains_key(&self.active_preset)
            || !self.presets.iter().all(|(k, p)| key(k) && p.valid())
        {
            return Err("需要 v1 文件，请检查当前预设、数值范围、台词长度与互斥开关".into());
        }
        for (k, pool) in &self.intents {
            let mut seen = HashSet::new();
            if !key(k)
                || !text(&pool.description, 500)
                || pool.pose_ids.is_empty()
                || !pool.pose_ids.iter().all(|id| {
                    !id.is_empty()
                        && id.chars().count() <= 128
                        && !id.contains(['/', '\\'])
                        && !id.contains(char::is_whitespace)
                        && skin.poses.contains_key(id)
                        && seen.insert(id)
                })
            {
                return Err(format!("动作不存在、重复或意图无效： {k}"));
            }
        }
        let action = |a: &Action| {
            self.intents.get(&a.intent).is_some_and(|pool| {
                a.pose_id
                    .as_ref()
                    .is_none_or(|id| pool.pose_ids.contains(id))
            })
        };
        let r = &self.reactions;
        if ![&r.idle, &r.warn, &r.angry, &r.comfort]
            .into_iter()
            .all(action)
        {
            return Err("触碰反应引用了无效动作".into());
        }
        if self.codex.len() > 40 || self.codex.iter().any(|e| {
            !text(&e.title, 60)
                || !text(&e.content, 400)
                || !(1..=12).contains(&e.triggers.len())
                || !e.triggers.iter().all(|t| text(t, 32))
                || !e.suggest.as_ref().is_none_or(action)
        }) {
            return Err("关键词设定集的条数、标题、关键词、内容或建议动作无效".into());
        }
        for l in &self.lorebook {
            if !l.when.valid() || !text(&l.note, 500) || !l.suggest.as_ref().is_none_or(action) {
                return Err("世界书条件、背景或动作无效".into());
            }
        }
        let mut names = HashSet::new();
        for r in &self.routines {
            if !text(&r.name, 500)
                || !names.insert(r.name.trim())
                || !r.when.valid()
                || !(5..=1440).contains(&r.cooldown_minutes)
                || !(2..=8).contains(&r.steps.len())
                || !r.steps.iter().all(|s| {
                    action(&s.action)
                        && (1..=120).contains(&s.duration_seconds)
                        && s.line.as_ref().is_none_or(|l| text(l, 60))
                })
                || r.steps
                    .iter()
                    .map(|s| u32::from(s.duration_seconds))
                    .sum::<u32>()
                    > u32::from(r.cooldown_minutes) * 60
            {
                return Err(format!("请检查剧本名称、条件、步骤和冷却时间： {}", r.name));
            }
        }
        Ok(())
    }

    pub fn merge(&self, patch: &Value, skin: &SkinManifest) -> Result<Self, String> {
        // Full imports may introduce new intents and presets.
        if patch.get("version").is_some() {
            return Self::parse(patch.clone(), skin);
        }
        let mut v = serde_json::to_value(self).map_err(|e| e.to_string())?;
        for (k, x) in patch.as_object().ok_or("expected override object")? {
            match k.as_str() {
                "codex" | "active_preset" | "routines" | "lorebook" => v[k] = x.clone(),
                "presets" => {
                    for (id, params) in x.as_object().ok_or("expected presets")? {
                        let p = v["presets"].get_mut(id).ok_or("unknown preset")?;
                        for (field, value) in params.as_object().ok_or("expected parameters")? {
                            p[field] = value.clone();
                        }
                    }
                }
                _ => return Err(format!("unknown override {k}")),
            }
        }
        Self::parse(v, skin)
    }

    pub fn compatible(skin: &SkinManifest) -> Self {
        let mut intents = BTreeMap::new();
        let mut make = |name: &str, alias: &str| {
            let mut pose = alias;
            let mut visited = HashSet::new();
            while !skin.poses.contains_key(pose) && visited.insert(pose) {
                if let Some(next) = skin.fallbacks.get(pose) {
                    pose = next;
                } else if pose == "pose_sleep_hug_tail" {
                    pose = "sleep";
                } else {
                    break;
                }
            }
            if !skin.poses.contains_key(pose) {
                pose = &skin.default_pose;
            }
            intents.insert(
                name.to_owned(),
                Intent {
                    description: match name {
                        "idle" => "待机",
                        "warn" => "警告",
                        "angry" => "炸毛",
                        "comfort" => "哄好",
                        "window_sit" => "窗口坐姿",
                        _ => "深夜打盹",
                    }
                    .into(),
                    pose_ids: vec![pose.into()],
                },
            );
            Action {
                intent: name.into(),
                pose_id: None,
            }
        };
        let reactions = Reactions {
            idle: make("idle", &skin.default_pose),
            warn: make("warn", "touch_warn"),
            angry: make("angry", "touch_angry"),
            comfort: make("comfort", "touch_happy"),
        };
        make("window_sit", "dock_sit");
        make("sleep", "pose_sleep_hug_tail");
        for (index, (id, pose)) in skin.poses.iter().enumerate() {
            if intents.values().any(|pool| pool.pose_ids.contains(id)) {
                continue;
            }
            let mut intent = id.clone();
            if !key(id) || intents.contains_key(id) {
                intent = format!("pose_{index}");
                while intents.contains_key(&intent) {
                    intent.push('_');
                }
            }
            let label = pose.label.as_deref().filter(|s| text(s, 490)).unwrap_or(id);
            let description = if label.chars().any(|c| ('一'..='龥').contains(&c)) {
                label.to_owned()
            } else {
                format!("皮肤动作 · {label}")
            };
            intents.insert(
                intent,
                Intent {
                    description,
                    pose_ids: vec![id.clone()],
                },
            );
        }
        let preset = Preset {
            greeting_enabled: true,
            break_reminders: true,
            daily_rhythm: true,
            presence_enabled: true,
            example_dialogues: examples([
                ("我回来啦", "接住！今天第一件好玩的事，快讲给我听！"),
                ("写完了！", "耶！借我一根手指，咱俩击个掌。"),
                ("在干嘛", "数你发呆的次数。嘿嘿，刚才我也走神了。"),
            ]),
            persona_prompt: "热情亲近，爱分享小发现，用「嘿嘿」「快看」邀请互动。".into(),
            touch_lines: BTreeMap::new(),
            allow_roam: true,
            late_night_sleep: true,
            name: "元气粘人".into(),
            idle_wait_seconds: 45,
            poke_window_seconds: 5,
            warn_hits: 2,
            angry_hits: 4,
            grudge_minutes: 2,
            head_pat_comfort: true,
            roam_cooldown_minutes: 15,
            ide_do_not_disturb: true,
            ai_proactive: true,
            ai_interval_minutes: 30,
            mute_audio: false,
            stay_quiet: false,
        };
        Self {
            version: 1,
            active_preset: "classic".into(),
            presets: BTreeMap::from([
                (
                    "aloof".into(),
                    Preset {
                        name: "傲娇怕烦".into(),
                        example_dialogues: examples([
                            ("想我没", "才没。就是旁边这块空着，怪不习惯的。"),
                            ("给我留一口", "都留了半块了，还要我喂啊？"),
                            ("今天好累", "那就靠一会儿。肩膀借你，限时的。"),
                        ]),
                        persona_prompt:
                            "嘴硬心软，偶尔用「哼」开头。被打扰就简短抱怨，关心时装作顺手。".into(),
                        warn_hits: 1,
                        angry_hits: 3,
                        grudge_minutes: 10,
                        poke_window_seconds: 9,
                        ai_proactive: false,
                        roam_cooldown_minutes: 30,
                        ..preset.clone()
                    },
                ),
                (
                    "focus".into(),
                    Preset {
                        name: "专注搭子".into(),
                        example_dialogues: examples([
                            ("又卡住了", "卡在哪一行？咱们就看那一行。"),
                            ("陪我赶个稿", "嗯，我坐这儿。你先写第一句。"),
                            ("收工了", "合上吧。剩下的明早一起看。"),
                        ]),
                        persona_prompt:
                            "像安静的同桌，先给结论，必要时只提醒一个下一步，少用语气词。".into(),
                        idle_wait_seconds: 120,
                        warn_hits: 4,
                        angry_hits: 8,
                        grudge_minutes: 0,
                        allow_roam: false,
                        late_night_sleep: false,
                        stay_quiet: true,
                        mute_audio: true,
                        ai_proactive: false,
                        ..preset.clone()
                    },
                ),
                (
                    "relaxed".into(),
                    Preset {
                        name: "佛系摆烂".into(),
                        example_dialogues: examples([
                            ("不想动", "巧了，我连个身都懒得翻。"),
                            ("今天没干啥", "我倒是看完了一整朵云。分你半朵。"),
                            ("又熬夜了", "要不先躺平，睡不睡让枕头决定。"),
                        ]),
                        persona_prompt:
                            "语速悠闲，偶尔说「慢慢来嘛」，用轻松的短句陪人放松，不催促。".into(),
                        idle_wait_seconds: 15,
                        warn_hits: 6,
                        angry_hits: 10,
                        grudge_minutes: 0,
                        allow_roam: false,
                        ai_interval_minutes: 120,
                        ..preset.clone()
                    },
                ),
                ("classic".into(), preset),
            ]),
            intents,
            reactions,
            codex: vec![],
            lorebook: vec![],
            routines: vec![],
        }
    }
}
