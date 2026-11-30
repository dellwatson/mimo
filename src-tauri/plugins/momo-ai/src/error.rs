use serde::{ser::Serializer, Serialize};

pub type Result<T> = std::result::Result<T, Error>;

// The web app reads the code at the start of the text, see aiErrorOf in shared/ai.ts.
// The Swift and Kotlin sides reject with the same "code: message" text.
#[derive(Debug, thiserror::Error)]
pub enum Error {
  #[error("unsupported: the momo-ai plugin runs in the iOS and Android apps only")]
  Unsupported,
  #[error("failed: {0}")]
  Io(#[from] std::io::Error),
  #[cfg(mobile)]
  #[error("{0}")]
  PluginInvoke(#[from] tauri::plugin::mobile::PluginInvokeError),
}

impl Serialize for Error {
  fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error>
  where
    S: Serializer,
  {
    serializer.serialize_str(self.to_string().as_ref())
  }
}
