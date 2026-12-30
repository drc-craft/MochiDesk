use super::*;
use serde_json::{json, Value};
use std::{
    sync::atomic::{AtomicBool, Ordering::Release},
    time::{Duration, Instant},
};
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    actors: Vec<String>,
    ttl_ms: Option<u32>,
    lease_id: Option<String>,
    #[serde(default)]
    release: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Move {
    actor: String,
    #[serde(default)]
    lease_id: String,
    x: i32,
    y: i32,
}

struct Seat {
    actor: &'static str,
    flag: Arc<AtomicBool>,
    owner: String,
    until: Instant,
}
#[derive(Default)]
pub(super) struct Leases(Vec<Seat>);
impl Leases {
    fn remove(&mut self, host: &dyn Host, predicate: impl Fn(&Seat) -> bool) {
        self.0.retain(|s| {
            if !predicate(s) {
                return true;
            }
            s.flag.store(false, Release);
            host.changed(s.actor, false);
            false
        })
    }
    pub fn clear(&mut self, host: &dyn Host) {
        self.remove(host, |_| true)
    }
    pub fn deadline(&self) -> Option<Instant> {
        self.0.iter().map(|s| s.until).min()
    }
    pub fn expire(&mut self, host: &dyn Host) {
        self.remove(host, |s| s.until <= Instant::now())
    }
    pub fn apply(
        &mut self,
        host: &dyn Host,
        state: &Snapshot,
        path: &str,
        body: &[u8],
    ) -> Result<Value, u16> {
        self.expire(host);
        self.remove(host, |s| {
            !state.actors.iter().any(|a| Arc::ptr_eq(&a.flag, &s.flag))
        });
        if path == "/v1/move" {
            let m: Move = serde_json::from_slice(body).map_err(|_| 400u16)?;
            let a = state
                .actors
                .iter()
                .find(|a| a.id == m.actor)
                .ok_or(422u16)?;
            if a.busy
                || !self.0.iter().any(|s| {
                    s.actor == m.actor && s.owner == m.lease_id && s.until > Instant::now()
                })
                || !host.seat(a, m.x, m.y)
            {
                return Err(409);
            }
            return Ok(json!({"accepted":true}));
        }
        let r: Request = serde_json::from_slice(body).map_err(|_| 400u16)?;
        if r.actors.is_empty() || r.actors.len() > 4 {
            return Err(422);
        }
        let ttl = r.ttl_ms.unwrap_or(15000);
        if !r.release && !(500..=30000).contains(&ttl) {
            return Err(422);
        }
        let selected = state
            .actors
            .iter()
            .filter(|a| r.actors.iter().any(|id| id == a.id))
            .collect::<Vec<_>>();
        if selected.len() != r.actors.len() {
            return Err(422);
        }
        // Validate the entire group before changing any deadline.
        for a in &selected {
            let owner = self.0.iter().find(|s| s.actor == a.id).map(|s| &s.owner);
            if owner != r.lease_id.as_ref()
                || (r.release && owner.is_none())
                || (!r.release && owner.is_none() && a.busy)
            {
                return Err(409);
            }
        }
        if r.release {
            self.remove(host, |s| selected.iter().any(|a| s.actor == a.id));
            return Ok(json!({"accepted":true}));
        }
        let owner = r.lease_id.unwrap_or_else(|| Uuid::new_v4().to_string());
        let until = Instant::now() + Duration::from_millis(ttl.into());
        for a in selected {
            if let Some(s) = self.0.iter_mut().find(|s| s.actor == a.id) {
                s.until = until
            } else {
                a.flag.store(true, Release);
                self.0.push(Seat {
                    actor: a.id,
                    flag: a.flag.clone(),
                    owner: owner.clone(),
                    until,
                });
                host.changed(a.id, true);
            }
        }
        Ok(json!({"accepted":true,"lease_id":owner,"ttl_ms":ttl}))
    }
}
