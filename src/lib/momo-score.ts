import type { Mood } from '@shared/types.ts'
import type { Attitude } from '@/lib/momo-attitudes'
import type { Look } from '@/lib/momo2d/scene'
import type { Gesture } from '@/state/mascot'

// A score: a list of cues on a time line. Each cue changes one or more things
// at its time: the attitude, the look, the mood, or it plays a gesture.
// A score is plain data, so an agent or a person can write one.

export interface Cue {
  /** Seconds from the start. */
  at: number
  /** null goes back to the mood alone. */
  attitude?: Attitude | null
  gesture?: Gesture
  look?: Look
  mood?: Mood
}

export const DEMO_SCORE: Cue[] = [
  { at: 0, attitude: null, mood: 'happy', look: 'soft' },
  { at: 0.6, gesture: 'wave' },
  { at: 2, attitude: 'curious' },
  { at: 3.2, attitude: 'thinking' },
  { at: 4.4, attitude: 'idea', gesture: 'perk' },
  { at: 5.6, attitude: 'selling' },
  { at: 6.8, attitude: 'wink' },
  { at: 8, attitude: 'laugh', gesture: 'wiggle' },
  { at: 9.4, look: 'sticker', attitude: 'proud' },
  { at: 10.4, look: 'ink', attitude: 'secret' },
  { at: 11.4, look: 'sketch', attitude: 'doubtful' },
  { at: 12.4, look: 'chalk', attitude: 'alarmed' },
  { at: 13.4, look: 'riso', attitude: 'flirty' },
  { at: 14.4, look: 'blueprint', attitude: 'determined' },
  { at: 15.6, look: 'soft', attitude: 'shy' },
  { at: 16.8, attitude: 'sleepy' },
  { at: 18.2, attitude: 'love', gesture: 'hop' },
  { at: 19.8, attitude: null, mood: 'happy' },
]

/** Plays the cues at their times. Returns a function that stops the score. */
export function playScore(cues: readonly Cue[], onCue: (cue: Cue, index: number) => void, onEnd: () => void): () => void {
  const timers = cues.map((cue, i) => setTimeout(() => onCue(cue, i), cue.at * 1000))
  timers.push(setTimeout(onEnd, (Math.max(0, ...cues.map((c) => c.at)) + 1.2) * 1000))
  return () => timers.forEach(clearTimeout)
}
