//! Event-driven encounters and local reactions. All geometry is physical.
use super::window_ops::get_monitor_work_area_phys;
use crate::{
    core::{
        actors::{Actors, MainOnly},
        config::DockMode,
    },
    PetState,
};
use std::{
    sync::atomic::Ordering::SeqCst,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow};

#[derive(Clone, Copy, Debug)]
struct Body {
    x: i32,
    foot: i32,
    width: i32,
}
impl Body {
    fn read(w: &WebviewWindow) -> Option<Self> {
        let p = w.outer_position().ok()?;
        let size = w.inner_size().ok()?;
        Some(Self {
            x: p.x,
            foot: p.y + size.height as i32,
            width: size.width as i32,
        })
    }
    fn center(self) -> i32 {
        self.x + self.width / 2
    }
    fn gap(self, other: Self) -> i32 {
        (self.center() - other.center()).abs() - (self.width + other.width) / 2
    }
    fn aligned(self, other: Self) -> bool {
        (self.foot - other.foot).abs() <= self.width.min(other.width) / 2
    }
    fn near(self, other: Self) -> bool {
        self.aligned(other) && self.gap(other) <= self.width.min(other.width) / 5
    }
}

// Find the nearest unoccupied interval boundary, including the opposite side at a screen edge.
fn place(body: Body, others: &[Body], left: i32, width: i32) -> Option<i32> {
    std::iter::once(body.x)
        .chain(
            others
                .iter()
                .flat_map(|o| [o.x - body.width - 2, o.x + o.width + 2]),
        )
        .filter(|&x| x >= left && x + body.width <= left + width)
        .filter(|&x| {
            others
                .iter()
                .all(|o| !body.aligned(*o) || x + body.width <= o.x || x >= o.x + o.width)
        })
        .min_by_key(|x| (x - body.x).abs())
}
fn blocked(s: &PetState) -> bool {
    s.leased.load(SeqCst) || s.is_dragging.load(SeqCst)
        || s.menu_open.load(SeqCst)
        || s.retired.load(SeqCst)
        || s.playback_paused()
        || s.manual_privacy.load(SeqCst)
        || s.window_privacy.load(SeqCst)
        || s.ghost_mode.load(SeqCst)
        || s.is_chat_bar_open.load(SeqCst)
}
fn movable(s: &PetState) -> bool {
    matches!(
        *s.dock_mode.lock().unwrap_or_else(|e| e.into_inner()),
        DockMode::Free | DockMode::Taskbar
    )
}
fn ready(s: &PetState) -> bool {
    s.greeted
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_none_or(|at| at.elapsed() >= Duration::from_secs(45))
}
pub fn meet(w: &WebviewWindow, s: &PetState) -> bool {
    approach(w, s, 0)
}

