import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanScanDraft, scanEvidenceOf } from '../shared/scan.ts'

// The hybrid scan (/Users/Shared/momo/.claude/worktrees/mimo-firebase/src/lib/scan-turn.ts) trusts only what cleanScanDraft lets through.

test('a good answer passes as it is', () => {
  const d = cleanScanDraft({ found: true, brand: 'Guerlain', name: 'Abeille Royale Fortifying Lotion', category: 'toner', actives: ['niacinamide'], fragranceFree: false, basis: 'predicted', ingredients: [], effects: 'plumps, smooths' })
  assert.equal(d.found, true)
  assert.equal(d.category, 'toner')
  assert.deepEqual(d.actives, ['niacinamide'])
  assert.equal(d.basis, 'predicted')
})

test('wrong values from a small model are dropped, not fatal', () => {
  const d = cleanScanDraft({ found: true, brand: 'X', name: 'Y', category: 'potion', actives: ['magic', 'niacinamide', 'niacinamide'], fragranceFree: 'maybe', basis: 'read', ingredients: [], effects: 7 })
  assert.equal(d.category, 'moisturizer')
  assert.deepEqual(d.actives, ['niacinamide'])
  assert.equal(d.fragranceFree, null)
  assert.equal(d.basis, 'predicted', 'read needs ingredients')
  assert.equal(d.effects, '')
})

test('not found clears the product data', () => {
  const d = cleanScanDraft({ found: true, brand: '', name: '', actives: ['niacinamide'] })
  assert.equal(d.found, false)
  assert.equal(d.basis, 'none')
  assert.deepEqual(d.actives, [])
  assert.deepEqual(scanEvidenceOf(d.basis, 'live'), [])
})

test('an answer that is not an object throws', () => {
  assert.throws(() => cleanScanDraft('Guerlain'))
  assert.throws(() => cleanScanDraft([1]))
})
