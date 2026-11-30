use serde::de::DeserializeOwned;
use tauri::{ipc::Channel, plugin::PluginApi, AppHandle, Runtime};

use crate::models::*;

pub fn init<R: Runtime, C: DeserializeOwned>(
  app: &AppHandle<R>,
  _api: PluginApi<R, C>,
) -> crate::Result<MomoAi<R>> {
  Ok(MomoAi(app.clone()))
}

/// The desktop window has no on-device model path through this plugin.
/// It is for layout work only, so every model call answers `unsupported`.
pub struct MomoAi<R: Runtime>(#[allow(dead_code)] AppHandle<R>);

impl<R: Runtime> MomoAi<R> {
  pub async fn status(&self) -> crate::Result<Status> {
    Ok(Status {
      platform: "desktop".into(),
      configured: false,
      device: "unavailable".into(),
      reason: Some("The momo-ai plugin runs in the iOS and Android apps only.".into()),
    })
  }

  pub async fn prepare(&self) -> crate::Result<PrepareResponse> {
    Err(crate::Error::Unsupported)
  }

  pub async fn google_sign_in(&self) -> crate::Result<GoogleSignInResponse> {
    Err(crate::Error::Unsupported)
  }

  pub async fn generate(
    &self,
    _request: GenerateRequest,
    _on_text: Channel,
  ) -> crate::Result<GenerateResponse> {
    Err(crate::Error::Unsupported)
  }
}
