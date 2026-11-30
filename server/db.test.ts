// How a chat result becomes database rows (server/db.ts). No database needed.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { ChatResult } from '../shared/types.ts'
import { heardSomething, observationRows, userKey } from './db.ts'

const result = (extract: Partial<ChatResult['extract']>): ChatResult =>
  ({
    reply: 'ok',
    mood: 'happy',
    extract: { products: [], feelings: [], facts: [], events: [], observations: [], ask: 'none', ...extract },
    evidence: [],
    meta: { chat: { tool: 'x', status: 'live', ms: 1 }, read: { tool: 'x', status: 'sample', ms: 0 }, lane: 'talk' },
  }) as ChatResult

describe('db rows', () => {
  it('small talk writes nothing', () => {
    assert.equal(heardSomething(result({})), false)
    assert.equal(heardSomething(result({ products: ['CeraVe cleanser'] })), true)
  })

  it('flattens each observation kind', () => {
    const rows = observationRows(
      result({
        observations: [
          { by: 'model', kind: 'product_use', product: { name: 'Balm', brand: 'LRP', onShelf: false }, change: 'started' },
          { by: 'model', kind: 'review', product: { name: 'Balm', productId: 'lrp-balm', onShelf: true }, sentiment: 'positive', quote: 'calm skin' },
          { by: 'model', kind: 'progress', what: 'redness', trend: 'better' },
        ],
      }),
    )
    assert.deepEqual(rows[0], { kind: 'product_use', product_name: 'Balm', product_brand: 'LRP', product_id: null, change: 'started', sentiment: null, quote: null, what: null, trend: null })
    assert.equal(rows[1].product_id, 'lrp-balm')
    assert.equal(rows[1].quote, 'calm skin')
    assert.deepEqual([rows[2].product_name, rows[2].what, rows[2].trend], [null, 'redness', 'better'])
  })

  it('stores a hash of the sign-in id, never the id itself', () => {
    const k = userKey('firebase-user-123')
    assert.equal(k.length, 32)
    assert.ok(!k.includes('firebase'))
    assert.equal(k, userKey('firebase-user-123'))
  })
})
