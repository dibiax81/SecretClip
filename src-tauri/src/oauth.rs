//! OAuth 2.0 for installed apps (RFC 8252), shared by Google Drive and Microsoft OneDrive.
//!
//!   1. PKCE: random code_verifier + code_challenge = BASE64URL(SHA256(verifier))
//!   2. temporary server on 127.0.0.1:<random port> as redirect_uri
//!   3. consent page opened in the system browser (not in the webview)
//!   4. code exchanged for access token + refresh token
//!   5. refresh token stored in the system keychain (Windows: Credential Manager,
//!      macOS: Keychain), never in the app database
//!
//! Microsoft rotates the refresh token at every renewal: the new one replaces the old one.

use crate::i18n::{self, tr};
use crate::trf;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::{distributions::Alphanumeric, Rng};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, ErrorKind, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

const KEYRING_SERVICE: &str = "SecretClip";
const LOGIN_TIMEOUT: Duration = Duration::from_secs(300);

/// One OAuth provider configuration.
pub struct Provider {
    /// "Google" / "Microsoft", used in messages.
    pub name: &'static str,
    /// "Google Drive" / "OneDrive", shown on the browser page after sign-in.
    pub service: &'static str,
    /// Keychain account = "<key_prefix>:<client_id>".
    pub key_prefix: &'static str,
    pub auth_url: String,
    pub token_url: String,
    pub revoke_url: Option<&'static str>,
    pub scope: String,
    pub client_id: String,
    /// Google "Desktop app" clients need it (not confidential); Microsoft public clients have none.
    pub client_secret: Option<String>,
    /// Extra parameters of the consent URL (offline access, account picker…).
    pub extra_auth: Vec<(&'static str, &'static str)>,
    /// Send the scope again with the token requests (Microsoft v2 endpoint).
    pub scope_in_token: bool,
}

#[derive(Serialize)]
pub struct Token {
    pub access_token: String,
    pub expires_in: u64,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: Option<u64>,
    refresh_token: Option<String>,
}

fn random_string(len: usize) -> String {
    rand::thread_rng().sample_iter(&Alphanumeric).take(len).map(char::from).collect()
}

fn keyring_entry(p: &Provider) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, &format!("{}:{}", p.key_prefix, p.client_id))
        .map_err(|e| trf!("Portachiavi di sistema non disponibile: {}", "System keychain not available: {}", e))
}

fn save_refresh(p: &Provider, rt: &str) -> Result<(), String> {
    keyring_entry(p)?
        .set_password(rt)
        .map_err(|e| trf!("Impossibile salvare il token nel portachiavi: {}", "Unable to save the token in the keychain: {}", e))
}

fn post_token(p: &Provider, params: &[(&str, &str)]) -> Result<TokenResponse, String> {
    let mut form: Vec<(&str, &str)> = params.to_vec();
    form.push(("client_id", &p.client_id));
    if let Some(s) = &p.client_secret {
        form.push(("client_secret", s));
    }
    if p.scope_in_token {
        form.push(("scope", &p.scope));
    }
    match ureq::post(&p.token_url).timeout(Duration::from_secs(30)).send_form(&form) {
        Ok(resp) => resp
            .into_json::<TokenResponse>()
            .map_err(|e| trf!("Risposta di {} non valida: {}", "Invalid response from {}: {}", p.name, e)),
        Err(ureq::Error::Status(code, resp)) => {
            let body = resp.into_string().unwrap_or_default();
            if body.contains("invalid_grant") || body.contains("interaction_required") {
                Err("REAUTH".into()) // refresh token revoked or expired: sign in again
            } else {
                Err(trf!("{} ha risposto {}: {}", "{} replied {}: {}", p.name, code, body))
            }
        }
        Err(e) => Err(trf!("Errore di rete: {}", "Network error: {}", e)),
    }
}

/// Extracts the query parameters from the HTTP request line ("GET /?code=..&state=.. HTTP/1.1").
pub(crate) fn parse_callback(request_line: &str) -> Option<Vec<(String, String)>> {
    let path = request_line.split_whitespace().nth(1)?;
    let url = url::Url::parse(&format!("http://127.0.0.1{path}")).ok()?;
    if url.path() != "/" {
        return None;
    }
    Some(url.query_pairs().into_owned().collect())
}

fn respond(mut stream: TcpStream, status: &str, title: &str, message: &str) {
    let lang = if i18n::is_en() { "en" } else { "it" };
    let body = format!(
        "<!DOCTYPE html><html lang=\"{lang}\"><head><meta charset=\"utf-8\"><title>SecretClip</title></head>\
         <body style=\"font-family:system-ui,sans-serif;display:grid;place-items:center;height:90vh;background:#f6f7f9;color:#1c2430\">\
         <div style=\"text-align:center\"><div style=\"font-size:42px\">🔐</div><h2>{title}</h2><p>{message}</p></div></body></html>"
    );
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.flush();
}

