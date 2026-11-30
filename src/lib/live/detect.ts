import { FilesetResolver, HandLandmarker, ObjectDetector, type Detection, type NormalizedLandmark } from '@mediapipe/tasks-vision'
import type { Clarity } from '@shared/live-turns.ts'

// The green box: models that run on this device (MediaPipe, GPU when the browser allows it,
// else CPU). They find where the held product is and how clear it looks. They do not know
// which product it is: the live model names it.
//
// Two models:
//   - A hand tracker (HandLandmarker). A product in the live camera is always held, so the box
//     follows the hand: beyond the fingertips, on the thumb side, about one hand wide and two
//     hands tall. When the object detector finds an object at that place, its tighter box wins.
//   - An object detector (EfficientDet-Lite0, COCO). It knows general objects, not skincare: it
//     misses many clear bottles held in a hand, and it sees bottles in toys and furniture. So
//     without a hand, an object that has not moved for STILL_MS is background, not a product.
//     ALLOWED lists the labels that are usually a held product.
//
// Measured on the demo clip (2026-11-29): the detector boxed a still plush toy as "bottle" in
// every frame and found the real bottle once; the hand box landed on the real bottle.
//
// Network use: the browser downloads the models (about 4 MB and 8 MB) and the wasm runtime
// once, when the live camera first opens. Detection makes no network request.

const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.2/wasm'
const MODEL = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite'
const HAND_MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'

const ALLOWED = new Set(['bottle', 'cup', 'vase', 'cell phone', 'remote', 'toothbrush', 'book', 'scissors', 'hair drier', 'wine glass', 'bowl', 'mouse', 'spoon', 'knife'])

/** A product smaller than this part of the frame is "far". */
const FAR_AREA = 0.035
/** Laplacian variance below this is "blurry" (grey levels 0..255, measured at 96 px wide). */
const BLUR_VAR = 30
/** Keep the box this long after the detector loses it, so it does not flicker. */
const HOLD_MS = 500
/** Without a hand in view, an object that stays in one place this long is background (a toy, a lamp). */
const STILL_MS = 1200

export interface Box {
  /** Normalized to the video frame, 0..1, not mirrored. */
  x: number
  y: number
  w: number
  h: number
}

export interface View {
  box?: Box
  label?: string
  score: number
  /** Box area as a part of the frame. */
  area: number
  sharp: number
  clarity: Clarity
}

export const EMPTY_VIEW: View = { score: 0, area: 0, sharp: 0, clarity: 'none' }

export interface Detectors {
  objects: ObjectDetector
  /** Missing when the hand model could not load: then only the object detector works. */
  hands?: HandLandmarker
}

let loading: Promise<Detectors> | undefined

export function loadDetector(): Promise<Detectors> {
  return (loading ??= (async () => {
    const files = await FilesetResolver.forVisionTasks(WASM)
    const withGpu = async <T,>(make: (delegate: 'GPU' | 'CPU') => Promise<T>) => {
      try {
        return await make('GPU')
      } catch {
        return await make('CPU')
      }
    }
    const [objects, hands] = await Promise.all([
      withGpu((delegate) => ObjectDetector.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'VIDEO', scoreThreshold: 0.25, maxResults: 6 })),
      withGpu((delegate) => HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: HAND_MODEL, delegate }, runningMode: 'VIDEO', numHands: 2 })).catch((err) => {
        console.warn('[live] hand model', err)
        return undefined
      }),
    ])
    // The first frame sets up the GPU and takes seconds. Do it now, not on the first camera frame.
    const warm = document.createElement('canvas')
    warm.width = warm.height = 64
    warm.getContext('2d')?.fillRect(0, 0, 1, 1)
    const t = performance.now()
    objects.detectForVideo(warm, t)
    hands?.detectForVideo(warm, t)
    return { objects, hands }
  })().catch((err) => {
    loading = undefined
    throw err
  }))
}

/**
 * Where a hand holds a product: the hand itself plus the space above it, widened by half a hand
 * toward the middle of the picture (a product is shown to the camera, so it sits on the inner side),
 * from one hand above the highest point of the hand down to the fingertips. The box holds the
 * product and the fingers. A tighter box from single landmarks was tried on the demo clip: the
 * landmarks move too much from frame to frame, and the box missed the bottle.
 */
export function heldBox(l: NormalizedLandmark[], vw: number, vh: number): Box | undefined {
  if (l.length < 21) return undefined
  const xs = l.map((p) => p.x * vw)
  const ys = l.map((p) => p.y * vh)
  const s = Math.hypot(xs[5] - xs[0], ys[5] - ys[0])
  if (s < 8) return undefined
  const left = Math.min(...xs)
  const right = Math.max(...xs)
  const middle = (left + right) / 2
  const inward = middle > vw / 2 ? -0.5 * s : 0.5 * s
  const tipsBottom = Math.max(...[4, 8, 12, 16, 20].map((i) => ys[i]))
  const x0 = Math.max(0, Math.min(left, left + inward))
  const x1 = Math.min(vw, Math.max(right, right + inward))
  const y0 = Math.max(0, Math.min(...ys) - s)
  const y1 = Math.min(vh, tipsBottom + 0.1 * s)
  if (x1 - x0 < 4 || y1 - y0 < 4) return undefined
  return { x: x0 / vw, y: y0 / vh, w: (x1 - x0) / vw, h: (y1 - y0) / vh }
}

const iou = (a: Box, b: Box) => {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  const inter = ix * iy
  return inter / (a.w * a.h + b.w * b.h - inter || 1)
}

