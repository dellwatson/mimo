import { useMemo } from 'react'
import { FREE_TALKS, shopItem } from '@shared/shop.ts'
import { watch, type Alert } from '@shared/watch.ts'
import { matchProduct } from '@shared/match.ts'
import { isReaction, starsOf, type ChatExtract, type DayLog, type Evidence, type ChatResult, type LookResult, type Mood, type ScanResult, type ShelfItem, type Signs, type When } from '@shared/types.ts'
import { api } from '@/lib/api'
import { AUTH_ON, FIREBASE_AUTH, sessionStore, type SessionUser } from '@/lib/auth/session'
import { runChatTurn } from '@/lib/chat-turn'
import { runScan } from '@/lib/scan-turn'
import { CAMERA, SCAN, applyAnswer, isAsk, nextQuestion, type Question } from '@/lib/checkin'
import { allPhotos, clearPhotos, getPhoto, putPhoto } from '@/lib/photos'
import { cleanSpoken, matchChips } from '@/lib/voice-match'
import { DEMO_VERSION, demoState } from '@/lib/demo'
import {
  MAX_FACTS,
  agentMemoryOf,
  POINTS,
  MAX_MESSAGES,
  MAX_OBSERVATIONS,
  MAX_TEXT,
  buildContext,
  dayOf,
  historyOf,
  makeShelfItem,
  sameProduct,
  todayKey,
  uid,
  type Account,
  type Message,
  type MomoState,
  type MyReview,
  type ReviewCheck,
  type ReviewResult,
} from '@/lib/memory'
import { createStore, useStore } from '@/lib/store'
import { showAttitude } from '@/state/mascot'

const INITIAL: MomoState = {
  version: 1,
  profile: { facts: [] },
  shelf: [],
  days: {},
  messages: [],
  flags: {},
  dismissed: [],
  seenAlerts: [],
  mood: 'happy',
  busy: false,
}

export const momoStore = createStore<MomoState>('momo.memory.v1', INITIAL)

// Which full-screen sheet is open. Not saved: a reload starts on the home screen.
export type Sheet = 'talk' | 'skin' | 'scan'
/** typing: momo's reply so far, while the chat model still writes it. */
export const uiStore = createStore<{ sheet?: Sheet; back?: Sheet; talkSince?: string; typing?: string }>(null, {})

export function openSheet(sheet: Sheet) {
  const cur = uiStore.get().sheet
  uiStore.set({
    sheet,
    back: cur && cur !== sheet ? cur : undefined,
    // The voice sheet reads out only what momo says after it opens.
    ...(sheet === 'talk' ? { talkSince: new Date().toISOString() } : {}),
  })
}

/** Closes the sheet, and returns to the one that opened it (for example the camera opened from a voice check-in). */
export function closeSheet() {
  const { back } = uiStore.get()
  uiStore.set({ sheet: back, back: undefined })
}

export const useSheet = () => useStore(uiStore, (u) => u.sheet)
// A reply that was in flight when the page closed will never arrive.
if (momoStore.get().busy) momoStore.set({ busy: false })

// Skin checks saved before 2026-10-29 have source 'live' | 'mock' in place of status.
{
  const days = momoStore.get().days
  const old = Object.values(days).filter((d) => d.look && !d.look.status)
  if (old.length) {
    const next = { ...days }
    for (const d of old) {
      const { source, ...look } = d.look as NonNullable<DayLog['look']> & { source?: string }
      next[d.date] = { ...d, look: { ...look, status: source === 'live' ? 'live' : 'sample' } }
    }
    momoStore.set({ days: next })
  }
}

const get = momoStore.get
const set = momoStore.set

// The prototype has no sign-in: it opens as the demo account. Memory from
// before the demo account is kept in momo.memory.backup, not thrown away.
const BACKUP_KEY = 'momo.memory.backup'

/** Replaces memory with the demo account. Photos stay in IndexedDB. */
export function loadDemo() {
  const cur = get()
  if (!cur.account && (cur.shelf.length || cur.messages.length)) {
    try {
      localStorage.setItem(BACKUP_KEY, JSON.stringify(cur))
    } catch {
      // Storage full or blocked: the demo still loads.
    }
  }
  const demo = demoState()
  // Signed in: the demo fills the memory, but the account stays the user's own.
  const account = cur.account?.userId && demo.account ? { ...demo.account, demo: false, userId: cur.account.userId, handle: cur.account.handle } : demo.account
  set({ ...demo, account, observations: undefined, pendingAsk: undefined })
}

