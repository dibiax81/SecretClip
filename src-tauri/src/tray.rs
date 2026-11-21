//! Icon in the system tray (Windows) / menu bar (macOS) / notification area (Linux).
//! Left click: show SecretClip. Menu: open, new note, lock, quit.
//! With "keep in the tray when closing" the window only hides when closed, so reminders keep arriving.

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Runtime};

use crate::i18n::tr;

const TRAY_ID: &str = "main";
static CLOSE_TO_TRAY: AtomicBool = AtomicBool::new(false);

pub fn set_close_to_tray(on: bool) {
    CLOSE_TO_TRAY.store(on, Ordering::Relaxed);
}

pub fn close_to_tray() -> bool {
    CLOSE_TO_TRAY.load(Ordering::Relaxed)
}

fn menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let open = MenuItem::with_id(app, "open", tr("Apri SecretClip", "Open SecretClip"), true, None::<&str>)?;
    let new = MenuItem::with_id(app, "new", tr("Nuova nota", "New note"), true, None::<&str>)?;
    let lock = MenuItem::with_id(app, "lock", tr("Blocca l'archivio", "Lock the vault"), true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", tr("Esci da SecretClip", "Quit SecretClip"), true, None::<&str>)?;
    Menu::with_items(app, &[&open, &new, &lock, &sep, &quit])
}

pub fn create<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let mut b = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("SecretClip")
        .menu(&menu(app)?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => crate::focus_main(app),
            "new" => {
                crate::focus_main(app);
                let _ = app.emit("quick-note", ());
            }
            "lock" => {
                let _ = app.emit("tray-lock", ());
            }
            "quit" => {
                set_close_to_tray(false);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                crate::focus_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        b = b.icon(icon.clone());
    }
    b.build(app)?;
    Ok(())
}

/// Menu texts in the current language (called when the interface sets it).
pub fn refresh<R: Runtime>(app: &AppHandle<R>) {
    if let (Some(tray), Ok(m)) = (app.tray_by_id(TRAY_ID), menu(app)) {
        let _ = tray.set_menu(Some(m));
    }
}
