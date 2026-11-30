import { ATTITUDES as NAMES, type Attitude } from '@shared/types.ts'
import type { Pose } from '@/lib/momo-pose'

// momo, broken down. The character is a set of layers (hands, eyes, brows,
// mouth, body, marks). Each layer has small named parts. An attitude is a
// whole-character pose with a name: a mix of parts, plus its own values.
// The pose engine (src/lib/momo-pose.ts) lays an attitude over the mood and
// the phase. Both renderers (2D and 3D) draw from the same table.
//
// To add a part: add one line to its layer in LAYERS.
// To add an attitude: add its name to ATTITUDES in
// /Users/Shared/momo/shared/types.ts and one line to DEFS here.
//
// Hand positions are in body units from the body centre: x to the right of
// the screen, y up. The face is about 1 unit wide each way.

type Part = Partial<Pose>

/** A paw in front of the body. `side` -1: the paw on the left of the screen. */
const paw = (side: -1 | 1, x: number, y: number): Part =>
  side < 0 ? { handLF: 1, handLX: x, handLY: y } : { handRF: 1, handRX: x, handRY: y }
const paws = (x: number, y: number): Part => ({ ...paw(-1, -x, y), ...paw(1, x, y) })

export const LAYERS = {
  hands: {
    'hand-cheek': paw(1, 0.66, -0.14),
    'hands-cheeks': paws(0.66, -0.14),
    'hand-mouth': paw(1, 0.16, -0.14),
    'hands-mouth': paws(0.17, -0.12),
    'hand-chin': paw(1, 0.22, -0.36),
    'hands-chest': paws(0.2, -0.5),
    'hands-belly': paws(0.3, -0.72),
    'hands-eyes': paws(0.34, 0.1),
    'hand-eye': paw(-1, -0.34, 0.1),
    'hand-ear': paw(1, 0.98, 0.22),
    'hand-beside-mouth': paw(1, 0.34, -0.08),
    'hand-head': paw(1, 0.5, 0.78),
    'hands-head': paws(0.55, 0.78),
    'hand-offer': paw(1, 1.18, -0.2),
    'hands-offer': paws(1.15, -0.25),
    // A raised arm goes behind the fur, so a raised paw is a paw in front, above the shoulder.
    'hand-up': paw(1, 1.1, 0.66),
    'hands-up': paws(1.08, 0.62),
    'hands-out': { armL: 0.35, armR: 0.35 },
    'hands-down': { armL: -0.3, armR: -0.3 },
  },
  eyes: {
    'eyes-smile': { eyeSmile: 1 },
    'eyes-half': { lid: 0.42 },
    'eyes-heavy': { lid: 0.62 },
    'eyes-closed': { eyeOpen: 0.06 },
    'eyes-wide': { eyeOpen: 1.1, eyeSize: 1.14, pupil: 0.72 },
    'eyes-tiny': { eyeSize: 1.1, pupil: 0.45 },
    'eyes-sparkle': { eyeSize: 1.12, pupil: 1.12, sparkle: 1 },
    'eyes-firm': { lid: 0.3, lidTilt: 0.3 },
    'eyes-angry': { lid: 0.4, lidTilt: 0.45 },
    'eyes-soft': { lid: 0.22, lidTilt: -0.3 },
    'eye-wink': { wink: 1 },
    'look-side': { lookX: 0.8, lookY: -0.1 },
    'look-away': { lookX: -0.85, lookY: 0.1 },
    'look-up': { lookX: 0.45, lookY: 0.7 },
    'look-down': { lookY: -0.7 },
  },
  brows: {
    'brows-up': { browY: 0.04 },
    'brows-low': { browY: -0.035 },
    'brows-worry': { browTilt: 0.4, browY: 0.01 },
    'brows-firm': { browTilt: -0.35, browY: -0.03 },
    'brow-raise': { browL: 0.05 },
  },
  mouth: {
    'mouth-grin': { smile: 1.1, open: 0.45, frown: 0, oh: 0 },
    'mouth-laugh': { smile: 1.2, open: 0.95, frown: 0, oh: 0 },
    'mouth-smile': { smile: 1, open: 0, frown: 0, oh: 0 },
    'mouth-small': { smile: 0.4, open: 0, frown: 0, oh: 0 },
    'mouth-flat': { smile: 0, open: 0, frown: 0.25, oh: 0 },
    'mouth-o': { smile: 0, open: 0.2, frown: 0, oh: 1 },
    'mouth-yawn': { smile: 0, open: 0.9, frown: 0, oh: 0.8 },
    'mouth-smirk': { smile: 0.7, open: 0, frown: 0, oh: 0, mouthX: 0.05, mouthTilt: 0.22 },
    'mouth-wobble': { smile: 0, open: 0, frown: 0.7, oh: 0 },
    'mouth-frown': { smile: 0, open: 0, frown: 1, oh: 0 },
    'mouth-cry': { smile: 0, open: 0.55, frown: 1, oh: 0 },
  },
  body: {
    'lean-in': { lean: 0.12 },
    'lean-back': { lean: -0.12 },
    'tilt-left': { tilt: -0.14 },
    'tilt-right': { tilt: 0.14 },
    'turn-left': { turn: -0.3 },
    'turn-right': { turn: 0.3 },
    tall: { squash: -0.08 },
    slump: { squash: 0.09 },
    float: { y: 0.14, squash: -0.03 },
  },
  marks: {
    sweat: { sweat: 1 },
    tear: { tear: 1 },
    sparkle: { sparkle: 1 },
    'blush-high': { blush: 1.3 },
    'blush-none': { blush: 0 },
  },
} satisfies Record<string, Record<string, Part>>

