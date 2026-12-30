//! Session credentials never enter AppConfig or WebView state.
mod http;
mod lease;
mod stage;
use stage::{ActorInfo, Event};
#[cfg(test)]
mod tests;

use crate::{ai_voice::memory::Store, core::config, PetState};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    net::{Ipv4Addr, TcpListener},
    path::PathBuf,
    sync::{
        atomic::{AtomicUsize, Ordering::Acquire},
        Arc, Mutex,
    },
    thread,
};
use tauri::{AppHandle, Emitter, Listener, State};
use tokio::sync::{broadcast, oneshot};
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(default)]
pub struct Config {
    pub enabled: bool,
    pub port: u16,
}

#[derive(Serialize)]
struct Discovery {
    version: u8,
    url: String,
    port: u16,
    token: String,
    pid: u32,
}

#[derive(Serialize)]
struct Snapshot {
    actors: Vec<ActorInfo>,
    id: String,
    name: String,
    poses: Vec<String>,
    busy: bool,
    sleeping: bool,
    privacy: bool,
    paused: bool,
}

trait Host: Send + Sync {
    fn dispatch(&self, job: Box<dyn FnOnce() + Send>) {
        job()
    }
    fn seat(&self, actor: &ActorInfo, x: i32, y: i32) -> bool;
    fn changed(&self, actor: &str, leased: bool);
    fn private(&self) -> bool;
    fn snapshot(&self) -> Snapshot;
    fn perform(&self, request: serde_json::Value) -> bool;
    fn note(&self, text: &str) -> bool;
}

struct Desktop(AppHandle, Arc<PetState>);

fn private(s: &PetState) -> bool {
    s.manual_privacy.load(Acquire) || s.window_privacy.load(Acquire)
}

fn public_label(s: &str) -> bool {
    !s.contains(['/', '\\', ':']) && !s.chars().any(char::is_control)
}

impl Host for Desktop {
    fn private(&self) -> bool {
        private(&self.1)
    }

    fn dispatch(&self, job: Box<dyn FnOnce() + Send>) {
        let _ = self.0.run_on_main_thread(job);
    }
    fn snapshot(&self) -> Snapshot {
        self.read_stage()
    }
    fn seat(&self, actor: &ActorInfo, x: i32, y: i32) -> bool {
        self.move_actor(actor, x, y)
    }
    fn changed(&self, actor: &str, leased: bool) {
        let _ = self.0.emit_to(actor, "bridge-lease", leased);
    }
    fn perform(&self, request: serde_json::Value) -> bool {
        let Some(actor) = request["actor"].as_str() else {
            return false;
        };
        !self.private() && self.0.emit_to(actor, "bridge-perform", &request).is_ok()
    }
    fn note(&self, text: &str) -> bool {
        let store = Store::active(&self.1);
        if self.private() {
            return false;
        }
        store.event(
            "external",
            text,
            crate::perception::sensors::now_unix_secs(),
        )
    }
}

