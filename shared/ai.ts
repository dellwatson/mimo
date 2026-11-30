// Hybrid AI contract for momo (Firebase AI Logic).
//
// One request shape for every platform. The engine for the platform decides how
// to run it:
//
//   web (Chrome)  /Users/Shared/momo/src/lib/ai/web.ts      Firebase JS SDK. On-device model: Gemini Nano (Chrome Prompt API).
//   iOS app       /Users/Shared/momo/src/lib/ai/native.ts   Tauri plugin momo-ai. On-device model: Apple Foundation Models.
//   Android app   /Users/Shared/momo/src/lib/ai/native.ts   Tauri plugin momo-ai. On-device model: Gemini Nano (ML Kit Prompt API).
//
// The cloud model is Gemini on every platform, through Firebase AI Logic.
// This file has no imports from the browser or from Node, so the app and the
// tests in /Users/Shared/momo/server can both use it.

/** The same four values as the Firebase AI Logic SDKs. */
export const AI_MODES = ['prefer_on_device', 'only_on_device', 'prefer_in_cloud', 'only_in_cloud'] as const
export type AiMode = (typeof AI_MODES)[number]

/** Where one answer was made. */
export type AiSource = 'on_device' | 'in_cloud'

export type AiPlatform = 'web' | 'ios' | 'android' | 'desktop'

/** The state of the on-device model on this device. */
export type DeviceModel = 'available' | 'downloadable' | 'downloading' | 'unavailable'

/** A JSON Schema object. Web gives it to the model as a constraint. iOS and Android put it in the prompt. */
export type JsonSchema = Record<string, unknown>

export interface AiImage {
  mimeType: 'image/jpeg' | 'image/png'
  /** Base64, with no data: prefix. */
  data: string
}

/**
 * One single-turn request. On-device models do not support chat history or
 * tools, so a request that needs them must use `only_in_cloud`.
 */
export interface AiRequest {
  /** The fixed instructions for the model. */
  system?: string
  prompt: string
  mode: AiMode
  /** When set, the answer text is one JSON value that follows this schema. */
  schema?: JsonSchema
  /** At most one image. On-device image input works on web and Android only; iOS sends an image request to the cloud. */
  image?: AiImage
  maxOutputTokens?: number
  /** The answer text so far, while the model writes it. */
  onText?: (soFar: string) => void
}

export interface AiResult {
  text: string
  source: AiSource
  /** The model name, when the platform reports it. */
  model?: string
  ms: number
}

export interface AiStatus {
  platform: AiPlatform
  /** False when the Firebase project config is missing. Every request then fails with `not_configured`. */
  configured: boolean
  device: DeviceModel
  /** Why the on-device model is not available, in words for a developer. */
  reason?: string
}

export interface AiEngine {
  platform: AiPlatform
  status(): Promise<AiStatus>
  /**
   * Starts the download of the on-device model when the platform allows an app to do so
   * (web and Android). On the web, call it from a click or tap handler: Chrome requires a user action.
   * `onProgress` gets a value from 0 to 1.
   */
  prepare(onProgress?: (fraction: number) => void): Promise<DeviceModel>
  generate(req: AiRequest): Promise<AiResult>
}

/** Error codes that every engine uses, so callers can decide what to do next. */
export type AiErrorCode = 'not_configured' | 'unsupported' | 'on_device_unavailable' | 'bad_json' | 'failed'

export class AiError extends Error {
  code: AiErrorCode
  constructor(code: AiErrorCode, message: string) {
    super(`${code}: ${message}`)
    this.name = 'AiError'
    this.code = code
  }
}

/** Native engines send errors as text that starts with the code. This reads the code back. */
export function aiErrorOf(err: unknown): AiError {
  if (err instanceof AiError) return err
  const text = err instanceof Error ? err.message : String(err)
  const m = /^(not_configured|unsupported|on_device_unavailable|bad_json|failed): ?(.*)$/s.exec(text)
  return m ? new AiError(m[1] as AiErrorCode, m[2]) : new AiError('failed', text)
}

/**
 * On-device input limits, in tokens, from the Firebase AI Logic documents (2026-11-18).
 * A request above the limit cannot run on the device.
 */
export const DEVICE_TOKEN_LIMIT: Record<Exclude<AiPlatform, 'desktop'>, number> = { web: 9216, ios: 4096, android: 4000 }

/** A cautious estimate: about 3 characters for each token, so the real count is rarely higher. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 3)

/**
 * The mode that a request can really use on this platform.
 * A `prefer_on_device` request that is too long for the device, or that has an image on iOS,
 * goes straight to the cloud. That saves a failed on-device attempt before the fallback.
 * An `only_on_device` request is never changed: it must fail, not leave the device.
 */
export function effectiveMode(req: Pick<AiRequest, 'mode' | 'system' | 'prompt' | 'schema' | 'image'>, platform: AiPlatform): AiMode {
  if (req.mode !== 'prefer_on_device' || platform === 'desktop') return req.mode
  if (req.image && platform === 'ios') return 'only_in_cloud'
  const size = estimateTokens((req.system ?? '') + req.prompt + (req.schema ? JSON.stringify(req.schema) : ''))
  return size > DEVICE_TOKEN_LIMIT[platform] ? 'only_in_cloud' : req.mode
}

/**
 * The line that tells a model to answer with JSON for this schema.
 * iOS and Android use it, because their on-device models take no schema object from this layer.
 */
export function schemaInstruction(schema: JsonSchema): string {
  return `Answer with one JSON value only. No other text and no code fence. The JSON must follow this JSON Schema:\n${JSON.stringify(schema)}`
}

/**
 * Reads the JSON value from a model answer. It accepts a code fence around the
 * value and text before or after it. It throws AiError `bad_json` when there is no JSON value.
 */
export function parseJsonAnswer<T = unknown>(text: string): T {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)
  const body = (fenced ? fenced[1] : text).trim()
  try {
    return JSON.parse(body) as T
  } catch {
    // Text around the value: take the first balanced object or array.
  }
  const start = body.search(/[{[]/)
  if (start >= 0) {
    const open = body[start]
    const close = open === '{' ? '}' : ']'
    let depth = 0
    let inString = false
    for (let i = start; i < body.length; i++) {
      const c = body[i]
      if (inString) {
        if (c === '\\') i++
        else if (c === '"') inString = false
      } else if (c === '"') inString = true
      else if (c === open) depth++
      else if (c === close && --depth === 0) {
        try {
          return JSON.parse(body.slice(start, i + 1)) as T
        } catch {
          break
        }
      }
    }
  }
  throw new AiError('bad_json', `the answer is not JSON: ${text.slice(0, 120)}`)
}
