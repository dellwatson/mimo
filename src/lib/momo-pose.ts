import type { Mood } from '@shared/types.ts'
import { ATTITUDES } from '@/lib/momo-attitudes'
import { isTalking, mouthOpen, type Gesture, type MascotInput, type MascotPhase } from '@/state/mascot'

// momo's pose engine. It has no drawing code: the 3D renderer
// (src/lib/momo3d/scene.ts) and the 2D renderer (src/lib/momo2d/scene.ts) both
// read the pose it makes, so momo moves the same way in each.
//
// Each frame it builds one pose from layers:
//   1. mood: the face (eyes, brows, mouth, blush)
//   2. phase: the body (lean in to listen, look up to think, bounce to talk)
//   3. attitude: an optional named pose over both (src/lib/momo-attitudes.ts),
//      then an optional free pose over that (the studio page uses it)
//   4. life: breathing, blinking, looking at the pointer, the mouth on the voice
//   5. gestures: one-shot moves (hop, wiggle, wave, squish, nod, droop, perk)
// Layers 1 to 3 ease toward their targets; layers 4 and 5 add on top.

export interface Pose {
  y: number
  squash: number
  lean: number
  tilt: number
  turn: number
  armL: number
  armR: number
  eyeOpen: number
  eyeSize: number
  eyeL: number
  lookX: number
  lookY: number
  browY: number
  browTilt: number
  browL: number
  smile: number
  frown: number
  open: number
  oh: number
  blush: number
  /** Paws in front of the body. F: 0 the arm hangs at the side, 1 the paw is at (X, Y) from the body centre. */
  handLF: number
  handLX: number
  handLY: number
  handRF: number
  handRX: number
  handRY: number
  /** 0 to 1: the cheeks push the eyes into happy arcs. */
  eyeSmile: number
  /** 0 to 1: a flat upper lid comes down over the eye. */
  lid: number
  /** Slope of the upper lid. More than 0: the inner end is lower (firm). Less than 0: the outer end is lower (soft). */
  lidTilt: number
  /** Size of the iris and the pupil. 1 is the usual size. */
  pupil: number
  mouthX: number
  mouthTilt: number
  /** One eye closes. 1: the eye on the right of the screen. -1: the eye on the left. */
  wink: number
  /** Marks, 0 to 1. */
  sweat: number
  tear: number
  sparkle: number
}

const REST: Pose = {
  y: 0, squash: 0, lean: 0, tilt: 0, turn: 0, armL: 0, armR: 0,
  eyeOpen: 1, eyeSize: 1, eyeL: 0, lookX: 0, lookY: 0,
  browY: 0, browTilt: 0, browL: 0, smile: 0.5, frown: 0, open: 0, oh: 0, blush: 0.7,
  handLF: 0, handLX: -0.9, handLY: -0.3, handRF: 0, handRX: 0.9, handRY: -0.3,
  eyeSmile: 0, lid: 0, lidTilt: 0, pupil: 1, mouthX: 0, mouthTilt: 0, wink: 0, sweat: 0, tear: 0, sparkle: 0,
}

const FACE: Record<Mood, Partial<Pose>> = {
  happy: { eyeOpen: 0.92, smile: 1, blush: 0.9 },
  calm: { eyeOpen: 0.55, smile: 0.55, blush: 0.6, browY: -0.01 },
  excited: { eyeOpen: 1.05, eyeSize: 1.12, smile: 1, open: 0.35, blush: 1, browY: 0.025 },
  curious: { eyeL: 0.12, tilt: 0.14, oh: 0.45, smile: 0.15, browL: 0.03 },
  concerned: { eyeOpen: 0.85, eyeSize: 0.93, smile: 0, frown: 0.65, browTilt: 0.35, blush: 0.35, lean: -0.04 },
}

const BODY: Record<MascotPhase, Partial<Pose>> = {
  idle: {},
  listening: { lean: 0.1, tilt: 0.06, armL: 0.25, armR: 0.25 },
  thinking: { lookX: 0.55, lookY: 0.6, oh: 0.25 },
  speaking: { armL: 0.1, armR: 0.1 },
}

