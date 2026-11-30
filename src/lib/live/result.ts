import { CATALOG } from '@shared/catalog.ts'
import { matchProduct } from '@shared/match.ts'
import type { ShelfItem } from '@shared/types.ts'
import { api } from '@/lib/api'
import { speak } from '@/lib/speech'
import { addScanned, answerLiveQuestion, itemFromScan, momoStore, onShelf, removeProduct } from '@/state/momo'
import { liveStore, type Candidate, type LiveResult } from './session'

// After the live camera: momo knows the product, the camera is off, and the window shows
// what momo knows (/Users/Shared/momo/.claude/worktrees/mimo-firebase/src/components/live-result.tsx).
//
//   New product:        momo adds it to the shelf and says so.
//   Already on shelf:   momo says since when the person uses it.
//   Wrong guess:        the person taps another guess, or types the name. A product momo added
//                       a moment ago for the wrong guess comes off the shelf again.
//
// Reviews come from momo's own reviews (one API call, only for products momo knows).
// Unknown products get their ingredients from the web through the shelf (enrichProduct).

const setResult = (patch: Partial<LiveResult>) => {
  const r = liveStore.get().result
  if (r) liveStore.set({ result: { ...r, ...patch } })
}

/** "since last week", "for 3 days": how long a shelf item has been in use. */
export function sinceWhen(iso: string, now = Date.now()): string {
  const days = Math.floor((now - Date.parse(iso)) / 86_400_000)
  if (!Number.isFinite(days) || days < 1) return 'since today'
  if (days < 2) return 'since yesterday'
  if (days < 7) return `for ${days} days`
  if (days < 14) return 'since last week'
  if (days < 60) return `for ${Math.round(days / 7)} weeks`
  return `since ${new Date(iso).toLocaleString('en', { month: 'long' })}`
}

/** The name momo says out loud: the brand and the name, without a long tail. */
const sayName = (c: Pick<ShelfItem, 'brand' | 'name'>) => `${c.brand ? `${c.brand} ` : ''}${c.name}`.replace(/\s+/g, ' ').trim()

/** Fills in the result: the shelf record, momo's line (spoken), and the reviews. */
export function presentResult() {
  let r = liveStore.get().result
  if (!r) return
  const c = r.product
  // Fewer than two other guesses: products of the same brand that look alike from a distance.
  if (r.alternatives.length < 2 && c.brand) {
    const have = new Set([c, ...r.alternatives].map((x) => x.productId ?? `${x.brand} ${x.name}`.toLowerCase()))
    const more = CATALOG.filter((p) => p.brand.toLowerCase() === c.brand.toLowerCase() && !have.has(p.id))
      .slice(0, 2 - r.alternatives.length)
      .map((p): Candidate => ({ brand: p.brand, name: p.name, category: p.category, confidence: 0, productId: p.id }))
    if (more.length) {
      setResult({ alternatives: [...r.alternatives, ...more] })
      r = liveStore.get().result!
    }
  }
  const item = itemFromScan({ brand: c.brand, name: c.name, category: c.category ?? 'moisturizer', actives: [], fragranceFree: null })
  const existing = onShelf(item)
  let line: string
  if (existing) {
    const since = sinceWhen(existing.openedAt ?? existing.addedAt)
    line = `Oh, it's your ${existing.name}! You've been using it ${since}.`
    setResult({ itemId: existing.id, wasNew: false, since, line })
  } else {
    addScanned(item)
    line = `Ooh, it's ${sayName(c)}! It's new, so I added it to your shelf.`
    setResult({ itemId: item.id, wasNew: true, since: undefined, line })
  }
  // A question asked while showing it gets a real answer, with the person's skin and routine.
  const question = r.question && !r.followUp ? r.question : undefined
  if (question) line += ' Now, about your question. Let me check your skin type and routine.'
  liveStore.set({ momoSays: line })
  void speak(line).then(() => {
    if (question) void followUp(question)
  })

  if (!c.productId) return setResult({ reviews: undefined, reviewsState: 'none' })
  setResult({ reviews: undefined, reviewsState: 'loading' })
  const id = c.productId
  api.product(id).then(
    (info) => liveStore.get().result?.product.productId === id && setResult({ reviews: [...info.reviews].sort((a, b) => b.at.localeCompare(a.at)), reviewsState: 'done' }),
    () => liveStore.get().result?.product.productId === id && setResult({ reviewsState: 'none' }),
  )
}

/** momo thinks (the chat model, with the person's history), then shows and says the answer. */
async function followUp(question: string) {
  const r = liveStore.get().result
  if (!r || r.followUp) return
  setResult({ followUp: 'thinking' })
  const before = momoStore.get().messages.length
  // The demo shows momo thinking for a moment, even when the answer comes back fast.
  const minThinking = liveStore.get().demo ? new Promise((done) => setTimeout(done, 3000)) : undefined
  // The chat model did not see the camera: it gets the product's name with the question.
  await answerLiveQuestion(`${question} (The product: ${sayName(r.product)}, which I just showed you on the live camera.)`)
  await minThinking
  // The window may have closed, or the person may have picked another product meanwhile.
  if (liveStore.get().result?.followUp !== 'thinking') return
  const reply = momoStore.get().messages.slice(before).find((m) => m.role === 'momo')?.text
  setResult({ followUp: 'answered', answer: reply })
  if (reply) {
    liveStore.set({ momoSays: reply })
    void speak(reply)
  }
}

/** The person says momo guessed wrong: this one is the product. */
export function pickInstead(c: Candidate) {
  const r = liveStore.get().result
  if (!r) return
  if (r.wasNew && r.itemId) removeProduct(r.itemId)
  const alternatives = [r.product, ...r.alternatives.filter((a) => a !== c)].slice(0, 3)
  // Not read from the label any more: those ingredients were for the other guess.
  liveStore.set({ result: { ...r, product: c, alternatives, stage: 'name', ingredientsRead: [], itemId: undefined, wasNew: undefined, since: undefined, line: undefined } })
  presentResult()
}

/** The person typed the name. */
export function typeInstead(text: string) {
  const name = text.trim().slice(0, 100)
  if (!name) return
  const m = matchProduct(name)
  pickInstead(m ? { brand: m.product.brand, name: m.product.name, category: m.product.category, confidence: 1, productId: m.product.id } : { brand: '', name, confidence: 1 })
}
