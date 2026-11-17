//! SecretClip desktop (Tauri 2).
//!
//! The interface is the same PWA as the `web/` folder. This holds only what a webview
//! can't do by itself: Google sign-in for desktop apps.
//!
//! "Installed app" OAuth flow (RFC 8252):
//!   1. PKCE: random code_verifier + code_challenge = BASE64URL(SHA256(verifier))
//!   2. temporary server on 127.0.0.1:<random port> as redirect_uri
//!   3. Google consent page opened in the system browser (not in the webview)
//!   4. code exchanged for access token + refresh token
//!   5. refresh token stored in the system keychain
//!      (Windows: Credential Manager), never in the app database
//!
//! This way the token renews itself and Google consent is given only once.
//!
//! Also: clipboard kept out of the history with automatic clearing (`clipboard.rs`),
//! global shortcut for the quick note (default Ctrl+Alt+N), reminder notifications
//! and native messages in the interface language (`i18n.rs`).

mod browsers;
mod clipboard;
mod i18n;

use i18n::tr;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::{distributions::Alphanumeric, Rng};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, ErrorKind, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};
use tauri_plugin_opener::OpenerExt;

const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";
const SCOPE: &str = "https://www.googleapis.com/auth/drive.appdata";
const KEYRING_SERVICE: &str = "SecretClip";
const LOGIN_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Serialize)]
struct Token {
    access_token: String,
    expires_in: u64,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: Option<u64>,
    refresh_token: Option<String>,
}

fn random_string(len: usize) -> String {
    rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(len)
        .map(char::from)
        .collect()
}

fn keyring_entry(client_id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, &format!("google-refresh:{client_id}"))
        .map_err(|e| trf!("Portachiavi di sistema non disponibile: {}", "System keychain not available: {}", e))
}

fn post_token(params: &[(&str, &str)]) -> Result<TokenResponse, String> {
    match ureq::post(TOKEN_URL)
        .timeout(Duration::from_secs(30))
        .send_form(params)
    {
        Ok(resp) => resp
            .into_json::<TokenResponse>()
            .map_err(|e| trf!("Risposta di Google non valida: {}", "Invalid response from Google: {}", e)),
        Err(ureq::Error::Status(code, resp)) => {
            let body = resp.into_string().unwrap_or_default();
            if body.contains("invalid_grant") {
                Err("REAUTH".into()) // refresh token revoked or expired
            } else {
                Err(trf!("Google ha risposto {}: {}", "Google replied {}: {}", code, body))
            }
        }
        Err(e) => Err(trf!("Errore di rete: {}", "Network error: {}", e)),
    }
}

/// Extracts the query parameters from the HTTP request line ("GET /?code=..&state=.. HTTP/1.1").
fn parse_callback(request_line: &str) -> Option<Vec<(String, String)>> {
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

/// Waits for Google's redirect on the local server and returns the authorization code.
fn wait_for_code(listener: &TcpListener, expected_state: &str) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + LOGIN_TIMEOUT;
    loop {
        if Instant::now() > deadline {
            return Err(tr("Tempo scaduto: accesso Google non completato", "Timed out: Google sign-in not completed").into());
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
            respond(stream, "200 OK", tr("Accesso annullato", "Sign-in cancelled"), tr("Puoi chiudere questa scheda e tornare a SecretClip.", "You can close this tab and go back to SecretClip."));
            return Err(if err == "access_denied" {
                tr("Accesso Google annullato", "Google sign-in cancelled").into()
            } else {
                trf!("Errore Google: {}", "Google error: {}", err)
            });
        }
        if let Some(code) = get("code") {
            respond(
                stream,
                "200 OK",
                tr("Google Drive collegato", "Google Drive connected"),
                tr("Puoi chiudere questa scheda e tornare a SecretClip.", "You can close this tab and go back to SecretClip."),
            );
            return Ok(code);
        }
        respond(stream, "400 Bad Request", tr("Richiesta non valida", "Invalid request"), "");
    }
}

