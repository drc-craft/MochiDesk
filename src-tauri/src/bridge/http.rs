//! One bounded HTTP request per connection. No proxying, pipelining or chunked uploads.
use super::{broadcast, Arc, Host};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::VecDeque, sync::Mutex};
use subtle::ConstantTimeEq;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::Semaphore,
    task::JoinSet,
    time::{timeout, Duration, Instant},
};

const LIMIT: usize = 16384;
const DEADLINE: Duration = Duration::from_secs(4);
struct Server {
    host: Arc<dyn Host>,
    token: String,
    events: broadcast::Sender<super::Event>,
    writes: Mutex<VecDeque<Instant>>,
    leases: Arc<Mutex<super::lease::Leases>>,
    streams: Semaphore,
}
impl Drop for Server {
    fn drop(&mut self) {
        self.leases.lock().unwrap().clear(self.host.as_ref())
    }
}
impl Server {
    fn allow(&self) -> bool {
        let mut q = self.writes.lock().unwrap();
        q.retain(|t| t.elapsed() < Duration::from_secs(1));
        if q.len() >= 20 {
            return false;
        }
        q.push_back(Instant::now());
        true
    }
}

pub(super) async fn serve(
    listener: TcpListener,
    host: Arc<dyn Host>,
    token: String,
    events: broadcast::Sender<super::Event>,
    mut changes: tokio::sync::mpsc::UnboundedReceiver<(String, std::sync::mpsc::Sender<()>)>,
) {
    let mut server = Arc::new(Server {
        host,
        token,
        events,
        leases: Default::default(),
        writes: Default::default(),
        streams: Semaphore::new(4),
    });
    let mut jobs = JoinSet::new();
    loop {
        // A completed lease request wakes join_next and recalculates the nearest deadline.
        let deadline = server.leases.lock().unwrap().deadline();
        tokio::select! {
            biased;
            Some((token, ack)) = changes.recv() => {
                // Only jobs own additional Server references. Drain even idle SSE readers.
                jobs.shutdown().await;
                server.leases.lock().unwrap().clear(server.host.as_ref());
                Arc::get_mut(&mut server).unwrap().token = token;
                let _ = ack.send(());
            }
            _ = async {if let Some(t)=deadline {tokio::time::sleep_until(t.into()).await}}, if deadline.is_some()
                => server.leases.lock().unwrap().expire(server.host.as_ref()),
            _ = jobs.join_next(), if !jobs.is_empty() => {},
            socket = listener.accept(), if jobs.len() < 16 => {
                match socket {
                    Ok((socket, _)) => { jobs.spawn(handle(socket, server.clone())); }
                    Err(_) => tokio::time::sleep(Duration::from_millis(100)).await,
                }
            }
        }
    }
}

