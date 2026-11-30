package cam.mimo.plugin.ai

import android.app.Activity
import android.content.pm.ApplicationInfo
import android.graphics.BitmapFactory
import android.util.Base64
import android.webkit.WebView
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.Firebase
import com.google.firebase.FirebaseApp
import com.google.firebase.ai.InferenceMode
import com.google.firebase.ai.InferenceSource
import com.google.firebase.ai.OnDeviceConfig
import com.google.firebase.ai.ai
import com.google.firebase.ai.ondevice.DownloadStatus
import com.google.firebase.ai.ondevice.FirebaseAIOnDevice
import com.google.firebase.ai.ondevice.OnDeviceModelStatus
import com.google.firebase.ai.type.GenerativeBackend
import com.google.firebase.ai.type.PublicPreviewAPI
import com.google.firebase.ai.type.content
import com.google.firebase.ai.type.generationConfig
import com.google.firebase.appcheck.FirebaseAppCheck
import com.google.firebase.appcheck.debug.DebugAppCheckProviderFactory
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

// momo-ai on Android: Firebase AI Logic hybrid inference.
//
//   On the device  Gemini Nano, through the ML Kit Prompt API (AICore). Supported phones only.
//                  Single-turn text, or text with one image. 4000 tokens at most.
//   In the cloud   Gemini, through Firebase AI Logic (Gemini Developer API), protected by App Check.
//
// The web app calls the three commands from src/lib/ai/native.ts,
// through src-tauri/plugins/momo-ai/src/mobile.rs.
//
// Firebase reads its config from google-services.json in the app module. Without it the plugin
// stays off and every generate call answers "not_configured"; the app still runs.
// Setup: docs/firebase-hybrid-ai.md
//
// Network use: one request for each generate call that runs in the cloud. Nothing runs between
// calls. When AICore answers BUSY the plugin does not try again: prefer_on_device falls back to the cloud.

@InvokeArg
class ImageArg {
  lateinit var mimeType: String
  lateinit var data: String
}

@InvokeArg
class GenerateArgs {
  var system: String? = null
  lateinit var prompt: String
  /** "prefer_on_device", "only_on_device", "prefer_in_cloud" or "only_in_cloud". */
  var mode: String = "prefer_on_device"
  lateinit var cloudModel: String
  var maxOutputTokens: Int? = null
  var image: ImageArg? = null
  /** Gets `{ "text": "<the answer so far>" }` while the model writes. */
  lateinit var onText: Channel
}

// The on-device status API is marked deprecated in the unreleased SDK source, in favour of an
// extension that the released version (firebase-ai 18.2.0) does not have yet. Keep it until that ships.
@Suppress("DEPRECATION")
@OptIn(PublicPreviewAPI::class)
@TauriPlugin
class MomoAiPlugin(private val activity: Activity) : Plugin(activity) {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private var configured = false
  private var configProblem: String? = null

