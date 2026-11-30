import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asksToLook, nextNote, TURN, type TurnState } from '../shared/live-turns.ts'

// Tests for the live camera turn-taking rules: when the app may ask momo to speak first.
// Run: npm test   (in /Users/Shared/momo/.claude/worktrees/mimo-firebase)

const T = 100_000
/** The person showed a product 3 s ago, everyone is quiet, the view has been "far" for 3 s. */
const base = (over: Partial<TurnState> = {}): TurnState => ({
  now: T,
  userHeardAt: T - 3000,
  momoUntil: T - 5000,
  momoAt: T - 5000,
  clarity: 'far',
  claritySince: T - 3000,
  objectAt: T - 100,
  askedAt: T - 3000,
  noteAt: 0,
  unclearNotes: 0,
  seen: false,
  ...over,
})

test('a far product, with everyone quiet, asks to bring it closer', () => {
  assert.deepEqual(nextNote(base()), { kind: 'unclear', clarity: 'far' })
})

test('never while the person is talking or has just paused', () => {
  assert.equal(nextNote(base({ userHeardAt: T - 200 })), undefined)
  assert.equal(nextNote(base({ userHeardAt: T - (TURN.userQuietMs - 100) })), undefined)
})

test('never while momo talks, or right after', () => {
  assert.equal(nextNote(base({ momoUntil: T + 2000 })), undefined)
  assert.equal(nextNote(base({ momoUntil: T - 500 })), undefined)
  assert.equal(nextNote(base({ momoAt: T - 300 })), undefined)
})

test('a short blur says nothing', () => {
  assert.equal(nextNote(base({ clarity: 'blurry', claritySince: T - 800 })), undefined)
})

test('at most two "can not see" notes for one product, with a gap between them', () => {
  assert.equal(nextNote(base({ noteAt: T - 3000, unclearNotes: 1 })), undefined)
  assert.deepEqual(nextNote(base({ noteAt: T - TURN.noteGapMs, unclearNotes: 1 })), { kind: 'unclear', clarity: 'far' })
  assert.equal(nextNote(base({ noteAt: T - 60_000, unclearNotes: 2 })), undefined)
})

test('a clear, steady view asks momo to look closely once', () => {
  assert.deepEqual(nextNote(base({ clarity: 'ok', claritySince: T - 900 })), { kind: 'clear' })
  assert.equal(nextNote(base({ clarity: 'ok', claritySince: T - 300 })), undefined)
  assert.equal(nextNote(base({ clarity: 'ok', claritySince: T - 900, seen: true })), undefined)
})

test('no notes when nothing is being shown', () => {
  assert.equal(nextNote(base({ askedAt: 0, objectAt: 0, clarity: 'none' })), undefined)
})

test('words that ask momo to look', () => {
  assert.ok(asksToLook('hey I have a new product, look'))
  assert.ok(asksToLook('what is this'))
  assert.ok(!asksToLook('my skin feels fine today'))
})
