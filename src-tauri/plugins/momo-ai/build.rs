const COMMANDS: &[&str] = &["status", "prepare", "generate", "google_sign_in"];

fn main() {
  tauri_plugin::Builder::new(COMMANDS)
    .android_path("android")
    .ios_path("ios")
    .build();
}
