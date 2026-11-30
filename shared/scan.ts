import type { JsonSchema } from './ai.ts'
import { ACTIVES, CATEGORIES, type Evidence, type ScanResult, type Status } from './types.ts'

// The product scan contract that the app and the server share.
//
//   App (hybrid):   /Users/Shared/momo/.claude/worktrees/mimo-firebase/src/lib/scan-turn.ts
//                   Firebase AI Logic: on the device first (Gemini Nano in Chrome), else Gemini in the cloud.
//   Server (backup): /Users/Shared/momo/.claude/worktrees/mimo-firebase/server/vision/index.ts
//
// This file has no imports from the browser or from Node.

export const SCAN_SYSTEM = `You are momo's eyes inside a skincare diary app. The person holds a skincare product up to the camera.

1. Read the brand and product name from the packaging. If you cannot see a skincare product, set found to false.
2. If an ingredient list is visible, copy its first 15 ingredients as printed and set basis to read.
3. If only the front is visible and you know this product, predict its key actives from what you know and set basis to predicted. If you do not know it, guess actives from the name and claims on the pack, and still set basis to predicted.
4. actives: only from the allowed list. fragranceFree: true or false when the label or your knowledge says so, otherwise null.
5. effects: what it does for the skin, in 3 to 8 plain words, for example "gentle cleanse, keeps skin soft". No ingredient names.`

/** The scan answer as a JSON Schema: a constraint for Gemini Nano in Chrome, and responseJsonSchema in the cloud. */
export const SCAN_JSON_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    found: { type: 'boolean' },
    brand: { type: 'string' },
    name: { type: 'string' },
    category: { type: 'string', enum: [...CATEGORIES] },
    actives: { type: 'array', items: { type: 'string', enum: [...ACTIVES] } },
    fragranceFree: { type: ['boolean', 'null'] },
    basis: { type: 'string', enum: ['read', 'predicted', 'none'] },
    ingredients: { type: 'array', items: { type: 'string' } },
    effects: { type: 'string' },
  },
  required: ['found', 'brand', 'name', 'category', 'actives', 'fragranceFree', 'basis', 'ingredients', 'effects'],
}

export type ScanDraft = Omit<ScanResult, 'meta' | 'evidence'>

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/**
 * Makes a model answer safe to use. A small on-device model can bend the schema a little,
 * so wrong values are dropped or replaced instead of failing the whole scan.
 * It throws when the answer is not a JSON object.
 */
export function cleanScanDraft(v: unknown): ScanDraft {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('the scan answer is not a JSON object')
  const o = v as Record<string, unknown>
  const brand = text(o.brand, 80)
  const name = text(o.name, 120)
  const found = o.found === true && !!(brand || name)
  const ingredients = (Array.isArray(o.ingredients) ? o.ingredients : []).map((x) => text(x, 80)).filter(Boolean).slice(0, 15)
  const actives = [...new Set((Array.isArray(o.actives) ? o.actives : []).filter((a): a is ScanResult['actives'][number] => (ACTIVES as readonly unknown[]).includes(a)))]
  const basis = !found ? 'none' : o.basis === 'read' && ingredients.length ? 'read' : 'predicted'
  return {
    found,
    brand,
    name,
    category: (CATEGORIES as readonly unknown[]).includes(o.category) ? (o.category as ScanResult['category']) : 'moisturizer',
    actives: found ? actives : [],
    fragranceFree: typeof o.fragranceFree === 'boolean' ? o.fragranceFree : null,
    basis,
    ingredients: found ? ingredients : [],
    effects: found ? text(o.effects, 120) : '',
  }
}

/** The same evidence tag as the server's scanEvidence (/Users/Shared/momo/.claude/worktrees/mimo-firebase/server/evidence.ts). */
export function scanEvidenceOf(basis: ScanResult['basis'], status: Status): Evidence[] {
  if (basis === 'none') return []
  return [{ kind: 'product', status, detail: basis === 'read' ? 'read from the label' : 'predicted from the front' }]
}
