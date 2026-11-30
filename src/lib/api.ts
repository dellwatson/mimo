import type { ProductLookup } from '@shared/product-check.ts'
import type { ChatFinishRequest, ChatPlanResult } from '@shared/hybrid-turn.ts'
import { authToken } from '@/lib/auth/session'
import type { ChatRequest, ChatResult, ProductInfo, HealthResult, LookRequest, LookResult, ScanRequest, ScanResult } from '@shared/types.ts'

// All calls go to the agent server (momo/server/index.ts). On the web that is the Vite proxy (same origin);
// in the Tauri app set VITE_API_BASE to the server's public https origin at build time.
const BASE = ((import.meta.env.VITE_API_BASE as string | undefined) ?? '').replace(/\/$/, '')

/** The live camera relay socket: same origin on the web, VITE_API_BASE in the apps. */
export const liveSocketUrl = (ticket: string) => {
  const base = BASE || location.origin
  return `${base.replace(/^http/, 'ws')}/api/live?ticket=${encodeURIComponent(ticket)}`
}

/** A one-time ticket for the live camera relay. The server checks sign-in and the time limits here. */
export async function liveTicket(context: { skin: string; shelf: string[] }): Promise<{ ticket: string; seconds: number }> {
  // The App Check token lets the server open the session through Firebase AI Logic. No Firebase config: no token.
  const [token, appCheck] = await Promise.all([authToken(), import('@/lib/firebase').then((f) => f.appCheckToken()).catch(() => undefined)])
  const res = await fetch(`${BASE}/api/live/ticket`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ ...context, appCheck }),
  })
  const body = (await res.json().catch(() => ({}))) as { ticket?: string; seconds?: number; error?: string }
  if (!res.ok || !body.ticket) throw new Error(body.error ?? `live ticket failed (${res.status})`)
  return { ticket: body.ticket, seconds: body.seconds ?? 0 }
}

/** The sign-in token, so the server knows whose turn it is and can keep the records (server/db.ts). */
async function authHeaders(): Promise<Record<string, string>> {
  const token = await authToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}/api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`${path} failed (${res.status}): ${await res.text()}`)
  return res.json()
}

export interface ChatStreamHooks {
  /** The reply so far, while momo writes it. */
  onText?: (partial: string) => void
  /** The complete reply. The records arrive later, with the result. */
  onReply?: (reply: string) => void
}

/**
 * One chat turn over server-sent events (POST /api/chat/stream in momo/server/index.ts).
 * It resolves with the same result as POST /api/chat. The hooks fire before that.
 */
async function chatStream(req: ChatRequest, hooks: ChatStreamHooks = {}): Promise<ChatResult> {
  const res = await fetch(`${BASE}/api/chat/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify(req),
  })
  if (!res.ok || !res.body) throw new Error(`/chat/stream failed (${res.status}): ${await res.text()}`)
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let result: ChatResult | undefined
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    // Events end with a blank line. A part of one stays in the buffer for the next read.
    for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
      const block = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      const event = /^event: (.*)$/m.exec(block)?.[1]
      const data = /^data: (.*)$/m.exec(block)?.[1]
      if (!event || !data) continue
      const body = JSON.parse(data)
      if (event === 'delta') hooks.onText?.(body.text)
      else if (event === 'reply') hooks.onReply?.(body.text)
      else if (event === 'result') result = body as ChatResult
      else if (event === 'error') throw new Error(`/chat/stream: ${body.error}`)
    }
  }
  if (!result) throw new Error('/chat/stream ended with no result')
  return result
}

export const api = {
  health: async (): Promise<HealthResult> => (await fetch(`${BASE}/api/health`)).json(),
  chat: (req: ChatRequest) => post<ChatResult>('/chat', req),
  chatStream,
  /** The first and the last step of a turn where the app runs the model, see /Users/Shared/momo/shared/hybrid-turn.ts. */
  chatPlan: (req: ChatRequest) => post<ChatPlanResult>('/chat/plan', req),
  chatFinish: (req: ChatFinishRequest) => post<ChatResult>('/chat/finish', req),
  product: async (id: string): Promise<ProductInfo> => {
    const res = await fetch(`${BASE}/api/products/${encodeURIComponent(id)}`)
    if (!res.ok) throw new Error(`product failed (${res.status})`)
    return res.json()
  },
  /** Is a product real, and what is in it (catalog, then Firecrawl). Signed in, when sign-in is on. */
  async lookupProduct(req: { brand: string; name: string; productId?: string }): Promise<ProductLookup> {
    const token = await authToken()
    const res = await fetch(`${BASE}/api/products/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(req),
    })
    if (!res.ok) throw new Error(`lookup failed (${res.status})`)
    return res.json()
  },
  look: (req: LookRequest) => post<LookResult>('/look', req),
  scan: (req: ScanRequest) => post<ScanResult>('/scan', req),
}
