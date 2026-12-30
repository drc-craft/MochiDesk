use crate::{
    ai_voice::{memory::*, reflection},
    core::config::memory_guard,
    perception::sensors::now_unix_secs,
    PetState,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub fn clear_chat_history(app: AppHandle, state: State<'_, Arc<PetState>>) -> Result<(), String> {
    let store = Store::active(&state);
    let _guard = memory_guard();
    let old: Thread = store.read(SESSION);
    store.write(
        SESSION,
        &Thread {
            epoch: old.epoch.wrapping_add(1),
            seen: now_unix_secs(),
            ..Thread::default()
        },
    )?;
    let _ = app.emit("chat-history-cleared", ());
    Ok(())
}

#[tauri::command]
pub fn take_nudge(_owner: crate::core::actors::MainOnly, state: State<'_, Arc<PetState>>, skin: String) -> Result<Option<String>, String> {
    use std::sync::atomic::Ordering::Relaxed;
    let store = Store::active(&state);
    let _guard = memory_guard();
    if store.id != skin
        || state.playback_paused()
        || state.manual_privacy.load(Relaxed)
        || state.window_privacy.load(Relaxed)
        || state.is_sleepy.load(Relaxed)
        || state.is_tts_speaking.load(Relaxed)
    {
        return Ok(None);
    }
    let now = now_unix_secs();
    let mut mind = store.mind(now);
    let result = mind.take_nudge(now);
    if result.is_some() {
        store.write(MIND, &mind)?;
    }
    Ok(result)
}

#[tauri::command]
pub fn note_event(state: crate::core::actors::Actor, kind: String) {
    let (category, text) = match kind.as_str() {
        "feed" => ("feed", "你刚投喂了一个文件"),
        "angry" => ("touch", "我被你戳炸毛了"),
        "comfort" => ("touch", "你轻轻摸我，哄好我了"),
        "head" => ("touch", "你刚摸了摸我的头"),
        "poke" => ("touch", "你戳了我一下"),
        _ => return,
    };
    if category == "touch" { crate::bridge::interaction(&state, &kind); }
    else if state.label=="main" { crate::bridge::notify(&state, category); }
    if state.label!="main" { return; }
    Store::active(&state).event(category, text, now_unix_secs());
}

#[tauri::command]
pub fn offline_turn(
    app: AppHandle,
    _owner: crate::core::actors::MainOnly,
    state: State<'_, Arc<PetState>>,
    user: String,
    reply: String,
) -> Result<String, String> {
    crate::ai_voice::theatre::cancel(&app);
    let store = Store::active(&state);
    let now = now_unix_secs();
    store.visit(now);
    let t: Thread = {
        let _guard = memory_guard();
        store.read(SESSION)
    };
    let text = match t.story {
        Some(story) => format!("{reply} {story}"),
        None => reply,
    };
    store.turn(&user, &text, now, t.epoch)?;
    Ok(text)
}

#[derive(Serialize)]
pub struct Notebook {
    skin: String,
    mind: Mind,
    cards: Vec<Card>,
}
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Edit {
    Read,
    Reflect,
    About { text: String },
    Bond { text: String },
    Loops { items: Vec<OpenLoop> },
    Add { card: Slice },
    Pin { id: String },
    Delete { id: String },
}
#[tauri::command]
pub async fn notebook(
    _owner: crate::core::actors::MainOnly,
    app: AppHandle,
    state: State<'_, Arc<PetState>>,
    skin: String,
    edit: Edit,
) -> Result<Notebook, String> {
    let store = Store::active(&state);
    if store.id != skin {
        return Err("角色已切换，请重新打开小本本".into());
    }
    if matches!(edit, Edit::Reflect) {
        reflection::run(app, store.clone(), state.ai_for_skin(&store.id), true).await?;
    }
    let _guard = memory_guard();
    let now = now_unix_secs();
    let mut mind = store.mind(now);
    let mut cards: Vec<Card> = store.read(CARDS);
    match edit {
        Edit::Read | Edit::Reflect => {}
        Edit::Add { card } => {
            add(&mut cards, card, now)?;
            store.write(CARDS, &cards)?;
        }
        Edit::Pin { id } => {
            let c = cards
                .iter_mut()
                .find(|c| c.id == id)
                .ok_or("找不到这段回忆")?;
            c.pinned = !c.pinned;
            store.write(CARDS, &cards)?;
        }
        Edit::Delete { id } => {
            cards.retain(|c| c.id != id);
            store.write(CARDS, &cards)?;
        }
        block => {
            match block {
                Edit::About { text } => mind.about_user = text,
                Edit::Bond { text } => mind.our_bond = text,
                Edit::Loops { mut items } => {
                    for item in &mut items {
                        item.nudged = mind
                            .open_loops
                            .iter()
                            .any(|old| old.nudged && old.text == item.text.trim());
                    }
                    mind.open_loops = items;
                }
                _ => unreachable!(),
            }
            mind.clean(now, "");
            store.write(MIND, &mind)?;
        }
    }
    cards.sort_by_key(|c| std::cmp::Reverse((c.pinned, c.at)));
    Ok(Notebook {
        skin: store.id,
        mind,
        cards,
    })
}