{
  const a = get().account
  if (!a || (a.demo && (a.demoVersion ?? 1) < DEMO_VERSION)) loadDemo()
}

export function alertsOf(s: MomoState): Alert[] {
  return watch({ shelf: s.shelf, profile: s.profile, days: Object.values(s.days), today: todayKey() }).filter(
    (a) => !s.dismissed.includes(a.id),
  )
}

function push(m: Omit<Message, 'id' | 'at'>, id = uid()) {
  set((s) => ({ messages: [...s.messages, { ...m, id, at: new Date().toISOString() }].slice(-MAX_MESSAGES) }))
}

function patch(id: string, change: Partial<Message>) {
  set((s) => ({ messages: s.messages.map((m) => (m.id === id ? { ...m, ...change } : m)) }))
}

const say = (text: string, extra: Partial<Message> = {}) => push({ role: 'momo', text, ...extra })

/** Asks the next check-in question, once. */
function askNext() {
  const q = nextQuestion(get())
  if (!q || get().askedKey === q.key) return
  say(q.text, { questionKey: q.key })
  set({ askedKey: q.key })
}

/** Watcher alerts come from momo's own formula check. */
const WATCHER: Evidence[] = [{ kind: 'product', status: 'live', detail: 'formula check' }]

/** Raises watcher alerts the user has not seen yet, at most two at a time. */
function announceAlerts() {
  const s = get()
  // Wait until momo knows when each product is used, so a clash is real before it is raised.
  const placed = (id: string) => !!s.shelf.find((i) => i.id === id)?.when
  const fresh = alertsOf(s).filter((a) => !s.seenAlerts.includes(a.id) && a.items.every(placed))
  if (!fresh.length) return
  for (const a of fresh.slice(0, 2)) say(a.title, { alertId: a.id, evidence: WATCHER })
  set((st) => ({ seenAlerts: [...st.seenAlerts, ...fresh.map((a) => a.id)], mood: 'concerned' }))
}

function settle() {
  announceAlerts()
  askNext()
}

/** Called when the chat or a voice check-in opens: greets a new day and shows anything pending. */
export function wake() {
  settle()
}

/** The newest momo message, for the voice sheet to say out loud. */
export const lastMomo = (s: MomoState) => [...s.messages].reverse().find((m) => m.role === 'momo')

export function currentQuestion(s: MomoState): Question | null {
  return nextQuestion(s)
}

export function answerChips(values: string[], said?: string) {
  const s = get()
  const q = nextQuestion(s)
  if (!q || !values.length) return
  const labels = values.map((v) => q.chips.find((c) => c.value === v)?.label ?? v)
  push({ role: 'user', text: said ?? labels.join(', ') })
  // These chips open the camera. A check-in question stays open until a photo comes back.
  // A request from momo's own reply is answered once the camera opens.
  if (values[0] === CAMERA || values[0] === SCAN) {
    if (isAsk(q)) set({ pendingAsk: undefined })
    return openSheet(values[0] === CAMERA ? 'skin' : 'scan')
  }
  const r = applyAnswer(s, q, values)
  set({ ...r.state, ...(r.mood ? { mood: r.mood } : {}) })
  if (r.ack) say(r.ack)
  settle()
}

/**
 * A free-text check-in answer is short: a name, a city, a product. Anything
 * longer is a story, and a story goes to the chat model, not into the answer.
 */
const ANSWER_WORDS: Partial<Record<Question['id'], number>> = { name: 5, city: 5, add_product: 9 }

function isDirectAnswer(q: Question | null, text: string): q is Question {
  if (!q?.freeText || text.endsWith('?')) return false
  return text.split(/\s+/).length <= (ANSWER_WORDS[q.id] ?? 5)
}

/** The chat turn in flight, from the send until its records are saved. */
let turn: Promise<void> | undefined

/** True from the send until the records are saved. momo's reply can be on screen (and spoken) before the end. */
export const turnPending = () => !!turn
/** Resolves when no chat turn is in flight. */
export const turnSettled = (): Promise<void> => turn ?? Promise.resolve()

