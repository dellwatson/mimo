import { clamp, createPoser, type Pose } from '@/lib/momo-pose'
import { FURS, type FurColor } from '@/lib/momo3d/furs'
import type { MascotRenderer } from '@/state/mascot'

// The 2D momo renderer: the same character as the 3D model, drawn on a 2D
// canvas. It reads the pose from the pose engine (src/lib/momo-pose.ts), so
// moods, phases, attitudes, gestures and the talking mouth are the same as in
// 3D. It needs no WebGL and no three.js. It is the fallback when the 3D model
// cannot start, and an option for devices where 3D is too heavy.
//
// The drawing has two halves. The parts (body, arms, legs, paws, eyes, brows,
// mouth, marks) take their place from the pose. A look (LOOKS below) says how
// each part is painted: fur gradients, flat ink lines, chalk, and so on. A new
// look is one entry in STYLES; it changes no geometry.
//
// Units are those of the 3D model (src/lib/momo3d/build.ts): the body radius
// is 1, the ground is y = 0, y points up. The part positions come from there.

export const LOOKS = ['soft', 'sticker', 'ink', 'sketch', 'chalk', 'riso', 'blueprint'] as const
export type Look = (typeof LOOKS)[number]

interface Style {
  /** A card behind momo. Not set: the page shows through. */
  paper?: string
  /** fur: gradients in the fur colors. flat: one fur color. Or one fixed color for every part. */
  fill: 'fur' | 'flat' | string
  /** The outline color. Not set: no outlines. */
  line?: string
  lineW: number
  /** How much the outline moves between drawings, as a hand-drawn line does. */
  boil: number
  /** Brows, mouth, lids and closed eyes. */
  ink: string
  eyeWhite: string
  iris: string
  pupil: string
  shine: string
  /** Blush as "r,g,b". Not set: no blush. */
  blush?: string
  tongue: string
  spark: string
  /** Construction lines, as in a model sheet. */
  guides?: string
  /** Shading lines on the lower right of the body. */
  hatch?: boolean
  /** The fill is printed a little off the line, as in a two-ink print. */
  offset?: number
}

const FACE = { ink: '#3a1f24', eyeWhite: '#fbf8f4', iris: '#3a2117', pupil: '#0d0706', shine: '#ffffff', blush: '255,140,155', tongue: '#e8798c', spark: '#ffcf5a' }
const mono = (paper: string, line: string): Omit<Style, 'lineW' | 'boil'> => ({ paper, fill: paper, line, ink: line, eyeWhite: paper, iris: line, pupil: line, shine: paper, tongue: paper, spark: line })

const STYLES: Record<Look, Style> = {
  soft: { ...FACE, fill: 'fur', lineW: 0, boil: 0 },
  sticker: { ...FACE, fill: 'flat', line: '#3a2228', lineW: 0.045, boil: 0 },
  ink: { ...mono('#fffdf7', '#1c1a1a'), lineW: 0.034, boil: 0.01, blush: '255,120,140', tongue: '#ff9aa8', hatch: true },
  sketch: { ...mono('#f7f5ef', '#4f4a46'), lineW: 0.02, boil: 0.018, guides: 'rgba(70,120,210,0.5)', hatch: true },
  chalk: { ...mono('#2c4a3e', '#f2efe4'), lineW: 0.032, boil: 0.014, eyeWhite: '#f2efe4', iris: '#2c4a3e', pupil: '#2c4a3e', shine: '#f2efe4', blush: '255,170,185', spark: '#ffe08a' },
  riso: { ...mono('#f5eede', '#2b3a8f'), fill: '#ff8fa3', lineW: 0.036, boil: 0, tongue: '#ff8fa3', offset: 0.04 },
  blueprint: { ...mono('#1d4c8a', '#dcebff'), lineW: 0.018, boil: 0, iris: 'rgba(220,235,255,0.3)', guides: 'rgba(170,205,255,0.6)' },
}

