//! Screen clip: captures the monitor under the mouse while SecretClip's window is hidden, and returns
//! it as a PNG (base64) to the interface, which shows it full screen to select the part to keep.
//! The capture never leaves the device; it becomes an encrypted image only if you insert it in a note.
//! On Linux the interface uses the system screen picker (getDisplayMedia) instead.

/// RGBA pixels → PNG bytes.
#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
pub fn encode_png(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    if rgba.len() != (width as usize) * (height as usize) * 4 {
        return Err("bad image size".into());
    }
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, width, height);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::Fast);
        let mut w = enc.write_header().map_err(|e| e.to_string())?;
        w.write_image_data(rgba).map_err(|e| e.to_string())?;
    }
    Ok(out)
}

#[cfg(any(windows, target_os = "macos"))]
pub fn capture(app: &tauri::AppHandle) -> Result<String, String> {
    use base64::Engine;
    use tauri::Manager;
    let win = app.get_webview_window("main");
    let pos = app.cursor_position().ok();
    if let Some(w) = &win {
        let _ = w.hide();
    }
    std::thread::sleep(std::time::Duration::from_millis(300)); // let the window disappear from the screen
    let result = (|| {
        let monitor = pos
            .and_then(|p| xcap::Monitor::from_point(p.x as i32, p.y as i32).ok())
            .or_else(|| {
                xcap::Monitor::all()
                    .ok()?
                    .into_iter()
                    .find(|m| m.is_primary().unwrap_or(false))
            })
            .ok_or_else(|| "no monitor".to_string())?;
        let img = monitor.capture_image().map_err(|e| e.to_string())?;
        encode_png(img.width(), img.height(), img.as_raw())
    })();
    if let Some(w) = &win {
        let _ = w.show();
        let _ = w.set_focus();
    }
    result.map(|png| base64::engine::general_purpose::STANDARD.encode(png))
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn capture(_app: &tauri::AppHandle) -> Result<String, String> {
    Err("UNSUPPORTED".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_png() {
        let px = vec![255u8; 4 * 3 * 2];
        let png = encode_png(3, 2, &px).unwrap();
        assert_eq!(&png[1..4], b"PNG");
        assert!(encode_png(3, 3, &px).is_err());
    }
}