/** Free text: answers a text question locally, or goes to the chat model. */
export async function sendText(raw: string) {
  const text = raw.trim().slice(0, MAX_TEXT)
  if (!text || get().busy) return
  // The last reply is out, but its records may still be on the way. They go in first.
  await turn
  if (get().busy) return
  const s = get()
  const q = nextQuestion(s)
  push({ role: 'user', text })

  if (isDirectAnswer(q, text)) {
    const r = applyAnswer(s, q, [], text)
    set({ ...r.state, ...(r.mood ? { mood: r.mood } : {}) })
    if (r.ack) say(r.ack)
    settle()
    return
  }

  // A turn with the chat model eats one talk. A hungry momo asks for a snack instead.
  if (!eatTalk()) {
    say(HUNGRY_LINE)
    return
  }

  // A photo or scan momo asked for lasts one turn: the user chose to say something else.
  set({ busy: true, pendingAsk: undefined })
  const run = chatTurn(text, isAsk(q) ? null : q).finally(() => {
    if (turn === run) turn = undefined
  })
  turn = run
  await run
}

/** One turn with the chat model. The reply is shown as soon as it is complete; the records follow. Never rejects. */
async function chatTurn(text: string, q: Question | null) {
  const id = uid()
  let shown = false
  const show = (reply: string) => {
    if (shown) return
    shown = true
    uiStore.set({ typing: undefined })
    push({ role: 'momo', text: reply }, id)
    // From here momo can speak. The turn is still in flight until its records are saved.
    set({ busy: false })
  }
  try {
    const now = get()
    const context = { ...buildContext(now, alertsOf(now)), agent: agentMemoryOf(now), openQuestion: q?.text }
    // With Firebase AI Logic set up, the app runs the model itself (on the device when it can). If not, the agent server does.
    const res = await runChatTurn({ context, history: historyOf(now).slice(0, -1), message: text }, { onText: (typing) => uiStore.set({ typing }), onReply: show })
    show(res.reply)
    applyExtract(res.extract, q, text, id)
    patch(id, { text: res.reply, meta: metaLine(res), evidence: res.evidence, trace: res.meta.trace, noted: res.extract.observations })
    const ask = res.extract.ask
    // askedKey: momo's reply asked in its own words, so the check-in does not ask again.
    showAttitude(res.attitude)
    set({ mood: res.mood, ...(ask !== 'none' ? { pendingAsk: { kind: ask, key: `ask:${id}` }, askedKey: `ask:${id}` } : {}) })
  } catch {
    uiStore.set({ typing: undefined })
    if (shown) patch(id, { meta: 'error: the records for this reply did not arrive' })
    else say("I can't reach my brain right now. Is the agent server running? (npm run dev in /Users/Shared/momo)", { meta: 'error' })
    set({ mood: 'concerned' })
  } finally {
    set({ busy: false })
  }
  settle()
}

/**
 * A finished exchange from the live camera. Both sides go into the chat at once. The person's words
 * then go through the same turn as a typed story, so the products, reviews and progress are noted,
 * saved on the server, and a story about a product earns its points. The reply of that turn is not
 * used: momo already answered out loud. Cost: one model call (Firebase, device first) per exchange
 * with at least three words from the person.
 */
export function addLiveTurn(userText: string, momoText: string) {
  if (userText) push({ role: 'user', text: userText, live: true })
  const id = uid()
  if (momoText) push({ role: 'momo', text: momoText, meta: 'live camera', live: true }, id)
  // The exchange used the live model: it eats one talk. Its records need one more model call, so a hungry momo skips them.
  if ((userText || momoText) && eatTalk() && userText.split(/\s+/).length >= 3) void recordLive(userText, momoText ? id : undefined)
}

/**
 * A question the person asked on the live camera ("why does my face get oily with this?"), answered
 * by the chat model with their skin type, routine and history. Their words are in the chat already
 * (addLiveTurn), so only momo's answer is added. Resolves when the answer is shown.
 */
export async function answerLiveQuestion(question: string) {
  const text = question.trim().slice(0, MAX_TEXT)
  if (!text || get().busy) return
  await turn
  if (get().busy) return
  if (!eatTalk()) return void say(HUNGRY_LINE)
  set({ busy: true, pendingAsk: undefined })
  const run = chatTurn(text, null).finally(() => {
    if (turn === run) turn = undefined
  })
  turn = run
  await run
}

