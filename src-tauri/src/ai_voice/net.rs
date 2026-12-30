use reqwest::Client;
use std::collections::VecDeque;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

// 全局外部 API 熔断窗口参数：任意 10 秒内最多允许 6 次外部请求
const RATE_LIMIT_WINDOW: Duration = Duration::from_secs(10);
const RATE_LIMIT_MAX_REQUESTS: usize = 6;

static API_CALL_TIMESTAMPS: OnceLock<Mutex<VecDeque<Instant>>> = OnceLock::new();

/// 提取 URL 的 host（小写，去掉端口与协议），用于判断是否国内/本地接口。
fn extract_host_lower(url: &str) -> String {
    let lower = url.trim().to_lowercase();
    let without_scheme = lower
        .split_once("://")
        .map(|(_, rest)| rest)
        .unwrap_or(&lower);
    let authority = without_scheme.split(['/', '?', '#']).next().unwrap_or("");
    // 兼容 IPv6 字面量 [::1]:11434
    if let Some(stripped) = authority.strip_prefix('[') {
        return stripped.split(']').next().unwrap_or("").to_string();
    }
    authority.split(':').next().unwrap_or("").to_string()
}

/// 判断是否为国内服务或本地地址（命中则强制 .no_proxy() 绕过系统代理直连，保护本地 V2Ray）。
pub fn is_domestic_or_local_url(url: &str) -> bool {
    let host = extract_host_lower(url);
    if host.is_empty() {
        return false;
    }
    const DIRECT_DOMAINS: &[&str] = &[
        "siliconflow.cn",
        "deepseek.com",
        "moonshot.cn",
        "bigmodel.cn",
        "dashscope.aliyuncs.com",
        "volces.com",
        "baidubce.com",
        "xf-yun.com",
        "localhost",
        "127.0.0.1",
        "::1",
    ];
    host.ends_with(".cn")
        || DIRECT_DOMAINS
            .iter()
            .any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

/// 构建安全受控的 reqwest::Client：
/// - 国内或本地域名强制 `.no_proxy()` 直连；
/// - 连接超时 <= 10s，非流式总超时 <= 15s，流式读取超时 <= 15s，总超时 <= 120s。
pub fn build_http_client(
    url: &str,
    timeout_secs: u64,
    stream_mode: bool,
) -> Result<Client, String> {
    shared_client(url, timeout_secs, stream_mode, false)
}

pub fn shared_client(
    url: &str,
    seconds: u64,
    stream_mode: bool,
    vision: bool,
) -> Result<Client, String> {
    type Key = (bool, u64, bool, bool);
    static POOL: OnceLock<Mutex<std::collections::HashMap<Key, Client>>> = OnceLock::new();
    let timeout_secs = seconds.clamp(1, if stream_mode { 120 } else { 15 });
    let key = (
        is_domestic_or_local_url(url),
        timeout_secs,
        stream_mode,
        vision,
    );
    let mut pool = POOL
        .get_or_init(Default::default)
        .lock()
        .map_err(|_| "连接池不可用")?;
    if let Some(client) = pool.get(&key) {
        return Ok(client.clone());
    }
    let mut builder =
        Client::builder().connect_timeout(Duration::from_secs(if vision { 8 } else { 10 }));
    if vision {
        builder = builder.redirect(reqwest::redirect::Policy::none());
    }
    if key.0 {
        builder = builder.no_proxy();
    }
    if stream_mode && !vision {
        builder = builder.read_timeout(Duration::from_secs(15));
    }
    builder = builder.timeout(Duration::from_secs(timeout_secs));
    let client = builder
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))?;
    pool.insert(key, client.clone());
    Ok(client)
}

/// 全局外部 HTTP 滑动窗口熔断器：任意 10 秒窗口内超过 6 次直接拦截拒绝并打印警告。
pub fn check_external_api_rate_limit(tag: &str) -> Result<(), String> {
    let store = API_CALL_TIMESTAMPS.get_or_init(|| Mutex::new(VecDeque::new()));
    let mut guard = store.lock().map_err(|_| "熔断器锁异常".to_string())?;
    let now = Instant::now();
    while let Some(&front) = guard.front() {
        if now.duration_since(front) >= RATE_LIMIT_WINDOW {
            guard.pop_front();
        } else {
            break;
        }
    }
    if guard.len() >= RATE_LIMIT_MAX_REQUESTS {
        eprintln!(
            "[CircuitBreaker] 10s 窗口外部 API 调用超过 {RATE_LIMIT_MAX_REQUESTS} 次，已拦截: {tag}"
        );
        return Err("请求过于频繁，已触发安全熔断保护，请稍后再试".to_string());
    }
    guard.push_back(now);
    Ok(())
}