export type Layer = keyof typeof LAYERS
export const LAYER_NAMES = Object.keys(LAYERS) as Layer[]

type PartName = { [L in Layer]: keyof (typeof LAYERS)[L] }[Layer]
const PARTS = Object.assign({}, ...Object.values(LAYERS)) as Record<PartName, Part>

/** The pose values of one part. */
export const partOf = (name: string): Part => PARTS[name as PartName] ?? {}

interface AttitudeDef extends Part {
  mix?: PartName[]
}

const DEFS = {
  'at-ease': { mix: ['mouth-small'], tilt: 0.05, lid: 0.12 },
  pleased: { mix: ['eyes-smile', 'mouth-smile'], blush: 1, tilt: -0.06 },
  proud: { mix: ['eyes-smile', 'mouth-smile', 'hands-down', 'lean-back', 'tall'], browY: 0.02 },
  smug: { mix: ['eyes-half', 'mouth-smirk', 'brow-raise', 'lean-back', 'hands-belly'], tilt: 0.08 },
  cheer: { mix: ['hands-up', 'eyes-smile', 'mouth-grin', 'float'], blush: 1 },
  laugh: { mix: ['hands-belly', 'eyes-smile', 'mouth-laugh', 'lean-back'], squash: 0.06, blush: 1, tear: 0.4 },
  giggle: { mix: ['hand-mouth', 'eyes-smile', 'mouth-smile'], tilt: 0.1, blush: 1, squash: 0.04 },
  wink: { mix: ['eye-wink', 'mouth-smirk', 'hand-up'], tilt: 0.1, sparkle: 0.5, handRY: 0.4 },
  flirty: { mix: ['eye-wink', 'hand-cheek', 'mouth-smile', 'blush-high'], tilt: -0.12, lid: 0.2 },
  love: { mix: ['hands-chest', 'eyes-smile', 'mouth-smile', 'blush-high'], sparkle: 0.8, tilt: -0.08 },
  touched: { mix: ['hands-chest', 'eyes-soft', 'brows-worry', 'mouth-small'], tear: 1, blush: 1 },
  shy: { mix: ['hands-cheeks', 'look-down', 'mouth-small', 'blush-high'], tilt: 0.08, squash: 0.05, lookX: -0.4 },
  wow: { mix: ['hands-cheeks', 'eyes-sparkle', 'brows-up', 'mouth-o', 'tall'] },
  gasp: { mix: ['hands-mouth', 'eyes-wide', 'brows-up', 'mouth-o', 'lean-back'] },
  alarmed: { mix: ['hands-head', 'eyes-tiny', 'brows-up', 'mouth-yawn', 'lean-back', 'tall', 'sweat'], oh: 0.3 },
  idea: { mix: ['hand-up', 'eyes-wide', 'brows-up', 'mouth-grin', 'tall'], sparkle: 1, pupil: 1 },
  thinking: { mix: ['hand-chin', 'look-up', 'brow-raise', 'mouth-flat', 'tilt-right'], frown: 0 },
  curious: { mix: ['hand-ear', 'brow-raise', 'mouth-o', 'tilt-right', 'lean-in'], eyeL: 0.12, oh: 0.5 },
  listening: { mix: ['hand-ear', 'mouth-small', 'lean-in'], tilt: 0.08, eyeOpen: 1.05 },
  secret: { mix: ['hand-beside-mouth', 'look-side', 'eyes-half', 'mouth-smirk', 'lean-in'], tilt: -0.08 },
  selling: { mix: ['hand-offer', 'eyes-smile', 'mouth-grin', 'tilt-left'], sparkle: 0.6 },
  offer: { mix: ['hands-offer', 'brows-up', 'mouth-smile', 'lean-in'] },
  please: { mix: ['hands-chest', 'eyes-sparkle', 'brows-worry', 'mouth-small', 'lean-in'], handLY: -0.3, handRY: -0.3, handLX: -0.12, handRX: 0.12 },
  determined: { mix: ['eyes-firm', 'brows-firm', 'mouth-smile', 'hands-chest', 'lean-in'], smile: 0.6 },
  doubtful: { mix: ['eyes-half', 'brow-raise', 'look-side', 'mouth-smirk', 'tilt-right'], smile: 0.1, frown: 0.2 },
  unimpressed: { mix: ['eyes-heavy', 'mouth-flat', 'hands-down', 'brows-low', 'slump'], blush: 0.3 },
  fedup: { mix: ['eyes-heavy', 'look-away', 'mouth-frown', 'brows-low', 'hands-belly', 'slump'], frown: 0.6, blush: 0.2 },
  bored: { mix: ['hand-cheek', 'eyes-heavy', 'look-away', 'mouth-flat', 'slump'], tilt: 0.16, handRY: -0.2 },
  angry: { mix: ['eyes-angry', 'brows-firm', 'mouth-frown', 'hands-belly', 'lean-in'], blush: 1.1, squash: -0.03 },
  // Holds its head, eyes shut tight, and shakes: too much at one time.
  stressed: { mix: ['hands-head', 'eyes-closed', 'brows-firm', 'mouth-wobble', 'sweat', 'lean-in'], blush: 1.2, squash: 0.05, browY: -0.045 },
  // The shout: paws up, eyes hard, mouth wide open.
  furious: { mix: ['hands-up', 'eyes-angry', 'brows-firm', 'mouth-yawn', 'lean-in', 'tall'], blush: 1.3, oh: 0.25, open: 1, browY: -0.045 },
  worried: { mix: ['hands-mouth', 'brows-worry', 'mouth-wobble', 'sweat'], eyeSize: 0.95, blush: 0.3, handLY: -0.3, handRY: -0.3 },
  oops: { mix: ['hand-head', 'look-side', 'brows-worry', 'mouth-smirk', 'sweat'], tilt: -0.08, mouthTilt: -0.2 },
  sad: { mix: ['eyes-soft', 'brows-worry', 'look-down', 'mouth-wobble', 'hands-down', 'slump'], tear: 0.6, blush: 0.3 },
  crying: { mix: ['hands-eyes', 'brows-worry', 'mouth-cry', 'slump', 'tear'], eyeOpen: 0.3, handLY: 0, handRY: 0 },
  beaten: { mix: ['eyes-closed', 'brows-worry', 'mouth-wobble', 'hands-down', 'slump', 'sweat'], squash: 0.14, tilt: 0.2 },
  sleepy: { mix: ['eyes-heavy', 'hands-down', 'mouth-yawn', 'brows-low', 'slump'], lid: 0.78, open: 0.4, tilt: 0.12 },
  peek: { mix: ['hands-eyes', 'mouth-smile'], handRX: 0.5, handRY: -0.12, tilt: 0.06 },
} satisfies Record<Attitude, AttitudeDef>

export type { Attitude }

function flatten({ mix = [], ...own }: AttitudeDef): Part {
  return Object.assign({}, ...mix.map((p) => PARTS[p]), own)
}

/** Each attitude as the pose values it sets. An attitude replaces these values; the others stay with the mood and the phase. */
export const ATTITUDES = Object.fromEntries(Object.entries(DEFS).map(([k, d]) => [k, flatten(d)])) as Record<Attitude, Part>

/** The parts each attitude is mixed from, for tools that show the breakdown. */
export const ATTITUDE_MIX = Object.fromEntries(Object.entries(DEFS).map(([k, d]) => [k, (d as AttitudeDef).mix ?? []])) as Record<Attitude, string[]>

export const ATTITUDE_NAMES: readonly Attitude[] = NAMES