async function recordLive(text: string, messageId?: string) {
  await turn
  try {
    const now = get()
    const context = { ...buildContext(now, alertsOf(now)), agent: agentMemoryOf(now) }
    const res = await runChatTurn({ context, history: historyOf(now).slice(-6), message: text })
    applyExtract(res.extract, null, text, messageId ?? uid())
    if (messageId) patch(messageId, { noted: res.extract.observations, evidence: res.evidence })
  } catch (err) {
    console.warn('[live] the records of this exchange were not saved:', (err as Error).message)
  }
}

/** A spoken answer: matched to the check-in chips on the device first, then the chat model. */
export async function answerSpoken(transcript: string) {
  const text = transcript.trim()
  if (!text || get().busy) return
  const q = nextQuestion(get())
  // "Okay" answers a request from momo's reply only when it is about the whole answer, not a word in a story.
  const short = text.split(/\s+/).length <= 5
  const values = q?.chips.length && (short || !isAsk(q)) ? matchChips(q, text) : null
  // A free-text question takes the words as they are, unless the user picked a chip ("skip", "that's all").
  if (q && values && (!q.freeText || values.every((v) => v.startsWith('__')))) return answerChips(values, text)
  // "My name is Sari" becomes "Sari". A long answer is a story, and it keeps its own words.
  const cleaned = q?.id === 'add_product' || q?.id === 'name' || q?.id === 'city' ? cleanSpoken(text) : text
  return sendText(isDirectAnswer(q, cleaned) ? cleaned : text)
}

function metaLine(r: ChatResult): string {
  const c = r.meta.chat
  return `${c.model ?? c.tool} ${c.status} · ${r.meta.lane} · jev ${r.meta.read.status} · ${c.ms} ms${c.note ? ` · ${c.note}` : ''}`
}

/** Writes what momo heard into memory. messageId is the reply the records belong to. */
function applyExtract(x: ChatExtract, q: Question | null, message: string, messageId: string) {
  const before = new Set(get().shelf.map((i) => i.id))
  set((s) => {
    const date = todayKey()
    const day = dayOf(s, date)
    let shelf = s.shelf
    const mentioned: ShelfItem[] = []
    // Products the server linked to the shelf are found by id, so a shelf product is never added twice.
    for (const o of x.observations) {
      const item = o.kind === 'product_use' && o.change !== 'stopped' ? shelf.find((i) => i.id === o.product.shelfId) : undefined
      if (item && !mentioned.includes(item)) mentioned.push(item)
    }
    for (const name of x.products.slice(0, 3)) {
      const { item } = makeShelfItem(name)
      const existing = shelf.find((i) => sameProduct(i, item))
      if (existing) mentioned.push(existing)
      else {
        shelf = [...shelf, item]
        mentioned.push(item)
      }
    }
    const feelings = x.feelings.length ? [...new Set([...(day.feelings ?? []), ...x.feelings])] : day.feelings
    const score = day.score ?? (x.feelings.length ? (x.feelings.some(isReaction) ? 1 : 3) : undefined)
    const used = q?.id === 'day_used' && mentioned.length ? mentioned.map((i) => i.id) : day.used
    const events = x.events.length ? [...new Set([...(day.events ?? []), ...x.events])] : day.events
    // Messages that carried skin news are kept as diary notes, in the user's own words.
    const noteworthy = x.feelings.length || x.events.length || x.products.length || x.observations.length
    const notes = noteworthy ? [...day.notes, message.slice(0, 200)].slice(-5) : day.notes
    const facts = [...new Set([...s.profile.facts, ...x.facts.map((f) => f.slice(0, 80))])].slice(-MAX_FACTS)
    const at = new Date().toISOString()
    const observations = [...(s.observations ?? []), ...x.observations.map((o) => ({ ...o, id: uid(), at, messageId }))].slice(-MAX_OBSERVATIONS)
    return {
      observations,
      // A message with skin or product news is a story, and earns the same points whatever it says.
      ...(noteworthy && s.account ? { account: { ...s.account, points: s.account.points + POINTS.story } } : {}),
      shelf,
      profile: { ...s.profile, facts },
      days: { ...s.days, [date]: { ...day, feelings, score, used, events, notes } },
    }
  })
  // New products momo does not know: read their ingredients from the web.
  for (const i of get().shelf) if (!before.has(i.id)) void enrichProduct(i.id)
}

// --- Camera: skin checks and product scans ----------------------------------

