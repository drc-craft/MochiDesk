use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Persona {
    pub system_prompt: String,
    pub tts_voice_uri: String,
    pub tts_speed: f32,
}

impl Default for Persona {
    fn default() -> Self {
        Self {
            system_prompt: String::new(),
            tts_voice_uri: String::new(),
            tts_speed: 1.0,
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Theme {
    pub badge_icon: Option<String>,
    pub accent_color: Option<String>,
    pub cursor: Option<String>,
    pub particle_preset: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Category {
    Core,
    Signature,
    EasterEgg,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Anchor {
    Center,
    LeftEdge,
    RightEdge,
    BottomEdge,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Media {
    Video { video: String, hitmask: String },
    Static { image: String },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Interaction {
    pub zones: Zones,
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ZoneKey {
    Head,
    Belly,
    Tail,
    Special,
}

pub type Zones = BTreeMap<ZoneKey, Option<[f32; 4]>>;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Facing {
    Left,
    Right,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Pose {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub facing: Option<Facing>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zones: Option<Zones>,
    pub label: Option<String>,
    pub category: Option<Category>,
    pub anchor: Option<Anchor>,
    #[serde(default = "default_true", rename = "menuVisible")]
    pub menu_visible: bool,
    #[serde(flatten)]
    pub media: Media,
    #[serde(default = "default_true", rename = "loop")]
    pub repeat: bool,
    #[serde(default)]
    pub tags: Vec<String>,
}

fn default_true() -> bool {
    true
}

impl Pose {
    pub fn mask(&self) -> &str {
        match &self.media {
            Media::Static { image } => image,
            Media::Video { hitmask, .. } => hitmask,
        }
    }
    pub(super) fn source(&self) -> (&str, &str) {
        match &self.media {
            Media::Static { image } => (image, "png"),
            Media::Video { video, .. } => (video, "webm"),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkinManifest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub interaction: Option<Interaction>,
    #[serde(default)]
    pub theme: Theme,
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub author: String,
    #[serde(default = "default_canvas")]
    pub canvas_size: [u32; 2],
    pub default_pose: String,
    #[serde(default)]
    pub persona: Persona,
    pub poses: BTreeMap<String, Pose>,
    #[serde(default)]
    pub fallbacks: BTreeMap<String, String>,
}

fn default_canvas() -> [u32; 2] {
    [600, 600]
}
