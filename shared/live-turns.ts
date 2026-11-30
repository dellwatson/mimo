// Turn-taking for the live camera (/Users/Shared/momo/.claude/worktrees/mimo-firebase/src/lib/live/session.ts).
//
// The live model answers when the person stops talking. This file decides the
// other case: when the app may ask momo to speak first, from what the camera
// sees ("I can't see it clearly, bring it closer", "is it ...?").
//
// Rules, in order:
//   1. Never while the person talks, or shortly after: they may only be pausing.
//   2. Never while momo talks, or shortly after: momo may have just said it.
//   3. Only while a product is being shown: the person asked momo to look, or
//      the camera saw an object a moment ago.
//   4. The view must stay the same for a while, so a passing blur says nothing.
//   5. A short gap between two notes, and at most two "can't see" notes for
//      one product. After that momo waits for the person.
//
// No imports from the browser, so the tests in /Users/Shared/momo/.claude/worktrees/mimo-firebase/server can run it.

/** What the on-device detector says about the product in view. */
export type Clarity = 'none' | 'far' | 'blurry' | 'ok'

export interface TurnState {
  now: number
  /** Last time the person's voice was heard (mic level or a transcript). */
  userHeardAt: number
  /** When momo's voice ends: the end of the queued audio. In the past when momo is quiet. */
  momoUntil: number
  /** Last time momo's voice or words arrived. */
  momoAt: number
  clarity: Clarity
  /** Since when the clarity has this value. */
  claritySince: number
  /** Last time the detector saw any object. */
  objectAt: number
  /** Last time the person said words about a product ("look", "this", "new product"). */
  askedAt: number
  /** Last note the app sent to momo. */
  noteAt: number
  /** "Can't see" notes sent for the product now in view. */
  unclearNotes: number
  /** A clear look at this product was already sent, or momo already named it. */
  seen: boolean
}

export type Note = { kind: 'unclear'; clarity: Exclude<Clarity, 'ok'> } | { kind: 'clear' }

export const TURN = {
  /** Quiet time after the person's last word. A breath is shorter, a finished turn is longer. */
  userQuietMs: 1600,
  /** Quiet time after momo's voice ends. */
  momoQuietMs: 1200,
  /** How long a bad view must last before momo says so. */
  unclearHoldMs: 2500,
  /** How long a good view must last before momo looks closely. Short: it should feel quick. */
  clearHoldMs: 700,
  /** Gap between two notes. */
  noteGapMs: 8000,
  /** At most this many "can't see" notes for one product. */
  maxUnclear: 2,
  /** A product request ("look at this") counts for this long. */
  askedForMs: 20_000,
  /** An object seen this recently still counts as being shown. */
  objectForMs: 6000,
} as const

export const isUserTalking = (s: Pick<TurnState, 'now' | 'userHeardAt'>) => s.now - s.userHeardAt < TURN.userQuietMs
export const isMomoTalking = (s: Pick<TurnState, 'now' | 'momoUntil' | 'momoAt'>) =>
  s.now < s.momoUntil + TURN.momoQuietMs || s.now - s.momoAt < TURN.momoQuietMs

/** The note the app may send to momo now, or undefined to stay quiet. */
export function nextNote(s: TurnState): Note | undefined {
  if (isUserTalking(s) || isMomoTalking(s)) return undefined
  if (s.now - s.noteAt < TURN.noteGapMs) return undefined
  const showing = s.now - s.askedAt < TURN.askedForMs || s.now - s.objectAt < TURN.objectForMs
  if (!showing) return undefined
  const held = s.now - s.claritySince
  if (s.clarity === 'ok') return !s.seen && held >= TURN.clearHoldMs ? { kind: 'clear' } : undefined
  if (s.seen || s.unclearNotes >= TURN.maxUnclear || held < TURN.unclearHoldMs) return undefined
  return { kind: 'unclear', clarity: s.clarity }
}

/** Words that mean "look at this product". */
const ASK = /\b(look|see|check|show|this|these|that one|product|bought|got|new|scan|read|what is it|what's this|ingredients?)\b/i
export const asksToLook = (text: string) => ASK.test(text)

/**
 * The part of momo's reply that is ready to be spoken: the finished sentences after `from`.
 * Gemini's transcript arrives in pieces; a sentence is finished at . ! ? or … before a space or the end.
 * `all`: the reply is complete, so the rest goes too. upTo: how far the text has gone to the voice now.
 */
export function readySpeech(text: string, from: number, all: boolean): { chunk: string; upTo: number } {
  const rest = text.slice(from)
  let cut = all ? rest.length : 0
  if (!all) for (const m of rest.matchAll(/[.!?…](?=\s|$)/g)) cut = m.index + 1
  return { chunk: rest.slice(0, cut).trim(), upTo: from + cut }
}