/** The most recent skin check before today, with its photo. */
async function previousLook(): Promise<{ photo: string; date: string; signs: Signs } | undefined> {
  const today = todayKey()
  const day = Object.values(get().days)
    .filter((d) => d.look && d.date < today)
    .sort((a, b) => b.date.localeCompare(a.date))[0]
  if (!day?.look) return undefined
  const p = await getPhoto(day.look.photoId).catch(() => undefined)
  return p ? { photo: p.dataUrl, date: day.date, signs: day.look.signs } : undefined
}

export interface SkinCheck {
  result: LookResult
  photo: string
  previous?: { photo: string; date: string; signs: Signs }
}

/** One skin check: one vision call. The photo is saved on this device, and momo says what it saw. */
export async function checkSkin(photo: string, estimate?: Signs): Promise<SkinCheck> {
  const previous = await previousLook()
  const now = get()
  const result = await api.look({ photo, previous: previous && { photo: previous.photo, date: previous.date }, estimate, context: buildContext(now, alertsOf(now)) })
  if (result.shot !== 'ok') {
    set({ mood: 'curious' })
    return { result, photo, previous }
  }
  const date = todayKey()
  const saved = await putPhoto({ id: uid(), date, at: new Date().toISOString(), kind: 'skin', dataUrl: photo })
  set((s) => {
    const day = dayOf(s, date)
    return {
      mood: result.mood,
      pendingAsk: undefined,
      days: {
        ...s.days,
        [date]: { ...day, look: { photoId: saved.id, signs: result.signs, feelings: result.feelings, summary: result.summary, change: result.change, status: result.meta.status } },
      },
    }
  })
  say(result.summary, { meta: lookMeta(result), evidence: result.evidence })
  settle()
  return { result, photo, previous }
}

function lookMeta(r: LookResult | ScanResult): string {
  const m = r.meta
  return `${m.model ?? m.tool} ${m.status} · ${m.ms} ms${m.note ? ` · ${m.note}` : ''}`
}

export function scanProduct(photos: string[]): Promise<ScanResult> {
  const now = get()
  // Hybrid: on the device first, then Firebase AI Logic in the cloud, then the server (/Users/Shared/momo/.claude/worktrees/mimo-firebase/src/lib/scan-turn.ts).
  return runScan(photos, buildContext(now, alertsOf(now)))
}

/** Turns a scan into a shelf item: a known formula when momo has it, otherwise what the scan read or predicted. */
export function itemFromScan(r: Pick<ScanResult, 'brand' | 'name' | 'category' | 'actives' | 'fragranceFree'>): ShelfItem {
  const m = matchProduct(`${r.brand} ${r.name}`)
  const addedAt = new Date().toISOString()
  if (m) {
    const p = m.product
    return { id: uid(), productId: p.id, brand: p.brand, name: p.name, category: p.category, actives: p.actives, fragranceFree: p.fragranceFree, addedAt }
  }
  return { id: uid(), brand: r.brand, name: r.name || 'Unknown product', category: r.category, actives: r.actives, fragranceFree: r.fragranceFree ?? undefined, addedAt }
}

/** What the watcher would say if this product joined the shelf. Nothing is saved. */
export function trialAlerts(item: ShelfItem): Alert[] {
  const s = get()
  const trial = { ...item, when: item.when ?? 'both' }
  return watch({ shelf: [...s.shelf, trial], profile: s.profile, days: [], today: '' }).filter((a) => a.items.includes(item.id))
}

export function onShelf(item: ShelfItem): ShelfItem | undefined {
  return get().shelf.find((i) => sameProduct(i, item))
}

export function addScanned(item: ShelfItem) {
  if (onShelf(item)) return
  set((s) => ({ shelf: [...s.shelf, item], pendingAsk: undefined }))
  say(`${item.brand ? `${item.brand} ` : ''}${item.name} is on your shelf now. I'll keep an eye on it.`)
  settle()
  // The camera read no actives from the label: look the formula up on the web.
  if (!item.actives.length) void enrichProduct(item.id)
}

export { allPhotos }

// --- Shelf and diary actions -------------------------------------------------

export function addProduct(text: string): { item: ShelfItem; known: boolean } | undefined {
  const r = makeShelfItem(text)
  if (get().shelf.some((i) => sameProduct(i, r.item))) return undefined
  set((s) => ({ shelf: [...s.shelf, r.item] }))
  announceAlerts()
  void enrichProduct(r.item.id)
  return r
}

const enriching = new Set<string>()

