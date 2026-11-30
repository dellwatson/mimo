use tauri::{command, ipc::Channel, AppHandle, Runtime};

use crate::models::*;
use crate::MomoAiExt;
use crate::Result;

// The web app calls these from src/lib/ai/native.ts.
// Each command is one call to the Swift or Kotlin plugin. Nothing runs between calls.

#[command]
pub(crate) async fn status<R: Runtime>(app: AppHandle<R>) -> Result<Status> {
  app.momo_ai().status().await
}

#[command]
pub(crate) async fn prepare<R: Runtime>(app: AppHandle<R>) -> Result<PrepareResponse> {
  app.momo_ai().prepare().await
}

/// Google sign-in with the system sheet (iOS) or Credential Manager (Android).
/// A web view cannot show Google's sign-in page, so the apps do it natively.
#[command]
pub(crate) async fn google_sign_in<R: Runtime>(app: AppHandle<R>) -> Result<GoogleSignInResponse> {
  app.momo_ai().google_sign_in().await
}

/// `on_text` gets `{ "text": "<the answer so far>" }` while the model writes.
#[command]
pub(crate) async fn generate<R: Runtime>(
  app: AppHandle<R>,
  request: GenerateRequest,
  on_text: Channel,
) -> Result<GenerateResponse> {
  app.momo_ai().generate(request, on_text).await
}