struct Service {
    file: Discovery,
    rotate: tokio::sync::mpsc::UnboundedSender<(String, std::sync::mpsc::Sender<()>)>,
    events: broadcast::Sender<Event>,
    stop: oneshot::Sender<()>,
    thread: thread::JoinHandle<()>,
}
impl Service {
    fn close(self) {
        let _ = self.stop.send(());
        let _ = self.thread.join();
    }
}
struct Inner {
    cfg: Config,
    running: Option<Service>,
}
pub struct Bridge {
    inner: Mutex<Inner>,
    path: PathBuf,
    streams: AtomicUsize,
    pub menu: std::sync::atomic::AtomicBool,
    pub own_speech: std::sync::atomic::AtomicBool,
}
pub struct Stream<'a>(&'a AtomicUsize);
impl Drop for Stream<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, std::sync::atomic::Ordering::Release);
    }
}
impl Bridge {
    pub fn streaming(&self) -> Stream<'_> {
        self.streams
            .fetch_add(1, std::sync::atomic::Ordering::AcqRel);
        Stream(&self.streams)
    }
    pub fn new(cfg: Config) -> Self {
        Self {
            inner: Mutex::new(Inner { cfg, running: None }),
            path: config::data_dir().join("bridge.json"),
            streams: Default::default(),
            menu: Default::default(),
            own_speech: Default::default(),
        }
    }
    pub fn config(&self) -> Config {
        self.inner.lock().unwrap().cfg
    }
    // Only inspect a previous owner if discovery survived an abnormal shutdown.
    fn clear_stale(&self) -> bool {
        use sysinfo::{Pid, ProcessesToUpdate, System};
        #[derive(Deserialize)]
        struct Owner {
            pid: u32,
        }
        let Ok(bytes) = fs::read(&self.path) else {
            return true;
        };
        if let Ok(owner) = serde_json::from_slice::<Owner>(&bytes) {
            let pid = Pid::from_u32(owner.pid);
            if owner.pid != std::process::id()
                && System::new().refresh_processes(ProcessesToUpdate::Some(&[pid]), false) != 0
            {
                return false;
            }
        }
        fs::remove_file(&self.path).is_ok()
    }
    fn close(&self, inner: &mut Inner) {
        if let Some(old) = inner.running.take() {
            old.close();
            let _ = fs::remove_file(&self.path);
        }
    }
    pub fn stop(&self) {
        self.close(&mut self.inner.lock().unwrap());
    }
    fn start(&self, cfg: Config, host: Arc<dyn Host>, reset: bool) -> Result<(), String> {
        let mut inner = self.inner.lock().unwrap();
        if inner.running.is_none() && !self.clear_stale() && cfg.enabled {
            return Err("发现文件被占用，请检查是否有其他实例正在运行".into());
        }
        if !cfg.enabled {
            self.close(&mut inner);
            inner.cfg = cfg;
            return Ok(());
        }
        let fail = |_| "插件桥启动失败，请检查端口或文件权限".to_string();
        let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        if let Some(s) = &mut inner.running {
            if reset {
                let old = std::mem::replace(&mut s.file.token, token.clone());
                if let Err(e) = config::publish(&self.path, &serde_json::to_vec(&s.file).unwrap()) {
                    s.file.token = old;
                    return Err(fail(e));
                }
                let (tx, rx) = std::sync::mpsc::channel();
                s.rotate.send((token, tx)).map_err(|_| "插件桥未运行")?;
                rx.recv().map_err(|_| "插件桥未运行")?;
                return Ok(());
            }
            if cfg.port == s.file.port {
                inner.cfg = cfg;
                return Ok(());
            }
        } else if reset {
            return Err("插件桥未运行".into());
        }
        let socket = TcpListener::bind((Ipv4Addr::LOCALHOST, cfg.port)).map_err(fail)?;
        socket.set_nonblocking(true).map_err(fail)?;
        let port = socket.local_addr().map_err(fail)?.port();
        let file = Discovery {
            version: 1,
            port,
            url: format!("http://127.0.0.1:{port}"),
            token,
            pid: std::process::id(),
        };
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(fail)?;
        let listener = {
            let _guard = rt.enter();
            tokio::net::TcpListener::from_std(socket).map_err(fail)?
        };
        let (events, _) = broadcast::channel(32);
        let (stop, done) = oneshot::channel();
        let (ready, wait) = oneshot::channel();
        let (rotate, changes) = tokio::sync::mpsc::unbounded_channel();
        let server = http::serve(listener, host, file.token.clone(), events.clone(), changes);
        let thread = thread::Builder::new()
            .name("MochiBridge".into())
            .spawn(move || {
                rt.block_on(async {
                    if wait.await.is_ok() {
                        tokio::select! {biased; _=done=>{}, _=server=>{}}
                    }
                })
            })
            .map_err(fail)?;
        let service = Service {
            file,
            rotate,
            events,
            stop,
            thread,
        };
        if let Err(e) = config::publish(&self.path, &serde_json::to_vec(&service.file).unwrap()) {
            drop(ready);
            service.close();
            return Err(fail(e));
        }
        if let Some(old) = inner.running.replace(service) {
            old.close();
        }
        inner.cfg = cfg;
        let _ = ready.send(());
        Ok(())
    }
}
pub fn configure(app: &AppHandle, state: &Arc<PetState>, cfg: Config) -> Result<(), String> {
    state
        .bridge
        .start(cfg, Arc::new(Desktop(app.clone(), state.clone())), false)?;
    let _ = app.emit("bridge-cancel", ());
    Ok(())
}
pub fn notify(state: &PetState, event: &'static str) {
    publish(state, Event::Signal(event))
}
pub fn interaction(state: &PetState, kind: &str) {
    if let Some(event) = Event::touch(state.label, kind) {
        publish(state, event);
    }
}
fn publish(state: &PetState, event: Event) {
    if !private(state) {
        if let Ok(inner) = state.bridge.inner.try_lock() {
            if let Some(s) = &inner.running {
                let _ = s.events.send(event);
            }
        }
    }
}
pub fn setup(app: &AppHandle, state: &Arc<PetState>) {
    for (name, kind) in [("skin-changed", "skin"), ("ai-mood-changed", "mood")] {
        let weak = Arc::downgrade(state);
        app.listen(name, move |_| {
            if let Some(s) = weak.upgrade() {
                notify(&s, kind)
            }
        });
    }
    let cfg = state.bridge.config();
    let _ = configure(app, state, cfg);
}

#[tauri::command]
pub fn bridge_leased(state: crate::core::actors::Actor) -> bool {
    state.leased.load(Acquire)
}

#[tauri::command]
pub fn bridge_status(state: State<'_, Arc<PetState>>) -> Option<String> {
    state
        .bridge
        .inner
        .lock()
        .unwrap()
        .running
        .as_ref()
        .map(|s| s.file.url.clone())
}

#[tauri::command]
pub fn reset_bridge_token(app: AppHandle, state: State<'_, Arc<PetState>>) -> Result<(), String> {
    let cfg = state.bridge.config();
    if !cfg.enabled {
        return Err("插件桥未开启".into());
    }
    state.bridge.start(
        cfg,
        Arc::new(Desktop(app.clone(), state.inner().clone())),
        true,
    )?;
    let _ = app.emit("bridge-cancel", ());
    Ok(())
}
