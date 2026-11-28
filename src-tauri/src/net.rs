//! HTTP requests for the sync targets the interface can't reach directly (WebDAV / Nextcloud, S3):
//! the page's security policy blocks unknown hosts and those servers usually don't send CORS headers.
//! Only the encrypted records travel here; the interface signs S3 requests itself.

use base64::Engine;
use serde::Serialize;
use std::io::Read;
use std::time::Duration;

const MAX_BODY: u64 = 64 * 1024 * 1024;
const METHODS: [&str; 7] = ["GET", "PUT", "DELETE", "HEAD", "POST", "PROPFIND", "MKCOL"];

#[derive(Serialize)]
pub struct HttpResponse {
    pub status: u16,
    pub body: String, // base64
    pub headers: Vec<(String, String)>,
}

pub fn valid_url(url: &str) -> bool {
    match url::Url::parse(url) {
        Ok(u) => (u.scheme() == "https" || u.scheme() == "http") && u.host_str().is_some() && u.username().is_empty(),
        Err(_) => false,
    }
}

pub fn request(method: &str, url: &str, headers: &[(String, String)], body: Option<&str>) -> Result<HttpResponse, String> {
    let m = method.to_ascii_uppercase();
    if !METHODS.contains(&m.as_str()) {
        return Err(format!("method not allowed: {m}"));
    }
    if !valid_url(url) {
        return Err("invalid address".into());
    }
    let mut req = ureq::request(&m, url).timeout(Duration::from_secs(120));
    for (k, v) in headers {
        if k.eq_ignore_ascii_case("host") || k.eq_ignore_ascii_case("content-length") {
            continue; // set by the library
        }
        req = req.set(k, v);
    }
    let data = match body {
        Some(b) => base64::engine::general_purpose::STANDARD.decode(b).map_err(|e| e.to_string())?,
        None => Vec::new(),
    };
    let res = if body.is_some() { req.send_bytes(&data) } else { req.call() };
    let resp = match res {
        Ok(r) => r,
        Err(ureq::Error::Status(_, r)) => r, // 4xx / 5xx: the caller decides
        Err(e) => return Err(e.to_string()),
    };
    let status = resp.status();
    let headers = resp
        .headers_names()
        .into_iter()
        .filter_map(|n| resp.header(&n).map(|v| (n.clone(), v.to_string())))
        .collect();
    let mut buf = Vec::new();
    resp.into_reader().take(MAX_BODY).read_to_end(&mut buf).map_err(|e| e.to_string())?;
    Ok(HttpResponse { status, body: base64::engine::general_purpose::STANDARD.encode(buf), headers })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_urls_and_methods() {
        assert!(valid_url("https://cloud.example.com/remote.php/dav/files/me/"));
        assert!(valid_url("http://192.168.1.5:8080/dav/"));
        assert!(!valid_url("file:///etc/passwd"));
        assert!(!valid_url("https://user:pass@example.com/"));
        assert!(!valid_url("not a url"));
        assert!(request("TRACE", "https://example.com/", &[], None).is_err());
    }
}
