// Which part of a streaming live reply momo speaks next (shared/live-turns.ts).
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readySpeech } from '../shared/live-turns.ts'

describe('readySpeech', () => {
  it('speaks finished sentences only, while the reply streams', () => {
    assert.deepEqual(readySpeech('Oh, nice! Is that the', 0, false), { chunk: 'Oh, nice!', upTo: 9 })
    assert.deepEqual(readySpeech('Oh, nice! Is that the CeraVe cream?', 9, false), { chunk: 'Is that the CeraVe cream?', upTo: 35 })
    assert.deepEqual(readySpeech('Oh, nice! Is that the', 9, false), { chunk: '', upTo: 9 })
  })

  it('does not cut inside a number, and the end takes the rest', () => {
    assert.deepEqual(readySpeech('It has SPF 50.5 and', 0, false), { chunk: '', upTo: 0 })
    assert.deepEqual(readySpeech('It has SPF 50.5 and', 0, true), { chunk: 'It has SPF 50.5 and', upTo: 19 })
  })

  it('a pause mark ends a sentence too', () => {
    assert.equal(readySpeech('Hmm… let me look', 0, false).chunk, 'Hmm…')
  })
})
