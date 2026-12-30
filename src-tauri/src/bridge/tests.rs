use super::*;
use crate::ai_voice::memory::{Thread, SESSION};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpStream,
    sync::atomic::{AtomicBool, Ordering::SeqCst},
    time::Duration,
};

struct Mock {
    privacy: AtomicBool,
    busy: AtomicBool,
    paused: AtomicBool,
    flags: [Arc<AtomicBool>; 2],
    calls: Mutex<Vec<Value>>,
    store: Store,
}
impl Host for Mock {
    fn changed(&self, _: &str, _: bool) {}
    fn seat(&self, _: &ActorInfo, _: i32, _: i32) -> bool {
        true
    }
    fn private(&self) -> bool {
        self.privacy.load(SeqCst)
    }
    fn snapshot(&self) -> Snapshot {
        Snapshot {
            actors: ["main", "pet-2"]
                .into_iter()
                .enumerate()
                .map(|(i, id)| ActorInfo {
                    id,
                    flag: self.flags[i].clone(),
                    skin: "demo".into(),
                    busy: i == 0 && self.busy.load(SeqCst),
                    poses: vec!["wave".into()],
                    ..Default::default()
                })
                .collect(),
            id: "demo".into(),
            name: "Demo".into(),
            poses: vec!["wave".into()],
            busy: self.busy.load(SeqCst),
            paused: self.paused.load(SeqCst),
            privacy: self.private(),
            sleeping: false,
        }
    }
    fn perform(&self, p: Value) -> bool {
        self.calls.lock().unwrap().push(p);
        true
    }
    fn note(&self, text: &str) -> bool {
        self.store.event("external", text, 500)
    }
}
const ON: Config = Config {
    enabled: true,
    port: 0,
};
struct Fixture {
    bridge: Bridge,
    host: Arc<Mock>,
    port: u16,
    token: String,
}
impl Fixture {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let mut bridge = Bridge::new(Config::default());
        bridge.path = dir.join("bridge.json");
        let host = Arc::new(Mock {
            privacy: false.into(),
            busy: false.into(),
            paused: false.into(),
            flags: Default::default(),
            calls: Default::default(),
            store: Store::temporary(dir.join("demo")),
        });
        bridge
            .start(Config::default(), host.clone(), false)
            .unwrap();
        assert!(!dir.exists());
        bridge.start(ON, host.clone(), false).unwrap();
        let d: Value = serde_json::from_slice(&fs::read(&bridge.path).unwrap()).unwrap();
        let port = d["port"].as_u64().unwrap() as u16;
        assert_eq!(d["url"], format!("http://127.0.0.1:{port}"));
        assert_eq!(d["pid"], std::process::id());
        assert_eq!(d["version"], 1);
        let token = d["token"].as_str().unwrap().to_string();
        assert_eq!(token.len(), 64);
        Self {
            bridge,
            host,
            port,
            token,
        }
    }
    fn socket(&self, req: &str) -> TcpStream {
        let mut sock = TcpStream::connect((Ipv4Addr::LOCALHOST, self.port)).unwrap();
        sock.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        sock.write_all(req.as_bytes()).unwrap();
        sock
    }
    fn raw(&self, req: &str, status: u16) -> String {
        let mut response = String::new();
        self.socket(req).read_to_string(&mut response).unwrap();
        assert!(
            response.starts_with(&format!("HTTP/1.1 {status} ")),
            "unexpected status {}",
            response.lines().next().unwrap_or("")
        );
        assert!(
            !response.contains(&self.token) && !response.contains("Access-Control-Allow-Origin")
        );
        response
    }
    fn call(&self, path: &str, body: &str, status: u16) -> Value {
        let method = if body.is_empty() { "GET" } else { "POST" };
        let r=self.raw(&format!("{method} /v1/{path} HTTP/1.1\r\nAuthorization: Bearer {}\r\nContent-Length: {}\r\n\r\n{body}",self.token,body.len()),status);
        serde_json::from_str(r.split_once("\r\n\r\n").unwrap().1).unwrap()
    }
    fn stream(&self) -> BufReader<TcpStream> {
        let mut r = BufReader::new(self.socket(&format!(
            "GET /v1/events HTTP/1.1\r\nAuthorization: Bearer {}\r\n\r\n",
            self.token
        )));
        let mut headers = String::new();
        while !headers.ends_with("\r\n\r\n") {
            assert!(r.read_line(&mut headers).unwrap() > 0);
        }
        assert!(headers.contains("text/event-stream"));
        r
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        self.bridge.stop();
        let _ = fs::remove_dir_all(self.bridge.path.parent().unwrap());
    }
}

