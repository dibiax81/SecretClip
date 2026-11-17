fn main() {
    // Google OAuth client embedded at build time (see google_builtin_client in lib.rs).
    println!("cargo:rerun-if-env-changed=SECRETCLIP_GOOGLE_CLIENT_ID");
    println!("cargo:rerun-if-env-changed=SECRETCLIP_GOOGLE_CLIENT_SECRET");
    tauri_build::build()
}