// A subsequent stroll away from a neighbour must still be able to start.
pub fn approach(w: &WebviewWindow, s: &PetState, direction: i32) -> bool {
    let app = w.app_handle();
    let registry = app.state::<Actors>();
    if registry.labels().next().is_none()
        || blocked(s)
        || app.state::<crate::ai_voice::theatre::Theatre>().busy()
    {
        return false;
    }
    let Some(mut me) = Body::read(w) else {
        return false;
    };
    let Some(area) = get_monitor_work_area_phys(w) else {
        return false;
    };
    let mut peers = Vec::new();
    for a in std::iter::once(registry.resolve("main").unwrap())
        .chain(registry.companions().into_iter().flatten())
    {
        if a.label == s.label {
            continue;
        }
        if blocked(&a) {
            return false;
        }
        let Some(win) = app.get_webview_window(a.label) else {
            continue;
        };
        if get_monitor_work_area_phys(&win) != Some(area) {
            continue;
        }
        if let Some(b) = Body::read(&win) {
            peers.push((a, win, b))
        }
    }
    let Some((peer, win, mut other)) = peers
        .iter()
        .filter(|(_, _, b)| {
            me.near(*b)
                && (direction == 0
                    || me.gap(*b) < 0
                    || (b.center() - me.center()).signum() == direction.signum())
        })
        .min_by_key(|(_, _, b)| me.gap(*b))
        .cloned()
    else {
        return false;
    };
    if me.gap(other) < 0 {
        let obstacles: Vec<_> = peers.iter().map(|p| p.2).collect();
        let dest = (movable(s) || !movable(&peer))
            .then(|| place(me, &obstacles, area.0, area.2))
            .flatten();
        let (target, state, body, x) = if let Some(x) = dest {
            (w, s, &mut me, x)
        } else {
            let mut rest: Vec<_> = peers
                .iter()
                .filter(|p| p.0.label != peer.label)
                .map(|p| p.2)
                .collect();
            rest.push(me);
            let Some(x) = place(other, &rest, area.0, area.2).filter(|_| movable(&peer)) else {
                return false;
            };
            (&win, peer.as_ref(), &mut other, x)
        };
        let Ok(pos) = target.outer_position() else {
            return false;
        };
        if blocked(s)
            || blocked(&peer)
            || target
                .set_position(PhysicalPosition::new(x, pos.y))
                .is_err()
        {
            return false;
        }
        state.force_sync_cursor_ignore.store(true, SeqCst);
        if movable(state) {
            crate::core::state::persist_config(target, state);
        } else {
            // Both pinned to the same edge. Release the arriving actor only.
            super::window_ops::apply_dock_mode(target, state, DockMode::Free, false);
        }
        body.x = x;
    }
    if !me.near(other) || blocked(s) || blocked(&peer) {
        return false;
    }
    super::roam::interrupt(w, s);
    super::roam::interrupt(&win, &peer);
    let greet = ready(s) && ready(&peer);
    for (actor, left, reply) in [
        (s, me.center() > other.center(), false),
        (&*peer, other.center() > me.center(), true),
    ] {
        if greet {
            *actor.greeted.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
        }
        let _ = app.emit_to(
            actor.label,
            "ensemble-line",
            serde_json::json!({
                "left":left,"greeting":greet.then_some(reply),"text":"","ms":3200
            }),
        );
    }
    true
}

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Moment {
    Angry,
    Comfort,
    Happy,
    Feed,
}

impl Moment {
    fn line(self, preset: &str) -> &'static str {
        match (self, preset) {
            (Self::Angry, "aloof") => "哼，再戳我可要帮它了。",
            (Self::Angry, "relaxed") => "消消气，来我这儿躺会儿。",
            (Self::Angry, "focus") => "暂停一下，它生气了。",
            (Self::Angry, _) => "哇，毛都竖起来了！快哄哄！",
            (Self::Feed, "aloof") => "我才没等你分我一口。",
            (Self::Feed, "relaxed") => "掉下来的碎屑归我啦。",
            (Self::Feed, "focus") => "加餐时间。还有一份吗？",
            (Self::Feed, _) => "好香！我也张嘴了，啊——",
            (_, "aloof") => "就……顺手也摸我一下吧。",
            (_, "relaxed") => "听着这呼噜，我都困了。",
            (_, "focus") => "下一位，我排好了。",
            _ => "这边还有颗脑袋等摸呀！",
        }
    }
}

// One short stage-wide gate coalesces a burst, each companion rests longer.
const STAGE_COOLDOWN: Duration = Duration::from_secs(8);
const OBSERVER_COOLDOWN: Duration = Duration::from_secs(35);

fn claim(s: &PetState, now: Instant, cooldown: Duration) -> bool {
    let mut last = s.observed.lock().unwrap_or_else(|e| e.into_inner());
    if last.is_some_and(|at| now.saturating_duration_since(at) < cooldown) {
        return false;
    }
    *last = Some(now);
    true
}

