fn main() {
    // Google OAuth client embedded at build time (see google_builtin_client in lib.rs).
    // Values pasted from the Google console can contain line breaks or spaces (the Client ID is shown
    // on two lines): remove every whitespace character, then check the format so a bad paste fails the
    // build instead of producing an app that Google rejects with "invalid_client".
    println!("cargo:rerun-if-env-changed=SECRETCLIP_GOOGLE_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=SECRETCLIP_GOOGLE_CLIENT_SECRET");
    let clean = |name: &str| -> String {
        std::env::var(name).unwrap_or_default().chars().filter(|c| !c.is_whitespace()).collect()
    };
    let id = clean("SECRETCLIP_GOOGLE_CLIENT_ID");
    let secret = clean("SECRETCLIP_GOOGLE_CLIENT_SECRET");
    if !id.is_empty() {
        let ok = id.ends_with(".apps.googleusercontent.com")
            && id.split('-').next().map_or(false, |n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
            && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.');
        if !ok {
            panic!(
                "SECRETCLIP_GOOGLE_CLIENT_ID is not a valid Google Client ID ({} characters). Expected \
                 <digits>-<letters>.apps.googleusercontent.com: check the GOOGLE_CLIENT_ID secret.",
                id.len()
            );
        }
        if !secret.starts_with("GOCSPX-") {
            panic!("SECRETCLIP_GOOGLE_CLIENT_SECRET must start with GOCSPX-: check the GOOGLE_CLIENT_SECRET secret.");
        }
        let project = &id[..id.find('-').map_or(0, |i| i + 1)];
        println!("cargo:warning=Embedding Google client {project}… ({} chars)", id.len());
    }
    println!("cargo:rustc-env=SC_GOOGLE_CLIENT_ID={id}");
    println!("cargo:rustc-env=SC_GOOGLE_CLIENT_SECRET={secret}");
    tauri_build::build()
}
