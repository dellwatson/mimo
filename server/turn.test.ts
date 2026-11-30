import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ContextPack, ShelfItem } from '../shared/types.ts'
import { partialReply, type ChatDraft } from './chat/contract.ts'
import { observe, refOf } from './observe.ts'
import { parseRead, type Read } from './read.ts'
import { planTurn } from './route.ts'
import { answerRecord } from './routine.ts'

// Tests for the parts of a turn that are pure functions: no model, no Jev, no network.
// Run: npm test   (in /Users/Shared/momo)

const item = (id: string, productId: string | undefined, brand: string, name: string, category: ShelfItem['category']): ShelfItem => ({ id, productId, brand, name, category, actives: [], addedAt: '2026-11-01T00:00:00.000Z' })

const SHELF = [
  item('s1', 'paulas-choice-bha', "Paula's Choice", '2% BHA Liquid Exfoliant', 'toner'),
  item('s2', 'the-ordinary-retinol', 'The Ordinary', 'Retinol 0.5% in Squalane', 'treatment'),
  item('s3', 'supergoop-unseen', 'Supergoop!', 'Invisible Sunscreen SPF 40', 'sunscreen'),
]

const PACK: ContextPack = {
  today: '2026-11-12',
  profile: { name: 'Sari', skinType: 'combination', facts: [] },
  shelf: SHELF.map((i) => ({ name: i.name, brand: i.brand, category: i.category, effects: '' })),
  recentDays: [],
  watching: ['BHA and retinol on the same night. Split them across two nights.'],
  skinCheck: 'open',
  agent: {
    shelf: SHELF,
    days: [
      { date: '2026-11-09', score: 2, feelings: ['oily'], used: ['s1'], notes: [] },
      { date: '2026-11-10', score: 3, feelings: ['soft', 'calm'], used: ['s3'], notes: [] },
      { date: '2026-11-11', score: 3, feelings: ['calm'], used: ['s3', 's2', 's3'], notes: [] },
    ],
    reviews: [],
  },
}

const draft = (d: Partial<ChatDraft>): ChatDraft => ({ ask: 'none', reply: '', mood: 'calm', attitude: 'none', uses: [], reviews: [], progress: [], feelings: [], facts: [], events: [], basis: [], ...d })
const read = (r: Partial<Read>): Read => ({ feelings: [], ...r })

test('partialReply reads the reply while the JSON is still written', () => {
  assert.equal(partialReply('{"ask":"none"'), undefined)
  assert.deepEqual(partialReply('{"ask":"none","reply":"Hi Sa'), { text: 'Hi Sa', done: false })
  assert.deepEqual(partialReply('{"ask":"scan_product","reply":"Show me.","mood":"happy"'), { text: 'Show me.', done: true })
  assert.deepEqual(partialReply('{"reply":"No ask field","mood'), { text: 'No ask field', done: true })
})

test('partialReply decodes escapes and waits for one that is cut in half', () => {
  assert.deepEqual(partialReply('{"ask":"none","reply":"It\\u2019s \\"fine\\"\\n'), { text: 'It’s "fine"\n', done: false })
  assert.deepEqual(partialReply('{"ask":"none","reply":"cut \\'), { text: 'cut ', done: false })
  assert.deepEqual(partialReply('{"ask":"none","reply":"cut \\u20'), { text: 'cut ', done: false })
})

test('planTurn: no Jev answer keeps the chat model with its tools', () => {
  assert.deepEqual(planTurn(undefined), { lane: 'talk', tools: 'auto' })
  assert.deepEqual(planTurn(read({ route: { value: 'story', p: 0.4 } })), { lane: 'talk', tools: 'auto' })
})

test('planTurn: a story or small talk is one model call with no tools', () => {
  assert.deepEqual(planTurn(read({ route: { value: 'story', p: 0.9 } })), { lane: 'talk', tools: 'none' })
  assert.deepEqual(planTurn(read({ route: { value: 'chat', p: 0.7 } })), { lane: 'talk', tools: 'none' })
})

