//! Automatic updates (tauri-plugin-updater).
//!
//! Active only when the build carries an update public key: the CI passes it with
//! `tauri build --config` when the TAURI_SIGNING_PRIVATE_KEY / UPDATER_PUBKEY secrets exist
//! (see .github/workflows and README). Without it the commands answer "NOT_CONFIGURED"
//! and the interface hides the update button. Every update is verified with that key
//! before being installed.

use tauri::{AppHandle, Runtime};
use tauri_plugin_updater::UpdaterExt;

fn enabled<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u.get("pubkey"))
        .and_then(|p| p.as_str())
        .is_some_and(|k| !k.trim().is_empty())
}

pub fn init<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    if enabled(app) {
        app.plugin(tauri_plugin_updater::Builder::new().build())?;
    }
    Ok(())
}

pub async fn check<R: Runtime>(app: &AppHandle<R>) -> Result<Option<String>, String> {
    if !enabled(app) {
        return Err("NOT_CONFIGURED".into());
    }
    let up = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    Ok(up.map(|u| u.version))
}

pub async fn install<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    if !enabled(app) {
        return Err("NOT_CONFIGURED".into());
    }
    let up = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    if let Some(u) = up {
        u.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
        app.restart();
    }
    Ok(())
}
