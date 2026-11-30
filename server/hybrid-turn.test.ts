import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AiError, type AiRequest, type AiResult } from '../shared/ai.ts'
import { modeForTurn, runHybridTurn, type ChatFinishRequest, type ChatPlanResult, type HybridDeps } from '../shared/hybrid-turn.ts'
import type { ChatRequest, ChatResult, ContextPack } from '../shared/types.ts'
import { NO_SEARCH_RULE } from './agent/prompt.ts'
import { singleTurn } from './chat/contract.ts'
import { BadDraft, finishHybridTurn, startHybridTurn } from './turn.ts'

// Tests for a chat turn where the app runs the model (Firebase AI Logic):
// /Users/Shared/momo/shared/hybrid-turn.ts and the two server steps in /Users/Shared/momo/server/turn.ts.
// No model, no Jev, no network: the model and the server are fakes, and no Jev key is set.

const PACK: ContextPack = {
  today: '2026-11-21',
  profile: { name: 'Sari', skinType: 'combination', facts: [] },
  shelf: [{ name: 'Invisible Sunscreen SPF 40', brand: 'Supergoop!', category: 'sunscreen', effects: '' }],
  recentDays: ['2026-11-20: calm'],
  watching: [],
  skinCheck: 'done',
}

const REQ: ChatRequest = { context: PACK, history: [{ role: 'momo', text: 'How is your skin today?' }], message: 'My skin feels tight after the new cleanser.' }

const DRAFT = { ask: 'none', reply: 'Tight after the new cleanser, noted.', mood: 'concerned', uses: [], reviews: [], progress: [], feelings: ['tight'], facts: [], events: [], basis: ['diary'] }

const result = (reply: string, tool = 'firebase'): ChatResult => ({
  reply,
  mood: 'calm',
  extract: { products: [], feelings: [], facts: [], events: [], observations: [], ask: 'none' },
  evidence: [],
  meta: { chat: { tool, status: 'live', ms: 1 }, read: { tool: 'jev.read', status: 'sample', ms: 0 }, lane: 'talk' },
})

const PLAN: ChatPlanResult = { ask: { system: 'sys', prompt: 'prompt', schema: { type: 'object' }, mode: 'prefer_on_device' }, lane: 'talk', carry: { lane: 'talk' } }

/** Fakes that count every call, so a test can check how many requests one turn made. */
function fakes(over: Partial<HybridDeps> & { answers?: ((req: AiRequest) => Promise<AiResult>)[] } = {}) {
  const calls = { plan: 0, generate: [] as AiRequest['mode'][], finish: [] as ChatFinishRequest[], server: 0 }
  const answers = [...(over.answers ?? [])]
  const deps: HybridDeps = {
    plan: async () => (calls.plan++, PLAN),
    generate: async (req) => {
      calls.generate.push(req.mode)
      const next = answers.shift()
      if (!next) throw new Error('no fake answer left')
      return next(req)
    },
    finish: async (req) => (calls.finish.push(req), result((req.draft as { reply: string }).reply)),
    serverTurn: async (_req, hooks) => (calls.server++, hooks.onReply?.('server reply'), result('server reply', 'openai')),
    ...over,
  }
  return { deps, calls }
}

const answer = (text: string, source: AiResult['source']) => async (): Promise<AiResult> => ({ text, source, model: source === 'on_device' ? 'gemini-nano' : 'gemini', ms: 5 })

test('modeForTurn: a talk turn goes to the device first, an advice turn to the cloud first', () => {
  assert.equal(modeForTurn('talk'), 'prefer_on_device')
  assert.equal(modeForTurn('advice'), 'prefer_in_cloud')
})

test('runHybridTurn: an on-device answer makes one model call and one finish call', async () => {
  const { deps, calls } = fakes({ answers: [answer(JSON.stringify(DRAFT), 'on_device')] })
  const shown: string[] = []
  const res = await runHybridTurn(deps, REQ, { onReply: (r) => shown.push(r) })
  assert.equal(res.reply, DRAFT.reply)
  assert.deepEqual(calls.generate, ['prefer_on_device'])
  assert.equal(calls.finish.length, 1)
  assert.deepEqual(calls.finish[0].chat, { source: 'on_device', model: 'gemini-nano', ms: 5 })
  assert.equal(calls.server, 0)
  assert.deepEqual(shown, [DRAFT.reply])
})