/** The product in a hand: an allowed object at the hand's place (tighter), else the hand's own box. */
function pickHeld(dets: Detection[], held: Box[], vw: number, vh: number): { box: Box; label: string; score: number } | undefined {
  // The hand nearest the middle of the picture is the one showing the product.
  const hb = [...held].sort((a, b) => Math.hypot(a.x + a.w / 2 - 0.5, a.y + a.h / 2 - 0.5) - Math.hypot(b.x + b.w / 2 - 0.5, b.y + b.h / 2 - 0.5))[0]
  if (!hb) return undefined
  let best: { box: Box; label: string; score: number; overlap: number } | undefined
  for (const d of dets) {
    const c = d.categories[0]
    const b = d.boundingBox
    if (!c || !b || !ALLOWED.has(c.categoryName)) continue
    const box = { x: b.originX / vw, y: b.originY / vh, w: b.width / vw, h: b.height / vh }
    const overlap = iou(box, hb)
    if (overlap > 0.3 && (!best || overlap > best.overlap)) best = { box, label: c.categoryName, score: c.score, overlap }
  }
  return best ?? { box: hb, label: 'held', score: 0.5 }
}

/** The detection most likely to be the product held up: an allowed label, large, near the centre. */
function pick(dets: Detection[], vw: number, vh: number): { box: Box; label: string; score: number } | undefined {
  let best: { box: Box; label: string; score: number; rank: number } | undefined
  for (const d of dets) {
    const c = d.categories[0]
    const b = d.boundingBox
    if (!c || !b || !ALLOWED.has(c.categoryName)) continue
    const box = { x: b.originX / vw, y: b.originY / vh, w: b.width / vw, h: b.height / vh }
    // Cut by the left or right edge, with no hand in view: a thing in the room, not a product held up.
    if (box.x < 0.02 || box.x + box.w > 0.98) continue
    const cx = box.x + box.w / 2 - 0.5
    const cy = box.y + box.h / 2 - 0.5
    const rank = c.score * Math.sqrt(box.w * box.h) * (1.2 - Math.hypot(cx, cy))
    if (!best || rank > best.rank) best = { box, label: c.categoryName, score: c.score, rank }
  }
  return best
}

const lapCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : undefined

/** Sharpness of a region: the variance of the Laplacian of a small grey copy. */
export function sharpness(src: CanvasImageSource, sw: number, sh: number, box?: Box): number {
  if (!lapCanvas) return 0
  const r = box ?? { x: 0.2, y: 0.2, w: 0.6, h: 0.6 }
  const W = 96
  const H = Math.max(8, Math.round((W * r.h * sh) / Math.max(1, r.w * sw)))
  lapCanvas.width = W
  lapCanvas.height = Math.min(H, 192)
  const ctx = lapCanvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return 0
  ctx.drawImage(src, r.x * sw, r.y * sh, r.w * sw, r.h * sh, 0, 0, lapCanvas.width, lapCanvas.height)
  const { data, width, height } = ctx.getImageData(0, 0, lapCanvas.width, lapCanvas.height)
  const g = new Float32Array(width * height)
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
  let sum = 0
  let sq = 0
  let n = 0
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const l = g[i - 1] + g[i + 1] + g[i - width] + g[i + width] - 4 * g[i]
      sum += l
      sq += l * l
      n++
    }
  }
  if (!n) return 0
  const mean = sum / n
  return sq / n - mean * mean
}

/** Follows the product from frame to frame and smooths the box. */
export class Tracker {
  private box?: Box
  private label?: string
  private score = 0
  private seenAt = -Infinity
  private sharp = 0
  private sharpAt = -Infinity
  /** The object (without a hand) that keeps coming back to one place: since when, and when last. */
  private still?: Box
  private stillSince = 0
  private stillLast = 0

  /** Runs the models on the current video frame. Call it a few times a second. */
  update(det: Detectors, video: HTMLVideoElement, now: number): View {
    const vw = video.videoWidth
    const vh = video.videoHeight
    if (!vw || !vh) return EMPTY_VIEW
    const dets = det.objects.detectForVideo(video, now).detections
    const held = (det.hands?.detectForVideo(video, now).landmarks ?? []).map((l) => heldBox(l, vw, vh)).filter((b): b is Box => !!b)
    let found = pickHeld(dets, held, vw, vh)
    if (!found) {
      found = pick(dets, vw, vh)
      // No hand: an object that does not move is background. A short gap (a hand passing) does not reset it.
      if (found) {
        if (this.still && iou(this.still, found.box) > 0.7) {
          this.stillLast = now
          if (now - this.stillSince > STILL_MS) found = undefined
        } else if (!this.still || now - this.stillLast > 3000) {
          this.still = found.box
          this.stillSince = now
          this.stillLast = now
        }
      }
    }
    if (found) {
      // Smoothing: enough to stop jitter, little enough to keep up with a moving hand.
      const k = this.box ? 0.7 : 1
      const p = this.box ?? found.box
      this.box = { x: p.x + (found.box.x - p.x) * k, y: p.y + (found.box.y - p.y) * k, w: p.w + (found.box.w - p.w) * k, h: p.h + (found.box.h - p.h) * k }
      this.label = found.label
      this.score = found.score
      this.seenAt = now
    } else if (now - this.seenAt > HOLD_MS) {
      this.box = undefined
      this.label = undefined
      this.score = 0
    }
    // Sharpness costs a canvas read: four times a second is enough.
    if (this.box && now - this.sharpAt > 250) {
      this.sharp = sharpness(video, vw, vh, this.box)
      this.sharpAt = now
    }
    if (!this.box) return EMPTY_VIEW
    const area = this.box.w * this.box.h
    const clarity: Clarity = area < FAR_AREA ? 'far' : this.sharp < BLUR_VAR ? 'blurry' : 'ok'
    return { box: this.box, label: this.label, score: this.score, area, sharp: this.sharp, clarity }
  }
}
