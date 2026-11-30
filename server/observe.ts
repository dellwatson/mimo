import { guessBrand, matchProduct } from '../shared/match.ts'
import { TRENDS, type ChatExtract, type ContextPack, type Observation, type ProductRef, type Trend } from '../shared/types.ts'
import type { ChatDraft } from './chat/contract.ts'
import type { Read } from './read.ts'

// Turns what the chat model heard into records: products used, reviews and
// progress, each linked to the user's shelf and to momo's catalog. Where Jev
// read the same message, its label replaces the chat model's, so the records
// do not change when the chat model does.
//
// Pure functions. The server stores nothing: the records go back to the app.

/** Jev must be this sure before its label replaces the chat model's. */
const LABEL_AT = 0.65
const NAME_MAX = 80
const QUOTE_MAX = 200

const STOP = new Set(['the', 'my', 'a', 'an', 'new', 'that', 'this', 'one', 'of', 'and', 'for', 'with'])

const words = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9%+ ]+/g, ' ')
    .split(' ')
    .filter((w) => w && !STOP.has(w))

/** Links a product name, as the person said it, to their shelf and to the catalog. */
export function refOf(said: string, pack: ContextPack): ProductRef {
  const name = said.trim().replace(/\s+/g, ' ').slice(0, NAME_MAX)
  const known = matchProduct(name)?.product
  const want = words(name)
  const shelf = pack.agent?.shelf
  if (shelf) {
    const byId = known && shelf.find((i) => i.productId === known.id)
    // Otherwise the one shelf product that has every word the person used: "my retinol", "the sunscreen".
    const byWords = want.length ? shelf.filter((i) => want.every((w) => words(`${i.brand} ${i.name} ${i.category}`).includes(w))) : []
    const item = byId || (byWords.length === 1 ? byWords[0] : undefined)
    if (item) return { name: item.name, brand: item.brand || undefined, productId: item.productId, onShelf: true, shelfId: item.id }
  } else {
    // An older app sends the shelf with names only.
    const hits = want.length ? pack.shelf.filter((i) => want.every((w) => words(`${i.brand} ${i.name} ${i.category}`).includes(w))) : []
    if (hits.length === 1) return { name: hits[0].name, brand: hits[0].brand || undefined, productId: known?.id, onShelf: true }
  }
  if (known) return { name: known.name, brand: known.brand, productId: known.id, onShelf: false }
  return { name, brand: guessBrand(name), onShelf: false }
}

const sameRef = (a: ProductRef, b: ProductRef) => (a.shelfId && a.shelfId === b.shelfId) || (a.productId && a.productId === b.productId) || a.name.toLowerCase() === b.name.toLowerCase()

/** The name to put a new product on the shelf with. */
const shelfName = (r: ProductRef) => (r.brand && !r.name.toLowerCase().includes(r.brand.toLowerCase()) ? `${r.brand} ${r.name}` : r.name)

export function observe(draft: ChatDraft, read: Read | undefined, pack: ContextPack): Pick<ChatExtract, 'observations' | 'products' | 'feelings'> {
  const out: Observation[] = []

  const used: ProductRef[] = []
  for (const u of draft.uses) {
    if (!u.product.trim()) continue
    const product = refOf(u.product, pack)
    if (used.some((r) => sameRef(r, product))) continue
    used.push(product)
    out.push({ kind: 'product_use', by: 'model', product, change: u.change })
  }

  // Jev scores one sentiment for the message, so it can label a review only when the message has one review.
  const oneReview = draft.reviews.length === 1 && read?.sentiment && (read.review ?? 0) >= LABEL_AT
  for (const r of draft.reviews) {
    if (!r.product.trim()) continue
    const product = refOf(r.product, pack)
    out.push({
      kind: 'review',
      by: oneReview ? 'jev' : 'model',
      confidence: oneReview ? read!.review : undefined,
      product,
      sentiment: oneReview ? read!.sentiment! : r.sentiment,
      quote: r.quote.trim().slice(0, QUOTE_MAX),
      usedFor: r.used_for?.trim() || undefined,
    })
  }

  const jevTrend = read?.trend && read.trend.p >= LABEL_AT && (TRENDS as readonly string[]).includes(read.trend.value) ? (read.trend.value as Trend) : undefined
  const oneTrend = draft.progress.length === 1 && jevTrend
  for (const p of draft.progress) {
    if (!p.what.trim()) continue
    out.push({ kind: 'progress', by: oneTrend ? 'jev' : 'model', confidence: oneTrend ? read!.trend!.p : undefined, what: p.what.trim().slice(0, QUOTE_MAX), trend: oneTrend ? jevTrend : p.trend, since: p.since?.trim() || undefined })
  }

  return {
    observations: out,
    // New products only. The app links the others by shelfId, so a shelf product is never added twice.
    products: out.flatMap((o) => (o.kind === 'product_use' && o.change !== 'stopped' && !o.product.onShelf ? [shelfName(o.product)] : [])),
    feelings: read?.feelings ?? draft.feelings,
  }
}
