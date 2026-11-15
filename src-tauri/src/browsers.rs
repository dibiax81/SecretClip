//! Detection of the installed browsers and opening a link with a specific browser.
//!
//! - Windows: the `Clients\StartMenuInternet` registry keys (HKCU and HKLM), i.e. the same
//!   browsers Windows offers in "Default apps".
//! - macOS: the known apps in /Applications.
//! - Linux: the known executables found in PATH.
//!
//! For safety `open` starts only an executable that appears in the detected list, and only with an
//! http/https URL: the webview can't use this command to launch arbitrary programs.

use serde::Serialize;
use std::path::Path;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Browser {
    pub name: String,
    pub path: String,
}

/// `"C:\Program Files\X\chrome.exe" --single-argument %1`  →  `C:\Program Files\X\chrome.exe`
#[cfg_attr(not(windows), allow(dead_code))]
pub fn exe_from_command(cmd: &str) -> String {
    let cmd = cmd.trim();
    if let Some(rest) = cmd.strip_prefix('"') {
        return rest.split('"').next().unwrap_or("").to_string();
    }
    let lower = cmd.to_ascii_lowercase(); // same byte length: the indexes stay valid
    if let Some(i) = lower.find(".exe") {
        return cmd[..i + 4].to_string();
    }
    cmd.split_whitespace().next().unwrap_or("").to_string()
}

#[allow(dead_code)] // not used on every platform
fn push_unique(out: &mut Vec<Browser>, name: String, path: String) {
    if path.is_empty() || !Path::new(&path).exists() {
        return;
    }
    if out.iter().any(|b| b.path.eq_ignore_ascii_case(&path)) {
        return;
    }
    out.push(Browser { name, path });
}

fn sorted(mut v: Vec<Browser>) -> Vec<Browser> {
    v.sort_by_key(|b| b.name.to_lowercase());
    v
}

#[cfg(windows)]
pub fn detect() -> Vec<Browser> {
    use winreg::{RegKey, HKCU, HKLM};
    let roots: [(&RegKey, &str); 3] = [
        (HKCU, r"SOFTWARE\Clients\StartMenuInternet"),
        (HKLM, r"SOFTWARE\Clients\StartMenuInternet"),
        (HKLM, r"SOFTWARE\WOW6432Node\Clients\StartMenuInternet"),
    ];
    let mut out = Vec::new();
    for (hive, sub) in roots {
        let Ok(root) = hive.open_subkey(sub) else { continue };
        for key in root.enum_keys().flatten() {
            let Ok(k) = root.open_subkey(&key) else { continue };
            let name = k
                .get_value::<String, _>("")
                .ok()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| key.clone());
            let Ok(cmd) = k
                .open_subkey(r"shell\open\command")
                .and_then(|c| c.get_value::<String, _>(""))
            else {
                continue;
            };
            push_unique(&mut out, name, exe_from_command(&cmd));
        }
    }
    sorted(out)
}

#[cfg(target_os = "macos")]
pub fn detect() -> Vec<Browser> {
    let mut out = Vec::new();
    for app in [
        "Safari", "Google Chrome", "Firefox", "Microsoft Edge", "Brave Browser",
        "Arc", "Opera", "Vivaldi", "Chromium",
    ] {
        push_unique(&mut out, app.to_string(), format!("/Applications/{app}.app"));
    }
    sorted(out)
}

#[cfg(all(unix, not(target_os = "macos")))]
pub fn detect() -> Vec<Browser> {
    const CANDIDATES: &[(&str, &str)] = &[
        ("Google Chrome", "google-chrome"),
        ("Google Chrome", "google-chrome-stable"),
        ("Chromium", "chromium"),
        ("Chromium", "chromium-browser"),
        ("Firefox", "firefox"),
        ("Microsoft Edge", "microsoft-edge"),
        ("Brave", "brave-browser"),
        ("Opera", "opera"),
        ("Vivaldi", "vivaldi"),
    ];
    let dirs: Vec<std::path::PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    let mut out: Vec<Browser> = Vec::new();
    for (name, bin) in CANDIDATES {
        if out.iter().any(|b| b.name == *name) {
            continue;
        }
        if let Some(p) = dirs.iter().map(|d| d.join(bin)).find(|p| p.is_file()) {
            out.push(Browser { name: name.to_string(), path: p.to_string_lossy().into_owned() });
        }
    }
    sorted(out)
}

fn valid_url(url: &str) -> bool {
    (url.starts_with("http://") || url.starts_with("https://"))
        && url.len() < 8192
        && !url.chars().any(|c| c.is_whitespace() || c.is_control() || c == '"')
}

/// Opens `url` with the browser `path` (which must be one of the detected ones).
pub fn open(path: &str, url: &str) -> Result<(), String> {
    if !valid_url(url) {
        return Err(crate::i18n::tr("Indirizzo non valido", "Invalid address").into());
    }
    if !detect().iter().any(|b| b.path == path) {
        return Err(crate::i18n::tr("Browser non riconosciuto", "Unknown browser").into());
    }
    #[cfg(target_os = "macos")]
    let child = std::process::Command::new("open").arg("-a").arg(path).arg(url).spawn();
    #[cfg(not(target_os = "macos"))]
    let child = std::process::Command::new(path).arg(url).spawn();
    child
        .map(|_| ())
        .map_err(|e| crate::trf!("Impossibile avviare il browser: {}", "Unable to start the browser: {}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_registry_commands() {
        assert_eq!(
            exe_from_command(r#""C:\Program Files\Google\Chrome\Application\chrome.exe" --single-argument %1"#),
            r"C:\Program Files\Google\Chrome\Application\chrome.exe"
        );
        assert_eq!(
            exe_from_command(r#""C:\Program Files\Mozilla Firefox\firefox.exe""#),
            r"C:\Program Files\Mozilla Firefox\firefox.exe"
        );
        assert_eq!(
            exe_from_command(r"C:\Browsers\Opera\launcher.EXE --flag"),
            r"C:\Browsers\Opera\launcher.EXE"
        );
        assert_eq!(exe_from_command("  "), "");
    }

    #[test]
    fn rejects_bad_urls_and_unknown_programs() {
        assert!(open("/bin/sh", "https://example.com").is_err()); // not a detected browser
        assert!(open("/bin/sh", "file:///etc/passwd").is_err());
        assert!(!valid_url("javascript:alert(1)"));
        assert!(!valid_url("https://a.com/\" --malicious"));
        assert!(!valid_url("https://a.com/x y"));
        assert!(valid_url("https://example.com/path?q=1&r=(2)"));
    }

    #[test]
    fn detects_something_sane() {
        // the list must contain only existing paths, without duplicates
        let list = detect();
        for b in &list {
            assert!(Path::new(&b.path).exists(), "{b:?}");
        }
        let mut paths: Vec<_> = list.iter().map(|b| b.path.to_lowercase()).collect();
        paths.dedup();
        assert_eq!(paths.len(), list.len());
        eprintln!("browsers found: {list:?}");
    }
}