const ON_MOOD: Partial<Record<Mood, Gesture>> = { excited: 'hop', happy: 'wiggle', concerned: 'droop' }

const DURATION: Record<Gesture, number> = { hop: 0.62, wiggle: 0.9, wave: 1.3, squish: 0.5, nod: 0.4, droop: 1.4, perk: 0.45 }

const sin = Math.sin
const PI = Math.PI
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const damp = (a: number, b: number, lambda: number, dt: number) => a + (b - a) * (1 - Math.exp(-lambda * dt))
const bump = (p: number) => sin(PI * clamp(p, 0, 1))
const ease = (p: number) => Math.min(1, p * 4) * Math.min(1, (1 - p) * 4)

/** Adds one gesture at progress p (0 to 1) onto the pose. */
function applyGesture(g: Gesture, p: number, o: Pose) {
  switch (g) {
    case 'hop': {
      if (p < 0.18) o.squash += 0.14 * bump(p / 0.18)
      else if (p < 0.85) {
        const q = bump((p - 0.18) / 0.67)
        o.y += 0.38 * q
        o.squash -= 0.06 * q
        o.armL += 0.6 * q
        o.armR += 0.6 * q
      } else o.squash += 0.12 * bump((p - 0.85) / 0.15)
      break
    }
    case 'wiggle':
      o.tilt += sin(p * 6 * PI) * 0.13 * (1 - p)
      o.turn += sin(p * 6 * PI + 1) * 0.1 * (1 - p)
      break
    case 'wave': {
      const e = ease(p)
      // Higher than this, the paw goes behind the fur.
      o.armR += e * 0.85 + e * sin(p * 8 * PI) * 0.3
      o.tilt -= e * 0.05
      break
    }
    case 'squish':
      o.squash += 0.24 * bump(p / 0.6) - 0.06 * bump((p - 0.6) / 0.4)
      o.eyeOpen *= 1 - 0.85 * bump(p)
      o.smile += 0.5 * bump(p)
      o.blush += 0.4 * bump(p)
      break
    case 'nod':
      o.lean += 0.12 * bump(p)
      break
    case 'droop': {
      const e = ease(p)
      o.squash += 0.06 * e
      o.armL -= 0.25 * e
      o.armR -= 0.25 * e
      o.lean -= 0.05 * e
      break
    }
    case 'perk':
      o.squash -= 0.08 * bump(p)
      o.eyeOpen += 0.15 * bump(p)
      o.y += 0.05 * bump(p)
      break
  }
}

export interface Poser {
  set(input: MascotInput): void
  play(g: Gesture): void
  /** Moves time forward to now and returns the pose to draw. */
  step(): Pose
  /** Seconds that the last step() moved. */
  readonly dt: number
  /** Call after a pause, so the paused time is not played back. */
  skip(): void
  dispose(): void
}