  override fun load(webView: WebView) {
    try {
      // initializeApp returns null when google-services.json was not part of the build.
      val app = FirebaseApp.getApps(activity).firstOrNull() ?: FirebaseApp.initializeApp(activity)
      if (app == null) {
        configProblem = "google-services.json is not part of the Android build."
        return
      }
      val debuggable = (activity.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
      // A test build that is not from Google Play (the hackathon APK) cannot pass Play Integrity, so the app
      // module can ask for the debug provider with the resource bool mimo_appcheck_debug.
      val flag = activity.resources.getIdentifier("mimo_appcheck_debug", "bool", activity.packageName)
      val debugProvider = debuggable || (flag != 0 && activity.resources.getBoolean(flag))
      // The debug provider prints a debug token in Logcat. Register it in the Firebase console.
      FirebaseAppCheck.getInstance(app).installAppCheckProviderFactory(
        if (debugProvider) DebugAppCheckProviderFactory.getInstance() else PlayIntegrityAppCheckProviderFactory.getInstance()
      )
      configured = true
    } catch (e: Exception) {
      configProblem = "Firebase did not start: ${e.message}"
    }
  }

  /** The state of Gemini Nano on this phone, and the reason when it cannot be used. */
  private suspend fun deviceModel(): Pair<String, String?> =
    try {
      when (FirebaseAIOnDevice.checkStatus()) {
        OnDeviceModelStatus.AVAILABLE -> "available" to null
        OnDeviceModelStatus.DOWNLOADABLE -> "downloadable" to "Gemini Nano is not downloaded yet."
        OnDeviceModelStatus.DOWNLOADING -> "downloading" to "Android is downloading Gemini Nano."
        else -> "unavailable" to "This phone does not support Gemini Nano."
      }
    } catch (e: Exception) {
      "unavailable" to "The on-device model check failed: ${e.message}"
    }

  /**
   * Google sign-in with Credential Manager. The client id is the web OAuth client that Firebase makes
   * (default_web_client_id, from google-services.json through the Google services Gradle plugin).
   * The ID token goes back to the web app, which gives it to Firebase Authentication.
   * Firebase needs the SHA-1 of the signing key on the Android app, or Google refuses the sign-in.
   */
  @Command
  fun googleSignIn(invoke: Invoke) {
    val res = activity.resources.getIdentifier("default_web_client_id", "string", activity.packageName)
    if (res == 0) {
      invoke.reject("not_configured: google-services.json has no web client id. Turn on Google sign-in in Firebase, then download the file again.")
      return
    }
    val clientId = activity.getString(res)
    scope.launch {
      try {
        val option = GetSignInWithGoogleOption.Builder(clientId).build()
        val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
        val result = CredentialManager.create(activity).getCredential(activity, request)
        val token = GoogleIdTokenCredential.createFrom(result.credential.data).idToken
        val out = JSObject()
        out.put("idToken", token)
        invoke.resolve(out)
      } catch (e: GetCredentialCancellationException) {
        invoke.reject("cancelled: the person closed the sign-in sheet")
      } catch (e: Exception) {
        invoke.reject("failed: ${e.message}")
      }
    }
  }

  @Command
  fun status(invoke: Invoke) {
    scope.launch {
      val (device, reason) = deviceModel()
      val reasons = listOfNotNull(configProblem, reason)
      val out = JSObject()
      out.put("platform", "android")
      out.put("configured", configured)
      out.put("device", device)
      if (reasons.isNotEmpty()) out.put("reason", reasons.joinToString(" "))
      invoke.resolve(out)
    }
  }

  /** Downloads Gemini Nano when the phone supports it and does not have it. It returns when the download ends. */
  @Command
  fun prepare(invoke: Invoke) {
    scope.launch {
      var (device, _) = deviceModel()
      if (device == "downloadable") {
        try {
          FirebaseAIOnDevice.download().collect { status ->
            // The exception type of DownloadFailed is in a Firebase module that is not on the compile class path, so only its text is used.
            if (status is DownloadStatus.DownloadFailed) throw IllegalStateException(status.toString())
          }
          device = deviceModel().first
        } catch (e: Exception) {
          invoke.reject("failed: the Gemini Nano download failed: ${e.message}")
          return@launch
        }
      }
      val out = JSObject()
      out.put("device", device)
      invoke.resolve(out)
    }
  }

  private fun inferenceMode(mode: String): InferenceMode =
    when (mode) {
      "only_on_device" -> InferenceMode.ONLY_ON_DEVICE
      "only_in_cloud" -> InferenceMode.ONLY_IN_CLOUD
      "prefer_in_cloud" -> InferenceMode.PREFER_IN_CLOUD
      else -> InferenceMode.PREFER_ON_DEVICE
    }

  @Command
  fun generate(invoke: Invoke) {
    val args = invoke.parseArgs(GenerateArgs::class.java)
    if (!configured) {
      invoke.reject("not_configured: ${configProblem ?: "Firebase is not configured."}")
      return
    }
    scope.launch {
      try {
        val model = Firebase.ai(backend = GenerativeBackend.googleAI()).generativeModel(
          modelName = args.cloudModel,
          generationConfig = generationConfig {
            args.maxOutputTokens?.let { maxOutputTokens = it }
          },
          systemInstruction = args.system?.let { content { text(it) } },
          onDeviceConfig = OnDeviceConfig(mode = inferenceMode(args.mode), maxOutputTokens = args.maxOutputTokens),
        )
        val bitmap = args.image?.let {
          val bytes = Base64.decode(it.data, Base64.DEFAULT)
          BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        }
        val prompt = content {
          if (bitmap != null) image(bitmap)
          text(args.prompt)
        }

        var text = ""
        var source: InferenceSource? = null
        model.generateContentStream(prompt).collect { chunk ->
          text += chunk.text ?: ""
          source = chunk.inferenceSource
          val event = JSObject()
          event.put("text", text)
          args.onText.send(event)
        }

        val onDevice = source == InferenceSource.ON_DEVICE
        val out = JSObject()
        out.put("text", text)
        out.put("source", if (onDevice) "on_device" else "in_cloud")
        out.put("model", if (onDevice) "gemini-nano" else args.cloudModel)
        invoke.resolve(out)
      } catch (e: Exception) {
        val code = if (args.mode == "only_on_device") "on_device_unavailable" else "failed"
        invoke.reject("$code: ${e.message}")
      }
    }
  }
}
