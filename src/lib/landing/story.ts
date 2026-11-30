import type { Mood } from '@shared/types.ts'
import type { Attitude } from '@/lib/momo-attitudes'
import { playGesture, setPuppetMouth, type Gesture } from '@/state/mascot'
import { createAudio, type Sfx } from './audio'
import { LINES, synthTake, type Take } from './lines'

// The engine of the story landing page (/landing). One tap starts it, and it
// plays to the end with no input. The story:
//
//   1. A person asks momo about one product.
//   2. momo reads the reviews of that product on YouTube, Instagram and X.
//      Each place gives a different answer, from different skin and
//      different weather, and some of the reviews are paid.
//   3. The reviews come faster. momo becomes angry, then tired.
//   4. The blast: momo breaks every review card.
//   5. momo asks the right question. It reads the notes that the person
//      shared day by day, and joins them with lines.
//   6. One answer, made for that person.
//
// Each step starts when the line before it ends, so the story fits the
// recorded clips whatever their length. Cards, notes and flying words are DOM
// elements that this file makes and moves. Sparks, shards, rings and the
// lines between the notes are drawn on one canvas. The earlier story is kept
// in story-v2.ts (page /landing-v2).

export interface StoryHost {
  stage: HTMLElement
  /** Everything that shakes. */
  world: HTMLElement
  cards: HTMLElement
  words: HTMLElement
  fx: HTMLCanvasElement
  /** The box around momo. Its centre is at momoAt(). */
  momo: HTMLElement
  aura: HTMLElement
  caption: HTMLElement
  /** momo's size in px. */
  size: number
  muted: boolean
  onPose(attitude: Attitude | undefined, mood: Mood): void
  onEnd(): void
}

export interface Story {
  setMuted(on: boolean): void
  stop(): void
  /** Runs the story forward by this many seconds at once. For tests. */
  advance(seconds: number): void
}

/** Where momo's centre is, as parts of the stage size. The stylesheet uses the same numbers. */
export const momoAt = (w: number) => (w < 640 ? { x: 0.5, y: 0.3 } : { x: 0.5, y: 0.46 })

type Source = 'yt' | 'ig' | 'x'
interface Review {
  src: Source
  who: string
  say: string
  tags: string[]
  verdict: 'yes' | 'no'
  paid?: boolean
}

// The product, the reviews and the notes are invented samples.
const PRODUCT = 'Dewdrop Niacinamide 10% Serum'
const SOURCE: Record<Source, { name: string; color: string }> = {
  yt: { name: 'YouTube', color: '#ffe0da' },
  ig: { name: 'Instagram', color: '#f7defc' },
  x: { name: 'X', color: '#dfe8fb' },
}
/** The six reviews that momo reads one by one. */
const FIRST: Review[] = [
  { src: 'yt', who: 'gl*****am', say: '10/10. Holy grail!', tags: ['dry skin', 'cold city', '12 weeks'], verdict: 'yes' },
  { src: 'ig', who: 'de****ly', say: 'Glass skin in 3 days', tags: ['gifted', '3 days'], verdict: 'yes', paid: true },
  { src: 'x', who: 'no***pe', say: 'Broke me out. Never again.', tags: ['oily skin', '1 day'], verdict: 'no' },
  { src: 'yt', who: 'sk*****ev', say: 'Did nothing. Zero.', tags: ['dry skin', 'winter', '2 weeks'], verdict: 'no' },
  { src: 'ig', who: 'lu*****ie', say: 'Obsessed!! Code GLOW20', tags: ['paid partnership'], verdict: 'yes', paid: true },
  { src: 'x', who: 'se****am', say: 'Best serum of my life', tags: ['affiliate link'], verdict: 'yes', paid: true },
]
/** The reviews of the flood. */
const MORE: Review[] = [
  { src: 'yt', who: 'ha****ko', say: 'My pores are gone!', tags: ['sponsored'], verdict: 'yes', paid: true },
  { src: 'x', who: 'ra****ni', say: 'Sticky. Hated it.', tags: ['oily skin', 'humid', '3 days'], verdict: 'no' },
  { src: 'ig', who: 'ki***to', say: 'Skin of a baby', tags: ['dry skin', 'mountain air'], verdict: 'yes' },
  { src: 'yt', who: 'pu***ri', say: 'Red cheeks. Stopped.', tags: ['sensitive skin', '1 week'], verdict: 'no' },
  { src: 'x', who: 'an***ya', say: 'Fine. Not magic.', tags: ['combination skin', '5 weeks'], verdict: 'yes' },
  { src: 'ig', who: 'yu***na', say: 'RUN to buy this', tags: ['#ad'], verdict: 'yes', paid: true },
  { src: 'yt', who: 'mo****ka', say: 'Stung with my retinol', tags: ['dry skin', '2 weeks'], verdict: 'no' },
  { src: 'x', who: 'te***ro', say: 'Changed my life', tags: ['gifted'], verdict: 'yes', paid: true },
  { src: 'ig', who: 'sa***el', say: 'Pilled under sunscreen', tags: ['oily skin', 'summer'], verdict: 'no' },
  { src: 'yt', who: 'be***ix', say: 'Better than the luxury one', tags: ['affiliate link'], verdict: 'yes', paid: true },
  { src: 'x', who: 'ol***ve', say: 'Worked in winter only', tags: ['dry skin', 'cold city'], verdict: 'yes' },
  { src: 'ig', who: 'ne***ah', say: 'Did nothing for me', tags: ['normal skin', '4 days'], verdict: 'no' },
]
/** What the person told momo, day by day. */
const NOTES = [
  { line: 'd-gym', when: 'Monday', text: 'Skin tight after the gym', pose: 'thinking' },
  { line: 'd-city', when: 'Your city', text: 'Hot and humid, 31°C', pose: 'curious' },
  { line: 'd-skin', when: 'Your skin', text: 'Combination, oily T-zone', pose: 'secret' },
  { line: 'd-vitc', when: 'March', text: 'Vitamin C serum stung', pose: 'worried' },
  { line: 'd-calm', when: 'Week 3', text: 'Gentle cleanser: calm again', pose: 'touched' },
  { line: 'd-sleep', when: 'Sleep', text: 'About 5 hours a night', pose: 'doubtful' },
] as const
const PLAN = ['3 nights a week', 'Not on gym days', 'Not with vitamin C']

