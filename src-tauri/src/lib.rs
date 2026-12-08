//! SecretClip desktop (Tauri 2).
//!
//! The interface is the same PWA as the `web/` folder. This holds only what a webview
//! can't do by itself: Google Drive / Microsoft OneDrive sign-in for desktop apps (oauth.rs).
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
//! global shortcut for the quick note (default Ctrl+Alt+N), reminder notifications,
//! icon in the system tray / menu bar (`tray.rs`), automatic updates (only in builds
//! signed with an update key) and native messages in the interface language (`i18n.rs`).

mod browsers;
mod clipboard;
mod clipper;
mod i18n;
mod folder;
mod net;
mod oauth;
mod screen;
#[cfg(desktop)]
mod tray;
#[cfg(desktop)]
mod updates;


use serde::Serialize;
use tauri::{Emitter, Manager};

/* ---------- cloud sign-in (Google Drive, Microsoft OneDrive): see oauth.rs ---------- */

/// Google OAuth client ("Desktop app") embedded at build time from the environment variables
/// SECRETCLIP_GOOGLE_CLIENT_ID / SECRETCLIP_GOOGLE_CLIENT_SECRET (GitHub Secrets in CI), cleaned by build.rs.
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
    let id = env!("SC_GOOGLE_CLIENT_ID"); // cleaned and checked by build.rs
    if id.is_empty() {
        return None; // build without embedded client: the Client ID is entered in the settings
    }
    Some(BuiltinClient { client_id: id, client_secret: env!("SC_GOOGLE_CLIENT_SECRET") })
}

/// Interactive sign-in: opens Google consent in the system browser.
#[tauri::command]
async fn google_login(app: tauri::AppHandle, client_id: String, client_secret: String) -> Result<oauth::Token, String> {
    tauri::async_runtime::spawn_blocking(move || oauth::login(&app, &oauth::google(&client_id, &client_secret)))
        .await
        .map_err(|e| e.to_string())?
}

/// Silent renewal with the saved refresh token. Errors: "NO_REFRESH", "REAUTH".
#[tauri::command]
async fn google_refresh(client_id: String, client_secret: String) -> Result<oauth::Token, String> {
    tauri::async_runtime::spawn_blocking(move || oauth::refresh(&oauth::google(&client_id, &client_secret)))
        .await
        .map_err(|e| e.to_string())?
}

/// Disconnect: revokes the token at Google and removes it from the keychain.
#[tauri::command]
async fn google_logout(client_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || oauth::logout(&oauth::google(&client_id, "")))
        .await
        .map_err(|e| e.to_string())?
}

/// Microsoft "public client" (no secret) embedded at build time: SECRETCLIP_MS_CLIENT_ID,
/// SECRETCLIP_MS_TENANT (default "common" = personal + Microsoft 365 accounts) and
/// SECRETCLIP_MS_SCOPE (default "Files.ReadWrite.AppFolder"), cleaned and checked by build.rs.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MsClient {
    client_id: &'static str,
    tenant: &'static str,
    scope: &'static str,
}

#[tauri::command]
fn ms_builtin_client() -> Option<MsClient> {
    let id = env!("SC_MS_CLIENT_ID");
    if id.is_empty() {
        return None;
    }
    Some(MsClient { client_id: id, tenant: env!("SC_MS_TENANT"), scope: env!("SC_MS_SCOPE") })
}