fn login_blocking(app: &tauri::AppHandle, client_id: &str, client_secret: &str) -> Result<Token, String> {
    if client_id.trim().is_empty() {
        return Err(tr("Inserisci il Google Client ID nelle impostazioni", "Enter the Google Client ID in the settings").into());
    }
    let verifier = random_string(64);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state = random_string(24);

    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| trf!("Impossibile aprire la porta locale: {}", "Unable to open the local port: {}", e))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect_uri = format!("http://127.0.0.1:{port}");

    let mut auth = url::Url::parse(AUTH_URL).expect("URL valido");
    auth.query_pairs_mut()
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", SCOPE)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent")
        .append_pair("state", &state);

    app.opener()
        .open_url(auth.as_str(), None::<&str>)
        .map_err(|e| trf!("Impossibile aprire il browser: {}", "Unable to open the browser: {}", e))?;

    let code = wait_for_code(&listener, &state)?;

    let tok = post_token(&[
        ("client_id", client_id),
        ("client_secret", client_secret),
        ("code", &code),
        ("code_verifier", &verifier),
        ("grant_type", "authorization_code"),
        ("redirect_uri", &redirect_uri),
    ])?;

    if let Some(rt) = &tok.refresh_token {
        keyring_entry(client_id)?
            .set_password(rt)
            .map_err(|e| trf!("Impossibile salvare il token nel portachiavi: {}", "Unable to save the token in the keychain: {}", e))?;
    }

    // bring the SecretClip window back to the foreground
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }

    Ok(Token {
        access_token: tok.access_token,
        expires_in: tok.expires_in.unwrap_or(3600),
    })
}

fn refresh_blocking(client_id: &str, client_secret: &str) -> Result<Token, String> {
    let entry = keyring_entry(client_id)?;
    let refresh_token = match entry.get_password() {
        Ok(t) => t,
        Err(keyring::Error::NoEntry) => return Err("NO_REFRESH".into()),
        Err(e) => return Err(trf!("Portachiavi: {}", "Keychain: {}", e)),
    };
    match post_token(&[
        ("client_id", client_id),
        ("client_secret", client_secret),
        ("refresh_token", &refresh_token),
        ("grant_type", "refresh_token"),
    ]) {
        Ok(tok) => Ok(Token {
            access_token: tok.access_token,
            expires_in: tok.expires_in.unwrap_or(3600),
        }),
        Err(e) if e == "REAUTH" => {
            let _ = entry.delete_credential();
            Err(e)
        }
        Err(e) => Err(e),
    }
}

/// Google OAuth client ("Desktop app") embedded at build time from the environment variables
/// SECRETCLIP_GOOGLE_CLIENT_ID / SECRETCLIP_GOOGLE_CLIENT_SECRET (GitHub Secrets in CI).
/// With it the user just signs in with Google: no Client ID to type in.
/// For installed apps Google does not treat the client secret as confidential: PKCE protects the flow.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BuiltinClient {
    client_id: &'static str,
    client_secret: &'static str,
}

#[tauri::command]
fn google_builtin_client() -> Option<BuiltinClient> {
    let id = option_env!("SECRETCLIP_GOOGLE_CLIENT_ID").unwrap_or("").trim();
    if id.is_empty() {
        return None; // build without embedded client: the Client ID is entered in the settings
    }
    Some(BuiltinClient {
        client_id: id,
        client_secret: option_env!("SECRETCLIP_GOOGLE_CLIENT_SECRET").unwrap_or("").trim(),
    })
}

/// Interactive sign-in: opens Google consent in the system browser.
#[tauri::command]
async fn google_login(app: tauri::AppHandle, client_id: String, client_secret: String) -> Result<Token, String> {
    tauri::async_runtime::spawn_blocking(move || login_blocking(&app, &client_id, &client_secret))
        .await
        .map_err(|e| e.to_string())?
}