/**
 * For a shelf product momo does not know: asks the server for its ingredients (Firecrawl reads an
 * ingredient page), adds the actives it found, and runs the clash check again. Once per product:
 * the list stays on the shelf item. Resolves with the actives found, or nothing.
 */
export async function enrichProduct(id: string): Promise<string[] | undefined> {
  const item = get().shelf.find((i) => i.id === id)
  if (!item || item.productId || item.ingredients || enriching.has(id) || !item.name.trim()) return undefined
  if (AUTH_ON && sessionStore.get().status !== 'signed-in') return undefined
  enriching.add(id)
  try {
    const r = await api.lookupProduct({ brand: item.brand, name: item.name })
    const found = r.ingredients
    if (!found?.list.length) return undefined
    set((s) => ({
      shelf: s.shelf.map((i) =>
        i.id === id ? { ...i, actives: [...new Set([...i.actives, ...found.actives])], ingredients: found.list.slice(0, 80), ingredientsFrom: found.source } : i,
      ),
    }))
    announceAlerts()
    return found.actives
  } catch {
    return undefined
  } finally {
    enriching.delete(id)
  }
}

export function removeProduct(id: string) {
  set((s) => ({ shelf: s.shelf.filter((i) => i.id !== id) }))
}

export function setWhen(id: string, when: When) {
  set((s) => ({ shelf: s.shelf.map((i) => (i.id === id ? { ...i, when } : i)) }))
  announceAlerts()
}

export function dismissAlert(id: string) {
  set((s) => ({ dismissed: [...s.dismissed, id] }))
}

export function forgetFact(fact: string) {
  set((s) => ({ profile: { ...s.profile, facts: s.profile.facts.filter((f) => f !== fact) } }))
}

// --- Account: reviews, points, shop -----------------------------------------

/** Saves an anonymous review and adds its points on this device. Points never depend on the stars or the words. */
export function addReview(r: Omit<MyReview, 'id' | 'at' | 'points' | 'checked'>) {
  set((s) => ({
    reviews: [{ ...r, id: uid(), at: todayKey(), points: POINTS.review }, ...(s.reviews ?? [])],
    account: s.account && { ...s.account, points: s.account.points + POINTS.review },
  }))
}

/** The check results that count as a real product. The same rule as isValidProduct in server/firecrawl.ts. */
const VALID: ReviewResult['check']['status'][] = ['catalog', 'verified', 'sample']

/**
 * Shares a review. The review is saved at once. Then momo checks that the product is real
 * (its catalog, then the web with Firecrawl: POST /api/products/lookup), and a real product earns the points.
 * 'local' means the check could not be reached, and the points were added without it.
 */
export async function shareReview(r: Omit<MyReview, 'id' | 'at' | 'points' | 'checked'>): Promise<ReviewResult | 'local' | 'hungry'> {
  // A review is checked by AI (the product check), so it eats one talk.
  if (!eatTalk()) return 'hungry'
  const id = uid()
  set((s) => ({ reviews: [{ ...r, id, at: todayKey(), points: 0, checked: { status: 'checking' } }, ...(s.reviews ?? [])] }))
  const finish = (points: number, checked: ReviewCheck | undefined) => {
    set((s) => ({
      reviews: (s.reviews ?? []).map((x) => (x.id === id ? { ...x, points, checked } : x)),
      account: s.account && points ? { ...s.account, points: s.account.points + points } : s.account,
      ...(points ? { mood: 'excited' as const } : {}),
    }))
    copyReviewToCloud(id)
  }
  let check: ReviewResult['check']
  try {
    check = (await api.lookupProduct({ productId: r.productId, brand: r.brand, name: r.name })).check
  } catch (err) {
    console.warn('[review]', (err as Error).message)
    finish(POINTS.review, undefined)
    return 'local'
  }
  if (!VALID.includes(check.status)) {
    const reason = check.status === 'error' ? 'momo could not check this product right now. Your review is kept.' : 'momo could not find this product on the web yet, so no points for now. Your review is kept.'
    finish(0, { status: check.status === 'error' ? 'error' : 'kept', check, reason })
    return { earned: false, points: 0, reason, check }
  }
  finish(POINTS.review, { status: 'earned', check })
  // A reviewed product on the shelf that momo does not know: read its ingredients too.
  if (!r.productId) {
    const onIt = get().shelf.find((i) => sameProduct(i, { ...makeShelfItem(`${r.brand} ${r.name}`).item }))
    if (onIt) void enrichProduct(onIt.id)
  }
  return { earned: true, points: POINTS.review, check }
}

