import './env.ts'

import { existsSync } from 'node:fs'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { streamSSE } from 'hono/streaming'
import type { ChatFinishRequest, ChatPlanResult } from '../shared/hybrid-turn.ts'
import type { ChatRequest, ChatResult, HealthResult, LookRequest, ScanRequest } from '../shared/types.ts'
import type { ProductLookup } from '../shared/product-check.ts'
import { authMode, sessionOf, viewerOf } from './auth.ts'
import { saveTurnLater } from './db.ts'
import { firecrawlKey, productIngredients } from './firecrawl.ts'
import { attachLive, liveRoutes, liveVia } from './live.ts'
import { voiceLive, voiceRoutes } from './voice.ts'
import { chatProvider, chatProviders } from './chat/index.ts'
import { productInfo } from './reviews.ts'
import { jevKey } from './jev.ts'
import { BadDraft, finishHybridTurn, runTurn, startHybridTurn } from './turn.ts'
import { parseImage } from './vision/contract.ts'
import { look, scan, visionProvider } from './vision/index.ts'

// Railway sets PORT. Locally the API runs on API_PORT and Vite proxies /api to it.
const PORT = Number(process.env.PORT ?? process.env.API_PORT ?? 8788)
// A spoken story is longer than a typed line.
const MAX_MESSAGE = 2000
const MAX_HISTORY = 12
// The agent's history (shelf, 45 days, reviews) rides along with each chat turn.
const MAX_BODY = 128_000
// Two photos at 768 px plus the memory block.
const MAX_PHOTO_BODY = 3_200_000

const app = new Hono().basePath('/api')

// The Tauri app loads from its own origin (tauri://localhost on iOS and macOS,
// http://tauri.localhost on Android and Windows) and calls this server cross-origin.
// CORS_ORIGINS is a comma-separated list; the web app on this server is same-origin and needs no entry.
const CORS_ORIGINS = (process.env.CORS_ORIGINS ?? 'tauri://localhost,http://tauri.localhost,https://tauri.localhost')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean)
app.use('*', cors({ origin: CORS_ORIGINS, allowMethods: ['GET', 'POST', 'OPTIONS'], allowHeaders: ['Content-Type', 'Authorization'], maxAge: 86400 }))

// The live camera: a relay to Gemini Live, with sign-in and spend limits. See server/live.ts.
app.route('/live', liveRoutes)

// momo's voice (the landing page voice) and ears, with ElevenLabs. See server/voice.ts.
app.route('/voice', voiceRoutes)

app.get('/health', (c) => {
  const p = chatProvider()
  const v = visionProvider()
  return c.json<HealthResult>({
    chat: { provider: p.name, status: p.name === 'local' ? 'sample' : 'live', model: p.model },
    vision: { provider: v.name, status: v.name === 'local' ? 'sample' : 'live', model: v.model },
    jev: jevKey() ? 'live' : 'sample',
    voice: voiceLive() ? 'live' : 'sample',
    firecrawl: firecrawlKey() ? 'live' : 'sample',
    auth: authMode(),
  })
})

/** Checks and trims a chat request. Returns an error line and a status when it cannot be used. */
function chatRequest(raw: string): ChatRequest | { error: string; status: 400 | 413 } {
  if (raw.length > MAX_BODY) return { error: 'request too large', status: 413 }
  let req: Partial<ChatRequest>
  try {
    req = JSON.parse(raw) as Partial<ChatRequest>
  } catch {
    return { error: 'the body is not JSON', status: 400 }
  }
  const message = typeof req.message === 'string' ? req.message.trim().slice(0, MAX_MESSAGE) : ''
  if (!message || !req.context) return { error: 'message and context are required', status: 400 }
  const history = (Array.isArray(req.history) ? req.history : []).slice(-MAX_HISTORY).map((t) => ({ role: t.role, text: String(t.text).slice(0, MAX_MESSAGE) }))
  return { context: req.context, history, message }
}

// One user message, answered in one piece. The steps are in server/turn.ts.
app.post('/chat', async (c) => {
  const req = chatRequest(await c.req.text())
  if ('error' in req) return c.json({ error: req.error }, req.status)
  const user = (await sessionOf(c))?.id
  const result = await runTurn(req)
  if (user) saveTurnLater({ user, message: req.message, result, path: 'server' })
  return c.json<ChatResult>(result)
})

// The same turn as server-sent events, so the app can show and speak the reply before the records arrive:
//   delta   { text }   the reply so far, while the model writes it
//   reply   { text }   the complete reply
//   result  ChatResult the same body as POST /chat
//   error   { error }
app.post('/chat/stream', async (c) => {
  const req = chatRequest(await c.req.text())
  if ('error' in req) return c.json({ error: req.error }, req.status)
  const user = (await sessionOf(c))?.id
  return streamSSE(c, async (stream) => {
    // The hooks are plain callbacks. One chain keeps the events in order.
    let queue: Promise<void> = Promise.resolve()
    const send = (event: string, data: unknown) => (queue = queue.then(() => stream.writeSSE({ event, data: JSON.stringify(data) })).catch(() => {}))
    try {
      const result = await runTurn(req, { onText: (text) => void send('delta', { text }), onReply: (text) => void send('reply', { text }) })
      await send('result', result)
      if (user) saveTurnLater({ user, message: req.message, result, path: 'server' })
    } catch (err) {
      console.warn('[chat.stream]', (err as Error).message)
      await send('error', { error: 'the turn failed' })
    }
  })
})