/** Units across the square canvas: what the 3D camera shows. */
const VIEW = 3.2
/** The ground line, as a part of the canvas height from the top. */
const GROUND = 0.5 + 1.3 / VIEW
const HIPS = 0.3
const CENTRE = 0.94
const ARM_REST = 1.25
const TAU = Math.PI * 2

// Bumps that turn the circle into a cloud: [x, y, height, sharpness]. These
// are the bumps of the 3D body that show from the front.
const LUMPS = (
  [
    [0.32, 0.94, 0.24, 10], // the top tuft
    [-0.4, 0.88, 0.12, 9],
    [-0.88, 0.42, 0.1, 9],
    [0.92, 0.3, 0.09, 9],
    [-0.8, -0.25, 0.06, 8],
    [0.8, -0.3, 0.06, 8],
  ] as const
).map(([x, y, a, k]) => ({ t: Math.atan2(y, x), a, k }))

/** The body outline. boil and seed move it a little, for the hand-drawn looks. */
function bodyOutline(boil = 0, seed = 0): Path2D {
  const p = new Path2D()
  const N = 180
  for (let i = 0; i < N; i++) {
    const th = (i / N) * TAU
    let r = 1.08 + 0.012 * Math.sin(th * 26) // the fur edge
    for (const l of LUMPS) r += l.a * Math.exp(-(1 - Math.cos(th - l.t)) * l.k)
    if (boil) r += boil * (Math.sin(th * 5 + seed * 1.7) + Math.sin(th * 11 + seed * 2.9)) * 0.5
    const x = r * Math.cos(th)
    const y = r * Math.sin(th) * 0.96
    if (i) p.lineTo(x, y)
    else p.moveTo(x, y)
  }
  p.closePath()
  return p
}

// The mouth is a thin strip between an upper and a lower lip line. The same
// shapes as the 3D shape keys.
const MOUTH_N = 20
function mouthLine(w: number, curve: number, thick: number, open: number, flat: number, up = 0): number[] {
  const out: number[] = []
  for (let i = 0; i <= MOUTH_N; i++) {
    const s = -1 + (2 * i) / MOUTH_N
    const c = curve * (s * s - 0.5)
    const taper = Math.pow(1 - s * s, 0.6)
    const bulge = Math.pow(1 - s * s, 0.75)
    out.push(s * w, c * (1 - flat) + thick * 0.5 * taper + up * bulge)
    out.push(s * w, c - thick * 0.5 * taper - open * bulge)
  }
  return out
}
const MOUTH_BASE = mouthLine(0.075, 0.03, 0.013, 0, 0)
const MOUTH_KEYS = [
  mouthLine(0.09, 0.05, 0.017, 0, 0), // smile
  mouthLine(0.06, -0.028, 0.012, 0, 0), // frown
  mouthLine(0.075, 0.02, 0.012, 0.075, 0.6), // open
  mouthLine(0.034, 0, 0.012, 0.04, 1, 0.02), // oh
]

const rgba = (hex: string, a: number) => `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',')},${a})`

export interface Momo2DOptions {
  /** CSS size of the square canvas. */
  size: number
  fur?: FurColor
  /** Accessory ids momo wears (accessories.ts). */
  wear?: readonly string[]
  /** The drawing style. Default: soft. */
  look?: Look
}