fn reaction(s: &PetState, moment: Moment) -> Option<(&'static str, String)> {
    let mut active = s.skin.lock().ok()?;
    let life = crate::commands::life::resolve(&mut active, None).ok()?.life;
    let preset = life.presets.get(&life.active_preset)?;
    if preset.stay_quiet {
        return None;
    }
    let skin = &active.pack.as_ref()?.manifest;
    let preferred = match moment {
        Moment::Angry => &life.reactions.warn,
        _ => &life.reactions.comfort,
    };
    let pose = [preferred, &life.reactions.idle]
        .into_iter()
        .filter_map(|action| life.intents.get(&action.intent))
        .flat_map(|intent| &intent.pose_ids)
        .find(|id| {
            skin.poses.get(*id).is_some_and(|p| {
                matches!(
                    p.anchor,
                    None | Some(crate::core::skin_manifest::Anchor::Center)
                )
            })
        })?;
    Some((moment.line(&life.active_preset), pose.clone()))
}

#[tauri::command]
pub async fn observe_main(_owner: MainOnly, app: AppHandle, moment: Moment) {
    let actors = app.state::<Actors>();
    let show = app.state::<crate::ai_voice::theatre::Theatre>();
    let Ok(main) = actors.resolve("main") else {
        return;
    };
    let peers = actors.companions();
    if blocked(&main)
        || show.busy()
        || !peers.iter().flatten().any(|s| !blocked(s))
        || !claim(&main, Instant::now(), STAGE_COOLDOWN)
    {
        return;
    }

    tokio::time::sleep(Duration::from_millis(550)).await;
    for peer in peers.into_iter().flatten() {
        if blocked(&main) || show.busy() {
            return;
        }
        if blocked(&peer) {
            continue;
        }
        let Some(win) = app.get_webview_window(peer.label) else {
            continue;
        };
        if !win.is_visible().unwrap_or(false) {
            continue;
        }
        let Some((text, pose)) = reaction(&peer, moment) else {
            continue;
        };
        if blocked(&main) || show.busy() {
            return;
        }
        if blocked(&peer) || !claim(&peer, Instant::now(), OBSERVER_COOLDOWN) {
            continue;
        }
        super::roam::interrupt(&win, &peer);
        let _ = app.emit_to(
            peer.label,
            "ensemble-line",
            serde_json::json!({
                "text":text, "pose":pose, "ms":3000, "observer":true
            }),
        );
        break;
    }
}

#[test]
fn burst_gate_and_per_actor_cooldown() {
    let main = PetState::from_configs(&Default::default(), Default::default());
    let peer = main.companion("pet-2", "pack");
    let now = Instant::now();
    assert!(claim(&main, now, STAGE_COOLDOWN));
    assert!(!claim(
        &main,
        now + Duration::from_millis(550),
        STAGE_COOLDOWN
    ));
    assert!(claim(&peer, now, OBSERVER_COOLDOWN));
    assert!(claim(&main, now + Duration::from_secs(8), STAGE_COOLDOWN));
    assert!(!claim(
        &peer,
        now + Duration::from_secs(34),
        OBSERVER_COOLDOWN
    ));
    assert!(claim(
        &peer,
        now + Duration::from_secs(35),
        OBSERVER_COOLDOWN
    ));
}

#[test]
fn face_and_separate_across_sizes_and_edges() {
    let a = Body {
        x: -320,
        foot: 800,
        width: 320,
    };
    let b = Body {
        x: -200,
        width: 200,
        ..a
    };
    assert!(a.near(b));
    let x = place(a, &[b], -1920, 1920).unwrap();
    let moved = Body { x, ..a };
    assert!(moved.center() < b.center() && moved.gap(b) >= 0 && moved.near(b));
    assert!(!a.near(Body { foot: 600, ..b }));
    assert!(!a.near(Body { x: -920, ..b }));
    assert_eq!(place(a, &[b], -400, 400), None);
    assert!(place(a, &[b, moved], -1920, 1920).unwrap() + a.width <= x);
}

#[test]
fn input_and_privacy_block_greetings() {
    let a = PetState::from_configs(&Default::default(), Default::default());
    assert!(!blocked(&a) && ready(&a));
    for flag in [
        &a.is_dragging,
        &a.menu_open,
        &a.manual_privacy,
        &a.is_fullscreen_hidden,
    ] {
        flag.store(true, SeqCst);
        assert!(blocked(&a));
        flag.store(false, SeqCst);
    }
    *a.greeted.lock().unwrap() = Some(Instant::now());
    assert!(!ready(&a));
}