// The same turn when the app runs the model itself, through Firebase AI Logic (/Users/Shared/momo/src/lib/ai).
// The steps are in /Users/Shared/momo/shared/hybrid-turn.ts. The server keeps no state between the two requests.
//
// plan: Jev reads the message and the lane is picked. The answer is a finished turn (a records question),
// or what the app must ask the model. Cost: at most one Jev call. No chat model call, no database.
app.post('/chat/plan', async (c) => {
  const req = chatRequest(await c.req.text())
  if ('error' in req) return c.json({ error: req.error }, req.status)
  return c.json<ChatPlanResult>(await startHybridTurn(req))
})

// finish: the model's draft becomes the reply, the records and the evidence. Pure code: no model, no Jev.
// After the answer is sent, a signed-in user's records are saved with one database statement (server/db.ts).
// 422: the draft does not follow the reply shape. The app then asks the cloud model, or uses POST /api/chat/stream.
app.post('/chat/finish', async (c) => {
  const raw = await c.req.text()
  if (raw.length > MAX_BODY) return c.json({ error: 'request too large' }, 413)
  let req: Partial<ChatFinishRequest>
  try {
    req = JSON.parse(raw) as Partial<ChatFinishRequest>
  } catch {
    return c.json({ error: 'the body is not JSON' }, 400)
  }
  if (!req.context || !req.carry || !req.chat || req.draft === undefined) return c.json({ error: 'context, draft, carry and chat are required' }, 400)
  try {
    const result = finishHybridTurn(req as ChatFinishRequest)
    const user = (await sessionOf(c))?.id
    const message = typeof req.carry.message === 'string' ? req.carry.message : undefined
    if (user) saveTurnLater({ user, message, result, path: 'hybrid' })
    return c.json<ChatResult>(result)
  } catch (err) {
    if (err instanceof BadDraft) return c.json({ error: err.message }, 422)
    console.warn('[chat.finish]', (err as Error).message)
    return c.json({ error: 'the turn could not be finished' }, 422)
  }
})

// One skin check: one vision call with today's photo and the previous one.
app.post('/look', async (c) => {
  const raw = await c.req.text()
  if (raw.length > MAX_PHOTO_BODY) return c.json({ error: 'photos too large' }, 413)
  const req = JSON.parse(raw) as LookRequest
  const photo = parseImage(req.photo)
  if (!photo || !req.context) return c.json({ error: 'a JPEG, PNG or WebP photo and context are required' }, 400)
  const prev = req.previous && parseImage(req.previous.photo)
  return c.json(await look(photo, prev ? { photo: prev, date: String(req.previous!.date) } : undefined, req.context, req.estimate))
})

// One product scan: one vision call with the front, and the back label if given.
app.post('/scan', async (c) => {
  const raw = await c.req.text()
  if (raw.length > MAX_PHOTO_BODY) return c.json({ error: 'photos too large' }, 413)
  const req = JSON.parse(raw) as ScanRequest
  const photos = (req.photos ?? []).slice(0, 2).map((p) => parseImage(p))
  if (!photos.length || photos.some((p) => !p) || !req.context) return c.json({ error: 'one or two photos and context are required' }, 400)
  return c.json(await scan(photos as NonNullable<(typeof photos)[number]>[], req.context))
})

// Is this product real, and what is in it: catalog first, then Firecrawl (search, and for an unknown
// product one ingredient page). See server/firecrawl.ts. With sign-in on, only a signed-in user can ask,
// up to LOOKUPS_PER_DAY times a day (it spends Firecrawl credits).
const LOOKUPS_PER_DAY = 40
const lookups = new Map<string, { day: string; n: number }>()
app.post('/products/lookup', async (c) => {
  const viewer = authMode() === 'off' ? undefined : await viewerOf(c)
  if (authMode() !== 'off' && !viewer) return c.json({ error: 'sign in first' }, 401)
  const who = viewer?.id ?? 'anyone'
  const day = new Date().toISOString().slice(0, 10)
  const used = lookups.get(who)?.day === day ? lookups.get(who)! : { day, n: 0 }
  if (used.n >= LOOKUPS_PER_DAY) return c.json({ error: 'too many lookups today' }, 429)
  const body = (await c.req.json().catch(() => ({}))) as { brand?: string; name?: string; productId?: string }
  const name = String(body.name ?? '').trim().slice(0, 80)
  if (!name) return c.json({ error: 'the product name is required' }, 400)
  used.n += 1
  if (lookups.size > 5000) lookups.clear()
  lookups.set(who, used)
  return c.json<ProductLookup>(await productIngredients({ productId: body.productId, brand: String(body.brand ?? '').trim().slice(0, 60), name }))
})

app.get('/products/:id', (c) => {
  const info = productInfo(c.req.param('id'))
  return info ? c.json(info) : c.json({ error: 'unknown product' }, 404)
})

// In production one process serves the API and the built app from dist/ (npm run build).
// Any path that is not a file gets index.html, so the app's own routes load directly.
const root = new Hono().route('/', app)
if (existsSync('dist/index.html')) {
  root.use('/*', serveStatic({ root: './dist' }))
  root.get('*', serveStatic({ path: './dist/index.html' }))
}

const server = serve({ fetch: root.fetch, port: PORT }, () => {
  const chatChain = chatProviders().map((p) => `${p.name}${p.model ? ` ${p.model}` : ''}`).join(' > ') || 'local'
  console.log(
    `mimo server on http://localhost:${PORT}  (chat: ${chatChain}, vision: ${visionProvider().name}, jev: ${jevKey() ? 'live' : 'sample'}, live camera: ${liveVia() ?? 'off'})`,
  )
})
attachLive(server as unknown as import('node:http').Server)
