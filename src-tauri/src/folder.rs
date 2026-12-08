//! "Local folder" sync target: the encrypted records are plain files in a folder of your choice
//! (synced by Syncthing, Dropbox, iCloud Drive, a NAS share…). Only file names matching the
//! SecretClip pattern are touched; everything else in the folder is ignored.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

/// File names SecretClip writes: vault…json, item-…json (with the sync metadata in the name), member…json.
pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && name.ends_with(".json")
        && name.chars().all(|c| c.is_ascii_alphanumeric() || "._-@=".contains(c))
        && !name.starts_with('.')
        && !name.contains("..")
}

fn dir_of(dir: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(dir);
    if !p.is_absolute() {
        return Err("the folder must be an absolute path".into());
    }
    Ok(p)
}
fn file_in(dir: &str, name: &str) -> Result<PathBuf, String> {
    if !valid_name(name) {
        return Err(format!("invalid file name: {name}"));
    }
    Ok(dir_of(dir)?.join(name))
}

pub fn ensure(dir: &str) -> Result<(), String> {
    fs::create_dir_all(dir_of(dir)?).map_err(|e| e.to_string())
}

pub fn list(dir: &str) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    for e in fs::read_dir(dir_of(dir)?).map_err(|e| e.to_string())? {
        let e = e.map_err(|e| e.to_string())?;
        if !e.file_type().map(|t| t.is_file()).unwrap_or(false) {
            continue;
        }
        if let Some(n) = e.file_name().to_str() {
            if valid_name(n) {
                out.push(n.to_string());
            }
        }
    }
    Ok(out)
}

pub fn read(dir: &str, name: &str) -> Result<String, String> {
    fs::read_to_string(file_in(dir, name)?).map_err(|e| e.to_string())
}

/// Written to a temporary file and renamed: a sync tool never sees a half-written record.
pub fn write(dir: &str, name: &str, text: &str) -> Result<(), String> {
    let target = file_in(dir, name)?;
    let tmp: PathBuf = dir_of(dir)?.join(format!(".{}.tmp", name));
    {
        let mut f = fs::File::create(&tmp).map_err(|e| e.to_string())?;
        f.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
    }
    fs::rename(&tmp, &target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

pub fn remove(dir: &str, name: &str) -> Result<(), String> {
    let p = file_in(dir, name)?;
    match fs::remove_file(&p) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

pub fn exists(dir: &str) -> bool {
    Path::new(dir).is_dir()
}

/// Vault files: one ".secretclip" file chosen by the user with the open/save dialog (see vaults.js).
/// Only absolute paths with that extension are accepted, so the command can't touch any other file.
pub fn vault_path(path: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    if !p.is_absolute() {
        return Err("the vault file must be an absolute path".into());
    }
    let ok = p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("secretclip")).unwrap_or(false);
    if !ok || p.file_name().is_none() {
        return Err("only .secretclip files can be opened or saved".into());
    }
    Ok(p)
}

/// Contents of a vault file, or None if it does not exist (yet).
pub fn read_vault(path: &str) -> Result<Option<String>, String> {
    match fs::read_to_string(vault_path(path)?) {
        Ok(t) => Ok(Some(t)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Written to a temporary file next to it and renamed: never a half-written vault file.
pub fn write_vault(path: &str, text: &str) -> Result<(), String> {
    let target = vault_path(path)?;
    let dir = target.parent().ok_or("no parent folder")?;
    let name = target.file_name().and_then(|n| n.to_str()).ok_or("invalid file name")?;
    let tmp = dir.join(format!(".{}.tmp", name));
    {
        let mut f = fs::File::create(&tmp).map_err(|e| e.to_string())?;
        f.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
    }
    fs::rename(&tmp, &target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_checked() {
        assert!(valid_name("vault@updatedAt=1700000000000@vaultId=abc.json"));
        assert!(valid_name("item-0123abcd@updatedAt=1.json"));
        assert!(!valid_name("../evil.json"));
        assert!(!valid_name("a/b.json"));
        assert!(!valid_name("notes.txt"));
        assert!(!valid_name(".hidden.json"));
    }

    #[test]
    fn round_trip() {
        let d = std::env::temp_dir().join(format!("sc-folder-test-{}", std::process::id()));
        let dir = d.to_str().unwrap();
        ensure(dir).unwrap();
        write(dir, "item-x@updatedAt=5.json", "{\"a\":1}").unwrap();
        assert_eq!(list(dir).unwrap(), vec!["item-x@updatedAt=5.json".to_string()]);
        assert_eq!(read(dir, "item-x@updatedAt=5.json").unwrap(), "{\"a\":1}");
        remove(dir, "item-x@updatedAt=5.json").unwrap();
        remove(dir, "item-x@updatedAt=5.json").unwrap();
        assert!(list(dir).unwrap().is_empty());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn vault_file() {
        assert!(vault_path("relative.secretclip").is_err());
        let d = std::env::temp_dir().join(format!("sc-vault-test-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        let bad = d.join("notes.txt");
        assert!(vault_path(bad.to_str().unwrap()).is_err());
        let f = d.join("My vault.SecretClip");
        let p = f.to_str().unwrap();
        assert_eq!(read_vault(p).unwrap(), None);
        write_vault(p, "{\"app\":\"secretclip\"}").unwrap();
        write_vault(p, "{\"app\":\"secretclip\",\"v\":2}").unwrap();
        assert_eq!(read_vault(p).unwrap().unwrap(), "{\"app\":\"secretclip\",\"v\":2}");
        let _ = fs::remove_dir_all(&d);
    }
}
