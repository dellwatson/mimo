const COMMANDS: &[&str] = &["status", "prepare", "generate"];

fn main() {
  tauri_plugin::Builder::new(COMMANDS)
    .android_path("android")
    .ios_path("ios")
    .build();
}
