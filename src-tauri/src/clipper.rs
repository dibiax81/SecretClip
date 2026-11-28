//! Web clipper receiver: a tiny HTTP server on 127.0.0.1 (never reachable from other computers) that
//! accepts pages, selections and screenshots sent by the SecretClip browser extension (folder clipper/).
//!
//! Every request must carry the pairing token shown in the app's settings (constant-time compare).
//! Clips wait in memory until the interface takes them (after unlocking), then become encrypted notes;
//! nothing is written to disk in plain text.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::Emitter;

pub const PORTS: [u16; 3] = [47615, 47616, 47617];
const MAX_BODY: usize = 25 * 1024 * 1024;
const MAX_QUEUE: usize = 50;

static TOKEN: Mutex<String> = Mutex::new(String::new());
static QUEUE: Mutex<Vec<serde_json::Value>> = Mutex::new(Vec::new());
static RUNNING: AtomicBool = AtomicBool::new(false);
static PORT: Mutex<u16> = Mutex::new(0);

fn same(a: &str, b: &str) -> bool {
    if a.len() != b.len() || a.is_empty() {
        return false;
    }
    a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Turns the receiver on (with this token) or off (empty token). Returns the port in use.
pub fn configure<R: tauri::Runtime>(app: &tauri::AppHandle<R>, token: &str) -> Result<u16, String> {
    let token = token.trim();
    if !token.is_empty() && (token.len() < 24 || !token.chars().all(|c| c.is_ascii_alphanumeric())) {
        return Err("invalid token".into());
    }
    *TOKEN.lock().map_err(|e| e.to_string())? = token.to_string();
    if token.is_empty() {
        return Ok(0);
    }
    if RUNNING.load(Ordering::SeqCst) {
        return Ok(*PORT.lock().map_err(|e| e.to_string())?);
    }
    let listener = PORTS
        .iter()
        .find_map(|p| TcpListener::bind(("127.0.0.1", *p)).ok())
        .ok_or_else(|| "no free port for the web clipper".to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    *PORT.lock().map_err(|e| e.to_string())? = port;
    RUNNING.store(true, Ordering::SeqCst);
    let app = app.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let app = app.clone();
            std::thread::spawn(move || {
                let _ = handle(&app, stream);
            });
        }
    });
    Ok(port)
}

/// Clips received so far (the queue is emptied).
pub fn take() -> Vec<serde_json::Value> {
    QUEUE.lock().map(|mut q| std::mem::take(&mut *q)).unwrap_or_default()
}

fn reply(mut s: &TcpStream, status: &str, body: &str) {
    let _ = write!(
        s,
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = s.flush();
}

/// Parsed request: method, path, headers (lower-case names), body.
type Request = (String, String, Vec<(String, String)>, Vec<u8>);
pub fn parse<R: Read>(r: R) -> Result<Request, String> {
    let mut rd = BufReader::new(r);
    let mut line = String::new();
    rd.read_line(&mut line).map_err(|e| e.to_string())?;
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("").to_string();
    let mut headers = Vec::new();
    loop {
        let mut h = String::new();
        if rd.read_line(&mut h).map_err(|e| e.to_string())? == 0 {
            break;
        }
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            headers.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
        }
        if headers.len() > 64 {
            return Err("too many headers".into());
        }
    }
    let len: usize = headers.iter().find(|(k, _)| k == "content-length").and_then(|(_, v)| v.parse().ok()).unwrap_or(0);
    if len > MAX_BODY {
        return Err("too large".into());
    }
    let mut body = vec![0; len];
    rd.read_exact(&mut body).map_err(|e| e.to_string())?;
    Ok((method, path, headers, body))
}

fn handle<R: tauri::Runtime>(app: &tauri::AppHandle<R>, stream: TcpStream) -> Result<(), String> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(20)));
    let (method, path, headers, body) = match parse(&stream) {
        Ok(r) => r,
        Err(e) => {
            reply(&stream, "400 Bad Request", "{\"ok\":false}");
            return Err(e);
        }
    };
    let header = |k: &str| headers.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str()).unwrap_or("");
    // only the extension (or tools on this computer) — never a web page: browsers send an Origin of the page
    let origin = header("origin");
    if !origin.is_empty() && !(origin.starts_with("chrome-extension://") || origin.starts_with("moz-extension://") || origin.starts_with("safari-web-extension://")) {
        reply(&stream, "403 Forbidden", "{\"ok\":false,\"error\":\"origin\"}");
        return Ok(());
    }
    let token = TOKEN.lock().map(|t| t.clone()).unwrap_or_default();
    if !same(header("x-secretclip-token"), &token) {
        reply(&stream, "401 Unauthorized", "{\"ok\":false,\"error\":\"token\"}");
        return Ok(());
    }
    match (method.as_str(), path.as_str()) {
        ("GET", "/ping") => reply(&stream, "200 OK", "{\"ok\":true,\"app\":\"SecretClip\"}"),
        ("POST", "/clip") => {
            let v: serde_json::Value = serde_json::from_slice(&body).map_err(|e| e.to_string())?;
            let ok = v.is_object();
            if ok {
                let mut q = QUEUE.lock().map_err(|e| e.to_string())?;
                if q.len() >= MAX_QUEUE {
                    reply(&stream, "429 Too Many Requests", "{\"ok\":false,\"error\":\"queue\"}");
                    return Ok(());
                }
                q.push(v);
            }
            reply(&stream, if ok { "200 OK" } else { "400 Bad Request" }, if ok { "{\"ok\":true}" } else { "{\"ok\":false}" });
            let _ = app.emit("clip-received", ());
        }
        _ => reply(&stream, "404 Not Found", "{\"ok\":false}"),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_request() {
        let raw = b"POST /clip HTTP/1.1\r\nHost: 127.0.0.1\r\nX-SecretClip-Token: abc\r\nContent-Length: 11\r\n\r\n{\"a\":\"bcd\"}";
        let (m, p, h, b) = parse(&raw[..]).unwrap();
        assert_eq!((m.as_str(), p.as_str()), ("POST", "/clip"));
        assert!(h.iter().any(|(k, v)| k == "x-secretclip-token" && v == "abc"));
        assert_eq!(b, b"{\"a\":\"bcd\"}");
    }

    #[test]
    fn compares_tokens() {
        assert!(same("abcdef", "abcdef"));
        assert!(!same("abcdef", "abcdeg"));
        assert!(!same("", ""));
        assert!(!same("abc", "abcd"));
    }
}
