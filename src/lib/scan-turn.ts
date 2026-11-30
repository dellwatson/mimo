import { cleanScanDraft, SCAN_JSON_SCHEMA, SCAN_SYSTEM, scanEvidenceOf } from '@shared/scan.ts'
import type { ContextPack, ScanResult } from '@shared/types.ts'
import { ai, type AiImage, type AiMode, type AiResult } from './ai'
import { parseJsonAnswer } from '@shared/ai.ts'
import { checkDeviceModel } from './ai/device-model'
import { api } from './api'

// One product scan for the app (/Users/Shared/momo/.claude/worktrees/mimo-firebase/src/state/momo.ts calls it).
//
// Firebase AI Logic configured: the app reads the photo itself with hybrid inference.
//   1. On the device: Gemini Nano in Chrome (web), Gemini Nano on Android. The photo does not leave the device.
//   2. In the cloud: Gemini through Firebase AI Logic, protected by App Check. The SDK falls back by itself.
//      iOS sends an image request to the cloud at once (Apple Foundation Models takes no image).
//   3. Only when both fail: the mimo server's own vision model (POST /api/scan), as before.
// Not configured: the server reads the photo (POST /api/scan).
//
// Network use: an on-device scan makes no network request. A cloud scan is one Firebase AI Logic request.
// When the device model says it sees no product, one cloud request checks again. No database queries.

let configured: Promise<boolean> | undefined
/** Is Firebase AI Logic set up in this build? Asked once for each app start. It makes no model call. */
const hybridReady = () => (configured ??= ai.status().then((s) => s.configured, () => false))

const MAX_SIDE = 1024

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('the photo could not be read'))
    img.src = url
  })
}

/**
 * One JPEG for the model. A request takes one image, so a front and a back photo go side by side:
 * the front on the left, the label on the right. The long side is at most MAX_SIDE pixels.
 */
async function oneImage(photos: string[]): Promise<AiImage> {
  const imgs = await Promise.all(photos.slice(0, 2).map(loadImage))
  const h = Math.min(MAX_SIDE, Math.max(...imgs.map((i) => i.naturalHeight)))
  const widths = imgs.map((i) => Math.round((i.naturalWidth * h) / i.naturalHeight))
  let w = widths.reduce((a, b) => a + b, 0)
  const scale = w > MAX_SIDE * 2 ? (MAX_SIDE * 2) / w : 1
  w = Math.round(w * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = Math.round(h * scale)
  const g = canvas.getContext('2d')
  if (!g) throw new Error('no canvas')
  let x = 0
  imgs.forEach((img, i) => {
    const iw = Math.round(widths[i] * scale)
    g.drawImage(img, x, 0, iw, canvas.height)
    x += iw
  })
  const url = canvas.toDataURL('image/jpeg', 0.85)
  return { mimeType: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) }
}

async function readPhoto(image: AiImage, two: boolean, mode: AiMode): Promise<{ res: AiResult; draft: ReturnType<typeof cleanScanDraft> }> {
  const prompt = two
    ? 'Two photos of one skincare product, side by side: the front on the left, the back label on the right. Answer with the JSON.'
    : 'A photo of a skincare product. Answer with the JSON.'
  const res = await ai.generate({ system: SCAN_SYSTEM, prompt, image, schema: SCAN_JSON_SCHEMA, mode, maxOutputTokens: 800 })
  return { res, draft: cleanScanDraft(parseJsonAnswer(res.text)) }
}

export async function runScan(photos: string[], context: ContextPack): Promise<ScanResult> {
  if (!photos.length || !(await hybridReady())) return api.scan({ photos, context })
  checkDeviceModel()
  const t0 = performance.now()
  try {
    const image = await oneImage(photos)
    const two = photos.length > 1
    let { res, draft } = await readPhoto(image, two, 'prefer_on_device')
    // The small on-device model can miss a product that is there. One cloud request checks again.
    if (!draft.found && res.source === 'on_device') ({ res, draft } = await readPhoto(image, two, 'only_in_cloud'))
    const where = res.source === 'on_device' ? 'on this device' : 'in the cloud'
    console.info(`[scan] Firebase AI Logic, ${where} (${res.model ?? 'model not reported'}), ${res.ms} ms`)
    return {
      ...draft,
      evidence: scanEvidenceOf(draft.basis, 'live'),
      meta: { tool: 'firebase-ai', status: 'live', ms: Math.round(performance.now() - t0), model: res.model, note: where },
    }
  } catch (err) {
    console.warn(`[scan] Firebase AI Logic gave no usable answer, the server reads the photo: ${(err as Error).message}`)
    return api.scan({ photos, context })
  }
}