type Result<T> = std::result::Result<T, u16>;
struct Request {
    method: String,
    path: String,
    len: usize,
}
fn parse(bytes: &[u8], token: &str) -> Result<Option<(usize, Request)>> {
    let mut headers = [httparse::EMPTY_HEADER; 32];
    let mut req = httparse::Request::new(&mut headers);
    let httparse::Status::Complete(offset) = req.parse(bytes).map_err(|_| 400u16)? else {
        return Ok(None);
    };
    let mut auth = None;
    let mut length = None;
    for h in req.headers {
        match h.name.to_ascii_lowercase().as_str() {
            "origin" => return Err(403),
            "transfer-encoding" | "expect" => return Err(400),
            "authorization" if auth.is_none() => auth = Some(h.value),
            "content-length" if length.is_none() => {
                if !h.value.iter().all(u8::is_ascii_digit) {
                    return Err(400);
                }
                length = Some(
                    std::str::from_utf8(h.value)
                        .ok()
                        .and_then(|s| s.parse::<usize>().ok())
                        .ok_or(400u16)?,
                );
            }
            "authorization" | "content-length" => return Err(400),
            _ => {}
        }
    }
    let provided = auth
        .and_then(|a| a.strip_prefix(b"Bearer "))
        .ok_or(401u16)?;
    if !bool::from(token.as_bytes().ct_eq(provided)) {
        return Err(401);
    }
    let len = length.unwrap_or(0);
    if len > LIMIT {
        return Err(413);
    }
    Ok(Some((
        offset,
        Request {
            method: req.method.unwrap().into(),
            path: req.path.unwrap().into(),
            len,
        },
    )))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Act {
    #[serde(default = "main_actor")]
    actor: String,
    pose_id: Option<String>,
    text: Option<String>,
    tone: Option<String>,
    duration_ms: Option<u32>,
    #[serde(default)]
    speak: bool,
}
fn main_actor() -> String {
    "main".into()
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Note {
    text: String,
}
fn text(s: &str) -> Result<&str> {
    let s = s.trim();
    if s.is_empty()
        || s.chars().count() > 200
        || s.chars().any(char::is_control)
        || s.contains("data:image/")
    {
        return Err(422);
    }
    Ok(s)
}
fn duration(ms: Option<u32>) -> Result<u32> {
    match ms.unwrap_or(3500) {
        n @ 500..=10000 => Ok(n),
        _ => Err(422),
    }
}

async fn request(socket: &mut TcpStream, s: &Server) -> Result<Option<Value>> {
    let mut buf = [0; 8192];
    let mut used = 0;
    let (offset, r) = loop {
        let n = socket.read(&mut buf[used..]).await.map_err(|_| 400u16)?;
        if n == 0 {
            return Err(400);
        }
        used += n;
        if let Some(req) = parse(&buf[..used], &s.token)? {
            break req;
        }
        if used == buf.len() {
            return Err(431);
        }
    };
    match (r.method.as_str(), r.path.as_str()) {
        ("GET", "/v1/state") => return stage(s, r.path, vec![]).await.map(Some),
        ("GET", "/v1/events") => return Ok(None),
        ("POST", "/v1/say" | "/v1/pose" | "/v1/note" | "/v1/act" | "/v1/lease" | "/v1/move") => {}
        _ => return Err(404),
    }
    if s.host.private() {
        return Err(409);
    }
    if !s.allow() {
        return Err(429);
    }
    let mut body = vec![0; r.len];
    let got = usize::min(used - offset, r.len);
    body[..got].copy_from_slice(&buf[offset..offset + got]);
    socket
        .read_exact(&mut body[got..])
        .await
        .map_err(|_| 400u16)?;
    if s.host.private() {
        return Err(409);
    }
    if r.path == "/v1/note" {
        let note: Note = serde_json::from_slice(&body).map_err(|_| 400u16)?;
        if !s.host.note(text(&note.text)?) {
            return Err(if s.host.private() { 409 } else { 503 });
        }
        return Ok(Some(json!({"accepted":true})));
    }
    stage(s, r.path, body).await.map(Some)
}

// Queue geometry and movement on the UI thread, without blocking rotation/shutdown.
async fn stage(s: &Server, path: String, body: Vec<u8>) -> Result<Value> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let host = s.host.clone();
    let leases = s.leases.clone();
    s.host.dispatch(Box::new(move || {
        if tx.is_closed() {
            return;
        }
        let state = host.snapshot();
        if tx.is_closed() {
            return;
        }
        let result = if path == "/v1/state" {
            Ok(json!(state))
        } else if state.privacy || state.paused || host.private() {
            Err(409)
        } else if matches!(path.as_str(), "/v1/move" | "/v1/lease") {
            leases
                .lock()
                .unwrap()
                .apply(host.as_ref(), &state, &path, &body)
        } else {
            perform(host.as_ref(), &state, &path, &body)
        };
        let _ = tx.send(result);
    }));
    rx.await.map_err(|_| 503u16)?
}

fn perform(host: &dyn Host, state: &super::Snapshot, path: &str, body: &[u8]) -> Result<Value> {
    let p: Act = serde_json::from_slice(body).map_err(|_| 400u16)?;
    let actor = state
        .actors
        .iter()
        .find(|a| a.id == p.actor)
        .ok_or(422u16)?;
    if actor.busy && !actor.replaceable_speech {
        return Err(409);
    }
    if (path == "/v1/say" && (p.text.is_none() || p.pose_id.is_some()))
        || (path == "/v1/pose" && (p.pose_id.is_none() || p.text.is_some()))
    {
        return Err(400);
    }
    if p.text.is_none() && (p.pose_id.is_none() || p.speak || p.tone.is_some()) {
        return Err(422);
    }
    let mut payload = json!({"actor":actor.id,"skin":actor.skin,"ms":duration(p.duration_ms)?});
    if let Some(pose) = p.pose_id {
        if !actor.poses.contains(&pose) {
            return Err(422);
        }
        payload["pose"] = json!(pose);
    }
    if let Some(line) = p.text {
        let tone = p.tone.as_deref().unwrap_or("happy");
        if !matches!(tone, "happy" | "system" | "sleep" | "poke" | "angry") {
            return Err(422);
        }
        payload["tone"] = json!(tone);
        payload["text"] = json!(text(&line)?);
        payload["speak"] = json!(p.speak);
    }
    if !host.perform(payload) {
        return Err(409);
    }
    Ok(json!({"accepted":true}))
}

async fn send(socket: &mut TcpStream, bytes: &[u8]) -> bool {
    matches!(timeout(DEADLINE, socket.write_all(bytes)).await, Ok(Ok(())))
}
async fn handle(mut socket: TcpStream, s: Arc<Server>) {
    let result = timeout(DEADLINE, request(&mut socket, &s))
        .await
        .unwrap_or(Err(408));
    let (code, body) = match result {
        Ok(None) => {
            if let Ok(_permit) = s.streams.try_acquire() {
                stream(&mut socket, &s).await;
                return;
            }
            (429, None)
        }
        Ok(Some(v)) => (200, Some(v)),
        Err(code) => (code, None),
    };
    let reason = match code {
        200 => "OK",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        408 => "Request Timeout",
        409 => "Pet Busy",
        413 => "Payload Too Large",
        422 => "Invalid Argument",
        429 => "Too Many Requests",
        431 => "Headers Too Large",
        503 => "Storage Unavailable",
        _ => "Bad Request",
    };
    let body = body.unwrap_or_else(|| json!({"error":reason})).to_string();
    let response = format!("HTTP/1.1 {code} {reason}\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",body.len());
    send(&mut socket, response.as_bytes()).await;
}
async fn stream(socket: &mut TcpStream, s: &Server) {
    let mut rx = s.events.subscribe();
    let headers = b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
    if !send(socket, headers).await {
        return;
    }
    let mut extra = [0];
    loop {
        tokio::select! {
            _ = socket.read(&mut extra) => return,
            _ = tokio::time::sleep(Duration::from_secs(20)) => {
                if !send(socket,b": keepalive\n\n").await { return; }
            }
            event = rx.recv() => {
                let Ok(event) = event else { return };
                if s.host.private() { continue; }
                let (kind,data)=event.data();
                let frame = format!("event: {kind}\ndata: {}\n\n", data);
                if !send(socket, frame.as_bytes()).await { return; }
            }
        }
    }
}
