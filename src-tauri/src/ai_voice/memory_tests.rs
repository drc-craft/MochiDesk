use super::*;

fn store() -> Store {
    Store {
        id: "test".into(),
        dir: std::env::temp_dir().join(Uuid::new_v4().to_string()),
        preset: "focus".into(),
        persona: String::new(),
    }
}
fn card(i: usize) -> Slice {
    Slice {
        text: format!("一起喝茶{i}"),
        mood: "开心".into(),
        keywords: vec!["红茶".into(), format!("tea{i}")],
    }
}
#[test]
fn restart_timeline_and_corruption() {
    let s = store();
    for i in 0..11 {
        assert_eq!(s.turn("你好", "在。", 100 + i, 0).unwrap(), i >= 5);
    }
    s.event("screen_watch", "这球漂亮！", 120);
    s.event("music", "A", 121);
    s.event("music", "A", 122);
    s.event("touch", "戳", 123);
    s.event("touch", "炸毛", 124);
    s.event("screen_watch", "data:image/png;base64,ABC", 125);
    fs::write(s.dir.join(SESSION), "{").unwrap();
    let t: Thread = s.clone().read(SESSION);
    assert_eq!((t.messages.len(), t.events.len()), (20, 3));
    assert_eq!(t.events[1].at, 121);
    let mut m = vec![];
    s.context(&mut m, "你好", 126);
    assert_eq!(m[0]["role"], "user");
    assert!(m.last().unwrap()["content"]
        .as_str()
        .unwrap()
        .contains("炸毛"));
    assert!(!m.to_vec().iter().any(|v| v.to_string().contains("base64")));
    assert!(serde_json::from_slice::<Thread>(&fs::read(s.dir.join(SESSION)).unwrap()).is_ok());
    fs::remove_dir_all(s.dir).unwrap();
}
#[test]
fn whiteboard_and_expiry() {
    let mut mind = Mind {
        about_user: "你".repeat(500),
        our_bond: "我".repeat(500),
        last_nudge: 0,
        open_loops: vec![
            OpenLoop {
                text: "好".repeat(45),
                topic: "话题".into(),
                nudged: false,
                expires_at: 42
            };
            4
        ],
    };
    mind.clean(41, "");
    assert_eq!(mind.open_loops.len(), 3);
    assert!(mind.prompt().chars().count() <= 450);
    mind.clean(42, "");
    assert!(mind.open_loops.is_empty());
}
#[test]
fn top_two_and_pins() {
    let mut cards = vec![];
    for i in 0..100 {
        add(&mut cards, card(i), i as u64).unwrap()
    }
    cards[0].pinned = true;
    add(&mut cards, card(100), 100).unwrap();
    assert_eq!(cards.len(), 100);
    assert_eq!(cards[1].at, 2);
    let hits = recall(&cards, "红茶 TEA5");
    assert_eq!((hits.len(), hits[0].at, hits[1].at), (2, 5, 0));
    assert!(recall(&cards, "下雪了").is_empty());
    let s = store();
    s.write(CARDS, &cards).unwrap();
    let mut m = vec![];
    s.context(&mut m, "下雪了", 123);
    assert!(m.is_empty());
    fs::remove_dir_all(s.dir).unwrap();
}
#[test]
fn reunion_once_even_over_midnight() {
    let t = Local
        .with_ymd_and_hms(2026, 1, 5, 9, 0, 0)
        .unwrap()
        .timestamp() as u64;
    assert!(!reunion(t, t + 21599));
    assert!(reunion(t, t + 21600));
    assert!(reunion(t + 14 * 3600, t + 16 * 3600));
    assert_ne!(little_day("focus", t), little_day("aloof", t));
    let s = store();
    s.visit(t);
    s.visit(t + 21600);
    s.visit(t + 21601);
    let thread: Thread = s.read(SESSION);
    assert_eq!(thread.events.len(), 1);
    assert!(thread.story.unwrap().contains("午后"));
    fs::remove_dir_all(s.dir).unwrap();
}

#[test]
fn legacy_pin_migrates_only_once_and_skin_data_stays_separate() {
    let mut a = store();
    let root = a.dir.clone();
    a.dir = root.join("whale");
    let mut b = store();
    b.dir = root.join("cat");
    let old: MemoryItem = serde_json::from_value(json!({
        "content":"旧约定", "id":"abc", "createdAt":12, "pinned":true
    }))
    .unwrap();
    a.migrate_from(|| vec![old]).unwrap();
    b.migrate_from(|| panic!("already assigned")).unwrap();
    assert!(a.explicit()[0].pinned && a.explicit()[0].manual);
    assert!(b.explicit().is_empty());
    a.turn("今天", "好", 101, 0).unwrap();
    assert!(b.read::<Thread>(SESSION).messages.is_empty());
    a.save_explicit(&[]).unwrap();
    a.migrate_from(|| panic!("deleted record must stay deleted"))
        .unwrap();
    assert!(a.explicit().is_empty());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn music_only_on_change_or_request_and_clear_invalidates_inflight_turn() {
    let s = store();
    s.event("music", "song A", 101);
    let context = |q| {
        let mut m = vec![];
        s.context(&mut m, q, 105);
        json!(m).to_string()
    };
    assert!(context("早").contains("song A"));
    s.turn("早", "早呀", 102, 0).unwrap();
    assert!(!context("晚上好").contains("song A"));
    assert!(context("听什么歌").contains("song A"));
    s.event("music", "song B", 104);
    assert!(context("嗯").contains("song B"));
    s.write(
        SESSION,
        &Thread {
            epoch: 1,
            ..Thread::default()
        },
    )
    .unwrap();
    s.turn("旧", "旧", 106, 0).unwrap();
    assert!(s.read::<Thread>(SESSION).messages.is_empty());
    fs::remove_dir_all(s.dir).unwrap();
}

#[test]
fn one_live_question_per_half_day_survives_reload() {
    let mut m: Mind = serde_json::from_value(serde_json::json!({"open_loops":[
        {"text":"过期","expires_at":10},
        {"text":"旅行","expires_at":99000},
        {"text":"考试","expires_at":88000}
    ]})).unwrap();
    assert_eq!(m.take_nudge(10).as_deref(), Some("考试"));
    let mut saved: Mind = serde_json::from_slice(&serde_json::to_vec(&m).unwrap()).unwrap();
    assert_eq!(saved.take_nudge(43209), None);
    assert_eq!(saved.take_nudge(43210).as_deref(), Some("旅行"));
    assert_eq!(saved.take_nudge(86410), None);
}