#[test]
fn opt_in_rotate_disable_and_exit() {
    let cfg: config::AppConfig = serde_json::from_str("{}").unwrap();
    assert_eq!(cfg.bridge, Config::default());
    let mut f = Fixture::new();
    let mut stream = f.stream();
    f.bridge.start(ON, f.host.clone(), true).unwrap();
    match stream.read(&mut [0]) {
        Ok(0) => (),
        Err(e) if e.kind() == std::io::ErrorKind::ConnectionReset => (),
        _ => panic!("old stream still open"),
    }
    f.call("state", "", 401);
    let d: Value = serde_json::from_slice(&fs::read(&f.bridge.path).unwrap()).unwrap();
    f.token = d["token"].as_str().unwrap().into();
    f.call("state", "", 200);
    f.bridge
        .start(Config::default(), f.host.clone(), false)
        .unwrap();
    assert!(!f.bridge.path.exists());
    fs::write(&f.bridge.path, b"stale").unwrap();
    f.bridge
        .start(Config::default(), f.host.clone(), false)
        .unwrap();
    assert!(!f.bridge.path.exists());
    let fixed = Config { port: f.port, ..ON };
    f.bridge.start(fixed, f.host.clone(), false).unwrap();
    f.bridge.stop();
    assert!(!f.bridge.path.exists());
    TcpListener::bind((Ipv4Addr::LOCALHOST, f.port)).unwrap();
}

#[test]
fn failed_port_change_preserves_live_session() {
    let f = Fixture::new();
    let reserved = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let cfg = Config {
        port: reserved.local_addr().unwrap().port(),
        ..ON
    };
    let before = fs::read(&f.bridge.path).unwrap();
    assert!(f.bridge.start(cfg, f.host.clone(), false).is_err());
    assert_eq!(f.bridge.config(), ON);
    assert!(fs::read(&f.bridge.path).unwrap() == before);
    f.call("state", "", 200);
}

#[test]
fn authorization_origin_framing_and_redaction() {
    let f = Fixture::new();
    for path in [
        "state", "say", "pose", "note", "events", "move", "lease", "act",
    ] {
        f.raw(&format!("GET /v1/{path} HTTP/1.1\r\n\r\n"), 401);
    }
    f.raw(
        "GET /v1/state HTTP/1.1\r\nAuthorization: Bearer wrong\r\n\r\n",
        401,
    );
    let req = format!(
        "POST /v1/say HTTP/1.1\r\nAuthorization: Bearer {}\r\n",
        f.token
    );
    for (extra, status) in [
        ("oRiGiN: null", 403),
        ("Origin: https://example.org", 403),
        ("Transfer-Encoding: chunked", 400),
        ("Content-Length: 16385", 413),
        ("Content-Length: 0\r\nContent-Length: 0", 400),
        ("Authorization: Bearer x", 400),
    ] {
        f.raw(&format!("{req}{extra}\r\n\r\n"), status);
    }
    let mut state = f.call("state", "", 200);
    assert_eq!(
        state.as_object_mut().unwrap().remove("actors").unwrap()[1]["id"],
        "pet-2"
    );
    assert_eq!(
        state,
        json!({"id":"demo","name":"Demo","poses":["wave"],"busy":false,"sleeping":false,"privacy":false,"paused":false})
    );
    assert!(!public_label("C:\\private\\path") && !public_label("/home/name"));
    for path in ["settings", "memory", "life", "chat"] {
        f.call(path, "{}", 404);
    }
}