test('runHybridTurn: the reply is shown while the model still writes the record fields', async () => {
  const json = JSON.stringify(DRAFT)
  const cut = json.indexOf('"mood"')
  const order: string[] = []
  const { deps } = fakes({
    answers: [
      async (req) => {
        req.onText?.(json.slice(0, 30))
        req.onText?.(json.slice(0, cut))
        order.push('model done')
        return { text: json, source: 'in_cloud', ms: 5 }
      },
    ],
  })
  await runHybridTurn(deps, REQ, { onText: (t) => order.push(`typing: ${t}`), onReply: (r) => order.push(`reply: ${r}`) })
  assert.deepEqual(order, ['typing: Tight a', `reply: ${DRAFT.reply}`, 'model done'])
})

test('runHybridTurn: an on-device answer that is not JSON gets one cloud call', async () => {
  const { deps, calls } = fakes({ answers: [answer('Sorry, I cannot do that.', 'on_device'), answer(JSON.stringify(DRAFT), 'in_cloud')] })
  const res = await runHybridTurn(deps, REQ)
  assert.equal(res.reply, DRAFT.reply)
  assert.deepEqual(calls.generate, ['prefer_on_device', 'only_in_cloud'])
  assert.equal(calls.server, 0)
})

test('runHybridTurn: an on-device draft that the server refuses gets one cloud call', async () => {
  let n = 0
  const { deps, calls } = fakes({
    // No "reply" field, so nothing is shown before the server refuses the draft.
    answers: [answer('{"mood":"sleepy"}', 'on_device'), answer(JSON.stringify(DRAFT), 'in_cloud')],
    finish: async (req) => {
      if (n++ === 0) throw new Error('/chat/finish failed (422)')
      return result((req.draft as { reply: string }).reply)
    },
  })
  const res = await runHybridTurn(deps, REQ)
  assert.equal(res.reply, DRAFT.reply)
  assert.deepEqual(calls.generate, ['prefer_on_device', 'only_in_cloud'])
})

test('runHybridTurn: a cloud answer that fails is not asked again; the server turn answers', async () => {
  const { deps, calls } = fakes({ answers: [answer('not json', 'in_cloud')] })
  const res = await runHybridTurn(deps, REQ)
  assert.equal(res.reply, 'server reply')
  assert.deepEqual(calls.generate, ['prefer_on_device'])
  assert.equal(calls.server, 1)
})

test('runHybridTurn: a model call that throws goes to the server turn', async () => {
  const { deps, calls } = fakes({ answers: [async () => Promise.reject(new AiError('failed', 'App Check token refused'))] })
  const res = await runHybridTurn(deps, REQ)
  assert.equal(res.reply, 'server reply')
  assert.equal(calls.generate.length, 1)
  assert.equal(calls.server, 1)
})

test('runHybridTurn: a reply that is on screen is kept when its records fail, and no second reply is made', async () => {
  const { deps, calls } = fakes({
    answers: [answer(JSON.stringify(DRAFT), 'on_device')],
    finish: async () => Promise.reject(new Error('/chat/finish failed (500)')),
  })
  const shown: string[] = []
  const res = await runHybridTurn(deps, REQ, { onReply: (r) => shown.push(r) })
  assert.deepEqual(shown, [DRAFT.reply])
  assert.equal(res.reply, DRAFT.reply)
  assert.equal(res.meta.chat.note, 'records not saved')
  assert.deepEqual(res.extract.observations, [])
  assert.equal(calls.generate.length, 1)
  assert.equal(calls.server, 0)
})

test('runHybridTurn: a model that shows no reply inside the budget is left, and its late reply is not shown', async () => {
  let late: (() => void) | undefined
  const { deps, calls } = fakes({
    replyBudgetMs: 20,
    answers: [
      (req) =>
        new Promise<AiResult>((resolve) => {
          late = () => {
            req.onText?.(JSON.stringify(DRAFT))
            resolve({ text: JSON.stringify(DRAFT), source: 'on_device', ms: 999 })
          }
        }),
    ],
  })
  const shown: string[] = []
  const res = await runHybridTurn(deps, REQ, { onReply: (r) => shown.push(r) })
  late?.()
  await new Promise((r) => setTimeout(r, 5))
  assert.equal(res.reply, 'server reply')
  assert.deepEqual(shown, ['server reply'])
  assert.equal(calls.finish.length, 0)
})