/// Waits for the provider's redirect on the local server and returns the authorization code.
fn wait_for_code(p: &Provider, listener: &TcpListener, expected_state: &str) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + LOGIN_TIMEOUT;
    let close_msg = tr("Puoi chiudere questa scheda e tornare a SecretClip.", "You can close this tab and go back to SecretClip.");
    loop {
        if Instant::now() > deadline {
            return Err(trf!("Tempo scaduto: accesso {} non completato", "Timed out: {} sign-in not completed", p.name));
        }
        let stream = match listener.accept() {
            Ok((s, _)) => s,
            Err(e) if e.kind() == ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(150));
                continue;
            }
            Err(e) => return Err(e.to_string()),
        };
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let mut line = String::new();
        if BufReader::new(&stream).read_line(&mut line).is_err() {
            continue;
        }
        let Some(params) = parse_callback(&line) else {
            respond(stream, "404 Not Found", tr("Non trovato", "Not found"), "");
            continue; // e.g. /favicon.ico
        };
        let get = |k: &str| params.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone());
        if get("state").as_deref() != Some(expected_state) {
            respond(stream, "400 Bad Request", tr("Richiesta non valida", "Invalid request"), tr("Torna a SecretClip e riprova.", "Go back to SecretClip and try again."));
            continue;
        }
        if let Some(err) = get("error") {
            respond(stream, "200 OK", tr("Accesso annullato", "Sign-in cancelled"), close_msg);
            let desc = get("error_description").unwrap_or_default();
            return Err(if err == "access_denied" {
                trf!("Accesso {} annullato", "{} sign-in cancelled", p.name)
            } else {
                trf!("Errore {}: {} {}", "{} error: {} {}", p.name, err, desc)
            });
        }
        if let Some(code) = get("code") {
            respond(stream, "200 OK", &trf!("{} collegato", "{} connected", p.service), close_msg);
            return Ok(code);
        }
        respond(stream, "400 Bad Request", tr("Richiesta non valida", "Invalid request"), "");
    }
}

/// Interactive sign-in in the system browser.
pub fn login(app: &tauri::AppHandle, p: &Provider) -> Result<Token, String> {
    if p.client_id.trim().is_empty() {
        return Err(trf!("Inserisci il Client ID di {} nelle impostazioni", "Enter the {} Client ID in the settings", p.name));
    }
    let verifier = random_string(64);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state = random_string(24);

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| trf!("Impossibile aprire la porta locale: {}", "Unable to open the local port: {}", e))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect_uri = format!("http://127.0.0.1:{port}");

    let mut auth = url::Url::parse(&p.auth_url).map_err(|e| e.to_string())?;
    {
        let mut q = auth.query_pairs_mut();
        q.append_pair("client_id", &p.client_id)
            .append_pair("redirect_uri", &redirect_uri)
            .append_pair("response_type", "code")
            .append_pair("scope", &p.scope)
            .append_pair("code_challenge", &challenge)
            .append_pair("code_challenge_method", "S256")
            .append_pair("state", &state);
        for (k, v) in &p.extra_auth {
            q.append_pair(k, v);
        }
    }

    app.opener()
        .open_url(auth.as_str(), None::<&str>)
        .map_err(|e| trf!("Impossibile aprire il browser: {}", "Unable to open the browser: {}", e))?;

    let code = wait_for_code(p, &listener, &state)?;
    let tok = post_token(p, &[
        ("code", &code),
        ("code_verifier", &verifier),
        ("grant_type", "authorization_code"),
        ("redirect_uri", &redirect_uri),
    ])?;
    if let Some(rt) = &tok.refresh_token {
        save_refresh(p, rt)?;
    }

    // bring the SecretClip window back to the foreground
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
    Ok(Token { access_token: tok.access_token, expires_in: tok.expires_in.unwrap_or(3600) })
}

/// Silent renewal with the saved refresh token. Errors: "NO_REFRESH", "REAUTH".
pub fn refresh(p: &Provider) -> Result<Token, String> {
    let entry = keyring_entry(p)?;
    let refresh_token = match entry.get_password() {
        Ok(t) => t,
        Err(keyring::Error::NoEntry) => return Err("NO_REFRESH".into()),
        Err(e) => return Err(trf!("Portachiavi: {}", "Keychain: {}", e)),
    };
    match post_token(p, &[("refresh_token", &refresh_token), ("grant_type", "refresh_token")]) {
        Ok(tok) => {
            if let Some(rt) = tok.refresh_token.as_deref().filter(|rt| *rt != refresh_token) {
                save_refresh(p, rt)?; // rotated (Microsoft)
            }
            Ok(Token { access_token: tok.access_token, expires_in: tok.expires_in.unwrap_or(3600) })
        }
        Err(e) if e == "REAUTH" => {
            let _ = entry.delete_credential();
            Err(e)
        }
        Err(e) => Err(e),
    }
}