/// Silent renewal with the saved refresh token. Errors: "NO_REFRESH", "REAUTH".
#[tauri::command]
async fn google_refresh(client_id: String, client_secret: String) -> Result<Token, String> {
    tauri::async_runtime::spawn_blocking(move || refresh_blocking(&client_id, &client_secret))
        .await
        .map_err(|e| e.to_string())?
}

/// Disconnect: revokes the token at Google and removes it from the keychain.
#[tauri::command]
async fn google_logout(client_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let entry = keyring_entry(&client_id)?;
        if let Ok(rt) = entry.get_password() {
            let _ = ureq::post(REVOKE_URL)
                .timeout(Duration::from_secs(15))
                .send_form(&[("token", rt.as_str())]);
        }
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Browsers installed on the computer (name + executable path).
#[tauri::command]
async fn list_browsers() -> Vec<browsers::Browser> {
    tauri::async_runtime::spawn_blocking(browsers::detect)
        .await
        .unwrap_or_default()
}

/// Opens an http/https link with one of the detected browsers.
#[tauri::command]
async fn open_in_browser(path: String, url: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || browsers::open(&path, &url))
        .await
        .map_err(|e| e.to_string())?
}

/// Copies to the clipboard keeping the content out of the history (Win+V) and the cloud clipboard.
#[tauri::command]
async fn clipboard_set(text: String, html: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || clipboard::set(&text, html.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

/// Clears the clipboard only if it still holds the text copied by SecretClip.
#[tauri::command]
async fn clipboard_clear_if(expected: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || clipboard::clear_if(&expected))
        .await
        .map_err(|e| e.to_string())?
}

/// Brings the main window to the foreground.
fn focus_main<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Sets (or turns off, with an empty string) the global quick-note shortcut.
/// Format: "Ctrl+Alt+N", "CommandOrControl+Shift+Space"…
#[cfg(desktop)]
#[tauri::command]
fn set_quick_shortcut(app: tauri::AppHandle, accel: String) -> Result<(), String> {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let gs = app.global_shortcut();
    gs.unregister_all().map_err(|e| e.to_string())?;
    let accel = accel.trim();
    if accel.is_empty() {
        return Ok(());
    }
    gs.register(accel)
        .map_err(|e| trf!("Scorciatoia \"{}\" non valida o già usata da un'altra app ({})", "Shortcut \"{}\" is invalid or already used by another app ({})", accel, e))
}

#[cfg(not(desktop))]
#[tauri::command]
fn set_quick_shortcut(_accel: String) -> Result<(), String> {
    Ok(())
}

/// Language of native messages ("it" or "en"), set by the interface at startup.
#[tauri::command]
fn set_lang(lang: String) {
    i18n::set(&lang);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // Single instance: a second launch brings the existing window to the foreground
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus_main(app);
        }));
        // Quick note: the shortcut brings SecretClip to the foreground and opens a new note.
        // The interface registers it (set_quick_shortcut) with the value from the settings.
        builder = builder.plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        focus_main(app);
                        let _ = app.emit("quick-note", ());
                    }
                })
                .build(),
        );
    }

    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![
            google_builtin_client,
            google_login,
            google_refresh,
            google_logout,
            list_browsers,
            open_in_browser,
            clipboard_set,
            clipboard_clear_if,
            set_quick_shortcut,
            set_lang
        ])
        .run(tauri::generate_context!())
        .expect("error while starting SecretClip");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_callback() {
        let p = parse_callback("GET /?code=4%2Fabc&state=xyz HTTP/1.1").unwrap();
        assert!(p.contains(&("code".into(), "4/abc".into())));
        assert!(p.contains(&("state".into(), "xyz".into())));
        assert!(parse_callback("GET /favicon.ico HTTP/1.1").is_none());
    }

    #[test]
    fn pkce_challenge_rfc7636_vector() {
        // Test vector from RFC 7636, appendix B
        let v = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert_eq!(
            URL_SAFE_NO_PAD.encode(Sha256::digest(v.as_bytes())),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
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
        assert_eq!(wait_for_code(&listener, "s3cret").unwrap(), "good-code");
        client.join().unwrap();
    }
}
