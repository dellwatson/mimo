import { isTauri } from '@tauri-apps/api/core'
import { parseJsonAnswer, type AiEngine, type AiPlatform, type AiRequest, type AiResult, type AiStatus, type DeviceModel } from '@shared/ai.ts'
import { nativeEngine } from './native.ts'
import { webEngine } from './web.ts'

// momo's hybrid AI layer (Firebase AI Logic). One API for the web app, the iOS app and the Android app.
//
//   import { ai } from '@/lib/ai'
//   const res = await ai.generate({ mode: 'prefer_on_device', system: '...', prompt: '...' })
//   res.source  // 'on_device' or 'in_cloud'
//
// Which mode to use:
//   prefer_on_device  Short, single-turn work on the person's own words: fast, private, works offline.
//   only_on_device    Text that must not leave the device. It fails when the device has no model.
//   only_in_cloud     Chat history, tools, long memory, or more than one image. On-device models cannot do these.
//   prefer_in_cloud   Best quality when online, and still an answer when offline.
//
// The contract and the limits are in /Users/Shared/momo/shared/ai.ts.
// The setup steps are in /Users/Shared/momo/docs/firebase-hybrid-ai.md.

export type { AiEngine, AiImage, AiMode, AiPlatform, AiRequest, AiResult, AiSource, AiStatus, DeviceModel, JsonSchema } from '@shared/ai.ts'
export { AiError, aiErrorOf } from '@shared/ai.ts'

/** Where this build of the app runs. Inside Tauri the user agent tells iOS, Android and desktop apart. */
export function aiPlatform(): AiPlatform {
  if (!isTauri()) return 'web'
  const ua = navigator.userAgent
  if (/Android/i.test(ua)) return 'android'
  // An iPad web view can report "Macintosh": a touch screen tells it apart from the desktop window.
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return 'ios'
  return 'desktop'
}

let engine: AiEngine | undefined
const current = (): AiEngine => {
  if (!engine) {
    const platform = aiPlatform()
    engine = platform === 'web' ? webEngine : nativeEngine(platform)
  }
  return engine
}

export const ai = {
  get platform(): AiPlatform {
    return current().platform
  },

  /** Is Firebase configured, and is the on-device model ready? It makes no model call. */
  status: (): Promise<AiStatus> => current().status(),

  /** Starts the on-device model download where the app can do so. On the web, call it from a click or tap handler. */
  prepare: (onProgress?: (fraction: number) => void): Promise<DeviceModel> => current().prepare(onProgress),

  /** One single-turn answer. Throws AiError. */
  generate: (req: AiRequest): Promise<AiResult> => current().generate(req),

  /**
   * One single-turn answer as a JSON value. `req.schema` is required. `check` turns the parsed
   * value into T and throws when it has the wrong shape (for example a zod `schema.parse`).
   */
  async generateJson<T>(req: AiRequest & { schema: NonNullable<AiRequest['schema']> }, check: (value: unknown) => T): Promise<AiResult & { value: T }> {
    const res = await current().generate(req)
    return { ...res, value: check(parseJsonAnswer(res.text)) }
  },
}
