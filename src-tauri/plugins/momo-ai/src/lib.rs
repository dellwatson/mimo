// momo-ai: Firebase AI Logic hybrid inference for the momo iOS and Android apps.
//
//   iOS      ios/Sources/MomoAiPlugin.swift        Apple Foundation Models on the device, Gemini in the cloud.
//   Android  android/src/main/java/MomoAiPlugin.kt Gemini Nano on the device, Gemini in the cloud.
//
// The web app calls it from src/lib/ai/native.ts.

use tauri::{
  plugin::{Builder, TauriPlugin},
  Manager, Runtime,
};

pub use models::*;

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

mod commands;
mod error;
mod models;

pub use error::{Error, Result};

#[cfg(desktop)]
use desktop::MomoAi;
#[cfg(mobile)]
use mobile::MomoAi;

/// Extensions to [`tauri::App`], [`tauri::AppHandle`] and [`tauri::Window`] to access the momo-ai APIs.
pub trait MomoAiExt<R: Runtime> {
  fn momo_ai(&self) -> &MomoAi<R>;
}

impl<R: Runtime, T: Manager<R>> crate::MomoAiExt<R> for T {
  fn momo_ai(&self) -> &MomoAi<R> {
    self.state::<MomoAi<R>>().inner()
  }
}

/// Initializes the plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
  Builder::new("momo-ai")
    .invoke_handler(tauri::generate_handler![
      commands::status,
      commands::prepare,
      commands::generate,
      commands::google_sign_in
    ])
    .setup(|app, api| {
      #[cfg(mobile)]
      let momo_ai = mobile::init(app, api)?;
      #[cfg(desktop)]
      let momo_ai = desktop::init(app, api)?;
      app.manage(momo_ai);
      Ok(())
    })
    .build()
}