/// Disconnect: revokes the token where the provider allows it and removes it from the keychain.
pub fn logout(p: &Provider) -> Result<(), String> {
    let entry = keyring_entry(p)?;
    if let (Some(url), Ok(rt)) = (p.revoke_url, entry.get_password()) {
        let _ = ureq::post(url).timeout(Duration::from_secs(15)).send_form(&[("token", rt.as_str())]);
    }
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/* ---------- the two providers ---------- */

pub fn google(client_id: &str, client_secret: &str) -> Provider {
    Provider {
        name: "Google",
        service: "Google Drive",
        key_prefix: "google-refresh", // same keychain entry as earlier versions: no new sign-in needed
        auth_url: "https://accounts.google.com/o/oauth2/v2/auth".into(),
        token_url: "https://oauth2.googleapis.com/token".into(),
        revoke_url: Some("https://oauth2.googleapis.com/revoke"),
        scope: "https://www.googleapis.com/auth/drive.appdata".into(),
        client_id: client_id.trim().into(),
        client_secret: Some(client_secret.trim().into()),
        extra_auth: vec![("access_type", "offline"), ("prompt", "consent")],
        scope_in_token: false,
    }
}

/// Microsoft tenant: "common" (personal + work/school), "consumers" (personal only),
/// "organizations" (work/school only) or a directory id / domain of one Microsoft 365 organisation.
pub fn valid_tenant(t: &str) -> bool {
    !t.is_empty() && t.len() <= 64 && t.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.')
}

/// OneDrive permission: only the app folder (default), or the whole OneDrive for organisations
/// whose policy does not allow the app-folder permission.
pub fn valid_ms_scope(s: &str) -> bool {
    matches!(s, "Files.ReadWrite.AppFolder" | "Files.ReadWrite")
}

pub fn microsoft(client_id: &str, tenant: &str, scope: &str) -> Result<Provider, String> {
    let tenant = if tenant.trim().is_empty() { "common" } else { tenant.trim() };
    let scope = if scope.trim().is_empty() { "Files.ReadWrite.AppFolder" } else { scope.trim() };
    if !valid_tenant(tenant) {
        return Err(trf!("Tenant Microsoft non valido: {}", "Invalid Microsoft tenant: {}", tenant));
    }
    if !valid_ms_scope(scope) {
        return Err(trf!("Permesso OneDrive non valido: {}", "Invalid OneDrive permission: {}", scope));
    }
    Ok(Provider {
        name: "Microsoft",
        service: "OneDrive",
        key_prefix: "microsoft-refresh",
        auth_url: format!("https://login.microsoftonline.com/{tenant}/oauth2/v2.0/authorize"),
        token_url: format!("https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token"),
        revoke_url: None, // Microsoft has no revoke endpoint for refresh tokens: removed from the keychain
        scope: format!("{scope} offline_access"),
        client_id: client_id.trim().into(),
        client_secret: None,
        extra_auth: vec![("prompt", "select_account")],
        scope_in_token: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_callback() {
        let p = parse_callback("GET /?code=4%2Fabc&state=xyz HTTP/1.1").unwrap();
        assert!(p.contains(&("code".into(), "4/abc".into())));
        assert!(parse_callback("GET /favicon.ico HTTP/1.1").is_none());
    }

    #[test]
    fn microsoft_config() {
        let p = microsoft("11111111-2222-3333-4444-555555555555", "", "").unwrap();
        assert_eq!(p.auth_url, "https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
        assert_eq!(p.scope, "Files.ReadWrite.AppFolder offline_access");
        assert!(p.client_secret.is_none());
        assert!(microsoft("x", "contoso.onmicrosoft.com", "Files.ReadWrite").is_ok());
        assert!(microsoft("x", "evil/../x", "").is_err());
        assert!(microsoft("x", "common", "Files.ReadWrite.All").is_err());
    }

    #[test]
    fn pkce_challenge_rfc7636_vector() {
        // Test vector from RFC 7636, appendix B
        let v = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert_eq!(URL_SAFE_NO_PAD.encode(Sha256::digest(v.as_bytes())), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn loopback_flow_extracts_code() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let client = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(200));
            // a spurious request (favicon) and one with a wrong state must be ignored
            for path in ["/favicon.ico", "/?code=bad&state=wrong", "/?code=good-code&state=s3cret"] {
                let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
                write!(s, "GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
                let mut resp = String::new();
                let _ = std::io::Read::read_to_string(&mut s, &mut resp);
            }
        });
        assert_eq!(wait_for_code(&google("id", ""), &listener, "s3cret").unwrap(), "good-code");
        client.join().unwrap();
    }
}
