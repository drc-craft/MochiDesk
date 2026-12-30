//! One global local heartbeat. Keep the previous session timestamp stable across skin reloads.
use super::config;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Default, Serialize, Deserialize)]
struct Runtime {
    last_seen_unix: u64,
    #[serde(default)]
    first_seen_unix: u64,
}

pub struct Heartbeat {
    path: PathBuf,
    pub previous: u64,
    pub first_seen_unix: u64,
    next: u64,
}

impl Heartbeat {
    pub fn new(directory: PathBuf) -> Self {
        let path = directory.join("life_runtime.json");
        let saved = std::fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Runtime>(&bytes).ok())
            .unwrap_or_default();
        Self {
            path,
            previous: saved.last_seen_unix,
            first_seen_unix: saved.first_seen_unix,
            next: 0,
        }
    }

    pub fn active(&mut self, now: u64) {
        if now < self.next && self.next - now <= 120 {
            return;
        }
        self.next = now.saturating_add(120);
        if self.first_seen_unix == 0 {
            self.first_seen_unix = if self.previous == 0 {
                now
            } else {
                self.previous.min(now)
            };
        }
        let value = Runtime {
            first_seen_unix: self.first_seen_unix,
            last_seen_unix: now,
        };
        if serde_json::to_vec(&value)
            .map_err(std::io::Error::other)
            .and_then(|bytes| config::publish(&self.path, &bytes))
            .is_err()
        {
            eprintln!("无法保存本地陪伴时间");
        }
    }
}

#[test]
fn first_seen_migrates_once() {
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("life_runtime.json"), r#"{"last_seen_unix":123}"#).unwrap();
    Heartbeat::new(dir.clone()).active(456);
    Heartbeat::new(dir.clone()).active(789);
    assert_eq!(Heartbeat::new(dir.clone()).first_seen_unix, 123);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn atomic_heartbeat_throttles_and_recovers_invalid_data() {
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let mut beat = Heartbeat::new(dir.clone());
    assert_eq!(beat.previous, 0);
    beat.active(1000);
    beat.active(1119);
    assert_eq!(Heartbeat::new(dir.clone()).previous, 1000);
    beat.active(1120);
    assert_eq!(beat.previous, 0);
    assert_eq!(Heartbeat::new(dir.clone()).previous, 1120);
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
    std::fs::write(&beat.path, "{").unwrap();
    let mut recovered = Heartbeat::new(dir.clone());
    assert_eq!(recovered.previous, 0);
    recovered.active(1200);
    assert_eq!(Heartbeat::new(dir.clone()).previous, 1200);
    std::fs::remove_dir_all(dir).unwrap();
}