test('runHybridTurn: a records question is answered by the plan step, with no model call', async () => {
  const { deps, calls } = fakes({ plan: async () => ({ done: result('You used your sunscreen today.', 'routine') }) })
  const shown: string[] = []
  const res = await runHybridTurn(deps, REQ, { onReply: (r) => shown.push(r) })
  assert.equal(res.meta.chat.tool, 'routine')
  assert.deepEqual(shown, ['You used your sunscreen today.'])
  assert.equal(calls.generate.length, 0)
  assert.equal(calls.finish.length, 0)
})

test('runHybridTurn: a server with no plan route gets the whole turn', async () => {
  const { deps, calls } = fakes({ plan: async () => Promise.reject(new Error('/chat/plan failed (404)')) })
  const res = await runHybridTurn(deps, REQ)
  assert.equal(res.reply, 'server reply')
  assert.equal(calls.generate.length, 0)
  assert.equal(calls.server, 1)
})

test('singleTurn puts the earlier turns before the memory block and the message', () => {
  const text = singleTurn({ history: REQ.history, context: '<memory>\nToday: 2026-11-21\n</memory>', found: undefined, message: 'hello' })
  assert.equal(text, '<earlier>\nmomo: How is your skin today?\n</earlier>\n\n<memory>\nToday: 2026-11-21\n</memory>\n\nhello')
  assert.equal(singleTurn({ history: [], context: '<memory></memory>', found: '{"picks":[]}', message: 'hi' }), '<memory></memory>\n\n<found>\n{"picks":[]}\n</found>\n\nhi')
})

test('startHybridTurn and finishHybridTurn: a turn with no Jev answer is a device-first talk turn with no product search', async () => {
  const plan = await startHybridTurn(REQ)
  assert.ok('ask' in plan)
  assert.equal(plan.lane, 'talk')
  // No Jev key in the tests, so Jev did not route the turn. It is still a talk turn.
  assert.equal(plan.ask.mode, 'prefer_on_device')
  assert.ok(plan.ask.system.endsWith(NO_SEARCH_RULE))
  assert.match(plan.ask.prompt, /<earlier>\nmomo: How is your skin today\?\n<\/earlier>/)
  assert.match(plan.ask.prompt, /My skin feels tight after the new cleanser\.$/)
  assert.equal(plan.ask.schema.type, 'object')
  assert.equal('$schema' in plan.ask.schema, false)

  // The carry goes to the app and back as JSON.
  const carry = JSON.parse(JSON.stringify(plan.carry))
  const res = finishHybridTurn({ context: PACK, draft: { ...DRAFT, extra: 'ignored' }, carry, chat: { source: 'on_device', model: 'gemini-nano', ms: 420.4 } })
  assert.equal(res.reply, DRAFT.reply)
  assert.equal(res.mood, 'concerned')
  assert.deepEqual(res.extract.feelings, ['tight'])
  assert.deepEqual(res.meta.chat, { tool: 'firebase', status: 'live', ms: 420, model: 'gemini-nano', note: 'on device' })
  assert.equal(res.meta.read.status, 'sample')
  assert.equal(res.meta.lane, 'talk')
  assert.deepEqual(res.evidence.map((e) => e.kind), ['diary'])
})

test('finishHybridTurn refuses a draft or a carry with the wrong shape', async () => {
  const plan = await startHybridTurn(REQ)
  assert.ok('ask' in plan)
  const chat = { source: 'in_cloud', ms: 10 } as const
  assert.throws(() => finishHybridTurn({ context: PACK, draft: { ...DRAFT, mood: 'sleepy' }, carry: plan.carry, chat }), BadDraft)
  assert.throws(() => finishHybridTurn({ context: PACK, draft: 'just text', carry: plan.carry, chat }), BadDraft)
  assert.throws(() => finishHybridTurn({ context: PACK, draft: DRAFT, carry: { lane: 'routine' }, chat }), BadDraft)
})

test('finishHybridTurn: a skin check request is dropped when the check is already done today', async () => {
  const plan = await startHybridTurn(REQ)
  assert.ok('ask' in plan)
  const res = finishHybridTurn({ context: PACK, draft: { ...DRAFT, ask: 'skin_check' }, carry: plan.carry, chat: { source: 'in_cloud', ms: 10 } })
  assert.equal(res.extract.ask, 'none')
})
