//! "Private" clipboard for the desktop app.
//!
//! - `set`: copies text (and HTML) keeping it out of the Windows clipboard history (Win+V),
//!   the cloud clipboard and clipboard monitors. On Linux/macOS it uses the equivalent flags.
//! - `clear_if`: clears the clipboard only if it still holds what SecretClip copied,
//!   so it doesn't erase a copy made in another app in the meantime.
//!
//! The `Clipboard` object stays alive for the whole session: on Linux (X11/Wayland) the content
//! belongs to the process that copied it and would vanish if the object were dropped.

use crate::i18n::tr;
use crate::trf;
use arboard::Clipboard;
use std::sync::Mutex;

static CLIP: Mutex<Option<Clipboard>> = Mutex::new(None);

fn with_clip<T>(f: impl FnOnce(&mut Clipboard) -> Result<T, arboard::Error>) -> Result<T, String> {
    let mut guard = CLIP.lock().map_err(|_| tr("Appunti non disponibili", "Clipboard not available").to_string())?;
    if guard.is_none() {
        *guard = Some(Clipboard::new().map_err(|e| trf!("Appunti non disponibili: {}", "Clipboard not available: {}", e))?);
    }
    f(guard.as_mut().expect("initialised above")).map_err(|e| trf!("Appunti: {}", "Clipboard: {}", e))
}

pub fn set(text: &str, html: Option<&str>) -> Result<(), String> {
    with_clip(|c| {
        #[allow(unused_mut)]
        let mut s = c.set();
        #[cfg(windows)]
        {
            use arboard::SetExtWindows;
            s = s.exclude_from_history().exclude_from_cloud().exclude_from_monitoring();
        }
        #[cfg(all(unix, not(target_os = "macos"), not(target_os = "android")))]
        {
            use arboard::SetExtLinux;
            s = s.exclude_from_history();
        }
        #[cfg(target_os = "macos")]
        {
            use arboard::SetExtApple;
            s = s.exclude_from_history();
        }
        match html {
            Some(h) if !h.is_empty() => s.html(h, Some(text)),
            _ => s.text(text),
        }
    })
}

/// Clears the clipboard if it still contains `expected`. Returns true if it cleared it.
pub fn clear_if(expected: &str) -> Result<bool, String> {
    with_clip(|c| {
        let current = c.get_text().unwrap_or_default();
        if normalize(&current) == normalize(expected) {
            c.clear()?;
            Ok(true)
        } else {
            Ok(false)
        }
    })
}

/// Lenient comparison: line breaks may become \r\n going through the Windows clipboard.
fn normalize(s: &str) -> String {
    s.replace("\r\n", "\n").trim_end().to_string()
}

#[cfg(test)]
mod tests {
    use super::normalize;

    #[test]
    fn normalizes_line_endings() {
        assert_eq!(normalize("a\r\nb\r\n"), normalize("a\nb"));
        assert_ne!(normalize("a"), normalize("b"));
    }
}