/**
 * Posts a review momo heard in a story. The user decides: nothing is posted without this tap.
 * The points are the same as for a written review.
 */
export function postReview(messageId: string, index: number) {
  const m = get().messages.find((x) => x.id === messageId)
  const o = m?.noted?.[index]
  if (!m || o?.kind !== 'review' || m.posted?.includes(index)) return
  if (isHungry()) return Promise.resolve('hungry' as const)
  patch(messageId, { posted: [...(m.posted ?? []), index] })
  return shareReview({ productId: o.product.productId, brand: o.product.brand ?? '', name: o.product.name, rating: starsOf(o.sentiment), text: o.quote })
}

function updateAccount(fn: (a: Account) => Partial<Account>) {
  set((s) => (s.account ? { account: { ...s.account, ...fn(s.account) } } : {}))
}

/** Buys a fur color. Returns false when the points are not enough. */
export function buyFur(id: string, price: number): boolean {
  const a = get().account
  if (!a || a.points < price) return false
  if (!a.furs.includes(id)) updateAccount((x) => ({ points: x.points - price, furs: [...x.furs, id], fur: id }))
  return true
}

export const wearFur = (id: string) => updateAccount((a) => (a.furs.includes(id) ? { fur: id } : {}))

/** Buys an accessory and puts it on. Returns false when the points are not enough. */
export function buyItem(id: string, price: number): boolean {
  const a = get().account
  if (!a || a.points < price) return false
  if (!a.items?.includes(id)) updateAccount((x) => ({ points: x.points - price, items: [...(x.items ?? []), id], wearing: [...(x.wearing ?? []), id] }))
  return true
}

/** Puts an owned accessory on, or takes it off. */
export const toggleItem = (id: string) =>
  updateAccount((a) => {
    if (!a.items?.includes(id)) return {}
    const on = a.wearing ?? []
    return { wearing: on.includes(id) ? on.filter((x) => x !== id) : [...on, id] }
  })
export const setPublic = (on: boolean) => updateAccount(() => ({ public: on }))

/** A treat on this device: it costs points and cheers momo up. */
function eatTreat(price: number, talks: number): boolean {
  const a = get().account
  if (!a || a.points < price) return false
  updateAccount((x) => ({ points: x.points - price }))
  feed(talks)
  return true
}

// --- Food: every AI turn eats one talk ---------------------------------------
// The feeding economy: AI use is food. momo has FREE_TALKS each day; treats from the shop add more,
// and those carry over to the next days. A hungry momo asks for a snack, and the chat and the mic
// wait. Watcher notes about the shelf still show: safety never waits for food.

const HUNGRY_LINE = "I'm too hungry to think. A little snack, and I'm all ears again!"

const foodToday = (a: Account) => (a.food && a.food.day === todayKey() ? a.food : { day: todayKey(), freeUsed: 0, extra: a.food?.extra ?? 0 })

/** Talks left: the free talks not used today, plus the talks from treats. */
export function talksLeft(s: MomoState = get()): number {
  const a = s.account
  if (!a) return FREE_TALKS
  const f = foodToday(a)
  return Math.max(0, FREE_TALKS - f.freeUsed) + f.extra
}
export const useTalksLeft = () => useMomo((s) => talksLeft(s))
export const isHungry = () => talksLeft() <= 0

/** Eats one talk: a free one first. False when momo is hungry; then nothing is eaten. */
function eatTalk(): boolean {
  const a = get().account
  if (!a) return true
  if (talksLeft() <= 0) {
    set({ mood: 'concerned' })
    return false
  }
  const f = foodToday(a)
  updateAccount(() => ({ food: f.freeUsed < FREE_TALKS ? { ...f, freeUsed: f.freeUsed + 1 } : { ...f, extra: Math.max(0, f.extra - 1) } }))
  if (talksLeft() <= 0) set({ mood: 'concerned' })
  return true
}

/** A treat feeds momo: its talks are added, and momo cheers up. */
function feed(talks: number) {
  const a = get().account
  if (!a) return
  const f = foodToday(a)
  updateAccount(() => ({ food: { ...f, extra: f.extra + talks } }))
  set({ mood: 'excited' })
}

export type PurchaseResult = { ok: true } | { ok: false; error: string }