interface Spring {
  x: number
  v: number
}
interface Card {
  el: HTMLElement
  src: Source | 'q' | 'note' | 'answer'
  x: number
  y: number
  tx: number
  ty: number
  w: number
  h: number
  rot: number
  pop: Spring
  kx: Spring
  ky: Spring
  born: number
  dying: number
  loose: boolean
  stamps: number
  color: string
}

const TAU = Math.PI * 2
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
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
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)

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
  const R0 = host.size / 2
  const home = () => {
    const m = momoAt(W)
    return { x: W * m.x, y: H * m.y }
  }
  /** The width of a review card. */
  const cardW = () => (phone() ? (W - 30) / 2 : clamp(W * 0.24, 210, 280))

  // ---- time ---------------------------------------------------------------
  let now = 0
  /** Story time. It starts when the clips are loaded. */
  let R = 0
  let live = false
  let done = false
  let raf = 0
  let last = performance.now()
  const timers: { at: number; fn: () => void }[] = []
  /** Runs fn at this story time. */
  const at = (t: number, fn: () => void) => timers.push({ at: t, fn })

  // ---- voice --------------------------------------------------------------
  const takes: Record<string, Take> = {}
  for (const [id, l] of Object.entries(LINES)) takes[id] = synthTake(l.text, l.style)
  let voice: { take: Take; start: number; spans: HTMLElement[] } | null = null

  function say(id: string) {
    const t = takes[id]
    audio.voice(t, 1)
    host.caption.innerHTML = t.words.map((w) => `<span>${esc(w.text)}</span>`).join(' ')
    host.caption.dataset.on = 'true'
    host.caption.dataset.loud = String(LINES[id].style === 'shout' || LINES[id].style === 'wild')
    voice = { take: t, start: now, spans: [...host.caption.querySelectorAll('span')] }
  }
  function mouth() {
    if (!voice) return 0
    const f = (now - voice.start) * 50
    const i = Math.floor(f)
    if (i < 0 || i >= voice.take.env.length) return 0
    return lerp(voice.take.env[i], voice.take.env[i + 1] ?? 0, f % 1) / 99
  }
  setPuppetMouth(mouth)

  async function loadVoice() {
    let files: string[] = []
    try {
      const res = await fetch('/landing/voice/manifest.json')
      if (res.ok && res.headers.get('content-type')?.includes('json')) {
        const made = (await res.json()) as Record<string, Take[]>
        for (const [id, list] of Object.entries(made)) if (takes[id] && list[0]) takes[id] = list[0]
        files = Object.keys(takes).flatMap((id) => (takes[id].file ? [takes[id].file!] : []))
      }
    } catch {
      // No clips: the story plays with captions and sound effects only.
    }
    await audio.preload(files)
  }

  // ---- momo ---------------------------------------------------------------
  let posed = ''
  const pose = (a: Attitude, m: Mood, g?: Gesture) => {
    if (g) playGesture(g)
    if (posed === `${a}|${m}`) return
    posed = `${a}|${m}`
    host.onPose(a, m)
  }
  const M = { lx: S(), ly: S(), pop: S() }
  /** The card or note that momo looks at. */
  let look: { x: number; y: number } | null = null
  /** 0 to 1: how angry, how tired, how charged, how bright. */
  let rage = 0
  let droop = 0
  let droopTo = 0
  let charge = 0
  let charging = false
  let glow = 0
  let glowTo = 0
  let trauma = 0
  let flash = 0
  const mouthAt = () => {
    const h = home()
    return { x: h.x + M.lx.x, y: h.y + M.ly.x + R0 * 0.18 }
  }

  // ---- canvas effects -----------------------------------------------------
  interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string }
  interface Ring { x: number; y: number; max: number; width: number; age: number; life: number }
  interface Shard { pts: number[]; x: number; y: number; vx: number; vy: number; ang: number; va: number; life: number; color: string }
  interface Link { a: { x: number; y: number }; b: { x: number; y: number }; born: number; dur: number }
  const sparks: Spark[] = []
  const rings: Ring[] = []
  const shards: Shard[] = []
  const links: Link[] = []
  /** On a phone the answer covers the notes, so the lines go dim. */
  let linkAlpha = 1

  function burst(x: number, y: number, n: number, power: number, color = '#ffd27a') {
    if (reduced) n = Math.ceil(n / 4)
    for (let i = 0; i < n && sparks.length < 700; i++) {
      const a = rnd(0, TAU)
      const v = rnd(80, 420) * (0.4 + power)
      const life = rnd(0.25, 0.7)
      sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life, size: rnd(1, 2.6), color })
    }
  }
  function shatter(c: Card) {
    const h = home()
    const n = reduced ? 3 : 9
    for (let i = 0; i < n; i++) {
      const px = c.x + rnd(-c.w / 2, c.w / 2)
      const py = c.y + rnd(-c.h / 2, c.h / 2)
      const s = rnd(12, 34)
      const a0 = rnd(0, TAU)
      const pts: number[] = []
      for (let k = 0; k < 3; k++) pts.push(Math.cos(a0 + (k * TAU) / 3 + rnd(-0.5, 0.5)) * s, Math.sin(a0 + (k * TAU) / 3 + rnd(-0.5, 0.5)) * s)
      const d = Math.hypot(px - h.x, py - h.y) || 1
      const v = rnd(380, 980)
      shards.push({ pts, x: px, y: py, vx: ((px - h.x) / d) * v, vy: ((py - h.y) / d) * v - 120, ang: 0, va: rnd(-9, 9), life: rnd(0.8, 1.5), color: c.color })
    }
    burst(c.x, c.y, 8, 0.8, '#fff')
    c.el.remove()
    c.dying = 99
  }

  function drawFx(dt: number) {
    ctx.clearRect(0, 0, W, H)
    // The lines between the notes.
    for (const l of links) {
      const p = clamp((now - l.born) / l.dur, 0, 1)
      if (p <= 0) continue
      const e = 1 - (1 - p) ** 3
      const x = lerp(l.a.x, l.b.x, e)
      const y = lerp(l.a.y, l.b.y, e)
      const pulse = (0.65 + 0.35 * Math.sin(now * 3 + l.born)) * linkAlpha
      ctx.lineCap = 'round'
      ctx.strokeStyle = `rgba(255, 196, 92, ${0.28 * pulse})`
      ctx.lineWidth = 9
      ctx.beginPath()
      ctx.moveTo(l.a.x, l.a.y)
      ctx.lineTo(x, y)
      ctx.stroke()
      ctx.strokeStyle = `rgba(255, 240, 200, ${0.95 * pulse})`
      ctx.lineWidth = 2.2
      ctx.stroke()
      for (const q of p < 1 ? [{ x, y }] : [l.a, l.b]) {
        ctx.fillStyle = `rgba(255, 243, 207, ${linkAlpha})`
        ctx.beginPath()
        ctx.arc(q.x, q.y, p < 1 ? 5 : 3.5, 0, TAU)
        ctx.fill()
      }
    }
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i]
      r.age += dt
      const p = r.age / r.life
      if (p >= 1) {
        rings.splice(i, 1)
        continue
      }
      if (p < 0) continue
      ctx.strokeStyle = `rgba(255, 232, 180, ${(1 - p) * 0.9})`
      ctx.lineWidth = r.width * (1 - p) + 1
      ctx.beginPath()
      ctx.arc(r.x, r.y, r.max * (1 - (1 - p) ** 3), 0, TAU)
      ctx.stroke()
    }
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
      ctx.globalAlpha = clamp(s.life * 1.6, 0, 1)
      ctx.fillStyle = s.color
      ctx.beginPath()
      ctx.moveTo(s.pts[0], s.pts[1])
      ctx.lineTo(s.pts[2], s.pts[3])
      ctx.lineTo(s.pts[4], s.pts[5])
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i]
      s.life -= dt
      if (s.life <= 0) {
        sparks.splice(i, 1)
        continue
      }
      s.vx *= 1 - 2.2 * dt
      s.vy = s.vy * (1 - 2.2 * dt) + 500 * dt
      s.x += s.vx * dt
      s.y += s.vy * dt
      ctx.globalAlpha = s.life / s.max
      ctx.fillStyle = s.color
      ctx.beginPath()
      ctx.arc(s.x, s.y, s.size, 0, TAU)
      ctx.fill()
    }
    ctx.globalAlpha = 1
    if (flash > 0.01) {
      ctx.fillStyle = `rgba(255, 246, 225, ${flash * (reduced ? 0.35 : 0.95)})`
      ctx.fillRect(0, 0, W, H)
    }
  }

  // ---- cards --------------------------------------------------------------
  const cards: Card[] = []
  let zTop = 1
  const lanes: Record<string, (Card | null)[]> = {}
  const tally = { yes: 0, no: 0, paid: 0 }
  let question: Card | null = null
  let answer: Card | null = null
  let spawned = 0

  /** The places where the cards of a source go. On a phone there is one shared grid. */
  function slotsOf(src: Source) {
    const cw = cardW()
    if (phone()) {
      const out: { x: number; y: number }[] = []
      for (const y of [0.57, 0.72, 0.87]) for (const x of [W / 4 + 2.5, (W * 3) / 4 - 2.5]) out.push({ x, y: H * y })
      return { key: 'all', at: out }
    }
    const side = Math.max(cw / 2 + 16, W * 0.16)
    if (src === 'yt') return { key: src, at: [0.3, 0.5, 0.7].map((y) => ({ x: side, y: H * y })) }
    if (src === 'ig') return { key: src, at: [0.3, 0.5, 0.7].map((y) => ({ x: W - side, y: H * y })) }
    return { key: src, at: [-1, 1].map((s) => ({ x: W / 2 + s * (cw / 2 + 8), y: H * 0.88 })) }
  }

  function make(src: Card['src'], html: string, cls: string, x: number, y: number, w: number, color = '#fff6ee'): Card {
    const el = document.createElement('div')
    el.className = `ld-card ${cls}`
    el.style.width = `${w}px`
    el.style.zIndex = String(++zTop)
    el.innerHTML = html
    host.cards.appendChild(el)
    const c: Card = { el, src, x, y, tx: x, ty: y, w, h: el.offsetHeight || 100, rot: 0, pop: S(0.3), kx: S(), ky: S(), born: now, dying: 0, loose: false, stamps: 0, color }
    cards.push(c)
    return c
  }
  const drop = (c: Card) => {
    if (!c.dying) c.dying = 0.001
  }

  function addReview(r: Review, loose = false): Card {
    const cw = cardW()
    const html =
      `<div class="ld-src"><i></i><b>${SOURCE[r.src].name}</b><span>${esc(r.who)}</span></div>` +
      `<p class="ld-say">${esc(r.say)}</p>` +
      `<div class="ld-chips">${r.tags.map((t, i) => `<span${r.paid && i === 0 ? ' class="ld-paid"' : ''}>${esc(t)}</span>`).join('')}</div>`
    const h = home()
    count(r)
    if (!loose) {
      const lane = slotsOf(r.src)
      const list = (lanes[lane.key] ??= lane.at.map(() => null))
      let i = list.findIndex((c) => !c || c.dying)
      if (i < 0) {
        i = 0
        for (let k = 1; k < list.length; k++) if (list[k]!.born < list[i]!.born) i = k
        drop(list[i]!)
      }
      const p = lane.at[i]
      const c = make(r.src, html, `ld-${r.src}`, p.x + (p.x < h.x - 1 ? -60 : p.x > h.x + 1 ? 60 : 0), p.y + 40, cw, SOURCE[r.src].color)
      c.tx = p.x
      c.ty = p.y
      list[i] = c
      return c
    }
    let x = 0
    let y = 0
    for (let i = 0; i < 14; i++) {
      x = rnd(cw / 2 + 8, W - cw / 2 - 8)
      y = rnd(H * (phone() ? 0.5 : 0.24), H * 0.93)
      const onMomo = Math.abs(x - h.x) < R0 * 0.75 + cw * 0.4 && Math.abs(y - h.y) < R0 * 0.95
      // Keep the question and the caption clear.
      const onText = Math.abs(x - h.x) < cw / 2 + 180 && (y < (question ? question.ty + question.h / 2 + 60 : 0) || (y > h.y + R0 - 40 && y < h.y + R0 + 110))
      if (!onMomo && !onText) break
    }
    const c = make(r.src, html, `ld-${r.src}`, x, y + 30, cw, SOURCE[r.src].color)
    c.ty = y
    c.rot = rnd(-9, 9)
    c.loose = true
    const all = cards.filter((k) => k.loose && !k.dying)
    if (all.length > (phone() ? 5 : 13)) drop(all[0])
    return c
  }
  function count(r: Review) {
    tally[r.verdict]++
    if (r.paid) tally.paid++
    spawned++
    if (!question) return
    for (const k of ['yes', 'no', 'paid'] as const) {
      const b = question.el.querySelector<HTMLElement>(`[data-k="${k}"]`)
      if (b && b.textContent !== String(tally[k])) {
        b.textContent = String(tally[k])
        b.parentElement!.animate([{ scale: 1.35 }, { scale: 1 }], { duration: 220, easing: 'ease-out' })
      }
    }
  }

  // ---- flying words -------------------------------------------------------
  interface Fly { el: HTMLElement; x0: number; y0: number; to: Card; t: number; dur: number; text: string; cls: string }
  const flies: Fly[] = []
  /** A word leaves momo's mouth and lands on the card as a stamp. */
  function fly(text: string, to: Card | undefined, cls = 'ld-bad') {
    if (!to || to.dying) return
    const el = document.createElement('span')
    el.className = 'ld-fly'
    el.textContent = text
    host.words.appendChild(el)
    const m = mouthAt()
    flies.push({ el, x0: m.x, y0: m.y, to, t: 0, dur: reduced ? 0.01 : 0.34, text, cls })
    audio.sfx('swoosh', 0.35, rnd(1.1, 1.5))
    M.pop.v += 1.4
  }
  function land(f: Fly) {
    f.el.remove()
    const c = f.to
    if (c.dying) return
    const s = document.createElement('span')
    s.className = `ld-stamp ${f.cls}`
    s.dataset.n = String(c.stamps++ % 3)
    s.textContent = f.text
    c.el.appendChild(s)
    const h = home()
    const d = Math.hypot(c.x - h.x, c.y - h.y) || 1
    c.kx.v += ((c.x - h.x) / d) * 420
    c.ky.v += ((c.y - h.y) / d) * 420
    audio.sfx(f.cls === 'ld-bad' ? 'thump' : 'hit', 0.8, rnd(0.9, 1.15))
    burst(c.x, c.y - c.h * 0.3, 10, 0.5)
    trauma = Math.max(trauma, 0.12 + rage * 0.25)
  }

  // ---- the story ----------------------------------------------------------
  /** The time of the next step, while the story is written. */
  let T = 0.35
  const cue = (fn: () => void) => at(T, fn)
  const wait = (s: number) => {
    T += s
  }
  /** momo says a line. The next step starts when the line ends. */
  function line(id: string, o: { pose?: Attitude; mood?: Mood; gesture?: Gesture; gap?: number; on?: (take: Take, t0: number) => void } = {}) {
    const t0 = T
    cue(() => {
      if (o.pose) pose(o.pose, o.mood ?? 'happy', o.gesture)
      say(id)
    })
    o.on?.(takes[id], t0)
    T += takes[id].dur + (o.gap ?? 0.35)
  }
  const lastWord = (t: Take) => t.words.at(-1)?.t ?? t.dur * 0.6
  const sfx = (name: Sfx, gain = 1, rate = 1) => audio.sfx(name, gain, rate)

  function showQuestion() {
    const w = phone() ? W - 28 : 340
    const y = phone() ? 104 : Math.max(H * 0.13, 112)
    question = make(
      'q',
      `<div class="ld-src"><i></i><b>You</b><span>ask momo</span></div>` +
        `<p class="ld-say">Is <u>${PRODUCT}</u> good for <em>my</em> skin?</p>` +
        `<div class="ld-tally"><span>Yes <b data-k="yes">0</b></span><span>No <b data-k="no">0</b></span><span class="ld-paid">Paid <b data-k="paid">0</b></span></div>`,
      'ld-q',
      W / 2,
      y - 50,
      w,
    )
    question.ty = y
    question.el.style.zIndex = '9999'
    sfx('bubble', 1)
  }

  let floodRate = 0
  let floodAcc = 0
  let pool: Review[] = []

  function blast() {
    const h = home()
    charging = false
    charge = 0
    floodRate = 0
    rage = 0
    droopTo = 0
    flash = 1
    trauma = 1
    M.pop.v += 6
    for (const k of Object.keys(lanes)) delete lanes[k]
    for (const c of cards) if (c !== question && !c.dying) shatter(c)
    for (const f of flies) f.el.remove()
    flies.length = 0
    for (const [i, max] of [0.55, 0.85, 1.2].entries()) rings.push({ x: h.x, y: h.y, max: Math.hypot(W, H) * max, width: 26 - i * 7, age: -i * 0.07, life: 0.9 + i * 0.25 })
    burst(h.x, h.y, 120, 1.4, '#ffe9b0')
    sfx('blast', 1)
    sfx('boom', 1)
    sfx('glass-shatter', 0.9)
    sfx('shatter', 0.8)
    host.stage.dataset.lanes = 'false'
    pose('gasp', 'excited', 'squish')
  }

  const notes: Card[] = []
  function notePlace(i: number) {
    const h = home()
    if (phone()) {
      const col = i < 3 ? 0 : 1
      const row = i < 3 ? i : 5 - i
      return { x: col ? (W * 3) / 4 - 2.5 : W / 4 + 2.5, y: H * (0.56 + row * 0.115) }
    }
    const dx = Math.min(R0 + 175, W / 2 - cardW() / 2 - 16)
    const left = i < 3
    const row = left ? 2 - i : i - 3
    return { x: h.x + (left ? -dx : dx), y: h.y + (row - 1) * Math.min(H * 0.2, 150) }
  }
  /** The ends of a line from note i to a point: the line starts at the edge of the note, not under its text. */
  function edge(i: number, to: { x: number; y: number }) {
    const p = notePlace(i)
    const c = notes[i]
    const w = (c?.w ?? 200) / 2 + 4
    const hh = (c?.h ?? 54) / 2 + 4
    const dx = to.x - p.x
    const dy = to.y - p.y
    return Math.abs(dy) * w > Math.abs(dx) * hh ? { x: p.x, y: p.y + Math.sign(dy) * hh } : { x: p.x + Math.sign(dx) * w, y: p.y }
  }
  function addNote(i: number) {
    const n = NOTES[i]
    const p = notePlace(i)
    const c = make('note', `<small>${esc(n.when)}</small><p>${esc(n.text)}</p>`, 'ld-note', p.x, p.y + 26, phone() ? (W - 30) / 2 : cardW() * 0.92)
    c.ty = p.y
    notes.push(c)
    look = p
    sfx('bubble', 0.9, 1 + i * 0.06)
    if (i > 0) {
      links.push({ a: edge(i - 1, p), b: edge(i, notePlace(i - 1)), born: now + 0.15, dur: 0.5 })
      sfx('tick', 0.9, 1 + i * 0.08)
    }
  }
  function joinDots() {
    const h = home()
    for (const [i] of notes.entries()) {
      const p = notePlace(i)
      const d = Math.hypot(h.x - p.x, h.y - p.y) || 1
      const r = R0 * 0.62
      links.push({ a: edge(i, h), b: { x: h.x - ((h.x - p.x) / d) * r, y: h.y - ((h.y - p.y) / d) * r }, born: now + i * 0.07, dur: 0.45 })
      notes[i].el.dataset.lit = 'true'
      notes[i].pop.v += 3
    }
    glowTo = 1
    look = null
    M.pop.v += 4
    rings.push({ x: h.x, y: h.y, max: R0 * 2.4, width: 10, age: 0, life: 0.8 })
    burst(h.x, h.y - R0 * 0.2, 50, 0.9)
    sfx('powerup', 0.8)
    sfx('aura', 0.35)
  }
  function showAnswer() {
    const w = Math.min(phone() ? W - 24 : 520, W - 24)
    const y = phone() ? H * 0.74 : H * 0.86
    if (phone()) {
      for (const n of notes) n.el.dataset.back = 'true'
      linkAlpha = 0.18
    }
    answer = make(
      'answer',
      `<small>For you</small><p class="ld-say">Yes, with a plan</p>` +
        `<ul>${PLAN.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` +
        `<div class="ld-foot">Made from 6 of your notes, not from the crowd</div>`,
      'ld-answer',
      W / 2,
      y + 60,
      w,
    )
    answer.ty = y
    sfx('success', 1)
    sfx('submit', 0.8)
    burst(W / 2, y - 40, 40, 0.7)
  }
  const showPlan = (i: number) => {
    const li = answer?.el.querySelectorAll('li')[i]
    if (!li) return
    li.dataset.on = 'true'
    sfx('pop', 0.8, 1 + i * 0.12)
    answer!.pop.v += 1.2
  }

  function write() {
    // 1. The question.
    cue(() => {
      showQuestion()
      look = { x: W / 2, y: 0 }
      pose('curious', 'curious', 'perk')
    })
    wait(1)
    line('q-check', { pose: 'pleased', mood: 'happy', gesture: 'nod' })

    // 2. Three places, three answers.
    cue(() => {
      host.stage.dataset.lanes = 'true'
      sfx('swoosh', 0.7)
    })
    wait(0.35)
    const first: Card[] = []
    const read = (i: number, id: string, a: Attitude, m: Mood, stamp: string, cls: string, g?: Gesture) => {
      cue(() => {
        first[i] = addReview(FIRST[i])
        look = { x: first[i].tx, y: first[i].ty }
        sfx('pop', 0.9, rnd(0.95, 1.1))
        pose('curious', 'curious')
      })
      wait(0.45)
      line(id, { pose: a, mood: m, gesture: g, gap: 0.3, on: (t, t0) => at(t0 + lastWord(t), () => fly(stamp, first[i], cls)) })
    }
    read(0, 'r-yt1', 'pleased', 'happy', 'YES!', 'ld-good', 'nod')
    read(1, 'r-ig1', 'doubtful', 'curious', '3 DAYS?', 'ld-plain')
    read(2, 'r-x1', 'worried', 'concerned', '1 DAY', 'ld-plain')
    read(3, 'r-yt2', 'gasp', 'concerned', 'NO?', 'ld-plain', 'perk')
    read(4, 'r-paid1', 'unimpressed', 'concerned', 'PAID', 'ld-bad')
    read(5, 'r-paid2', 'oops', 'concerned', 'PAID', 'ld-bad', 'wiggle')

    // 3. Too much.
    const alive = () => cards.filter((c) => (c.src === 'yt' || c.src === 'ig' || c.src === 'x') && !c.dying)
    cue(() => {
      floodRate = 1.3
      rage = 0.35
      look = null
    })
    wait(0.5)
    line('f-notyou', {
      pose: 'angry',
      mood: 'concerned',
      gap: 0.25,
      on: (t, t0) => at(t0 + lastWord(t), () => fly('NOT YOU', [first[0], first[3]].find((c) => c && !c.dying) ?? alive()[0], 'ld-bad')),
    })
    cue(() => {
      floodRate = 2.6
      rage = 0.7
    })
    line('f-yesno', {
      pose: 'alarmed',
      mood: 'excited',
      gesture: 'wiggle',
      gap: 0.2,
      on: (t, t0) =>
        t.words.forEach((w) =>
          at(t0 + w.t, () => {
            const list = alive()
            if (list.length) fly(w.text.toUpperCase(), pick(list), /NO|PAID/i.test(w.text) ? 'ld-bad' : 'ld-good')
          }),
        ),
    })
    cue(() => {
      floodRate = 4
      rage = 1
    })
    line('f-which', { pose: 'furious', mood: 'concerned', gesture: 'hop', gap: 0.3 })
    cue(() => {
      rage = 0.25
      droopTo = 1
      sfx('dizzy', 0.8)
    })
    line('f-tired', { pose: 'fedup', mood: 'concerned', gesture: 'droop', gap: 0.5, on: (t, t0) => at(t0 + t.dur * 0.55, () => pose('beaten', 'concerned')) })

    // 4. The blast.
    cue(() => {
      charging = true
      droopTo = 0
      rage = 0.6
      sfx('inhale', 1)
      sfx('charge', 0.9)
      sfx('vortex', 0.5)
      pose('stressed', 'concerned', 'squish')
    })
    // The stressed pose holds before the voice starts: the clip gives "Hnnnnng" less than a second.
    wait(0.9)
    // "Hnnnnng": momo holds its head and shakes. "ENOUGH!": the shout.
    line('bam', {
      pose: 'stressed',
      mood: 'concerned',
      gap: 0,
      on: (t, t0) => {
        at(t0 + lastWord(t) - 0.05, () => pose('furious', 'excited', 'hop'))
        at(t0 + lastWord(t) + 0.1, blast)
      },
    })
    cue(() => sfx('glass-tinkle', 0.7))
    wait(1.1)

    // 5. The right question.
    cue(() => question?.el.setAttribute('data-off', 'true'))
    line('t-wrong', { pose: 'oops', mood: 'calm', gap: 0.4 })
    cue(() => {
      question?.el.setAttribute('data-mine', 'true')
      look = { x: W / 2, y: 0 }
      sfx('pop', 0.7, 1.3)
    })
    line('t-you', { pose: 'thinking', mood: 'curious', gap: 0.45 })
    NOTES.forEach((n, i) => {
      cue(() => addNote(i))
      wait(0.3)
      line(n.line, { pose: n.pose, mood: n.pose === 'worried' ? 'concerned' : 'curious', gesture: i % 2 ? 'nod' : undefined, gap: 0.3 })
    })
    line('c-dots', {
      pose: 'wow',
      mood: 'excited',
      gap: 0.3,
      on: (t, t0) =>
        at(t0 + lastWord(t), () => {
          joinDots()
          pose('idea', 'excited', 'hop')
        }),
    })

    // 6. The answer.
    cue(showAnswer)
    wait(0.25)
    line('a-yes', {
      pose: 'proud',
      mood: 'happy',
      gesture: 'nod',
      gap: 0.3,
      on: (t, t0) => {
        const find = (re: RegExp, from: number, part: number) => t.words.find((w) => w.t >= from && re.test(w.text))?.t ?? t.dur * part
        const a = find(/^three/i, 0, 0.4)
        const b = find(/^not/i, a, 0.62)
        const c = find(/^not/i, b + 0.05, 0.8)
        ;[a, b, c].forEach((time, i) => at(t0 + time, () => showPlan(i)))
      },
    })
    cue(() => {
      pose('cheer', 'excited', 'hop')
      sfx('success', 0.9, 1.12)
      burst(home().x, home().y, 60, 0.9)
    })
    wait(0.9)
    line('a-end', { pose: 'love', mood: 'happy', gesture: 'wave', gap: 2.8 })
    cue(end)
  }

  // ---- each frame ---------------------------------------------------------
  function tick(dt: number) {
    now += dt
    if (!live) return
    R += dt
    for (let i = 0; i < timers.length; ) {
      if (timers[i].at <= R) timers.splice(i, 1)[0].fn()
      else i++
      if (done) return
    }

    // The flood.
    if (floodRate > 0) {
      floodAcc += floodRate * dt
      while (floodAcc >= 1) {
        floodAcc--
        if (!pool.length) pool = [...MORE].sort(() => Math.random() - 0.5)
        addReview(pool.pop()!, spawned % 3 !== 0)
        sfx('pop', 0.55, rnd(0.9, 1.5))
      }
    }

    // The caption follows the voice, word by word.
    if (voice) {
      const v = voice
      const e = now - v.start
      v.take.words.forEach((w, i) => {
        if (v.spans[i]) v.spans[i].dataset.on = String(w.t <= e)
      })
      if (e > v.take.dur + 0.7) {
        host.caption.dataset.on = 'false'
        voice = null
      }
    }

    // momo.
    const h = home()
    charge = charging ? Math.min(1, charge + dt / 1.6) : 0
    droop = lerp(droop, droopTo, 1 - Math.exp(-dt * 3))
    glow = lerp(glow, glowTo, 1 - Math.exp(-dt * 4))
    trauma = Math.max(0, trauma - dt * 1.5)
    flash = Math.max(0, flash - dt * 2.8)
    const lx = look ? clamp((look.x - h.x) / (W / 2), -1, 1) : 0
    const ly = look ? clamp((look.y - h.y) / (H / 2), -1, 1) : 0
    spring(M.lx, lx * 16, 3, 0.6, dt)
    spring(M.ly, ly * 10, 3, 0.6, dt)
    spring(M.pop, 0, 4.5, 0.35, dt)
    const shakeM = reduced ? 0 : rage * 2.5 + charge * 5
    const mx = M.lx.x + rnd(-shakeM, shakeM)
    const my = M.ly.x + rnd(-shakeM, shakeM) + droop * 12 + Math.sin(now * 2.1) * 3
    host.momo.style.transform = `translate(${mx.toFixed(1)}px, ${my.toFixed(1)}px) scale(${(1 + M.pop.x * 0.05).toFixed(3)})`
    const au = Math.max(charge * 0.9, glow * (0.5 + 0.1 * Math.sin(now * 3)))
    host.aura.style.opacity = au.toFixed(3)
    host.aura.style.transform = `translate(-50%, -50%) scale(${(0.6 + charge * 0.5 + glow * 0.35).toFixed(3)})`

    // The stage shakes.
    const sh = reduced ? 0 : trauma * trauma * 18 + rage * 1.2 + charge * 3
    host.world.style.transform = sh > 0.05 ? `translate(${rnd(-sh, sh).toFixed(1)}px, ${rnd(-sh, sh).toFixed(1)}px)` : ''

    // Cards.
    for (let i = cards.length - 1; i >= 0; i--) {
      const c = cards[i]
      if (c.dying >= 99) {
        cards.splice(i, 1)
        continue
      }
      if (c.dying) {
        c.dying += dt
        c.ty += 220 * dt
        if (c.dying > 0.3) {
          c.el.remove()
          cards.splice(i, 1)
          continue
        }
      }
      const k = 1 - Math.exp(-dt * 12)
      c.x = lerp(c.x, c.tx, k)
      c.y = lerp(c.y, c.ty, k)
      spring(c.pop, 1, 4, 0.45, dt)
      spring(c.kx, 0, 3.5, 0.4, dt)
      spring(c.ky, 0, 3.5, 0.4, dt)
      let x = c.x + c.kx.x * 0.05
      let y = c.y + c.ky.x * 0.05
      if (c.src === 'yt' || c.src === 'ig' || c.src === 'x') {
        const j = reduced ? 0 : rage * 2 + charge * 4
        // The charge pulls the cards to momo.
        x = lerp(x, h.x, charge * charge * 0.16) + rnd(-j, j)
        y = lerp(y, h.y, charge * charge * 0.16) + rnd(-j, j)
      }
      const fade = c.dying ? 1 - c.dying / 0.3 : clamp((now - c.born) / 0.12, 0, 1)
      c.el.style.opacity = clamp(fade, 0, 1).toFixed(2)
      c.el.style.transform = `translate(${(x - c.w / 2).toFixed(1)}px, ${(y - c.h / 2).toFixed(1)}px) rotate(${c.rot.toFixed(1)}deg) scale(${Math.max(0.05, c.pop.x).toFixed(3)})`
    }

    // Words in the air.
    for (let i = flies.length - 1; i >= 0; i--) {
      const f = flies[i]
      f.t += dt
      const p = clamp(f.t / f.dur, 0, 1)
      const e = p * p * (3 - 2 * p)
      const tx = f.to.x + f.to.w * 0.22
      const ty = f.to.y - f.to.h * 0.38
      const x = lerp(f.x0, tx, e)
      const y = lerp(f.y0, ty, e) - Math.sin(p * Math.PI) * 46
      f.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) scale(${(0.5 + Math.sin(p * Math.PI) * 1.1 + p * 0.5).toFixed(2)})`
      if (p >= 1) {
        flies.splice(i, 1)
        land(f)
      }
    }
    drawFx(dt)
  }

  function frame(t: number) {
    const dt = clamp((t - last) / 1000, 0, 0.05)
    last = t
    tick(dt)
    if (!done) raf = requestAnimationFrame(frame)
  }

  function clean() {
    cancelAnimationFrame(raf)
    window.removeEventListener('resize', resize)
    setPuppetMouth(undefined)
    audio.close()
    host.cards.innerHTML = ''
    host.words.innerHTML = ''
    ctx.clearRect(0, 0, W, H)
    host.momo.style.transform = ''
    host.world.style.transform = ''
    host.aura.style.opacity = '0'
    host.caption.dataset.on = 'false'
    delete host.stage.dataset.lanes
  }
  function end() {
    if (done) return
    done = true
    clean()
    host.onEnd()
  }

  pose('at-ease', 'happy')
  raf = requestAnimationFrame(frame)
  // The story starts when the sounds are loaded, or after 3 seconds.
  let started = false
  const start = () => {
    if (started || done) return
    started = true
    write()
    live = true
  }
  void loadVoice().then(start)
  setTimeout(start, 3000)

  return {
    setMuted: (on) => audio.setMuted(on),
    stop() {
      if (done) return
      done = true
      clean()
    },
    advance(seconds) {
      for (let t = 0; t < seconds && !done; t += 1 / 60) tick(1 / 60)
    },
  }
}