#[test]
fn validation_and_write_limit() {
    let f = Fixture::new();
    f.call("say", &json!({"text":"x".repeat(201)}).to_string(), 422);
    f.call("say", r#"{"text":"ok","tone":"bad"}"#, 422);
    f.call("pose", r#"{"pose_id":"wave","duration_ms":10001}"#, 422);
    f.call("pose", r#"{"pose_id":"other"}"#, 422);
    f.call("note", r#"{"text":"data:image/png"}"#, 422);
    assert!(f.host.calls.lock().unwrap().is_empty());
    for _ in 5..20 {
        f.call("act", r#"{"text":"ok"}"#, 200);
    }
    f.call("say", r#"{"text":"ok"}"#, 429);
    assert_eq!(f.host.calls.lock().unwrap().len(), 15);
}

#[test]
fn gestures_and_l0_only() {
    let f = Fixture::new();
    f.call("pose", r#"{"pose_id":"wave","duration_ms":700}"#, 200);
    f.call("say", r#"{"text":" hello ","speak":true}"#, 200);
    assert_eq!(
        *f.host.calls.lock().unwrap(),
        vec![
            json!({"actor":"main","skin":"demo","pose":"wave","ms":700}),
            json!({"actor":"main","skin":"demo","text":"hello","ms":3500,"speak":true,"tone":"happy"})
        ]
    );
    let body = json!({"text":"纸".repeat(120)}).to_string();
    f.call("note", &body, 200);
    f.call("note", &body, 200);
    let t: Thread = f.host.store.read(SESSION);
    assert!(t.messages.is_empty());
    assert_eq!(t.events.len(), 1);
    assert_eq!(t.events[0].kind, "external");
    assert_eq!(t.events[0].text, "纸".repeat(90));
}

#[test]
fn privacy_and_busy() {
    let f = Fixture::new();
    f.host.privacy.store(true, SeqCst);
    for path in ["say", "note", "pose", "move", "lease", "act"] {
        f.call(path, "{}", 409);
    }
    assert_eq!(f.call("state", "", 200)["privacy"], true);
    f.host.privacy.store(false, SeqCst);
    for flag in [&f.host.busy, &f.host.paused] {
        flag.store(true, SeqCst);
        f.call("say", r#"{"text":"hello"}"#, 409);
        f.call("pose", r#"{"pose_id":"wave"}"#, 409);
        flag.store(false, SeqCst);
    }
    assert!(f.host.calls.lock().unwrap().is_empty());
}

#[test]
fn live_stream_suppresses_private_events_and_caps_subscribers() {
    let f = Fixture::new();
    let mut r = f.stream();
    let _others = [f.stream(), f.stream(), f.stream()];
    f.call("events", "", 429);
    let tx = f
        .bridge
        .inner
        .lock()
        .unwrap()
        .running
        .as_ref()
        .unwrap()
        .events
        .clone();
    f.host.privacy.store(true, SeqCst);
    tx.send(Event::Signal("touch")).unwrap();
    r.get_ref()
        .set_read_timeout(Some(Duration::from_millis(150)))
        .unwrap();
    let mut line = String::new();
    assert!(r.read_line(&mut line).is_err());
    f.host.privacy.store(false, SeqCst);
    tx.send(Event::Signal("skin")).unwrap();
    r.get_ref()
        .set_read_timeout(Some(Duration::from_secs(2)))
        .unwrap();
    for _ in 0..3 {
        r.read_line(&mut line).unwrap();
    }
    assert_eq!(line, "event: skin\ndata: {\"type\":\"skin\"}\n\n");
}
#[test]
fn actor_routes_and_combined_action() {
    let f = Fixture::new();
    f.host.busy.store(true, SeqCst);
    f.call(
        "act",
        r#"{"actor":"pet-2","pose_id":"wave","text":" hey ","speak":true}"#,
        200,
    );
    f.call("pose", r#"{"actor":"pet-2","pose_id":"wave"}"#, 200);
    f.call("say", r#"{"actor":"pet-2","text":"ok"}"#, 200);
    f.call("act", r#"{"actor":"hub","text":"x"}"#, 422);
    f.call("act", r#"{"actor":"pet-3","text":"x"}"#, 422);
    let calls = f.host.calls.lock().unwrap();
    assert_eq!(calls.len(), 3);
    assert!(calls.iter().all(|c| c["actor"] == "pet-2"));
    assert_eq!(
        calls[0],
        json!({"actor":"pet-2","pose":"wave","skin":"demo","ms":3500,"text":"hey","speak":true,"tone":"happy"})
    );
}

#[test]
fn exclusive_renew_release_and_seat() {
    let f = Fixture::new();
    let id = f.call("lease", r#"{"actors":["pet-2"]}"#, 200)["lease_id"].clone();
    f.call("lease", r#"{"actors":["main","pet-2"]}"#, 409);
    assert!(!f.host.flags[0].load(SeqCst));
    f.call(
        "lease",
        &json!({"actors":["pet-2"],"ttl_ms":2000,"lease_id":id}).to_string(),
        200,
    );
    f.call(
        "move",
        &json!({"actor":"pet-2","lease_id":id,"x":-400,"y":300}).to_string(),
        200,
    );
    f.call(
        "lease",
        &json!({"actors":["pet-2"],"lease_id":id,"release":true}).to_string(),
        200,
    );
    assert!(!f.host.flags[1].load(SeqCst));
}

#[test]
fn expiry_rotation_shutdown() {
    let f = Fixture::new();
    f.call("lease", r#"{"actors":["main"],"ttl_ms":30001}"#, 422);
    let id = f.call("lease", r#"{"actors":["main"],"ttl_ms":500}"#, 200)["lease_id"].clone();
    assert!(f.host.flags[0].load(SeqCst));
    thread::sleep(Duration::from_millis(700));
    assert!(!f.host.flags[0].load(SeqCst));
    f.call(
        "move",
        &json!({"actor":"main","lease_id":id,"x":0,"y":0}).to_string(),
        409,
    );
    for reset in [true, false] {
        let f = Fixture::new();
        f.call("lease", r#"{"actors":["main","pet-2"]}"#, 200);
        if reset {
            f.bridge.start(ON, f.host.clone(), true).unwrap()
        } else {
            f.bridge.stop()
        }
        assert!(f.host.flags.iter().all(|v| !v.load(SeqCst)));
    }
}

#[test]
fn touches_only_expose_enumerated_fields() {
    let f = Fixture::new();
    let mut r = f.stream();
    assert!(Event::touch("main", "private text").is_none());
    assert!(Event::touch("user name", "poke").is_none());
    for kind in ["head", "poke", "angry", "comfort"] {
        f.bridge
            .inner
            .lock()
            .unwrap()
            .running
            .as_ref()
            .unwrap()
            .events
            .send(Event::touch("pet-2", kind).unwrap())
            .unwrap();
        let mut line = String::new();
        for _ in 0..3 {
            r.read_line(&mut line).unwrap();
        }
        let data = line.strip_prefix("event: touch\ndata: ").unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(data).unwrap(),
            json!({"actor":"pet-2","type":"touch","kind":kind})
        );
    }
}

#[test]
fn movement_requires_current_owner_and_yields_to_busy_actor() {
    let f = Fixture::new();
    f.call("move", r#"{"actor":"main","x":0,"y":0}"#, 409);
    let id = f.call("lease", r#"{"actors":["main"]}"#, 200)["lease_id"].clone();
    f.call(
        "move",
        r#"{"actor":"main","lease_id":"wrong","x":0,"y":0}"#,
        409,
    );
    f.call(
        "move",
        &json!({"actor":"pet-2","lease_id":id,"x":0,"y":0}).to_string(),
        409,
    );
    f.host.busy.store(true, SeqCst);
    f.call(
        "move",
        &json!({"actor":"main","lease_id":id,"x":0,"y":0}).to_string(),
        409,
    );
}
