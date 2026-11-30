// The rules that keep the live camera relay (/Users/Shared/momo/.claude/worktrees/mimo-firebase/server/live.ts)
// from spending more than it should. Pure functions and small classes, so
// /Users/Shared/momo/.claude/worktrees/mimo-firebase/server/live-guard.test.ts can test them.
//
// Three kinds of limit:
//   1. Time: each session, each user each day, and all users together each day.
//   2. Messages: only the few message shapes the app sends, each with a size limit,
//      rebuilt field by field. The relay never forwards anything else, so it cannot
//      be used as a general Gemini proxy.
//   3. Rate: how many messages of each kind per second. Extra messages are dropped.
//
// The counters live in memory: a server restart resets them. The spend cap in your
// Google account is the last line of defence; see docs/live-camera.md.

const num = (name: string, fallback: number) => {
  const v = Number(process.env[name])
  return Number.isFinite(v) && v > 0 ? v : fallback
}

/** Limits, from the server .env, with safe defaults. */
export const liveLimits = () => ({
  /** One session at most this long. */
  sessionSec: num('LIVE_SESSION_MAX_MIN', 5) * 60,
  /** One user, one UTC day. */
  userSecPerDay: num('LIVE_USER_MIN_PER_DAY', 20) * 60,
  /** All users together, one UTC day. */
  totalSecPerDay: num('LIVE_TOTAL_MIN_PER_DAY', 120) * 60,
  /** Sessions open at the same time, all users. */
  maxSessions: num('LIVE_MAX_SESSIONS', 3),
  /** A session with no message from the app for this long ends. */
  idleSec: 45,
})
export type LiveLimits = ReturnType<typeof liveLimits>

const day = (now: number) => new Date(now).toISOString().slice(0, 10)

/** Seconds used per user and in total, per UTC day, and the sessions open now. */
export class Budget {
  private date = ''
  private used = new Map<string, number>()
  private total = 0
  private open = new Map<string, number>()
  private limits: () => LiveLimits

  constructor(limits: () => LiveLimits = liveLimits) {
    this.limits = limits
  }

  private roll(now: number) {
    const d = day(now)
    if (d !== this.date) {
      this.date = d
      this.used.clear()
      this.total = 0
    }
  }

  /** Why a new session may not start, or undefined when it may. `user` may already have one open: it is replaced. */
  refuse(user: string, now: number): string | undefined {
    this.roll(now)
    const l = this.limits()
    if (this.total >= l.totalSecPerDay) return 'The live camera is resting for today. Try again tomorrow.'
    if ((this.used.get(user) ?? 0) >= l.userSecPerDay) return 'You used your live camera time for today. Try again tomorrow.'
    const others = [...this.open.keys()].filter((k) => k !== user).length
    if (others >= l.maxSessions) return 'The live camera is busy. Try again in a minute.'
    return undefined
  }

  /** Seconds this session may run: the shortest of the session, user and total limits. */
  allowance(user: string, now: number): number {
    this.roll(now)
    const l = this.limits()
    return Math.max(0, Math.min(l.sessionSec, l.userSecPerDay - (this.used.get(user) ?? 0), l.totalSecPerDay - this.total))
  }

  start(user: string, now: number) {
    this.roll(now)
    this.open.set(user, (this.open.get(user) ?? 0) + 1)
  }

  /** Adds used seconds. Call it often while the session runs, so the limits see the time. */
  add(user: string, sec: number, now: number) {
    this.roll(now)
    this.used.set(user, (this.used.get(user) ?? 0) + sec)
    this.total += sec
  }

  end(user: string) {
    const n = (this.open.get(user) ?? 1) - 1
    if (n > 0) this.open.set(user, n)
    else this.open.delete(user)
  }

  usedBy(user: string, now: number) {
    this.roll(now)
    return { user: this.used.get(user) ?? 0, total: this.total, open: this.open.size }
  }
}

/** One-time tickets: the app gets one with its sign-in token, then opens the socket with it. Browsers cannot send headers on a WebSocket. */
export class Tickets<T> {
  private map = new Map<string, { value: T; until: number }>()
  private ttlMs: number
  constructor(ttlMs = 30_000) {
    this.ttlMs = ttlMs
  }

  issue(value: T, now: number): string {
    for (const [k, t] of this.map) if (t.until < now) this.map.delete(k)
    const id = crypto.randomUUID() + crypto.randomUUID().replaceAll('-', '')
    this.map.set(id, { value, until: now + this.ttlMs })
    return id
  }

  /** The ticket's value, once. Undefined when unknown, used or expired. */
  take(id: string, now: number): T | undefined {
    const t = this.map.get(id)
    this.map.delete(id)
    return t && t.until >= now ? t.value : undefined
  }
}

// --- Messages from the app ----------------------------------------------------

/** Base64 is about 4/3 of the bytes. These are base64 lengths. */
const MAX_AUDIO_B64 = 64_000
const MAX_FRAME_B64 = 400_000
const MAX_IMAGE_B64 = 2_200_000
const MAX_TEXT = 1000
export const MAX_CLIENT_FRAME = 2_400_000

const B64 = /^[A-Za-z0-9+/]*={0,2}$/
const isB64 = (s: unknown, max: number): s is string => typeof s === 'string' && s.length > 0 && s.length <= max && B64.test(s)

export type ClientKind = 'audio' | 'video' | 'turn' | 'tool'
export type Checked = { ok: true; kind: ClientKind; message: object } | { ok: false; reason: string }

