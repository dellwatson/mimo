import { Channel, invoke } from '@tauri-apps/api/core'
import { aiErrorOf, effectiveMode, schemaInstruction, type AiEngine, type AiPlatform, type AiRequest, type AiResult, type AiSource, type AiStatus, type DeviceModel } from '@shared/ai.ts'
import { CLOUD_MODEL } from './config.ts'

// Native engine: the Tauri plugin momo-ai (/Users/Shared/momo/src-tauri/plugins/momo-ai).
//
//   iOS      /Users/Shared/momo/src-tauri/plugins/momo-ai/ios/Sources/MomoAiPlugin.swift
//            Firebase AI Logic for Swift. On-device: Apple Foundation Models. In cloud: Gemini.
//   Android  /Users/Shared/momo/src-tauri/plugins/momo-ai/android/src/main/java/MomoAiPlugin.kt
//            Firebase AI Logic for Kotlin. On-device: Gemini Nano (ML Kit Prompt API). In cloud: Gemini.
//   Desktop  The plugin answers `unsupported`. The Tauri desktop window is for layout work only.
//
// The web views inside the apps have no Chrome Prompt API, so the app must go through the plugin.
// Network use: one request for each generate() call that runs in the cloud. Nothing runs between calls.

interface NativeResult {
  text: string
  source: AiSource
  model?: string
}

export function nativeEngine(platform: Exclude<AiPlatform, 'web'>): AiEngine {
  return {
    platform,

    async status(): Promise<AiStatus> {
      try {
        return await invoke<AiStatus>('plugin:momo-ai|status')
      } catch (err) {
        return { platform, configured: false, device: 'unavailable', reason: aiErrorOf(err).message }
      }
    },

    async prepare(onProgress) {
      try {
        const { device } = await invoke<{ device: DeviceModel }>('plugin:momo-ai|prepare')
        if (device === 'available') onProgress?.(1)
        return device
      } catch (err) {
        throw aiErrorOf(err)
      }
    },

    async generate(req: AiRequest): Promise<AiResult> {
      const t0 = performance.now()
      // The plugin always streams. One code path on each platform is easier to keep correct.
      const onText = new Channel<{ text: string }>()
      onText.onmessage = (m) => req.onText?.(m.text)
      try {
        const res = await invoke<NativeResult>('plugin:momo-ai|generate', {
          request: {
            system: req.system,
            // The native on-device models take no schema object from this layer: the schema goes in the prompt.
            prompt: req.schema ? `${req.prompt}\n\n${schemaInstruction(req.schema)}` : req.prompt,
            mode: effectiveMode(req, platform),
            cloudModel: CLOUD_MODEL,
            maxOutputTokens: req.maxOutputTokens,
            image: req.image,
          },
          onText,
        })
        return { ...res, ms: Math.round(performance.now() - t0) }
      } catch (err) {
        throw aiErrorOf(err)
      }
    },
  }
}
