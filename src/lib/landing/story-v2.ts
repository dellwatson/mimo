import type { Mood } from '@shared/types.ts'
import type { Attitude } from '@/lib/momo-attitudes'
import { playGesture, setPuppetMouth } from '@/state/mascot'
import { createAudio } from './audio-v2'
import { LINES, synthTake, type Kind, type Take } from './lines-v2'

// The engine of the story landing page (/landing). One tap starts it, and it
// plays to the end with no input:
//
//    0 s  calm      cards come in slowly; momo answers each one. Each word
//                   flies from its mouth and lands in the card.
//   13 s  short     more cards, mostly ads; short answers
//   25 s  loud      a flood; momo shouts, cards break
//   37 s  power-up  momo charges, then turns gold
//   41 s  rapid     one word per card
//   51 s  nonsense
//   55 s  finale    wind-up, a spinning torrent of words that breaks every
//                   card, a blast, then momo looks at the visitor, cracks the
//                   page with six words, the page falls apart, comes back
//                   together, and the story ends where it started.
//
// Cards and flying words are DOM elements that this file makes and moves.
// Sparks, shards, rings, cracks and the broken page are drawn on one canvas.
// The React page (src/pages/landing.tsx) gives the elements and shows momo.

export interface StoryHost {
  stage: HTMLElement
  /** Everything that shakes. */
  world: HTMLElement
  cards: HTMLElement
  words: HTMLElement
  fx: HTMLCanvasElement
  /** The box around momo, centred at 50% / 40% of the stage. */
  momo: HTMLElement
  aura: HTMLElement
  /** The parts of the headline. The torrent knocks them off one at a time. */
  heads: HTMLElement[]
  caption: HTMLElement
  /** momo's size in px. */
  size: number
  muted: boolean
  onPose(attitude: Attitude | undefined, mood: Mood): void
  onFur(id: string): void
  onEnd(): void
}

export interface Story {
  setMuted(on: boolean): void
  stop(): void
  /** Runs the story forward by this many seconds at once. For tests. */
  advance(seconds: number): void
}

type CardKind = Kind | 'ledger'
type CardState = 'wait' | 'typing' | 'dying' | 'held' | 'leaving' | 'dead'

interface Spring {
  x: number
  v: number
}

interface Card {
  el: HTMLElement
  reply: HTMLElement
  kind: CardKind
  bx: number
  by: number
  x: number
  y: number
  w: number
  h: number
  base: number
  scale: number
  pop: Spring
  kx: Spring
  ky: Spring
  rot: number
  seed: number
  born: number
  state: CardState
  words: number
  landed: number
  /** When the next step of this card happens. */
  at: number
  vy: number
  alpha: number
  hit?: { x: number; y: number }
  blastAt?: number
  chip: string
}

const TAU = Math.PI * 2
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
/** 0 below a, 1 above b, smooth between. */
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
const rnd = (a: number, b: number) => a + Math.random() * (b - a)
const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]
const S = (x = 0): Spring => ({ x, v: 0 })
function spring(s: Spring, target: number, hz: number, zeta: number, dt: number) {
  const w = TAU * hz
  const n = Math.max(1, Math.ceil(dt * 240))
  const h = dt / n
  for (let i = 0; i < n; i++) {
    s.v += (-w * w * (s.x - target) - 2 * zeta * w * s.v) * h
    s.x += s.v * h
  }
  return s.x
}

const PHASES = [
  { id: 'calm', at: 0, stage: 1, i0: 0, i1: 0.22 },
  { id: 'short', at: 13, stage: 2, i0: 0.26, i1: 0.46 },
  { id: 'loud', at: 25, stage: 3, i0: 0.5, i1: 0.8 },
  { id: 'powerup', at: 37, stage: 3, i0: 0.82, i1: 0.86 },
  { id: 'rapid', at: 41, stage: 4, i0: 0.86, i1: 0.94 },
  { id: 'nonsense', at: 51, stage: 5, i0: 0.96, i1: 1 },
  { id: 'finale', at: 55, stage: 5, i0: 1, i1: 1 },
] as const
const phaseAt = (id: (typeof PHASES)[number]['id']) => PHASES.find((p) => p.id === id)!.at

/** momo's spoken orders to the ledger card. Each one files the waiting reviews at once. */
const ORDERS = [
  { at: 5, line: 'p1-sort', fix: 2 },
  { at: 17, line: 'p2-all', fix: 4 },
  { at: 30, line: 'p3-every', fix: 6 },
  { at: 45, line: 'p4-nine', fix: 12, set: 9001 },
]

const CHARGE = 3.6
/** Seconds from the start of the finale. */
const FIN = { fire: 4.2, torrent: 4.55, end: 14.7 }
let windEnd = 4.5

// Card texts. The ads and the brand messages are invented. The reviews are samples.
const REVIEWS = [
  ['mo*****ka', 3, 'Good after sport, no sting with sweat. A little shine by evening.', 'combination skin', '8 weeks'],
  ['sun*******ly', 5, 'Light. It never ran into my eyes on a full day outside.', 'combination skin', '12 weeks'],
  ['ra******ni', 2, 'Too heavy for me in this weather. Shiny within an hour.', 'oily skin', '3 weeks'],
  ['ki****to', 4, 'No white cast. It pilled under my moisturizer twice.', 'sensitive skin', '4 weeks'],
  ['de*****wi', 5, 'The only one that never makes my cheeks sting.', 'sensitive skin', '20 weeks'],
  ['an***ya', 3, 'Fine on my cheeks, greasy on the T-zone. Cloudy days only.', 'combination skin', '5 weeks'],
  ['yu****na', 4, 'Stays on through the commute. Needs a real cleanser at night.', 'oily skin', '6 weeks'],
  ['pu***ri', 1, 'The fragrance made my cheeks itch. I stopped after a week.', 'sensitive skin', '1 week'],
  ['ha*****ko', 4, 'Hydrating. A slight tint that goes after a few minutes.', 'dry skin', '10 weeks'],
] as const
const ADS = [
  ['@glow.with.kay', 'Sponsored', 'BEST serum EVER!!'],
  ['@skin.by.rin', '#ad', 'Glass skin in 3 days'],
  ['@dewy.daily', 'Gifted', 'Holy grail. Run, do not walk.'],
  ['@lux.shelfie', 'Affiliate link', 'Obsessed. 10 out of 10.'],
  ['@the.glass.girl', 'Paid partnership', 'Changed my life overnight'],
  ['@bare.and.bright', '#ad', 'You NEED this. Link in bio.'],
  ['@serum.sam', 'Gifted', 'Unboxing! Already in love'],
  ['@pore.patrol', 'Sponsored', 'Code GLOW20 for 20% off'],
] as const
const ASKS = [
  ['Frank', 'does it pill under sunscreen?'],
  ['Lena', 'ok for sensitive skin?'],
  ['Jay', 'is it sticky in humid weather?'],
  ['Max', 'how long until it works?'],
  ['Noa', 'can I use it after sport?'],
] as const
const BRANDS = [
  ['Glowlab PR', 'We pay for 5 stars. Deal?'],
  ['Dewdrop Team', 'Can you hide the 2-star ones?'],
  ['Luxe Skin Co', 'Free box for a nice review?'],
] as const
const STAR = '★'

const KIND_COLOR: Record<CardKind, string> = { review: '#f4ece6', ad: '#ffd0d6', ask: '#dfe9ff', brand: '#ffe2b8', ledger: '#fff3c9' }