/** Puts a 2D momo canvas into `host`. */
export function createMomo2D(host: HTMLElement, { size, fur = FURS[0], wear = [], look = 'soft' }: Momo2DOptions): MascotRenderer {
  const canvas = document.createElement('canvas')
  const ctx2d = canvas.getContext('2d')
  if (!ctx2d) throw new Error('momo2d: no 2D canvas')
  const ctx: CanvasRenderingContext2D = ctx2d
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const W = Math.round(size * dpr)
  canvas.width = canvas.height = W
  canvas.style.cssText = `display:block;width:${size}px;height:${size}px;touch-action:manipulation`
  host.appendChild(canvas)
  const k = W / VIEW

  const S = STYLES[look]
  // The looks that draw every part in one fill color.
  const plain = S.fill !== 'fur' && S.fill !== 'flat'
  const outlines = S.boil ? Array.from({ length: 8 }, (_, i) => bodyOutline(S.boil, i)) : [bodyOutline()]
  const mouthPts = new Float32Array(MOUTH_BASE.length)

  // Gradients use the coordinates of the part they fill, so they are made once.
  const linear = (x0: number, y0: number, x1: number, y1: number, stops: [number, string][]) => {
    const g = ctx.createLinearGradient(x0, y0, x1, y1)
    stops.forEach(([at, c]) => g.addColorStop(at, c))
    return g
  }
  const radial = (x: number, y: number, r: number, stops: [number, string][]) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    stops.forEach(([at, c]) => g.addColorStop(at, c))
    return g
  }
  type Fill = string | CanvasGradient
  const pick = (furFill: Fill, flat: string): Fill => (S.fill === 'fur' ? furFill : S.fill === 'flat' ? flat : S.fill)
  const shadowFill = radial(0, 0, 1, [[0, 'rgba(60,30,40,0.5)'], [1, 'rgba(60,30,40,0)']])
  const bodyFill = pick(radial(-0.35, 0.45, 1.75, [[0, fur.legTip], [0.5, fur.tip], [1, fur.root]]), fur.tip)
  const bellyFill = linear(0, -1.15, 0, 0.2, [[0, rgba(fur.belly, 0.9)], [1, rgba(fur.belly, 0)]])
  const armFill = pick(linear(0, 0, 0, -0.5, [[0, fur.root], [1, fur.tip]]), fur.legRoot)
  const legFill = pick(linear(0, 0.1, 0, -0.5, [[0, fur.legRoot], [1, fur.legTip]]), fur.legRoot)
  const pawFill = pick(radial(-0.05, 0.06, 0.24, [[0, fur.legTip], [1, fur.tip]]), fur.legTip)
  const pawRim = S.line ?? rgba(fur.root, 0.6)
  const blushFill = S.blush ? radial(0, 0, 1, [[0, `rgba(${S.blush},0.9)`], [1, `rgba(${S.blush},0)`]]) : undefined
  const irisFill = look === 'soft' || look === 'sticker' ? radial(-0.03, 0.04, 0.13, [[0, '#5a3626'], [1, S.iris]]) : S.iris
  /** The color of a thing momo wears: its own color, or the one fill color of a plain look. */
  const worn = (c: string) => (plain ? S.fill : c)

  const dot = (x: number, y: number, rx: number, ry: number, fill: Fill) => {
    ctx.beginPath()
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU)
    ctx.fillStyle = fill
    ctx.fill()
  }
  /** Strokes the current path with the look's outline, when it has one. */
  const outline = (w = S.lineW) => {
    if (!S.line) return
    ctx.strokeStyle = S.line
    ctx.lineWidth = w
    ctx.lineJoin = 'round'
    ctx.stroke()
  }
  /** An arm or a leg: a thick line with round ends, with the outline under it. */
  const limb = (y0: number, y1: number, w: number, fill: Fill) => {
    ctx.lineCap = 'round'
    for (const [style, width] of [[S.line, w + S.lineW * 2], [fill, w]] as const) {
      if (!style) continue
      ctx.beginPath()
      ctx.moveTo(0, y0)
      ctx.lineTo(0, y1)
      ctx.strokeStyle = style
      ctx.lineWidth = width
      ctx.stroke()
    }
  }

  function drawMouth(o: Pose) {
    const w = [clamp(o.smile, 0, 1.3), clamp(o.frown, 0, 1), clamp(o.open, 0, 1.2), clamp(o.oh, 0, 1)]
    for (let i = 0; i < mouthPts.length; i++) {
      let v = MOUTH_BASE[i]
      for (let j = 0; j < 4; j++) v += w[j] * (MOUTH_KEYS[j][i] - MOUTH_BASE[i])
      mouthPts[i] = v
    }
    // Upper lip from left to right, then the lower lip back.
    const lips = new Path2D()
    for (let i = 0; i <= MOUTH_N; i++) lips.lineTo(mouthPts[i * 4], mouthPts[i * 4 + 1])
    for (let i = MOUTH_N; i >= 0; i--) lips.lineTo(mouthPts[i * 4 + 2], mouthPts[i * 4 + 3])
    lips.closePath()
    ctx.fillStyle = ctx.strokeStyle = S.ink
    ctx.fill(lips)
    // A thin outline, so the closed mouth does not break up at small sizes.
    ctx.lineWidth = 0.008
    ctx.lineJoin = 'round'
    ctx.stroke(lips)
    // A tongue, when the mouth is open enough to show it.
    const mid = MOUTH_N * 2
    const gap = mouthPts[mid + 1] - mouthPts[mid + 3]
    if (gap > 0.035) {
      ctx.save()
      ctx.clip(lips)
      dot(0, mouthPts[mid + 3] - 0.01, 0.05, gap * 0.55, S.tongue)
      ctx.restore()
    }
  }

  /** Construction lines over the body: the ball, the centre line, the eye line and the shoulder joints. */
  function drawGuides(fx: number, fy: number) {
    if (!S.guides) return
    ctx.save()
    ctx.strokeStyle = S.guides
    ctx.lineWidth = 0.012
    ctx.beginPath()
    ctx.arc(0, 0, 1, 0, TAU)
    ctx.moveTo(0, 1.05)
    ctx.quadraticCurveTo(fx * 2, 0, 0, -1.05)
    ctx.moveTo(-1.05, 0.08)
    ctx.quadraticCurveTo(0, 0.08 + fy * 2, 1.05, 0.08)
    for (const side of [-1, 1]) {
      ctx.moveTo(side * 0.86 - 0.07, -0.12)
      ctx.lineTo(side * 0.86 + 0.07, -0.12)
      ctx.moveTo(side * 0.86, -0.19)
      ctx.lineTo(side * 0.86, -0.05)
    }
    ctx.stroke()
    ctx.restore()
  }

  function draw(o: Pose) {
    const now = performance.now() / 1000
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, W, W)
    if (S.paper) {
      ctx.beginPath()
      ctx.roundRect(0, 0, W, W, W * 0.08)
      ctx.fillStyle = S.paper
      ctx.fill()
    }
    ctx.setTransform(k, 0, 0, -k, W / 2, W * GROUND)

    // Shadow: smaller and lighter when momo is in the air.
    const sh = 1 / (1 + o.y * 0.8)
    ctx.save()
    ctx.globalAlpha = clamp(sh, 0, 1) * (plain ? 0.16 : 1)
    ctx.scale(1.05 * sh, 0.17 * sh)
    dot(0, 0, 1, 1, plain ? S.ink : shadowFill)
    ctx.restore()

    if (S.guides) {
      // The ground line and the box momo stands in.
      ctx.strokeStyle = S.guides
      ctx.lineWidth = 0.012
      ctx.beginPath()
      ctx.moveTo(-1.5, 0)
      ctx.lineTo(1.5, 0)
      ctx.rect(-1.22, 0, 2.44, 2.5)
      ctx.stroke()
    }

    ctx.translate(0, o.y)

    // Legs.
    for (const side of [-1, 1]) {
      ctx.save()
      ctx.translate(side * 0.34, 0.5 - o.squash * 0.12)
      limb(-0.05, -0.29, 0.36, legFill)
      ctx.restore()
    }

    // Body: the pivot is at the bottom, for squash and tilt.
    ctx.translate(0, HIPS)
    ctx.rotate(-o.tilt)
    ctx.scale(1 + o.squash * 0.6, 1 - o.squash)
    ctx.translate(0, CENTRE)

    // Turn and lean cannot rotate a flat drawing. They move the face across the body.
    const fx = Math.sin(o.turn + o.lookX * 0.28) * 0.95
    const fy = -Math.sin(o.lean - o.lookY * 0.12) * 0.95

    // Arms: behind the body, so the shoulder is under the fur.
    for (const side of [-1, 1]) {
      if ((side < 0 ? o.handLF : o.handRF) > 0.5) continue // this paw is in front: see below
      ctx.save()
      ctx.translate(side * 0.86 - fx * 0.12, -0.12)
      ctx.rotate(side * (ARM_REST + (side < 0 ? o.armL : o.armR)))
      limb(-0.08, -0.36, 0.36, armFill)
      ctx.restore()
    }

    // A hand-drawn line is never the same twice: the outline changes a few times each second.
    const seed = S.boil ? Math.floor(now * 7) % outlines.length : 0
    const body = outlines[seed]
    ctx.save()
    if (S.offset) ctx.translate(S.offset, -S.offset)
    ctx.fillStyle = bodyFill
    ctx.fill(body)
    ctx.restore()
    ctx.save()
    ctx.clip(body)
    if (!plain) {
      ctx.fillStyle = bellyFill
      ctx.fillRect(-1.5, -1.3, 3, 1.5)
    }
    if (S.hatch && S.line) {
      ctx.save()
      ctx.globalAlpha = 0.4
      ctx.strokeStyle = S.line
      ctx.lineWidth = S.lineW * 0.6
      ctx.beginPath()
      for (let i = 0; i < 11; i++) {
        ctx.moveTo(0.05 + i * 0.1, -1.2)
        ctx.lineTo(0.5 + i * 0.1, -0.5 + i * 0.02)
      }
      ctx.stroke()
      ctx.restore()
    }
    drawGuides(fx, fy)

    // Face. It stays inside the body outline.
    ctx.translate(fx, fy)
    if (blushFill) {
      const blush = clamp(o.blush, 0, 1)
      for (const side of [-1, 1]) {
        ctx.save()
        ctx.globalAlpha = blush
        ctx.translate(side * 0.52, -0.08)
        ctx.scale(0.17, 0.11)
        dot(0, 0, 1, 1, blushFill)
        ctx.restore()
      }
    }

    const lid = clamp(o.lid, 0, 1)
    ;[-1, 1].forEach((side, i) => {
      // Eye: a white, a dark iris that moves to look, and two fixed highlights.
      const s = o.eyeSize * (i === 0 ? 1 + o.eyeL : 1)
      // A wink closes one eye into the same arc as a smiling eye.
      const es = Math.max(clamp(o.eyeSmile, 0, 1), clamp(side < 0 ? -o.wink : o.wink, 0, 1))
      ctx.save()
      ctx.translate(side * 0.34, 0.08)
      ctx.scale(s, s * Math.max(0.06, o.eyeOpen))
      // Upper lid: a flat line across the eye. The tilt lowers its inner or outer end.
      const lidY = 0.142 - lid * 0.2
      const a = side * o.lidTilt
      const lidded = lid > 0.01 || Math.abs(o.lidTilt) > 0.01
      if (lidded) {
        const cut = new Path2D()
        cut.moveTo(-Math.cos(a), lidY - Math.sin(a))
        cut.lineTo(Math.cos(a), lidY + Math.sin(a))
        cut.lineTo(1, -1)
        cut.lineTo(-1, -1)
        cut.closePath()
        ctx.clip(cut)
      }
      // Smiling eye: the cheek covers the eye from below and leaves an arc.
      if (es > 0.01) {
        const cut = new Path2D()
        cut.rect(-1, -1, 2, 2)
        cut.ellipse(0, -0.34 + 0.24 * es, 0.2, 0.2, 0, 0, TAU)
        ctx.clip(cut, 'evenodd')
      }
      const ball = new Path2D()
      ball.ellipse(0, 0, 0.135, 0.142, 0, 0, TAU)
      ctx.fillStyle = S.eyeWhite
      ctx.fill(ball)
      ctx.clip(ball)
      const ix = o.lookX * 0.028
      const iy = o.lookY * 0.024
      ctx.translate(ix, iy)
      dot(0, 0, 0.112 * o.pupil, 0.118 * o.pupil, irisFill)
      dot(0, 0, 0.07 * o.pupil, 0.074 * o.pupil, S.pupil)
      ctx.translate(-ix, -iy)
      const shine = 1 + 0.5 * o.sparkle
      dot(-0.038, 0.045, 0.028 * shine, 0.028 * shine, S.shine)
      dot(0.036, -0.036, 0.013 * shine, 0.013 * shine, S.shine)
      if (es > 0.01) {
        // The arc that stays is dark, as a closed happy eye.
        ctx.globalAlpha = es
        dot(0, 0, 0.3, 0.3, S.line ? S.ink : '#2a1712')
        ctx.globalAlpha = 1
      }
      if (S.line) {
        // Half of this line is outside the eye and is cut off.
        ctx.strokeStyle = S.line
        ctx.lineWidth = S.lineW * 1.6
        ctx.stroke(ball)
      }
      if (lidded) {
        ctx.beginPath()
        ctx.moveTo(-Math.cos(a), lidY - Math.sin(a))
        ctx.lineTo(Math.cos(a), lidY + Math.sin(a))
        ctx.strokeStyle = S.ink
        ctx.lineWidth = 0.035
        ctx.stroke()
      }
      ctx.restore()

      if (o.tear > 0.02) {
        const r = clamp(o.tear, 0, 1)
        ctx.beginPath()
        ctx.ellipse(side * 0.35, 0.08 - 0.15 * s, 0.05 * r, 0.062 * r, 0, 0, TAU)
        ctx.fillStyle = plain ? S.fill : 'rgba(225,244,255,0.95)'
        ctx.fill()
        ctx.strokeStyle = S.line ?? '#6aaee0'
        ctx.lineWidth = 0.012
        ctx.stroke()
      }

      // Brow: a thin arc above the eye.
      ctx.save()
      ctx.translate(side * 0.33, 0.31 + o.browY + (i === 0 ? o.browL : 0) + (o.eyeOpen - 1) * 0.02 - lid * 0.03)
      ctx.rotate((i === 0 ? 1 : -1) * o.browTilt)
      ctx.beginPath()
      ctx.arc(0, -0.05, 0.06, Math.PI / 2 - 0.8, Math.PI / 2 + 0.8)
      ctx.strokeStyle = S.ink
      ctx.lineWidth = 0.02
      ctx.lineCap = 'round'
      ctx.stroke()
      ctx.restore()
    })

    ctx.save()
    ctx.translate(o.mouthX, -0.03)
    ctx.rotate(o.mouthTilt)
    drawMouth(o)
    ctx.restore()

    if (wear.includes('glasses')) {
      ctx.strokeStyle = S.line ?? '#3a2a2a'
      ctx.lineWidth = 0.03
      for (const side of [-1, 1]) {
        ctx.beginPath()
        ctx.arc(side * 0.34, 0.08, 0.175, 0, TAU)
        ctx.stroke()
      }
      ctx.beginPath()
      ctx.moveTo(-0.165, 0.1)
      ctx.quadraticCurveTo(0, 0.19, 0.165, 0.1)
      ctx.stroke()
    }
    ctx.restore() // end of the body clip and the face shift

    // The body outline goes over the face clip, so it is not cut in half.
    if (S.line) {
      ctx.strokeStyle = S.line
      ctx.lineWidth = S.lineW
      ctx.lineJoin = 'round'
      ctx.stroke(body)
      // A second, lighter line, as a pencil goes over a shape twice.
      if (S.guides && S.boil) {
        ctx.globalAlpha = 0.45
        ctx.stroke(outlines[(seed + 3) % outlines.length])
        ctx.globalAlpha = 1
      }
    }

    // Accessories on the body. They follow the face a little.
    if (wear.includes('ribbon')) {
      ctx.save()
      ctx.translate(0.8 + fx * 0.4, 0.55 + fy * 0.4)
      for (const side of [-1, 1]) {
        ctx.beginPath()
        ctx.ellipse(side * 0.2, 0, 0.24, 0.15, side * 0.35, 0, TAU)
        ctx.fillStyle = worn('#ff9dbb')
        ctx.fill()
        outline()
      }
      dot(0, 0, 0.09, 0.09, worn('#e2557f'))
      outline()
      ctx.restore()
    }
    if (wear.includes('sun-hat')) {
      ctx.save()
      ctx.translate(0.04 + fx * 0.3, 0.9 + fy * 0.2)
      ctx.rotate(-0.14)
      if (!plain) dot(0, -0.03, 0.95, 0.19, '#d9b877')
      dot(0, 0, 0.95, 0.18, worn('#efd49a'))
      outline()
      ctx.beginPath()
      ctx.ellipse(0, 0.02, 0.52, 0.44, 0, 0, Math.PI)
      ctx.closePath()
      ctx.fillStyle = worn('#efd49a')
      ctx.fill()
      outline()
      ctx.clip()
      ctx.fillStyle = S.line && plain ? S.line : '#e2557f'
      ctx.fillRect(-0.6, 0.02, 1.2, 0.11)
      ctx.restore()
    }

    // Marks: a sweat drop and sparkles.
    if (o.sweat > 0.02) {
      ctx.save()
      ctx.globalAlpha = clamp(o.sweat, 0, 1)
      ctx.translate(-0.74 + fx * 0.5, 0.6 + fy * 0.5)
      ctx.rotate(-0.3)
      ctx.beginPath()
      ctx.arc(0, 0, 0.07, (Math.PI * 5) / 6, TAU + Math.PI / 6)
      ctx.lineTo(0, 0.16)
      ctx.closePath()
      ctx.fillStyle = plain ? S.fill : '#eef9ff'
      ctx.fill()
      ctx.strokeStyle = S.line ?? '#6aaee0'
      ctx.lineWidth = 0.018
      ctx.lineJoin = 'round'
      ctx.stroke()
      ctx.restore()
    }
    if (o.sparkle > 0.02) {
      ;[
        [1.02, 0.98, 0.15],
        [-1.12, 0.72, 0.1],
        [1.3, 0.5, 0.07],
      ].forEach(([x, y, r], i) => {
        ctx.save()
        ctx.globalAlpha = clamp(o.sparkle, 0, 1) * (0.65 + 0.35 * Math.sin(now * 5 + i * 2))
        ctx.translate(x, y)
        ctx.beginPath()
        ctx.moveTo(0, r)
        ctx.quadraticCurveTo(0, 0, r, 0)
        ctx.quadraticCurveTo(0, 0, 0, -r)
        ctx.quadraticCurveTo(0, 0, -r, 0)
        ctx.quadraticCurveTo(0, 0, 0, r)
        ctx.fillStyle = S.spark
        ctx.fill()
        ctx.restore()
      })
    }

    // Paws in front of the body.
    for (const side of [-1, 1]) {
      if ((side < 0 ? o.handLF : o.handRF) <= 0.5) continue
      ctx.save()
      // The paws move with the face, so a paw on a cheek or an eye stays there.
      ctx.translate((side < 0 ? o.handLX : o.handRX) + fx, (side < 0 ? o.handLY : o.handRY) + fy)
      ctx.rotate(side * -0.25)
      if (S.offset) {
        ctx.save()
        ctx.translate(S.offset, -S.offset)
        dot(0, 0, 0.2, 0.175, pawFill)
        ctx.restore()
        ctx.beginPath()
        ctx.ellipse(0, 0, 0.2, 0.175, 0, 0, TAU)
      } else dot(0, 0, 0.2, 0.175, pawFill)
      ctx.strokeStyle = pawRim
      ctx.lineWidth = S.line ? S.lineW : 0.022
      ctx.stroke()
      ctx.restore()
    }
  }

  const poser = createPoser(canvas)
  let paused = false
  let raf = 0
  const frame = () => {
    draw(poser.step())
    raf = requestAnimationFrame(frame)
  }
  // Draw one frame now: a tab in the background gets no animation frames.
  draw(poser.step())
  raf = requestAnimationFrame(frame)

  return {
    set: poser.set,
    play: poser.play,
    pause(on) {
      if (on === paused) return
      paused = on
      cancelAnimationFrame(raf)
      if (!on) {
        poser.skip() // skip the paused time
        raf = requestAnimationFrame(frame)
      }
    },
    dispose() {
      cancelAnimationFrame(raf)
      poser.dispose()
      canvas.remove()
    },
  }
}
