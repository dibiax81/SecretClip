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

    // Microsoft OneDrive ("public client": no secret). Client ID = Application (client) ID, a GUID.
    println!("cargo:rerun-if-env-changed=SECRETCLIP_MS_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=SECRETCLIP_MS_TENANT");
    println!("cargo:rerun-if-env-changed=SECRETCLIP_MS_SCOPE");
    let ms_id = clean("SECRETCLIP_MS_CLIENT_ID").to_ascii_lowercase();
    let mut ms_tenant = clean("SECRETCLIP_MS_TENANT");
    let mut ms_scope = clean("SECRETCLIP_MS_SCOPE");
    if ms_tenant.is_empty() { ms_tenant = "common".into(); }
    if ms_scope.is_empty() { ms_scope = "Files.ReadWrite.AppFolder".into(); }
    if !ms_id.is_empty() {
        let parts: Vec<&str> = ms_id.split('-').collect();
        let guid = parts.len() == 5
            && parts.iter().zip([8, 4, 4, 4, 12]).all(|(p, n)| p.len() == n && p.bytes().all(|b| b.is_ascii_hexdigit()));
        if !guid {
            panic!("SECRETCLIP_MS_CLIENT_ID is not a valid Application (client) ID ({} characters). Expected a GUID like 11111111-2222-3333-4444-555555555555: check the MS_CLIENT_ID secret.", ms_id.len());
        }
        if !ms_tenant.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.') || ms_tenant.len() > 64 {
            panic!("SECRETCLIP_MS_TENANT must be common, consumers, organizations, a tenant id or a domain.");
        }
        if ms_scope != "Files.ReadWrite.AppFolder" && ms_scope != "Files.ReadWrite" {
            panic!("SECRETCLIP_MS_SCOPE must be Files.ReadWrite.AppFolder or Files.ReadWrite.");
        }
        println!("cargo:warning=Embedding Microsoft client {}… (tenant {ms_tenant}, {ms_scope})", &ms_id[..8]);
    }
    println!("cargo:rustc-env=SC_MS_CLIENT_ID={ms_id}");
    println!("cargo:rustc-env=SC_MS_TENANT={ms_tenant}");
    println!("cargo:rustc-env=SC_MS_SCOPE={ms_scope}");
    tauri_build::build()
}