export function createStory(host: StoryHost): Story {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const audio = createAudio(host.muted)
  const ctx = host.fx.getContext('2d')!
  let W = 0
  let H = 0
  const resize = () => {
    const r = host.stage.getBoundingClientRect()
    W = r.width
    H = r.height
    const d = Math.min(window.devicePixelRatio || 1, 2)
    host.fx.width = Math.round(W * d)
    host.fx.height = Math.round(H * d)
    ctx.setTransform(d, 0, 0, d, 0, 0)
  }
  resize()
  window.addEventListener('resize', resize)

  const phone = () => W < 640
  /** The size of a card on this screen. */
  const unit = () => clamp(Math.min(W / 1100, H / 760), 0.72, 1)
  const R0 = host.size / 2
  const home = () => ({ x: W / 2, y: H * 0.4 })

  // ---- time ---------------------------------------------------------------
  let now = 0
  /** Story time. It starts when the clips are loaded. */
  let R = 0
  let z = 0
  let live = false
  let raf = 0
  let last = performance.now()
  const timers: { at: number; fn: () => void }[] = []
  const after = (s: number, fn: () => void) => timers.push({ at: now + s, fn })

  /** The finale step. */
  let B: null | 'windup' | 'fire' | 'blast' | 'stare' | 'cracking' | 'shattered' | 'rebuilding' | 'after' = null
  /** The power-up. */
  let V: null | 'charge' | 'on' = null
  let aura = 0
  let trauma = 0
  let flash = 0
  let spin = 0
  let angle = -Math.PI / 2

  const phase = () => {
    let p: (typeof PHASES)[number] = PHASES[0]
    for (const q of PHASES) if (R >= q.at) p = q
    return p
  }
  function intensity() {
    if (B) return B === 'after' ? 0 : 1
    const p = phase()
    const next = PHASES[PHASES.indexOf(p) + 1]
    const len = next ? next.at - p.at : 1
    return lerp(p.i0, p.i1, clamp((R - p.at) / len, 0, 1))
  }

  // ---- voice --------------------------------------------------------------
  const takes: Record<string, Take[]> = {}
  for (const [id, l] of Object.entries(LINES)) takes[id] = [synthTake(l.text, l.style)]
  const turn: Record<string, number> = {}
  const take = (id: string) => takes[id][(turn[id] = (turn[id] ?? -1) + 1) % takes[id].length]
  const recent: string[] = []
  function lineFor(stage: number, kind: CardKind) {
    const all = Object.keys(LINES).filter((id) => LINES[id].stage === String(stage))
    const fresh = all.filter((id) => !recent.includes(id))
    const fit = fresh.filter((id) => LINES[id].kinds?.includes(kind as Kind))
    const any = fresh.filter((id) => !LINES[id].kinds?.length)
    const from = fit.length && Math.random() < 0.85 ? fit : any.length ? any : fresh.length ? fresh : all
    const id = pick(from)
    recent.unshift(id)
    recent.length = Math.min(recent.length, 4)
    return take(id)
  }

  let voice: { env: number[]; start: number; level: number } | null = null
  function say(t: Take, level = 1, gain = 1) {
    audio.voice(t, gain)
    voice = { env: t.env, start: now, level }
  }
  function mouth() {
    if (!voice) return 0
    const f = (now - voice.start) * 50
    const i = Math.floor(f)
    if (i < 0 || i >= voice.env.length) return 0
    return (lerp(voice.env[i], voice.env[i + 1] ?? 0, f % 1) / 99) * voice.level
  }
  setPuppetMouth(mouth)

  async function loadVoice() {
    try {
      const res = await fetch('/landing/voice/manifest.json')
      if (!res.ok || !res.headers.get('content-type')?.includes('json')) return
      const made = (await res.json()) as Record<string, Take[]>
      const files: string[] = []
      for (const [id, list] of Object.entries(made)) {
        if (!takes[id] || !list.length) continue
        takes[id] = list
        for (const t of list) if (t.file) files.push(t.file)
      }
      await audio.preload(files)
    } catch {
      // No clips yet: the story plays with captions and sound effects only.
    }
  }

  // ---- momo ---------------------------------------------------------------
  let posed = ''
  const pose = (a: Attitude | undefined, m: Mood) => {
    if (posed === `${a}|${m}`) return
    posed = `${a}|${m}`
    host.onPose(a, m)
  }
  const G = {
    phase: 'idle' as 'idle' | 'look' | 'windup' | 'speak' | 'pause' | 'hold',
    t: 0,
    queue: [] as { text: string; at: number; target: Card }[],
    target: null as Card | null,
    take: null as Take | null,
    stage: 1,
    start: 0,
    lastWord: 0,
    dir: { x: 0, y: 1 },
  }
  const M = { stretch: S(), lx: S(), ly: S(), tilt: S(), zoom: S(1) }
  const momoAt = () => {
    const h = home()
    return { x: h.x + M.lx.x, y: h.y + M.ly.x }
  }
  const mouthAt = () => {
    const m = momoAt()
    return { x: m.x, y: m.y + R0 * 0.16 }
  }

  // ---- canvas effects -----------------------------------------------------
  interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; hot: boolean }
  interface Ring { x: number; y: number; r: number; max: number; width: number; age: number; life: number }
  interface Shard { pts: number[]; x: number; y: number; vx: number; vy: number; ang: number; va: number; life: number; color: string }
  const sparks: Spark[] = []
  const rings: Ring[] = []
  const shards: Shard[] = []
  const cracks: { x: number; y: number; rays: number[][]; big: boolean }[] = []
  /** The page as pieces of glass, after the last word. */
  let page: { snap: HTMLCanvasElement; bits: { pts: number[]; cx: number; cy: number; ox: number; oy: number; ang: number; vx: number; vy: number; va: number; sx: number; sy: number; sa: number }[]; back: number } | null = null

  function burst(x: number, y: number, dx: number, dy: number, n: number, power: number) {
    if (reduced) n = Math.ceil(n / 4)
    for (let i = 0; i < n && sparks.length < 900; i++) {
      const a = Math.atan2(dy, dx) + rnd(-1.1, 1.1)
      const v = rnd(120, 520) * (0.5 + power)
      const life = rnd(0.25, 0.7)
      sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life, size: rnd(1, 2.4), hot: power > 0.5 })
    }
  }
  const ring = (x: number, y: number, max: number, width: number, life = 0.6, age = 0) => rings.push({ x, y, r: 0, max, width, age, life })
  const shake = (t: number) => {
    if (!reduced) trauma = Math.min(1, trauma + t)
  }

  function addCrack(x: number, y: number, big: boolean) {
    const rays: number[][] = []
    const n = big ? 26 : 12
    for (let i = 0; i < n; i++) {
      let a = (i / n) * TAU + rnd(-0.2, 0.2)
      let px = x
      let py = y
      const pts = [px, py]
      const len = rnd(60, 190) * (big ? 4.5 : 1) * unit()
      const seg = big ? 7 : 4
      for (let k = 0; k < seg; k++) {
        a += rnd(-0.28, 0.28)
        px += (Math.cos(a) * len) / seg
        py += (Math.sin(a) * len) / seg
        pts.push(px, py)
      }
      rays.push(pts)
    }
    cracks.push({ x, y, rays, big })
  }

  function drawCracks(c: CanvasRenderingContext2D) {
    c.lineCap = 'round'
    for (const k of cracks) {
      c.strokeStyle = 'rgba(255,255,255,0.8)'
      c.lineWidth = k.big ? 1.6 : 1.1
      c.beginPath()
      for (const r of k.rays) {
        c.moveTo(r[0], r[1])
        for (let i = 2; i < r.length; i += 2) c.lineTo(r[i], r[i + 1])
      }
      c.stroke()
      // Short lines across the rays, near the hit.
      c.strokeStyle = 'rgba(255,255,255,0.45)'
      c.lineWidth = 0.8
      c.beginPath()
      for (let i = 0; i < k.rays.length; i++) {
        const a = k.rays[i]
        const b = k.rays[(i + 1) % k.rays.length]
        for (const j of [2, 4]) {
          if (a[j] === undefined || b[j] === undefined) continue
          c.moveTo(a[j], a[j + 1])
          c.lineTo(b[j], b[j + 1])
        }
      }
      c.stroke()
    }
  }

  /** Breaks the page into glass. The picture on the pieces is the background, the headline and the cracks. */
  function shatterPage(ix: number, iy: number) {
    const snap = document.createElement('canvas')
    snap.width = Math.round(W)
    snap.height = Math.round(H)
    const c = snap.getContext('2d')!
    const g = c.createRadialGradient(W / 2, H * 0.4, 0, W / 2, H * 0.4, Math.hypot(W, H) * 0.7)
    g.addColorStop(0, '#5a1830')
    g.addColorStop(0.55, '#2a0d1b')
    g.addColorStop(1, '#12070d')
    c.fillStyle = g
    c.fillRect(0, 0, W, H)
    const box = host.stage.getBoundingClientRect()
    for (const h of host.heads) {
      const r = h.getBoundingClientRect()
      const cs = getComputedStyle(h)
      c.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
      c.fillStyle = cs.color
      c.textBaseline = 'middle'
      c.fillText(h.textContent ?? '', r.left - box.left, r.top - box.top + r.height / 2)
    }
    drawCracks(c)

    const cols = phone() ? 6 : 11
    const rows = Math.max(3, Math.round((cols * H) / W))
    const grid: number[][] = []
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const edge = i === 0 || j === 0 || i === cols || j === rows
        grid.push([((i + (edge ? 0 : rnd(-0.38, 0.38))) / cols) * W, ((j + (edge ? 0 : rnd(-0.38, 0.38))) / rows) * H])
      }
    const at = (i: number, j: number) => grid[j * (cols + 1) + i]
    const bits: NonNullable<typeof page>['bits'] = []
    const far = Math.hypot(W, H)
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const a = at(i, j)
        const b = at(i + 1, j)
        const d = at(i + 1, j + 1)
        const e = at(i, j + 1)
        for (const t of Math.random() < 0.5 ? [[a, b, d], [a, d, e]] : [[a, b, e], [b, d, e]]) {
          const cx = (t[0][0] + t[1][0] + t[2][0]) / 3
          const cy = (t[0][1] + t[1][1] + t[2][1]) / 3
          const dx = cx - ix
          const dy = cy - iy
          const len = Math.hypot(dx, dy) || 1
          const v = rnd(260, 900) * (1.2 - len / far)
          bits.push({ pts: t.flat(), cx, cy, ox: 0, oy: 0, ang: 0, vx: (dx / len) * v, vy: (dy / len) * v - 120, va: rnd(-3, 3), sx: 0, sy: 0, sa: 0 })
        }
      }
    page = { snap, bits, back: -1 }
    host.stage.dataset.broken = 'true'
  }

  function drawFx(dt: number) {
    ctx.clearRect(0, 0, W, H)

    if (page) {
      const p = page
      const back = p.back >= 0
      if (back) p.back = Math.min(1, p.back + dt / 1.8)
      const e = back ? p.back * p.back * (3 - 2 * p.back) : 0
      for (const b of p.bits) {
        if (back) {
          b.ox = lerp(b.sx, 0, e)
          b.oy = lerp(b.sy, 0, e)
          b.ang = lerp(b.sa, 0, e)
        } else {
          b.vy += 520 * dt
          b.vx *= 1 - 0.4 * dt
          b.ox = clamp(b.ox + b.vx * dt, -W * 1.5, W * 1.5)
          b.oy = clamp(b.oy + b.vy * dt, -H * 1.5, H * 2)
          b.ang += b.va * dt
        }
        if (b.oy > H * 1.4 && !back) continue
        ctx.save()
        ctx.translate(b.cx + b.ox, b.cy + b.oy)
        ctx.rotate(b.ang)
        ctx.translate(-b.cx, -b.cy)
        ctx.beginPath()
        ctx.moveTo(b.pts[0], b.pts[1])
        ctx.lineTo(b.pts[2], b.pts[3])
        ctx.lineTo(b.pts[4], b.pts[5])
        ctx.closePath()
        ctx.save()
        ctx.clip()
        ctx.drawImage(p.snap, 0, 0, W, H)
        ctx.restore()
        ctx.strokeStyle = `rgba(255,255,255,${back ? 0.5 * (1 - e) : 0.5})`
        ctx.lineWidth = 1
        ctx.stroke()
        ctx.restore()
      }
    } else if (cracks.length) drawCracks(ctx)

    for (let i = shards.length - 1; i >= 0; i--) {
      const s = shards[i]
      s.life -= dt
      if (s.life <= 0) {
        shards.splice(i, 1)
        continue
      }
      s.vy += 900 * dt
      s.x += s.vx * dt
      s.y += s.vy * dt
      s.ang += s.va * dt
      ctx.save()
      ctx.translate(s.x, s.y)
      ctx.rotate(s.ang)
      ctx.globalAlpha = clamp(s.life * 2.2, 0, 1)
      ctx.fillStyle = s.color
      ctx.beginPath()
      ctx.moveTo(s.pts[0], s.pts[1])
      ctx.lineTo(s.pts[2], s.pts[3])
      ctx.lineTo(s.pts[4], s.pts[5])
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
    ctx.globalAlpha = 1

    ctx.globalCompositeOperation = 'lighter'
    ctx.lineCap = 'round'
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i]
      s.life -= dt
      if (s.life <= 0) {
        sparks.splice(i, 1)
        continue
      }
      s.vy += 700 * dt
      s.vx *= 1 - 1.5 * dt
      s.x += s.vx * dt
      s.y += s.vy * dt
      const a = s.life / s.max
      ctx.strokeStyle = s.hot ? `rgba(255,${Math.round(150 + 90 * a)},${Math.round(60 * a)},${a})` : `rgba(255,235,220,${a})`
      ctx.lineWidth = s.size
      ctx.beginPath()
      ctx.moveTo(s.x, s.y)
      ctx.lineTo(s.x - s.vx * 0.03, s.y - s.vy * 0.03)
      ctx.stroke()
    }
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i]
      r.age += dt
      if (r.age < 0) continue
      const t = r.age / r.life
      if (t >= 1) {
        rings.splice(i, 1)
        continue
      }
      r.r = r.max * (1 - (1 - t) ** 3)
      ctx.strokeStyle = `rgba(255,236,200,${(1 - t) * 0.9})`
      ctx.lineWidth = r.width * (1 - t * 0.6)
      ctx.beginPath()
      ctx.arc(r.x, r.y, r.r, 0, TAU)
      ctx.stroke()
    }
    ctx.globalCompositeOperation = 'source-over'
    if (flash > 0.01) {
      ctx.fillStyle = `rgba(255,248,235,${Math.min(1, flash)})`
      ctx.fillRect(0, 0, W, H)
      flash *= Math.exp(-dt * 7)
    }
  }

  // ---- cards --------------------------------------------------------------
  const cards: Card[] = []
  const counts = { filed: 0, ads: 0, points: 0 }
  let ledger: Card | null = null
  let order: (typeof ORDERS)[number] | null = null
  let orderAt = 0
  let spawnAcc = 0
  let serial = 0

  const stars = (n: number) => `<span class="l2-stars">${STAR.repeat(n)}<i>${STAR.repeat(5 - n)}</i></span>`
  function build(kind: CardKind): { html: string; chip: string } {
    const i = serial++
    if (kind === 'review') {
      const r = REVIEWS[i % REVIEWS.length]
      return {
        chip: r[3],
        html: `<div class="l2-head"><span class="l2-ava" style="--h:${(i * 67) % 360}"></span><b>${r[0]}</b>${stars(r[1])}</div><p>${r[2]}</p><div class="l2-chips"><span>${r[3]}</span><span>${r[4]}</span></div>`,
      }
    }
    if (kind === 'ad') {
      const a = ADS[i % ADS.length]
      return { chip: '', html: `<div class="l2-head"><span class="l2-ava" style="--h:${(i * 41 + 320) % 360}"></span><b>${a[0]}</b><em>${a[1]}</em></div><p class="l2-claim">${a[2]}</p>${stars(5)}` }
    }
    if (kind === 'ask') {
      const a = ASKS[i % ASKS.length]
      return { chip: '', html: `<div class="l2-head"><span class="l2-ava" style="--h:${(i * 53 + 200) % 360}"></span><b>${a[0]}</b><em>question</em></div><p class="l2-bubble">${a[1]}</p>` }
    }
    if (kind === 'brand') {
      const a = BRANDS[i % BRANDS.length]
      return { chip: '', html: `<div class="l2-head"><span class="l2-ava l2-sq" style="--h:${(i * 31 + 30) % 360}"></span><b>${a[0]}</b><em>brand</em></div><p class="l2-bubble">${a[1]}</p>` }
    }
    return { chip: '', html: `<div class="l2-head"><span class="l2-dot"></span><b>momo reviews</b><em class="l2-count"></em></div><div class="l2-status">Listening</div>` }
  }

  function place(w: number, h: number, want?: { x: number; y: number }) {
    const hw = w / 2 + 10
    const hh = h / 2 + 10
    const m = home()
    const crowd = 0.45 * smooth(0.35, 0.85, z)
    // On a phone momo fills the width, so the cards may come closer.
    const keep = R0 * (phone() ? lerp(1.0, 0.8, crowd * 2) : lerp(1.45, 0.95, crowd * 2))
    for (let i = 0; i < 80; i++) {
      const x = want && i === 0 ? want.x : rnd(hw + 6, Math.max(hw + 6, W - hw - 6))
      const y = want && i === 0 ? want.y : rnd(hh + 64, Math.max(hh + 64, H - hh - 14))
      const dx = Math.max(Math.abs(x - m.x) - hw, 0)
      const dy = Math.max(Math.abs(y - m.y) - hh, 0)
      if (Math.hypot(dx, dy) < keep) continue
      let over = 0
      for (const c of cards) {
        if (c.state === 'dead') continue
        const ox = Math.min(x + hw, c.bx + c.w / 2) - Math.max(x - hw, c.bx - c.w / 2)
        const oy = Math.min(y + hh, c.by + c.h / 2) - Math.max(y - hh, c.by - c.h / 2)
        if (ox > 0 && oy > 0 && ox * oy > hw * hh * 4 * crowd * 0.6 + 40) over++
      }
      if (over === 0 || (crowd > 0.3 && i > 30) || i > 70) return { x, y }
    }
    return null
  }

  function kindNow(): Kind {
    const ads = lerp(0.22, 0.62, smooth(0.1, 0.7, z))
    const r = Math.random()
    if (r < ads) return 'ad'
    if (r < ads + 0.08) return 'brand'
    if (r < ads + 0.08 + 0.16) return 'ask'
    return 'review'
  }

  function spawn(kind: CardKind = kindNow(), want?: { x: number; y: number }) {
    const max = phone() ? 9 : 24
    if (kind !== 'ledger' && cards.filter((c) => c.state !== 'dead').length >= max) return null
    const el = document.createElement('div')
    el.className = `l2-card l2-${kind}`
    const made = build(kind)
    el.innerHTML = `${made.html}<div class="l2-reply"></div>`
    host.cards.append(el)
    const base = unit() * (kind === 'ledger' ? 1.08 : 1)
    const w = el.offsetWidth * base
    const h = (el.offsetHeight + 26) * base
    const at = place(w, h, want) ?? (want ? { x: clamp(want.x, w / 2 + 8, W - w / 2 - 8), y: clamp(want.y, h / 2 + 64, H - h / 2 - 8) } : null)
    if (!at) {
      el.remove()
      return null
    }
    const side = at.x > W / 2 ? 1 : -1
    const c: Card = {
      el, reply: el.querySelector('.l2-reply')!, kind, bx: at.x, by: at.y, x: at.x, y: at.y, w, h, base, scale: 0,
      pop: S(0), kx: S(side * lerp(26, 70, z)), ky: S(-lerp(10, 24, z)), rot: rnd(-1, 1) * 0.05 * (0.3 + z),
      seed: Math.random() * 100, born: now, state: kind === 'ledger' ? 'held' : 'wait', words: 0, landed: 0, at: 0, vy: 0, alpha: 0, chip: made.chip,
    }
    cards.push(c)
    if (!B) audio.sfx('pop', lerp(0.9, 0.5, z), rnd(0.9, 1.15))
    return c
  }

  function stamp(c: Card, text: string, tone: 'good' | 'bad' | 'plain') {
    const s = document.createElement('div')
    s.className = `l2-stamp l2-${tone}`
    s.textContent = text
    c.el.append(s)
  }

  function showLedger(status?: string, done = false) {
    if (!ledger) return
    ledger.el.querySelector('.l2-count')!.textContent = `${counts.filed.toLocaleString('en-US')} filed · ${counts.ads} ads out · ${counts.points.toLocaleString('en-US')} points`
    if (status !== undefined) {
      const el = ledger.el.querySelector<HTMLElement>('.l2-status')!
      el.textContent = status
      el.dataset.done = String(done)
    }
  }

  /** Breaks a card into pieces that fly off. */
  function shatter(c: Card, power = 1) {
    if (c.state === 'dead') return
    c.state = 'dead'
    c.el.remove()
    audio.sfx('shatter', lerp(0.45, 0.85, z), rnd(0.85, 1.15))
    if (power > 0.8) audio.sfx('boom', lerp(0.15, 0.5, z) * power, rnd(0.9, 1.2))
    const m = momoAt()
    const d = c.hit ?? { x: c.x - m.x, y: c.y - m.y }
    const len = Math.hypot(d.x, d.y) || 1
    const ux = d.x / len
    const uy = d.y / len
    const cols = reduced ? 3 : Math.round(clamp(6 + 3 * z, 5, 9))
    const rows = Math.max(2, Math.round((cols * c.h) / c.w))
    const speed = lerp(380, 900, z) * power
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        if (shards.length > 700) break
        const lx = ((i + 0.5) / cols - 0.5) * c.w
        const ly = ((j + 0.5) / rows - 0.5) * c.h
        const sz = (c.w / cols) * rnd(0.5, 0.95)
        const v = speed * rnd(0.5, 1.25)
        const nx = lx / (c.w / 2)
        const ny = ly / (c.h / 2)
        const nl = Math.hypot(nx, ny) + 0.25
        shards.push({
          pts: [rnd(-sz, 0), rnd(-sz, 0), rnd(0, sz), rnd(-sz, 0), rnd(-sz / 2, sz / 2), rnd(0, sz)],
          x: c.x + lx, y: c.y + ly,
          vx: ((nx / nl) * 0.85 + ux * 0.8 + rnd(-0.25, 0.25)) * v,
          vy: ((ny / nl) * 0.85 + uy * 0.8 + rnd(-0.25, 0.25) - 0.1) * v,
          ang: rnd(0, TAU), va: rnd(-9, 9), life: rnd(0.6, 1.3), color: KIND_COLOR[c.kind],
        })
      }
    burst(c.x, c.y, ux, uy, Math.round(lerp(6, 22, z)), z)
    ring(c.x, c.y, Math.max(c.w, c.h) * 0.9, 2, 0.4)
    shake(0.1 * z * power)
  }

  /** A filed review, or an answered question: it shows its stamp, then goes up and out. */
  function resolve(c: Card, text: string, tone: 'good' | 'plain') {
    c.el.classList.remove('l2-on')
    stamp(c, text, tone)
    c.state = 'held'
    c.at = now + lerp(0.7, 0.3, z)
    c.pop.v += 4
    ring(c.x, c.y, Math.max(c.w, c.h) * 0.7, 1.6, 0.5)
    audio.sfx('ok', lerp(0.6, 0.35, z), rnd(0.95, 1.1))
  }

  function finish(c: Card, i: number, dir: { x: number; y: number }) {
    if (c.kind === 'ledger') return submit(c)
    c.el.classList.remove('l2-on')
    if (c.kind === 'ad' || c.kind === 'brand') {
      counts.ads++
      stamp(c, c.kind === 'ad' ? 'Ad. Out.' : 'Declined', 'bad')
      c.state = 'dying'
      c.at = now + lerp(0.5, 0.1, smooth(0.2, 0.9, i))
      c.hit = dir
    } else if (c.kind === 'review') {
      counts.filed++
      counts.points += 20
      if (Math.random() < smooth(0.5, 1, i) * 0.6) {
        stamp(c, 'Filed', 'good')
        c.state = 'dying'
        c.at = now + 0.12
        c.hit = dir
      } else resolve(c, 'Filed · +20 points', 'good')
    } else resolve(c, 'Answered', 'plain')
    showLedger()
  }

  /** The order is in the ledger: it files the waiting reviews, all at once. */
  function submit(c: Card) {
    const o = order
    c.state = 'held'
    c.el.classList.remove('l2-on')
    c.pop.v += 3
    audio.sfx('send', 0.9)
    const loud = G.stage >= 3
    after(0.35, () => {
      c.reply.textContent = ''
      showLedger('Sorting…')
    })
    after(loud ? 0.7 : 1.3, () => {
      const list = cards.filter((k) => k.kind === 'review' && k.state === 'wait').sort((a, b) => a.born - b.born).slice(0, o?.fix ?? 2)
      list.forEach((k, n) =>
        after(n * (loud ? 0.08 : 0.22), () => {
          if (k.state !== 'wait') return
          counts.filed++
          counts.points += 20
          resolve(k, `Filed · ${k.chip}`, 'good')
          showLedger()
        }),
      )
      after(list.length * (loud ? 0.08 : 0.22) + 0.2, () => {
        if (o?.set) {
          counts.filed = o.set
          counts.points = o.set * 20
        }
        showLedger(list.length ? `${list.length} filed` : 'All filed', true)
        order = null
      })
    })
  }

  function updateCards(dt: number) {
    for (let n = cards.length - 1; n >= 0; n--) {
      const c = cards[n]
      if (c.state === 'dead') {
        cards.splice(n, 1)
        continue
      }
      if (c.blastAt !== undefined && now >= c.blastAt) {
        shatter(c, 1.3)
        continue
      }
      if (c.state === 'dying' && now >= c.at) {
        shatter(c)
        continue
      }
      if (c.state === 'held' && c.kind !== 'ledger' && now >= c.at) {
        c.state = 'leaving'
        audio.sfx('send', 0.45, rnd(0.95, 1.1))
      }
      spring(c.pop, 1, lerp(3.2, 5, z), lerp(0.55, 0.4, z), dt)
      spring(c.kx, 0, 7, 0.4, dt)
      spring(c.ky, 0, 7, 0.4, dt)
      if (c.state === 'leaving') {
        c.vy -= 2600 * dt
        c.by += c.vy * dt
        c.alpha -= dt * 3.2
        if (c.alpha <= 0) {
          c.state = 'dead'
          c.el.remove()
          continue
        }
      } else c.alpha = clamp(c.pop.x * 1.6, 0, 1)
      const jit = reduced ? 0 : (z ** 2.5 * 3 + (B === 'windup' ? 4 : 0)) * (c.state === 'wait' ? 1 : 0.4)
      c.x = c.bx + c.kx.x + Math.sin(now * 0.8 + c.seed) * 1.5 + Math.sin(now * 53 + c.seed) * jit
      c.y = c.by + c.ky.x + Math.sin(now * 1.1 + c.seed * 2) * 2 + Math.cos(now * 47 + c.seed) * jit
      c.scale = c.base * lerp(0.9, 1, clamp(c.pop.x, 0, 1.2)) * (c.pop.x > 1 ? 1 + (c.pop.x - 1) * 0.3 : 1)
      c.el.style.opacity = String(c.alpha)
      c.el.style.transform = `translate(${c.x}px, ${c.y}px) translate(-50%, -50%) rotate(${c.rot + c.kx.x * 0.0006}rad) scale(${c.scale})`
    }
  }

  // ---- words --------------------------------------------------------------
  /** A word leaves momo's mouth and flies to a card, or to a point on the screen. */
  function fly(text: string, target: Card | null, o: { point?: { x: number; y: number }; i?: number; size?: number; onPop?: () => void; stay?: number } = {}) {
    const i = o.i ?? z
    const from = mouthAt()
    const to = target ? { x: target.x, y: target.y + target.h * 0.28 } : o.point!
    const dx = to.x - from.x
    const dy = to.y - from.y
    const len = Math.hypot(dx, dy) || 1
    const dur = lerp(0.3, 0.13, i)
    const el = document.createElement('span')
    el.className = 'l2-fly'
    el.textContent = text
    el.style.fontSize = `${o.size ?? lerp(15, 40, smooth(0.2, 1, i)) * unit()}px`
    if (i > 0.45) el.dataset.hot = 'true'
    host.words.append(el)
    const a = clamp(Math.atan2(dy, dx), -0.5, 0.5) * (dx < 0 ? -0.4 : 0.4)
    el.animate(
      [
        { transform: `translate(${from.x}px, ${from.y}px) translate(-50%, -50%) rotate(${a}rad) scale(0.3)`, opacity: 0.6 },
        { transform: `translate(${to.x}px, ${to.y}px) translate(-50%, -50%) rotate(${a * 0.3}rad) scale(1)`, opacity: 1 },
      ],
      { duration: dur * 1000, easing: 'cubic-bezier(0.5, 0, 0.9, 0.6)', fill: 'forwards' },
    )
    after(dur, () => {
      const dir = { x: dx / len, y: dy / len }
      if (target) {
        el.remove()
        land(target, text, i, dir)
      } else {
        el.animate([{ opacity: 1 }, { opacity: 0, scale: '1.5' }], { duration: (o.stay ?? 0.35) * 1000, easing: 'ease-out', fill: 'forwards', composite: 'add' }).onfinish = () => el.remove()
        if (i >= 0.3) burst(to.x, to.y, dir.x, dir.y, Math.round(lerp(4, 16, i)), i)
        o.onPop?.()
      }
    })
  }

  function land(c: Card, text: string, i: number, dir: { x: number; y: number }) {
    if (c.state !== 'typing') return
    const w = document.createElement('span')
    w.className = 'l2-rw'
    w.textContent = `${text} `
    c.reply.append(w)
    c.landed++
    audio.sfx('tick', lerp(0.6, 0.4, i), rnd(0.85, 1.2))
    if (i > 0.4) audio.sfx('hit', smooth(0.4, 1, i) * 0.7, rnd(0.9, 1.1))
    const kick = i < 0.3 ? 18 : lerp(40, 520, i)
    c.kx.v += dir.x * kick
    c.ky.v += dir.y * kick
    if (i >= 0.3) burst(c.x, c.y + c.h * 0.28, dir.x, dir.y, Math.round(lerp(3, 14, i)), i)
    if (i > 0.45) shake(0.07 * i * i)
    if (c.landed >= c.words) finish(c, i, dir)
  }

  function setCaption(t: Take | null) {
    host.caption.replaceChildren()
    host.caption.dataset.on = String(!!t)
    if (!t) return
    t.words.forEach((w) => {
      const s = document.createElement('span')
      s.textContent = `${w.text} `
      host.caption.append(s)
      after(w.t, () => (s.dataset.on = 'true'))
    })
    after(t.dur + 0.5, () => {
      if (host.caption.firstChild && host.caption.dataset.on === 'true' && host.caption.textContent?.startsWith(t.words[0].text)) host.caption.dataset.on = 'false'
    })
  }

  // ---- the speaker --------------------------------------------------------
  const waiting = (c: Card) => c.state === 'wait' && c.kind !== 'ledger'
  function oldest() {
    let best: Card | null = null
    for (const c of cards) if (waiting(c) && now - c.born > lerp(0.5, 0.12, z) && (!best || c.born < best.born)) best = c
    return best
  }

  function speak(c: Card, t: Take, stage: number, single = false) {
    let list = [c]
    if (stage >= 4 && !single) list = [c, ...cards.filter((k) => waiting(k) && k !== c).sort((a, b) => a.born - b.born)].slice(0, t.words.length)
    for (const k of list) {
      k.state = 'typing'
      k.words = 0
      k.landed = 0
      k.reply.textContent = ''
      k.el.classList.add('l2-on')
      k.el.classList.toggle('l2-loud', stage >= 3)
    }
    G.queue = t.words.map((w, n) => {
      const target = list[Math.min(n, list.length - 1)]
      target.words++
      return { text: w.text, at: w.t, target }
    })
    G.target = c
    G.take = t
    G.stage = stage
    G.phase = 'look'
    G.t = 0
  }

  function face(dt: number) {
    G.t += dt
    let stretch = 0
    let lunge = 0
    const m = home()
    const look = G.target && G.target.state !== 'dead' ? G.target : null
    if (look) {
      const dx = look.x - m.x
      const dy = look.y - m.y
      const len = Math.hypot(dx, dy) || 1
      G.dir = { x: dx / len, y: dy / len }
    } else if (B === 'stare' || B === 'cracking') G.dir = { x: 0, y: 0.6 }

    if (!B && V !== 'charge') {
      const stage = phase().stage
      if (G.phase === 'idle') {
        const o = ORDERS[orderAt]
        if (o && ledger?.state === 'held' && !order && R >= o.at) {
          orderAt++
          order = o
          showLedger('')
          speak(ledger, take(o.line), Number(LINES[o.line].stage[1]), true)
        } else {
          const c = oldest()
          if (c) speak(c, lineFor(stage, c.kind), stage)
        }
        pose(stage === 1 ? 'at-ease' : stage === 2 ? 'doubtful' : 'determined', stage === 1 ? 'happy' : stage === 2 ? 'curious' : 'concerned')
      } else if (G.phase === 'look') {
        if (G.t > (G.stage >= 4 ? 0.02 : lerp(0.45, 0.06, z))) {
          G.phase = 'windup'
          G.t = 0
        }
      } else if (G.phase === 'windup') {
        const len = G.stage >= 4 ? 0.05 : lerp(0.22, 0.13, z)
        const a = clamp(G.t / len, 0, 1)
        stretch = -lerp(0.04, 0.18, z) * a
        lunge = -lerp(4, 16, z) * a
        if (G.t >= len) {
          G.phase = 'speak'
          G.t = 0
          G.lastWord = -1
          G.start = now
          say(G.take!, 1, lerp(0.9, 1.1, z))
          M.stretch.v += lerp(0.5, 4, z)
          if (G.stage === 3) playGesture('squish')
          if (z > 0.5) shake(0.08 * z)
          const k = G.target?.kind
          if (G.stage === 1) pose(k === 'ad' ? 'curious' : k === 'brand' ? 'doubtful' : k === 'ask' ? 'idea' : 'pleased', k === 'ad' || k === 'brand' ? 'curious' : 'happy')
          else if (G.stage === 2) pose('unimpressed', 'curious')
          else pose('determined', 'concerned')
        }
      } else if (G.phase === 'speak') {
        stretch = lerp(0.02, 0.13, z)
        lunge = lerp(3, 12, z)
        const since = now - G.start
        while (G.queue.length && since >= G.queue[0].at) {
          const q = G.queue.shift()!
          if (q.target.state === 'typing') {
            fly(q.text, q.target)
            G.target = q.target
          }
          G.lastWord = q.at
        }
        const rest = G.target?.kind === 'ledger' ? G.take!.dur - G.lastWord : lerp(G.take!.dur - G.lastWord, 0.06, smooth(0.55, 0.85, z))
        if (!G.queue.length && since - G.lastWord > rest) {
          G.phase = 'pause'
          G.t = 0
        }
      } else if (G.phase === 'pause') {
        const o = ORDERS[orderAt]
        const soon = o && R >= o.at && !order
        if (G.t > (soon ? 0.3 : G.stage >= 4 ? 0.02 : lerp(1, 0.1, z))) {
          G.phase = 'idle'
          G.t = 0
          G.target = null
        }
      }
    }

    let zoom = 1
    let tremble = reduced ? 0 : z ** 3 * 4 + (G.phase === 'speak' ? z * 2 : 0)
    let wobble = 0
    if (V === 'charge') {
      const e = clamp(G.t / CHARGE, 0, 1)
      stretch = -0.25 * smooth(0, 0.3, e) + 0.25 * smooth(0.75, 1, e)
      lunge = -10
      tremble += reduced ? 0 : 9 * clamp(G.t / 3, 0, 1)
      pose(e < 0.5 ? 'worried' : 'determined', 'concerned')
    }
    if (B === 'windup') {
      const e = clamp(G.t / FIN.fire, 0, 1)
      stretch = -0.26 * smooth(0, 0.6, e) + 0.3 * smooth(0.92, 1, e)
      lunge = -18 * e
      tremble += reduced ? 0 : 7 * e
      pose('determined', 'concerned')
    } else if (B === 'fire' || B === 'blast') {
      stretch = 0.14 + 0.05 * Math.sin(now * 40)
      lunge = 0
      pose('cheer', 'excited')
    } else if (B === 'stare') {
      stretch = -0.05 + 0.08 * mouth()
      lunge = 14
      zoom = 1.26
      pose('doubtful', 'curious')
    } else if (B === 'cracking') {
      stretch = 0.12 * mouth()
      lunge = 20
      zoom = 1.34
      pose('determined', 'concerned')
    } else if (B === 'shattered' || B === 'rebuilding') {
      zoom = 1.28
      pose('oops', 'concerned')
    } else if (B === 'after') {
      wobble = 1 - smooth(0, 3.4, G.t)
      pose(G.t < 2.6 ? 'sleepy' : 'at-ease', G.t < 2.6 ? 'calm' : 'happy')
    }

    spring(M.zoom, zoom, 2.2, 0.78, dt)
    spring(M.stretch, stretch, 4.2, 0.38, dt)
    spring(M.lx, G.dir.x * lunge + Math.sin(now * 47) * tremble + wobble * 22 * Math.cos(now * 3.3), 5, 0.45, dt)
    spring(M.ly, G.dir.y * lunge * 0.6 + Math.cos(now * 41) * tremble * 0.6 + wobble * 12 * Math.sin(now * 3.3), 5, 0.45, dt)
    spring(M.tilt, G.dir.x * 0.14 * Math.min(1, Math.abs(lunge) / 6) + wobble * 0.35 * Math.sin(now * 6.5), 2.2, 0.55, dt)
    const st = 1 + clamp(M.stretch.x, -0.4, 0.6)
    const grow = M.zoom.x * (1 + 0.12 * aura)
    host.momo.style.transform = `translate(${M.lx.x}px, ${M.ly.x}px) rotate(${M.tilt.x + (reduced ? 0 : angle + Math.PI / 2)}rad) scale(${grow / st ** 0.7}, ${grow * st})`
  }

  // ---- the power-up -------------------------------------------------------
  function charge() {
    V = 'charge'
    G.phase = 'hold'
    G.t = 0
    G.queue = []
    G.target = null
    for (const c of cards)
      if (c.state === 'typing') {
        c.state = c.kind === 'ledger' ? 'held' : 'wait'
        c.reply.textContent = ''
        c.el.classList.remove('l2-on')
      }
    order = null
    audio.sfx('charge', 0.9)
    after(clamp(CHARGE - take('powerup').dur - 0.05, 0.1, 1.2), () => say(take('powerup'), 1, 1.1))
  }

  function power(dt: number) {
    const want = B === 'after' ? 0 : V === 'on' ? 1 : V === 'charge' ? 0.85 * smooth(0, CHARGE, G.t) : 0
    aura += (want - aura) * (1 - Math.exp(-dt * (V === 'charge' ? 6 : 2.5)))
    if (V === 'charge' && G.t >= CHARGE) {
      V = 'on'
      aura = 1
      G.phase = 'idle'
      G.t = 0
      M.stretch.v += 7
      host.onFur('honey')
      playGesture('hop')
      audio.sfx('boom', 1, 0.8)
      flash = 0.9
      shake(1)
      const m = momoAt()
      ring(m.x, m.y, Math.hypot(W, H) * 0.6, 4)
      ring(m.x, m.y, R0 * 2.6, 6, 0.7)
      burst(m.x, m.y, 0, -1, 60, 1)
      for (const c of cards) {
        const dx = c.x - m.x
        const dy = c.y - m.y
        const len = Math.hypot(dx, dy) || 1
        c.kx.v += (dx / len) * 900
        c.ky.v += (dy / len) * 900
      }
    }
    host.aura.style.opacity = String(clamp(aura, 0, 1))
    host.aura.style.transform = `translate(-50%, -50%) scale(${(0.9 + 0.5 * aura) * (1 + (reduced ? 0 : 0.05 * Math.sin(now * 31)))})`
    if (aura > 0.3 && !reduced && Math.random() < aura * 0.6) {
      const m = momoAt()
      const a = rnd(0, TAU)
      sparks.push({ x: m.x + Math.cos(a) * R0 * 0.9, y: m.y + Math.sin(a) * R0 * 0.9, vx: rnd(-40, 40), vy: rnd(-520, -260), life: 0.5, max: 0.5, size: rnd(1, 2.2), hot: true })
    }
  }

  // ---- the finale ---------------------------------------------------------
  const F = { t: 0, firing: false, nextShot: 0, lastKill: 0 }
  const heads = host.heads.map(() => ({ y: 0, vy: 0, rot: 0, vr: 0, x: 0, vx: 0, fall: false }))
  function knock(i: number) {
    const h = heads[i]
    if (!h || h.fall) return
    Object.assign(h, { fall: true, vy: -420, vr: rnd(-3, 3), vx: rnd(-160, 160) })
    const r = host.heads[i].getBoundingClientRect()
    const box = host.stage.getBoundingClientRect()
    burst(r.left - box.left + r.width / 2, r.top - box.top + r.height / 2, 0, -1, 26, 1)
    audio.sfx('hit', 0.9)
    shake(0.4)
  }
  function restoreHeads() {
    heads.forEach((h, i) => {
      Object.assign(h, { y: 0, vy: 0, rot: 0, vr: 0, x: 0, vx: 0, fall: false })
      host.heads[i].style.transform = ''
      host.heads[i].style.opacity = ''
    })
  }

  const muzzle = () => {
    const m = momoAt()
    return { x: m.x + Math.cos(angle) * R0 * 1.1, y: m.y + Math.sin(angle) * R0 * 1.1 }
  }
  /** The nearest live card inside a cone from momo. */
  function inCone(a: number, slack: number) {
    const m = momoAt()
    let best: Card | null = null
    let near = Infinity
    for (const c of cards) {
      if (c.state === 'dead' || c.state === 'leaving') continue
      const d = Math.hypot(c.x - m.x, c.y - m.y)
      let da = Math.atan2(c.y - m.y, c.x - m.x) - a
      da = Math.atan2(Math.sin(da), Math.cos(da))
      if (Math.abs(da) < Math.atan2(Math.max(c.w, c.h) / 2, d) + slack && d < near) {
        best = c
        near = d
      }
    }
    return best
  }

  function shot(word: string) {
    const from = muzzle()
    const c = inCone(angle, 0.35)
    const far = Math.hypot(W, H)
    const point = c ? { x: c.x, y: c.y } : { x: clamp(from.x + Math.cos(angle) * far * 0.4, 40, W - 40), y: clamp(from.y + Math.sin(angle) * far * 0.4, 70, H - 40) }
    fly(word.replace(/-$/, ''), null, {
      point, i: 1, size: clamp(W * 0.04, 30, 56),
      onPop: () => {
        if (c && c.state !== 'dead') {
          c.hit = { x: Math.cos(angle), y: Math.sin(angle) }
          shatter(c, 0.9)
        }
      },
    })
  }

  function startFinale() {
    B = 'windup'
    Object.assign(F, { t: 0, firing: false, nextShot: 0 })
    order = null
    G.phase = 'hold'
    G.t = 0
    G.queue = []
    G.target = null
    for (const c of cards) if (c.state === 'typing') c.state = c.kind === 'ledger' ? 'held' : 'wait'
    // Fire on the scream: the last word of the recorded wind-up.
    const wind = take('windup')
    FIN.fire = clamp((wind.words.at(-1)?.t ?? 3.95) + 0.25, 3, 6.5)
    windEnd = wind.dur
    say(wind, 1, 1.05)
    after(FIN.fire, fire)
  }

  function fire() {
    B = 'fire'
    F.firing = true
    M.stretch.v += 5
    shake(0.5)
    let t = Math.max(0.35, windEnd - FIN.fire + 0.05)
    for (const id of ['torrent-a', 'torrent-b']) {
      const tk = take(id)
      const at = t
      after(at, () => say(tk, 1, 1.05))
      for (const w of tk.words) after(at + w.t, () => shot(w.text))
      t += tk.dur + 0.05
    }
    ;[
      { i: 0, at: 2.1, word: 'REAL!' },
      { i: 1, at: 4.6, word: 'SKIN!' },
      { i: 2, at: 7.1, word: 'BOOM!' },
    ].forEach(({ i, at, word }) =>
      after(at, () => {
        const el = host.heads[i]
        if (!el || heads[i].fall) return
        const r = el.getBoundingClientRect()
        const box = host.stage.getBoundingClientRect()
        fly(word, null, { point: { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2 }, i: 1, size: clamp(W * 0.042, 34, 58), onPop: () => knock(i) })
      }),
    )
    after(Math.max(t, FIN.end - FIN.fire), blast)
  }

  function blast() {
    F.firing = false
    B = 'blast'
    const m = momoAt()
    const far = Math.hypot(W, H)
    audio.sfx('boom', 1, 0.7)
    flash = 1
    shake(1)
    ring(m.x, m.y, far, 5, 0.75)
    ring(m.x, m.y, far * 0.7, 2.5, 0.75, -0.08)
    burst(m.x, m.y, 0, -1, 90, 1)
    heads.forEach((_, i) => knock(i))
    for (const c of cards) {
      if (c.state === 'dead') continue
      const d = Math.hypot(c.x - m.x, c.y - m.y)
      c.blastAt = now + 0.45 * (1 - (1 - clamp(d / far, 0, 1)) ** (1 / 3))
      c.hit = { x: c.x - m.x, y: c.y - m.y }
    }
    ledger = null

    // momo looks at the visitor.
    after(0.85, () => {
      B = 'stare'
      G.t = 0
      spin = 0
      after(0.6, () => {
        const t = take('stare')
        say(t, 0.6, 1.3)
        setCaption(t)
      })
    })
    // Six words, six hits on the glass. The last one breaks the page.
    after(4.25, () => {
      B = 'cracking'
      G.t = 0
      const t = take('crack')
      say(t, 1, 1.4)
      setCaption(t)
      const spots = [
        { x: W * 0.31, y: H * 0.31 },
        { x: W * 0.69, y: H * 0.29 },
        { x: W * 0.36, y: H * 0.6 },
        { x: W * 0.66, y: H * 0.5 },
        { x: W * 0.6, y: H * 0.7 },
        { x: W * 0.5, y: H * 0.46 },
      ]
      t.words.forEach((w, n) => {
        const final = n === t.words.length - 1
        const p = spots[final ? spots.length - 1 : Math.min(n, spots.length - 2)]
        after(w.t, () => {
          M.stretch.v += final ? 5.5 : 2.8
          M.ly.v -= final ? 55 : 26
          fly(w.text, null, {
            point: p, i: 1, size: clamp(W * (final ? 0.09 : 0.06), 40, final ? 120 : 84), stay: 0.5,
            onPop: () => {
              addCrack(p.x, p.y, final)
              flash = final ? 0.8 : 0.25
              shake(final ? 1 : 0.5)
              ring(p.x, p.y, (final ? far * 0.85 : 165) * unit(), final ? 4.5 : 2.8, final ? 0.62 : 0.34)
              burst(p.x, p.y, 0, -1, 18, 0.9)
              if (!final) return audio.sfx('crack', 0.8, rnd(0.9, 1.2))
              B = 'shattered'
              G.t = 0
              for (const c of cards) {
                c.state = 'dead'
                c.el.remove()
              }
              setCaption(null)
              audio.sfx('glass', 0.9)
              shatterPage(p.x, p.y)
              after(1.18, () => {
                const g = take('gone')
                say(g, 0.7, 1.4)
                setCaption(g)
              })
            },
          })
        })
      })
    })
    // The page comes back together.
    after(12.6, () => {
      B = 'rebuilding'
      G.t = 0
      setCaption(null)
      audio.sfx('rebuild', 0.8)
      restoreHeads()
      if (page) {
        for (const b of page.bits) Object.assign(b, { sx: b.ox, sy: b.oy, sa: b.ang % TAU })
        page.back = 0
      }
    })
    after(14.5, () => {
      page = null
      cracks.length = 0
      delete host.stage.dataset.broken
      flash = 0.35
      B = 'after'
      G.t = 0
      V = null
      host.onFur('sky')
      after(0.45, () => {
        const t = take('dizzy')
        say(t, 0.4, 1.1)
        setCaption(t)
        after(t.dur + 2.2, end)
      })
    })
  }

  function finale(dt: number) {
    if (!B) return
    F.t += dt
    const want = reduced ? 0 : B === 'windup' ? 6 * smooth(2, FIN.fire, F.t) : B === 'fire' ? 9 : B === 'blast' ? 2 : 0
    spin += (want - spin) * (1 - Math.exp(-dt * (B === 'blast' || B === 'after' ? 1.6 : 3)))
    if (want === 0 && spin < 0.05) {
      // Stop upright.
      spin = 0
      let rest = (angle + Math.PI / 2) % TAU
      if (rest > Math.PI) rest -= TAU
      angle -= rest * (1 - Math.exp(-dt * 6))
    }
    angle += spin * TAU * dt
    if (!F.firing) return
    for (F.nextShot -= dt; F.nextShot <= 0; ) {
      F.nextShot += 0.07
      const from = muzzle()
      const a = angle + rnd(-0.05, 0.05)
      for (let k = 0; k < 3; k++) sparks.push({ x: from.x, y: from.y, vx: Math.cos(a) * rnd(2600, 3400), vy: Math.sin(a) * rnd(2600, 3400), life: 0.22, max: 0.22, size: 2.4, hot: true })
      const c = inCone(a, 0.04)
      if (c && now - F.lastKill > 0.11) {
        F.lastKill = now
        c.hit = { x: Math.cos(a), y: Math.sin(a) }
        shatter(c, 0.7)
      }
    }
  }

  function updateHeads(dt: number) {
    heads.forEach((h, i) => {
      if (!h.fall) return
      h.vy += 1900 * dt
      h.y += h.vy * dt
      h.x += h.vx * dt
      h.rot += h.vr * dt
      host.heads[i].style.transform = `translate(${h.x}px, ${h.y}px) rotate(${h.rot}rad)`
      if (h.y > H) host.heads[i].style.opacity = '0'
    })
  }

  // ---- the director -------------------------------------------------------
  function direct(dt: number) {
    R += dt
    if (!V && !B && R >= phaseAt('powerup') && R < phaseAt('rapid')) charge()
    if (!B && R >= phaseAt('finale')) startFinale()
    if (!B && !ledger && R >= 2.2) {
      const m = home()
      const want = phone() ? { x: W / 2, y: 64 + 70 * unit() } : { x: m.x - R0 * 2.2 - 170 * unit(), y: m.y - R0 * 0.15 }
      ledger = spawn('ledger', want)
      if (ledger) {
        ledger.pop.v += 2
        showLedger()
      }
    }
    if (B === 'fire') spawnAcc += dt * 5
    else if (B || V === 'charge') return
    else {
      const stage = phase().stage
      spawnAcc += dt * (stage >= 4 ? 3.5 + 1.5 * (stage - 4) : 0.33 + 4 * z ** 2.1)
      if (now > 0.6 && !cards.some(waiting) && spawnAcc < 1 && R < 3) spawnAcc = 1
    }
    while (spawnAcc >= 1) {
      spawnAcc--
      spawn()
    }
  }

  // ---- the loop -----------------------------------------------------------
  let ended = false
  function end() {
    if (ended) return
    stop()
    host.onEnd()
  }

  function frame(t: number) {
    raf = requestAnimationFrame(frame)
    const dt = Math.min((t - last) / 1000, 0.05)
    last = t
    tick(dt)
  }

  function tick(dt: number) {
    now += dt
    for (let i = timers.length - 1; i >= 0; i--)
      if (now >= timers[i].at) {
        const [it] = timers.splice(i, 1)
        it.fn()
        if (ended) return
      }
    z = intensity()
    if (live) direct(dt)
    face(dt)
    power(dt)
    finale(dt)
    updateCards(dt)
    updateHeads(dt)
    drawFx(dt)
    trauma = Math.max(0, trauma - dt * 1.6)
    const k = trauma * trauma * 16
    host.world.style.transform = k > 0.1 ? `translate(${rnd(-k, k)}px, ${rnd(-k, k)}px) rotate(${rnd(-k, k) * 0.0006}rad)` : ''
  }

  function stop() {
    if (ended) return
    ended = true
    cancelAnimationFrame(raf)
    window.removeEventListener('resize', resize)
    setPuppetMouth(undefined)
    audio.close()
    host.cards.replaceChildren()
    host.words.replaceChildren()
    ctx.clearRect(0, 0, W, H)
    setCaption(null)
    restoreHeads()
    delete host.stage.dataset.broken
    host.world.style.transform = ''
    host.momo.style.transform = ''
    host.aura.style.opacity = '0'
    host.onFur('sky')
    host.onPose('at-ease', 'happy')
  }

  pose('curious', 'curious')
  raf = requestAnimationFrame(frame)
  // The clips load first, so the first line has its sound. No clips: start after a short wait.
  void Promise.race([loadVoice(), new Promise((r) => setTimeout(r, 2500))]).then(() => (live = true))

  return {
    setMuted: audio.setMuted,
    stop,
    advance(seconds) {
      for (let i = 0; i < seconds * 60 && !ended; i++) tick(1 / 60)
    },
  }
}
