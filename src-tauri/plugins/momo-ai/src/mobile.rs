use serde::{de::DeserializeOwned, Serialize};
use tauri::{
  ipc::Channel,
  plugin::{PluginApi, PluginHandle},
  AppHandle, Runtime,
};

use crate::models::*;

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_momo_ai);

// Registers the Swift class (ios/Sources/MomoAiPlugin.swift) or the Kotlin class
// (android/src/main/java/MomoAiPlugin.kt).
pub fn init<R: Runtime, C: DeserializeOwned>(
  _app: &AppHandle<R>,
  api: PluginApi<R, C>,
) -> crate::Result<MomoAi<R>> {
  #[cfg(target_os = "android")]
  let handle = api.register_android_plugin("cam.mimo.plugin.ai", "MomoAiPlugin")?;
  #[cfg(target_os = "ios")]
  let handle = api.register_ios_plugin(init_plugin_momo_ai)?;
  Ok(MomoAi(handle))
}

/// What the Swift and Kotlin `generate` commands receive: the request fields, and the channel.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GeneratePayload {
  #[serde(flatten)]
  request: GenerateRequest,
  on_text: Channel,
}

/// Access to the momo-ai APIs.
pub struct MomoAi<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> MomoAi<R> {
  pub async fn status(&self) -> crate::Result<Status> {
    self
      .0
      .run_mobile_plugin_async("status", ())
      .await
      .map_err(Into::into)
  }

  pub async fn prepare(&self) -> crate::Result<PrepareResponse> {
    self
      .0
      .run_mobile_plugin_async("prepare", ())
      .await
      .map_err(Into::into)
  }

  pub async fn google_sign_in(&self) -> crate::Result<GoogleSignInResponse> {
    self
      .0
      .run_mobile_plugin_async("googleSignIn", ())
      .await
      .map_err(Into::into)
  }

  pub async fn generate(
    &self,
    request: GenerateRequest,
    on_text: Channel,
  ) -> crate::Result<GenerateResponse> {
    self
      .0
      .run_mobile_plugin_async("generate", GeneratePayload { request, on_text })
      .await
      .map_err(Into::into)
  }
}
