use serde::{Deserialize, Serialize};

// The shapes match shared/ai.ts (AiStatus, AiRequest, AiResult).

/// Is Firebase configured, and is the on-device model ready?
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
  /// "ios", "android" or "desktop".
  pub platform: String,
  pub configured: bool,
  /// "available", "downloadable", "downloading" or "unavailable".
  pub device: String,
  pub reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepareResponse {
  pub device: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Image {
  pub mime_type: String,
  /// Base64, with no data: prefix.
  pub data: String,
}

/// One single-turn request.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateRequest {
  pub system: Option<String>,
  pub prompt: String,
  /// "prefer_on_device", "only_on_device", "prefer_in_cloud" or "only_in_cloud".
  pub mode: String,
  pub cloud_model: String,
  pub max_output_tokens: Option<u32>,
  /// At most one image. iOS sends an image request to the cloud model only.
  pub image: Option<Image>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateResponse {
  pub text: String,
  /// "on_device" or "in_cloud".
  pub source: String,
  pub model: Option<String>,
}

/// The Google ID token from the native sign-in. The web app gives it to Firebase Authentication.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleSignInResponse {
  pub id_token: String,
}
