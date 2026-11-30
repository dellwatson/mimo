import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AiError, aiErrorOf, DEVICE_TOKEN_LIMIT, effectiveMode, parseJsonAnswer, schemaInstruction } from '../shared/ai.ts'

// Tests for /Users/Shared/momo/shared/ai.ts: the parts of the hybrid AI layer that need no model.

test('effectiveMode keeps a short prefer_on_device request on the device', () => {
  for (const platform of ['web', 'ios', 'android'] as const) {
    assert.equal(effectiveMode({ mode: 'prefer_on_device', prompt: 'My skin feels tight today.' }, platform), 'prefer_on_device')
  }
})

test('effectiveMode sends a request that is too long for the device to the cloud', () => {
  // About 3 characters for each token: this prompt is above the iOS and Android limits and below the web limit.
  const prompt = 'x'.repeat((DEVICE_TOKEN_LIMIT.ios + 500) * 3)
  assert.equal(effectiveMode({ mode: 'prefer_on_device', prompt }, 'ios'), 'only_in_cloud')
  assert.equal(effectiveMode({ mode: 'prefer_on_device', prompt }, 'android'), 'only_in_cloud')
  assert.equal(effectiveMode({ mode: 'prefer_on_device', prompt }, 'web'), 'prefer_on_device')
})

test('effectiveMode counts the system text and the schema', () => {
  const system = 'y'.repeat(DEVICE_TOKEN_LIMIT.web * 3)
  assert.equal(effectiveMode({ mode: 'prefer_on_device', system, prompt: 'hello' }, 'web'), 'only_in_cloud')
})

test('effectiveMode sends an image request on iOS to the cloud, and keeps it on web and Android', () => {
  const image = { mimeType: 'image/jpeg', data: 'AAAA' } as const
  assert.equal(effectiveMode({ mode: 'prefer_on_device', prompt: 'What is this?', image }, 'ios'), 'only_in_cloud')
  assert.equal(effectiveMode({ mode: 'prefer_on_device', prompt: 'What is this?', image }, 'web'), 'prefer_on_device')
  assert.equal(effectiveMode({ mode: 'prefer_on_device', prompt: 'What is this?', image }, 'android'), 'prefer_on_device')
})

test('effectiveMode never moves an only_on_device request off the device', () => {
  const prompt = 'x'.repeat(100_000)
  assert.equal(effectiveMode({ mode: 'only_on_device', prompt }, 'ios'), 'only_on_device')
  assert.equal(effectiveMode({ mode: 'only_in_cloud', prompt }, 'ios'), 'only_in_cloud')
  assert.equal(effectiveMode({ mode: 'prefer_in_cloud', prompt }, 'android'), 'prefer_in_cloud')
})

test('parseJsonAnswer reads plain JSON, a code fence, and JSON with text around it', () => {
  assert.deepEqual(parseJsonAnswer('{"mood":"happy"}'), { mood: 'happy' })
  assert.deepEqual(parseJsonAnswer('```json\n{"mood":"happy"}\n```'), { mood: 'happy' })
  assert.deepEqual(parseJsonAnswer('Here you go: {"feelings":["tight","red"],"note":"a } in text"} Thanks.'), { feelings: ['tight', 'red'], note: 'a } in text' })
  assert.deepEqual(parseJsonAnswer('Sure. ["a","b"]'), ['a', 'b'])
})

test('parseJsonAnswer throws bad_json when there is no JSON', () => {
  assert.throws(() => parseJsonAnswer('I cannot answer that.'), (err: unknown) => err instanceof AiError && err.code === 'bad_json')
  assert.throws(() => parseJsonAnswer('{"open": '), (err: unknown) => err instanceof AiError && err.code === 'bad_json')
})

test('aiErrorOf reads the code from a native error line', () => {
  assert.equal(aiErrorOf('not_configured: GoogleService-Info.plist is missing').code, 'not_configured')
  assert.equal(aiErrorOf(new Error('on_device_unavailable: Apple Intelligence is off')).code, 'on_device_unavailable')
  assert.equal(aiErrorOf(new Error('socket closed')).code, 'failed')
  const same = new AiError('unsupported', 'desktop')
  assert.equal(aiErrorOf(same), same)
})

test('schemaInstruction carries the schema', () => {
  const text = schemaInstruction({ type: 'object', properties: { mood: { type: 'string' } } })
  assert.match(text, /"mood"/)
  assert.match(text, /JSON/)
})