/** The tool names momo has. A tool response for anything else is refused. */
export const TOOL_NAMES = new Set(['show_products'])

/** Checks one message from the app and rebuilds it with only the allowed fields. */
export function checkClientMessage(raw: string): Checked {
  if (raw.length > MAX_CLIENT_FRAME) return { ok: false, reason: 'too large' }
  let m: Record<string, unknown>
  try {
    m = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'not JSON' }
  }
  if (!m || typeof m !== 'object' || Array.isArray(m)) return { ok: false, reason: 'not an object' }
  const keys = Object.keys(m)
  if (keys.length !== 1) return { ok: false, reason: 'one kind of message at a time' }

  if (keys[0] === 'realtimeInput') {
    const r = m.realtimeInput as { audio?: { mimeType?: unknown; data?: unknown }; video?: { mimeType?: unknown; data?: unknown } }
    if (r?.audio && !r.video) {
      if (r.audio.mimeType !== 'audio/pcm;rate=16000' || !isB64(r.audio.data, MAX_AUDIO_B64)) return { ok: false, reason: 'bad audio' }
      return { ok: true, kind: 'audio', message: { realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: r.audio.data } } } }
    }
    if (r?.video && !r.audio) {
      if (r.video.mimeType !== 'image/jpeg' || !isB64(r.video.data, MAX_FRAME_B64)) return { ok: false, reason: 'bad video frame' }
      return { ok: true, kind: 'video', message: { realtimeInput: { video: { mimeType: 'image/jpeg', data: r.video.data } } } }
    }
    return { ok: false, reason: 'realtimeInput must be audio or video' }
  }

  if (keys[0] === 'clientContent') {
    const c = m.clientContent as { turns?: { role?: unknown; parts?: { text?: unknown; inlineData?: { mimeType?: unknown; data?: unknown } }[] }[] }
    const turn = Array.isArray(c?.turns) && c.turns.length === 1 ? c.turns[0] : undefined
    const parts = Array.isArray(turn?.parts) ? turn.parts : []
    if (!parts.length || parts.length > 2) return { ok: false, reason: 'one note and at most one image' }
    const out: object[] = []
    let images = 0
    for (const p of parts) {
      if (typeof p?.text === 'string' && p.text.length <= MAX_TEXT && !p.inlineData) out.push({ text: p.text })
      else if (p?.inlineData && p.text === undefined && p.inlineData.mimeType === 'image/jpeg' && isB64(p.inlineData.data, MAX_IMAGE_B64) && ++images === 1)
        out.push({ inlineData: { mimeType: 'image/jpeg', data: p.inlineData.data } })
      else return { ok: false, reason: 'bad part' }
    }
    return { ok: true, kind: 'turn', message: { clientContent: { turns: [{ role: 'user', parts: out }], turnComplete: true } } }
  }

  if (keys[0] === 'toolResponse') {
    const t = m.toolResponse as { functionResponses?: { id?: unknown; name?: unknown; response?: unknown }[] }
    const list = Array.isArray(t?.functionResponses) ? t.functionResponses : []
    if (!list.length || list.length > 4) return { ok: false, reason: 'bad tool response' }
    const out = []
    for (const f of list) {
      if (typeof f?.name !== 'string' || !TOOL_NAMES.has(f.name)) return { ok: false, reason: 'unknown tool' }
      const response = f.response && typeof f.response === 'object' ? f.response : {}
      if (JSON.stringify(response).length > 4000) return { ok: false, reason: 'tool response too large' }
      out.push({ ...(typeof f.id === 'string' ? { id: f.id.slice(0, 100) } : {}), name: f.name, response })
    }
    return { ok: true, kind: 'tool', message: { toolResponse: { functionResponses: out } } }
  }

  return { ok: false, reason: `unknown message ${keys[0]}` }
}

/** Shortest gap between two messages of one kind, in ms. The app sends audio every 100 ms and frames at most once a second. */
export const MIN_GAP_MS: Record<ClientKind, number> = { audio: 60, video: 900, turn: 2000, tool: 200 }
/** Notes and close-ups are the costly messages: at most this many in one session. */
export const MAX_TURNS = 60

/** Drops messages that come faster than MIN_GAP_MS. Audio may burst a little after a network pause. */
export class Rate {
  private last: Partial<Record<ClientKind, number>> = {}
  private audioCredit = 10
  turns = 0
  dropped = 0

  allow(kind: ClientKind, now: number): boolean {
    const ok = this.check(kind, now)
    if (!ok) this.dropped++
    return ok
  }

  private check(kind: ClientKind, now: number): boolean {
    const gap = now - (this.last[kind] ?? -Infinity)
    if (kind === 'audio') {
      // A small bucket: 10 chunks of credit, one more for each 100 ms that passes.
      this.audioCredit = Math.min(10, this.audioCredit + gap / 100)
      this.last.audio = now
      if (this.audioCredit < 1) return false
      this.audioCredit -= 1
      return true
    }
    if (gap < MIN_GAP_MS[kind]) return false
    if (kind === 'turn' && this.turns >= MAX_TURNS) return false
    this.last[kind] = now
    if (kind === 'turn') this.turns++
    return true
  }
}

/** Short text from the app for the system prompt: one line, no brackets, limited length. */
export const cleanLine = (s: unknown, max: number) =>
  String(s ?? '')
    .replace(/[\r\n[\]{}<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