test('planTurn: a records question goes to momo code only when Jev is sure', () => {
  const sure = read({ route: { value: 'records', p: 0.92 }, record: { value: 'used', p: 0.9 }, day: { value: 'yesterday', p: 0.9 } })
  assert.deepEqual(planTurn(sure), { lane: 'routine', tools: 'none', record: { kind: 'used', day: 'yesterday' } })
  // Not sure enough of the route, no record, or a day the code cannot find: the chat model answers.
  assert.equal(planTurn({ ...sure, route: { value: 'records', p: 0.7 } }).lane, 'talk')
  assert.equal(planTurn({ ...sure, record: { value: 'none', p: 0.9 } }).lane, 'talk')
  assert.equal(planTurn({ ...sure, day: { value: 'other', p: 0.9 } }).lane, 'talk')
  assert.deepEqual(planTurn(read({ route: { value: 'records', p: 0.9 }, record: { value: 'shelf', p: 0.8 } })), { lane: 'routine', tools: 'none', record: { kind: 'shelf', day: 'today' } })
})

test('planTurn: advice with a known product type is searched by momo code', () => {
  const advice = read({ route: { value: 'advice', p: 0.9 }, category: { value: 'sunscreen', p: 0.9 }, place: { value: 'trip', p: 0.8 } })
  assert.deepEqual(planTurn(advice), { lane: 'advice', tools: 'none', find: { category: 'sunscreen', place: 'trip' } })
  assert.deepEqual(planTurn({ ...advice, category: { value: 'none', p: 0.9 } }), { lane: 'advice', tools: 'auto' })
  assert.deepEqual(planTurn({ ...advice, place: { value: 'other', p: 0.9 } }), { lane: 'advice', tools: 'auto' })
})

test('answerRecord reads the user records out, with no model', () => {
  assert.equal(answerRecord({ kind: 'used', day: 'yesterday' }, PACK)?.reply, 'Yesterday you used Invisible Sunscreen SPF 40 and Retinol 0.5% in Squalane.')
  assert.equal(answerRecord({ kind: 'used', day: 'today' }, PACK)?.reply, 'I have no record of what you used today.')
  assert.equal(answerRecord({ kind: 'shelf', day: 'today' }, PACK)?.reply, "You have 3 products on your shelf: Paula's Choice 2% BHA Liquid Exfoliant, The Ordinary Retinol 0.5% in Squalane and Supergoop! Invisible Sunscreen SPF 40.")
  assert.equal(answerRecord({ kind: 'days', day: 'today' }, PACK)?.reply, 'In your last 3 check-ins: 2 great, 1 okay. You said calm and oily most often.')
  // Today is still open, so the streak runs up to yesterday.
  assert.equal(answerRecord({ kind: 'streak', day: 'today' }, PACK)?.reply, 'You have checked in 3 days in a row.')
  assert.match(answerRecord({ kind: 'watching', day: 'today' }, PACK)!.reply, /^BHA and retinol on the same night/)
})

test('answerRecord gives no answer when the records did not come with the turn', () => {
  const { agent: _agent, ...bare } = PACK
  assert.equal(answerRecord({ kind: 'used', day: 'today' }, bare), undefined)
  assert.equal(answerRecord({ kind: 'streak', day: 'today' }, bare), undefined)
  assert.ok(answerRecord({ kind: 'shelf', day: 'today' }, bare))
})

test('refOf links a spoken product name to the shelf, the catalog, or neither', () => {
  assert.deepEqual(refOf("Paula's Choice BHA", PACK), { name: '2% BHA Liquid Exfoliant', brand: "Paula's Choice", productId: 'paulas-choice-bha', onShelf: true, shelfId: 's1' })
  // One shelf product has every word the person used.
  assert.equal(refOf('my retinol', PACK).shelfId, 's2')
  assert.equal(refOf('the sunscreen', PACK).shelfId, 's3')
  // In the catalog, not on the shelf.
  assert.deepEqual(refOf('Biore UV Aqua Rich watery essence', PACK), { name: 'UV Aqua Rich Watery Essence SPF 50+', brand: 'Bioré', productId: 'biore-aqua-rich', onShelf: false })
  // Unknown to momo.
  assert.deepEqual(refOf('Cosrx snail mucin essence', PACK), { name: 'Cosrx snail mucin essence', brand: undefined, onShelf: false })
})

