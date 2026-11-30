import FirebaseAILogic
import FirebaseAppCheck
import FirebaseCore
import Foundation
import Tauri
import UIKit
import WebKit

// momo-ai on iOS: Firebase AI Logic hybrid inference.
//
//   On the device  Apple Foundation Models (the Apple Intelligence model). iOS 26 or later,
//                  on a device with Apple Intelligence turned on. Text only, 4096 tokens at most.
//   In the cloud   Gemini, through Firebase AI Logic (Gemini Developer API), protected by App Check.
//
// The web app calls the three commands from src/lib/ai/native.ts,
// through src-tauri/plugins/momo-ai/src/mobile.rs.
//
// Firebase reads its config from GoogleService-Info.plist in the app bundle. Without that file
// the plugin stays off and every generate call answers "not_configured"; the app still runs.
// Setup: docs/firebase-hybrid-ai.md
//
// Network use: one request for each generate call that runs in the cloud. Nothing runs between calls.

private struct ImageArg: Decodable {
  let mimeType: String
  let data: String
}

private struct GenerateArgs: Decodable {
  let system: String?
  let prompt: String
  /// "prefer_on_device", "only_on_device", "prefer_in_cloud" or "only_in_cloud".
  let mode: String
  let cloudModel: String
  let maxOutputTokens: Int?
  let image: ImageArg?
  /// Gets `{ "text": "<the answer so far>" }` while the model writes.
  let onText: Channel
}

private struct StatusOut: Encodable {
  let platform = "ios"
  let configured: Bool
  let device: String
  let reason: String?
}

private struct PrepareOut: Encodable {
  let device: String
}

private struct TextEvent: Encodable {
  let text: String
}

private struct GenerateOut: Encodable {
  let text: String
  let source: String
  let model: String
}

/// Debug builds use the App Check debug provider: it prints a debug token in the Xcode console,
/// and that token must be registered in the Firebase console. Release builds use App Attest.
private final class MomoAppCheckFactory: NSObject, AppCheckProviderFactory {
  func createProvider(with app: FirebaseApp) -> AppCheckProvider? {
    #if DEBUG
      return AppCheckDebugProvider(app: app)
    #else
      return AppAttestProvider(app: app)
    #endif
  }
}

/// The model name that Firebase AI Logic reports for an on-device answer starts with this.
private let onDeviceModelPrefix = "apple-foundation-models"

class MomoAiPlugin: Plugin {
  private var configured = false
  private var configProblem: String?

  @objc public override func load(webview: WKWebView) {
    if Thread.isMainThread {
      configure()
    } else {
      DispatchQueue.main.sync { self.configure() }
    }
  }

  /// Starts Firebase once. It does nothing when the config file is missing, so the app does not stop.
  private func configure() {
    if FirebaseApp.app() != nil {
      configured = true
      return
    }
    guard Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil else {
      configProblem = "GoogleService-Info.plist is not in the app bundle."
      return
    }
    AppCheck.setAppCheckProviderFactory(MomoAppCheckFactory())
    FirebaseApp.configure()
    configured = FirebaseApp.app() != nil
    if !configured { configProblem = "Firebase did not start. Check GoogleService-Info.plist." }
  }

  /// The state of the Apple on-device model, and the reason when it cannot be used.
  private func deviceModel() -> (state: String, reason: String?) {
    switch FirebaseAI.SystemLanguageModel.default.availability {
    case .available:
      return ("available", nil)
    case .unavailable(.deviceNotEligible):
      return ("unavailable", "This device does not support Apple Intelligence, or iOS is older than 26.")
    case .unavailable(.appleIntelligenceNotEnabled):
      return ("unavailable", "Apple Intelligence is turned off in Settings.")
    case .unavailable(.modelNotReady):
      return ("downloading", "iOS is still downloading the Apple Intelligence model.")
    case .unavailable:
      return ("unavailable", "The on-device model is not available.")
    }
  }

  @objc public func status(_ invoke: Invoke) {
    let model = deviceModel()
    let reasons = [configProblem, model.reason].compactMap { $0 }
    invoke.resolve(StatusOut(
      configured: configured,
      device: model.state,
      reason: reasons.isEmpty ? nil : reasons.joined(separator: " ")
    ))
  }

  /// iOS downloads the model itself when Apple Intelligence is on. An app cannot start the download.
  @objc public func prepare(_ invoke: Invoke) {
    invoke.resolve(PrepareOut(device: deviceModel().state))
  }

  /// The primary and the fallback model for one mode.
  private static func model(mode: String, cloud: String) -> any LanguageModelProvider {
    let system = FirebaseAI.SystemLanguageModel.default
    switch mode {
    case "only_on_device":
      return system
    case "only_in_cloud":
      return cloud
    case "prefer_in_cloud":
      return HybridModelProvider.hybridModel(primary: cloud, secondary: system)
    default:
      return HybridModelProvider.hybridModel(primary: system, secondary: cloud)
    }
  }

  @objc public func generate(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(GenerateArgs.self)
    guard configured else {
      invoke.reject("not_configured: \(configProblem ?? "Firebase is not configured.")")
      return
    }
    Task {
      do {
        let ai = FirebaseAI.firebaseAI(backend: .googleAI())
        // A new session for each request: a session keeps chat history, and each momo request is single-turn.
        let session = ai.generativeModelSession(
          model: Self.model(mode: args.mode, cloud: args.cloudModel),
          instructions: args.system
        )
        let options: any GenerationOptionsRepresentable =
          args.maxOutputTokens.map { GenerationConfig(maxOutputTokens: $0) } ?? ResponseGenerationOptions.default

        let stream: GenerativeModelSession.ResponseStream<String, String>
        if let image = args.image, let data = Data(base64Encoded: image.data) {
          // The Apple on-device model takes text only, so the web layer sends an image request with only_in_cloud.
          stream = session.streamResponse(
            to: args.prompt, InlineDataPart(data: data, mimeType: image.mimeType), options: options
          )
        } else {
          stream = session.streamResponse(to: args.prompt, options: options)
        }

        var text = ""
        var modelVersion = ""
        for try await snapshot in stream {
          text = snapshot.content
          modelVersion = snapshot.rawResponse.modelVersion
          try? args.onText.send(TextEvent(text: text))
        }

        let onDevice = modelVersion.hasPrefix(onDeviceModelPrefix)
        invoke.resolve(GenerateOut(
          text: text,
          source: onDevice ? "on_device" : "in_cloud",
          model: onDevice ? onDeviceModelPrefix : args.cloudModel
        ))
      } catch {
        let code = args.mode == "only_on_device" ? "on_device_unavailable" : "failed"
        invoke.reject("\(code): \(error.localizedDescription)")
      }
    }
  }
}

@_cdecl("init_plugin_momo_ai")
public func initPlugin() -> Plugin {
  return MomoAiPlugin()
}