/** Makes the pose for one momo. `el` is its canvas: the eyes follow the pointer around it, and a tap on it plays a move. */
export function createPoser(el: HTMLElement): Poser {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  let input: MascotInput = { mood: 'happy', phase: 'idle' }
  const pose: Pose = { ...REST }
  const gestures: { g: Gesture; t0: number }[] = []
  let last = performance.now()
  let t = 0
  let dt = 0
  let wasTalking = false
  let mouth = 0
  let blinkAt = 1.5
  let blinkTwice = false
  let wanderAt = 0
  const wander = { x: 0, y: 0 }
  const pointer = { x: 0, y: 0, at: -99 }

  const play = (g: Gesture) => {
    if (reduced && (g === 'hop' || g === 'wiggle')) return
    for (let i = gestures.length - 1; i >= 0; i--) if (gestures[i].g === g) gestures.splice(i, 1)
    gestures.push({ g, t0: t })
  }

  const onMove = (e: PointerEvent) => {
    const r = el.getBoundingClientRect()
    pointer.x = clamp((e.clientX - (r.left + r.width / 2)) / 320, -1, 1)
    pointer.y = clamp(-(e.clientY - (r.top + r.height * 0.45)) / 320, -1, 1)
    pointer.at = t
  }
  const onPoke = () => play(Math.random() < 0.6 ? 'squish' : Math.random() < 0.5 ? 'hop' : 'wiggle')
  window.addEventListener('pointermove', onMove, { passive: true })
  el.addEventListener('pointerdown', onPoke)

  function step(): Pose {
    const now = performance.now()
    dt = Math.min((now - last) / 1000, 0.05)
    last = now
    t += dt
    const talking = isTalking()
    if (talking && !wasTalking) play('perk')
    wasTalking = talking
    const phase: MascotPhase = input.phase === 'idle' && talking ? 'speaking' : input.phase

    // Layers 1 to 3: ease toward the mood, the phase and the attitude.
    const target: Pose = { ...REST, ...FACE[input.mood] }
    for (const [k, v] of Object.entries(BODY[phase]) as [keyof Pose, number][]) target[k] += v
    if (phase === 'thinking') target.tilt += sin(t * 0.9) * 0.06
    if (input.attitude) Object.assign(target, ATTITUDES[input.attitude])
    if (input.pose) Object.assign(target, input.pose)
    for (const k of Object.keys(pose) as (keyof Pose)[]) pose[k] = damp(pose[k], target[k], 6, dt)

    // Layer 4: life.
    const o: Pose = { ...pose }
    const calm = reduced ? 0.4 : 1
    o.squash += sin(t * 2 * PI * 0.28) * 0.012 * calm
    o.armL += sin(t * 1.3) * 0.05 * calm
    o.armR += sin(t * 1.3 + 0.8) * 0.05 * calm

    if (t > blinkAt) {
      const p = (t - blinkAt) / 0.14
      if (p >= 1) {
        if (blinkTwice) {
          blinkTwice = false
          blinkAt = t + 0.08
        } else {
          blinkAt = t + 2 + Math.random() * 3.5
          blinkTwice = Math.random() < 0.2
        }
      } else o.eyeOpen *= 1 - 0.92 * bump(p)
    }

    const att = { ...(input.attitude ? ATTITUDES[input.attitude] : undefined), ...input.pose }
    // An attitude that sets where the eyes look keeps them there.
    if (phase !== 'thinking' && att.lookX === undefined && att.lookY === undefined) {
      if (t - pointer.at < 2.5) {
        o.lookX += pointer.x
        o.lookY += pointer.y
      } else {
        if (t > wanderAt) {
          wander.x = (Math.random() - 0.5) * 0.6
          wander.y = (Math.random() - 0.5) * 0.35
          if (Math.random() < 0.4) wander.x = wander.y = 0 // look back at the person
          wanderAt = t + 1 + Math.random() * 2.5
        }
        o.lookX += wander.x
        o.lookY += wander.y
      }
    }

    mouth = damp(mouth, mouthOpen(), 25, dt)
    o.open += mouth * 0.85
    o.oh += mouth * 0.15
    o.smile *= 1 - mouth * 0.4
    o.y += mouth * 0.015
    o.squash += mouth * 0.02
    if (phase === 'speaking') {
      o.armL += sin(t * 2.1) * 0.1
      o.armR += sin(t * 2.1 + 2) * 0.1
    }

    // Layer 5: gestures.
    for (let i = gestures.length - 1; i >= 0; i--) {
      const p = (t - gestures[i].t0) / DURATION[gestures[i].g]
      if (p >= 1) gestures.splice(i, 1)
      else applyGesture(gestures[i].g, p, o)
    }

    o.lookX = clamp(o.lookX, -1, 1)
    o.lookY = clamp(o.lookY, -1, 1)
    return o
  }

  return {
    set(next) {
      if (next.mood !== input.mood && ON_MOOD[next.mood]) play(ON_MOOD[next.mood]!)
      input = next
    },
    play,
    step,
    get dt() {
      return dt
    },
    skip() {
      last = performance.now()
    },
    dispose() {
      window.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerdown', onPoke)
    },
  }
}