test('observe turns what the chat model heard into records, and lists only new products for the shelf', () => {
  const heard = observe(
    draft({
      uses: [
        { product: "Paula's Choice 2% BHA Liquid Exfoliant", change: 'uses' },
        { product: 'Cosrx snail mucin essence', change: 'started' },
        { product: 'my retinol', change: 'stopped' },
      ],
      reviews: [{ product: "Paula's Choice BHA", sentiment: 'positive', quote: 'my nose looks so much clearer', used_for: 'about a month' }],
      progress: [{ what: 'my nose looks clearer', trend: 'better', since: null }],
      feelings: ['stinging'],
    }),
    undefined,
    PACK,
  )
  assert.deepEqual(heard.products, ['Cosrx snail mucin essence'])
  assert.deepEqual(heard.feelings, ['stinging'])
  assert.deepEqual(heard.observations.map((o) => `${o.kind}/${o.by}`), ['product_use/model', 'product_use/model', 'product_use/model', 'review/model', 'progress/model'])
  const review = heard.observations.find((o) => o.kind === 'review')
  assert.ok(review?.kind === 'review' && review.product.shelfId === 's1' && review.usedFor === 'about a month' && review.sentiment === 'positive')
})

test("observe uses Jev's labels where Jev read the same single review and trend", () => {
  const d = draft({
    reviews: [{ product: 'my retinol', sentiment: 'positive', quote: 'no sting at all', used_for: null }],
    progress: [{ what: 'fewer breakouts', trend: 'same', since: null }],
    feelings: ['soft'],
  })
  const heard = observe(d, read({ review: 0.9, sentiment: 'very_positive', trend: { value: 'better', p: 0.8 }, feelings: ['calm'] }), PACK)
  const [review, progress] = heard.observations
  assert.ok(review.kind === 'review' && review.by === 'jev' && review.sentiment === 'very_positive' && review.confidence === 0.9)
  assert.ok(progress.kind === 'progress' && progress.by === 'jev' && progress.trend === 'better')
  assert.deepEqual(heard.feelings, ['calm'])
  // Jev is not sure it is a review: the chat model's label stays.
  const unsure = observe(d, read({ review: 0.3, sentiment: 'very_negative' }), PACK).observations[0]
  assert.ok(unsure.kind === 'review' && unsure.by === 'model' && unsure.sentiment === 'positive')
})

test('parseRead reads Jev answers, and leaves out a shape Jev did not follow', () => {
  const r = parseRead({
    route: { type: 'choice', choice: 'records', confidence: 0.7, probabilities: { records: 0.91, advice: 0.03, story: 0.04, chat: 0.02 } },
    record: { type: 'choice', choice: 'used', confidence: 0.88 },
    day: { type: 'choice', choice: 'someday', confidence: 0.9 },
    sentiment: { type: 'score', score: 4, confidence: 0.9 },
    review: { type: 'noul', noul: 0.82 },
    feel_stinging: { type: 'noul', noul: 0.71 },
    feel_calm: { type: 'noul', noul: 0.2 },
  })
  // The probability of the winning option, not the confidence of the whole spread.
  assert.deepEqual(r.route, { value: 'records', p: 0.91 })
  assert.deepEqual(r.record, { value: 'used', p: 0.88 })
  assert.equal(r.day, undefined)
  assert.equal(r.sentiment, 'very_positive')
  assert.equal(r.review, 0.82)
  assert.deepEqual(r.feelings, ['stinging'])
  assert.equal(r.category, undefined)
})