/// Interactive Microsoft sign-in (personal account or Microsoft 365, depending on the tenant).
#[tauri::command]
async fn ms_login(app: tauri::AppHandle, client_id: String, tenant: String, scope: String) -> Result<oauth::Token, String> {
    tauri::async_runtime::spawn_blocking(move || oauth::login(&app, &oauth::microsoft(&client_id, &tenant, &scope)?))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn ms_refresh(client_id: String, tenant: String, scope: String) -> Result<oauth::Token, String> {
    tauri::async_runtime::spawn_blocking(move || oauth::refresh(&oauth::microsoft(&client_id, &tenant, &scope)?))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn ms_logout(client_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || oauth::logout(&oauth::microsoft(&client_id, "common", "")?))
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
pub(crate) fn focus_main<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Global shortcuts: [0] quick note, [1] screen clip. Both are re-registered when one changes.
#[cfg(desktop)]
static SHORTCUTS: std::sync::Mutex<[String; 2]> = std::sync::Mutex::new([String::new(), String::new()]);

#[cfg(desktop)]
fn apply_shortcuts(app: &tauri::AppHandle, which: usize, accel: &str) -> Result<(), String> {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let gs = app.global_shortcut();
    let mut cur = SHORTCUTS.lock().map_err(|e| e.to_string())?;
    cur[which] = accel.trim().to_string();
    gs.unregister_all().map_err(|e| e.to_string())?;
    let mut err = None;
    for a in cur.iter().filter(|a| !a.is_empty()) {
        if let Err(e) = gs.register(a.as_str()) {
            if a.as_str() == cur[which].as_str() {
                err = Some(trf!("Scorciatoia \"{}\" non valida o già usata da un'altra app ({})", "Shortcut \"{}\" is invalid or already used by another app ({})", a, e));
            }
        }
    }
    err.map_or(Ok(()), Err)
}

/// Sets (or turns off, with an empty string) the global quick-note shortcut.
/// Format: "Ctrl+Alt+N", "CommandOrControl+Shift+Space"…
#[cfg(desktop)]
#[tauri::command]
fn set_quick_shortcut(app: tauri::AppHandle, accel: String) -> Result<(), String> {
    apply_shortcuts(&app, 0, &accel)
}

/// Sets (or turns off) the global screen-clip shortcut.
#[cfg(desktop)]
#[tauri::command]
fn set_clip_shortcut(app: tauri::AppHandle, accel: String) -> Result<(), String> {
    apply_shortcuts(&app, 1, &accel)
}

#[cfg(not(desktop))]
#[tauri::command]
fn set_quick_shortcut(_accel: String) -> Result<(), String> {
    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
fn set_clip_shortcut(_accel: String) -> Result<(), String> {
    Ok(())
}

/// Screen clip: PNG (base64) of the monitor under the mouse; Err("UNSUPPORTED") where the interface must use
/// the system screen picker instead (Linux).
#[tauri::command]
async fn capture_screen(app: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || screen::capture(&app))
        .await
        .map_err(|e| e.to_string())?
}

/// HTTP request for WebDAV / S3 sync (see net.rs). Body and response body in base64.
#[tauri::command]
async fn http_request(method: String, url: String, headers: Vec<(String, String)>, body: Option<String>) -> Result<net::HttpResponse, String> {
    tauri::async_runtime::spawn_blocking(move || net::request(&method, &url, &headers, body.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

/// "Local folder" sync target (see folder.rs).
#[tauri::command]
async fn folder_op(op: String, dir: String, name: Option<String>, text: Option<String>) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let name = name.unwrap_or_default();
        match op.as_str() {
            "ensure" => folder::ensure(&dir).map(|_| serde_json::Value::Null),
            "exists" => Ok(serde_json::Value::Bool(folder::exists(&dir))),
            "list" => folder::list(&dir).map(|v| serde_json::json!(v)),
            "read" => folder::read(&dir, &name).map(serde_json::Value::String),
            "write" => folder::write(&dir, &name, &text.unwrap_or_default()).map(|_| serde_json::Value::Null),
            "remove" => folder::remove(&dir, &name).map(|_| serde_json::Value::Null),
            // vault files (.secretclip): `dir` is the full path of the file
            "vault-read" => folder::read_vault(&dir).map(|t| t.map(serde_json::Value::String).unwrap_or(serde_json::Value::Null)),
            "vault-write" => folder::write_vault(&dir, &text.unwrap_or_default()).map(|_| serde_json::Value::Null),
            _ => Err("unknown operation".into()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Web clipper receiver on 127.0.0.1 (see clipper.rs): on with a pairing token, off with "". Returns the port.
#[tauri::command]
fn clipper_config(app: tauri::AppHandle, token: String) -> Result<u16, String> {
    clipper::configure(&app, &token)
}

/// Clips received from the browser extension since the last call.
#[tauri::command]
fn clipper_take() -> Vec<serde_json::Value> {
    clipper::take()
}

/// Language of native messages ("it" or "en"), set by the interface at startup.
#[tauri::command]
fn set_lang(app: tauri::AppHandle, lang: String) {
    i18n::set(&lang);
    #[cfg(desktop)]
    tray::refresh(&app);
    #[cfg(not(desktop))]
    let _ = app;
}

/// "Keep in the tray when closing" (setting of the interface).
#[tauri::command]
fn set_close_to_tray(on: bool) {
    #[cfg(desktop)]
    tray::set_close_to_tray(on);
    #[cfg(not(desktop))]
    let _ = on;
}

/// Checks for a new version. Ok(None) = up to date; Err("NOT_CONFIGURED") = build without updates.
#[tauri::command]
async fn update_check(app: tauri::AppHandle) -> Result<Option<String>, String> {
    #[cfg(desktop)]
    return updates::check(&app).await;
    #[cfg(not(desktop))]
    {
        let _ = app;
        Err("NOT_CONFIGURED".into())
    }
}

/// Downloads and installs the new version, then restarts the app.
#[tauri::command]
async fn update_install(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(desktop)]
    return updates::install(&app).await;
    #[cfg(not(desktop))]
    {
        let _ = app;
        Err("NOT_CONFIGURED".into())
    }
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
                .with_handler(|app, shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        // which of the two shortcuts was pressed (compared in their parsed form)
                        let clip = SHORTCUTS
                            .lock()
                            .ok()
                            .and_then(|s| s[1].parse::<tauri_plugin_global_shortcut::Shortcut>().ok())
                            .is_some_and(|c| c.id() == shortcut.id());
                        focus_main(app);
                        let _ = app.emit(if clip { "screen-clip" } else { "quick-note" }, ());
                    }
                })
                .build(),
        );
    }

    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            #[cfg(desktop)]
            {
                tray::create(app.handle())?;
                updates::init(app.handle())?;
            }
            let _ = app;
            Ok(())
        })
        .on_window_event(|window, event| {
            // "keep in the tray": closing the window only hides it (reminders keep working)
            #[cfg(desktop)]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && tray::close_to_tray() {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
            #[cfg(not(desktop))]
            let _ = (window, event);
        })
        .invoke_handler(tauri::generate_handler![
            google_builtin_client,
            google_login,
            google_refresh,
            google_logout,
            ms_builtin_client,
            ms_login,
            ms_refresh,
            ms_logout,
            list_browsers,
            open_in_browser,
            clipboard_set,
            clipboard_clear_if,
            set_quick_shortcut,
            set_clip_shortcut,
            capture_screen,
            http_request,
            folder_op,
            clipper_config,
            clipper_take,
            set_lang,
            set_close_to_tray,
            update_check,
            update_install
        ])
        .run(tauri::generate_context!())
        .expect("error while starting SecretClip");
}