/** Buys a shop item. The points are spent on this device. */
export async function purchase(itemId: string): Promise<PurchaseResult> {
  const item = shopItem(itemId)
  const a = get().account
  if (!item || !a) return { ok: false, error: 'This item is not in the shop.' }
  const ok = item.kind === 'fur' ? buyFur(item.id, item.price) : item.kind === 'accessory' ? buyItem(item.id, item.price) : eatTreat(item.price, item.talks ?? 0)
  return ok ? { ok: true } : { ok: false, error: 'Not enough points yet.' }
}

// --- Sign-in: each user's own memory ------------------------------------------

const MEMORY_KEY = 'momo.memory.v1'

function newAccount(u: SessionUser): Account {
  const handle = (u.email?.split('@')[0] ?? u.name ?? 'you').toLowerCase().replace(/[^a-z0-9._]/g, '').slice(0, 20) || 'you'
  return { handle, joined: todayKey(), points: 0, furs: ['sky'], fur: 'sky', items: [], wearing: [], public: false, socials: {}, demo: false, userId: u.id }
}

/**
 * Copies one review and the points total to Cloud Firestore, for a signed-in Firebase user.
 * One write, after the product check. A failure only logs: the review stays on this device.
 */
function copyReviewToCloud(id: string) {
  const { account, reviews } = get()
  const review = reviews?.find((x) => x.id === id)
  if (!FIREBASE_AUTH || !account?.userId || account.demo || !review) return
  const userId = account.userId
  void import('@/lib/cloud-store')
    .then((m) => m.saveReview(userId, review, { handle: account.handle, points: account.points }))
    .catch((err) => console.warn('[firestore] the review was not saved:', (err as Error).message))
}

/**
 * Brings the reviews and points back from Cloud Firestore, one time, on a device that has none for this user.
 * It runs after a sign-in, never on a timer.
 */
function restoreFromCloud(userId: string) {
  if (!FIREBASE_AUTH || get().reviews?.length) return
  void import('@/lib/cloud-store')
    .then((m) => m.loadCloud(userId))
    .then((copy) => {
      const s = get()
      // The user changed, or wrote a review, while the read was running: keep what is here.
      if (!copy || s.account?.userId !== userId || s.reviews?.length) return
      set({ reviews: copy.reviews, account: s.account && { ...s.account, points: Math.max(s.account.points, copy.points ?? 0) } })
    })
    .catch((err) => console.warn('[firestore] the reviews were not read:', (err as Error).message))
}

/**
 * Opens the signed-in user's own memory: stories, shelf, diary and reviews are kept per user.
 * A new user starts with a fresh account.
 */
export function bindUser(u: SessionUser) {
  momoStore.rekey(`${MEMORY_KEY}:${u.id}`, INITIAL)
  if (get().busy) set({ busy: false })
  const a = get().account
  if (!a) set({ account: newAccount(u) })
  else if (a.userId !== u.id) set({ account: { ...a, userId: u.id } })
  restoreFromCloud(u.id)
}

/** Back to the memory of this device (the signed-out demo). */
export function unbindUser() {
  momoStore.rekey(MEMORY_KEY, INITIAL)
}

export const setSocial = (key: keyof Account['socials'], value: string) => updateAccount((a) => ({ socials: { ...a.socials, [key]: value.trim().slice(0, 40) } }))

export function setMood(mood: Mood) {
  set({ mood })
}

export function resetMemory() {
  set({ ...INITIAL, observations: undefined, pendingAsk: undefined })
  void clearPhotos()
}

export function exportMemory(): string {
  const { busy: _busy, ...data } = get()
  return JSON.stringify({ exportedAt: new Date().toISOString(), ...data }, null, 2)
}

// --- Hooks -------------------------------------------------------------------

export const useMomo = <T,>(selector: (s: MomoState) => T) => useStore(momoStore, selector)

export function useAlerts(): Alert[] {
  const shelf = useMomo((s) => s.shelf)
  const profile = useMomo((s) => s.profile)
  const days = useMomo((s) => s.days)
  const dismissed = useMomo((s) => s.dismissed)
  return useMemo(
    () => watch({ shelf, profile, days: Object.values(days), today: todayKey() }).filter((a) => !dismissed.includes(a.id)),
    [shelf, profile, days, dismissed],
  )
}

export function useQuestion(): Question | null {
  const s = useMomo((st) => st)
  return useMemo(() => nextQuestion(s), [s])
}
