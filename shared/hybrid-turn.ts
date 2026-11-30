import { AiError, aiErrorOf, parseJsonAnswer, type AiMode, type AiRequest, type AiResult, type AiSource, type JsonSchema } from './ai.ts'
import { partialReply } from './reply.ts'
import type { ChatRequest, ChatResult, ContextPack, Lane } from './types.ts'

// One chat turn where the APP runs the model, through Firebase AI Logic
// (/Users/Shared/momo/src/lib/ai), and the agent server does the rest.
//
//   1. plan    POST /api/chat/plan    The server reads the message (Jev), picks the lane, and runs the
//                                     catalog search for an advice turn. A records question is answered
//                                     here, with no model. Otherwise the answer is what to ask the model.
//   2. model   ai.generate()          The app runs the model: on the device when it can, in the cloud when not.
//   3. finish  POST /api/chat/finish  The server checks the draft and turns what was heard into records.
//
// Calls for one turn: 2 requests to the agent server (no database behind them), at most 1 Jev call,
// and 1 model call. A second model call happens only when an on-device answer cannot be used.
// Nothing here runs on a timer and nothing retries in a loop: the steps below are tried once each, in order.
//
//   on-device answer  ->  cloud answer (once)  ->  the server's own chat model (once)
//
// This file has no browser or Node imports. The app wires it in /Users/Shared/momo/src/lib/chat-turn.ts,
// and /Users/Shared/momo/server/hybrid-turn.test.ts tests it with fakes.

/** What the app must ask the model. */
export interface ModelAsk {
  system: string
  prompt: string
  schema: JsonSchema
  mode: AiMode
}

/** What the server needs back in step 3. The app does not read it. */
export type TurnCarry = Record<string, unknown>

/** The answer of POST /api/chat/plan. `done`: the server answered the turn itself, and no model is needed. */
export type ChatPlanResult = { done: ChatResult } | { ask: ModelAsk; lane: Lane; carry: TurnCarry }

export interface ChatFinishRequest {
  context: ContextPack
  /** The model's answer as a JSON value. The server checks it. */
  draft: unknown
  carry: TurnCarry
  chat: { source: AiSource; model?: string; ms: number }
}

/**
 * Which model gets the turn.
 * talk: a story, a feeling or small talk. Short, single-turn work on the person's own words: on the device first.
 *   A prompt that is too long for the device goes to the cloud (effectiveMode in /Users/Shared/momo/shared/ai.ts).
 * advice: it needs the catalog results and careful reasoning: the cloud first.
 * The rule does not need Jev: a turn that Jev did not route is a talk turn.
 */
export function modeForTurn(lane: Lane): AiMode {
  return lane === 'talk' ? 'prefer_on_device' : 'prefer_in_cloud'
}

export interface TurnHooks {
  /** The reply so far, while the model writes it. */
  onText?: (partial: string) => void
  /** The complete reply. The records arrive later, with the result. */
  onReply?: (reply: string) => void
}

export interface HybridDeps {
  plan(req: ChatRequest): Promise<ChatPlanResult>
  generate(req: AiRequest): Promise<AiResult>
  finish(req: ChatFinishRequest): Promise<ChatResult>
  /** The whole turn on the agent server, with the server's own chat model. The last step. */
  serverTurn(req: ChatRequest, hooks: TurnHooks): Promise<ChatResult>
  warn?(message: string): void
  /** Longest wait for the reply text of one model call. Default FIRST_REPLY_BUDGET_MS. */
  replyBudgetMs?: number
}

/**
 * A model call that has shown no complete reply after this long is left behind, and the next step runs.
 * It protects the turn from an on-device model that hangs. Not measured on a real device yet:
 * measure the first reply time on each platform and set this from the numbers.
 */
export const FIRST_REPLY_BUDGET_MS = 15_000

/** The result when the reply is already on screen and the records could not be made. The reply stays; the turn saves no records. */
function replyOnly(reply: string, lane: Lane, chat: ChatFinishRequest['chat'], note: string): ChatResult {
  return {
    reply,
    mood: 'calm',
    extract: { products: [], feelings: [], facts: [], events: [], observations: [], ask: 'none' },
    evidence: [],
    meta: {
      chat: { tool: 'firebase', status: 'live', ms: chat.ms, model: chat.model, note },
      read: { tool: 'jev.read', status: 'sample', ms: 0, note: 'records not saved' },
      lane,
    },
  }
}

type Attempt =
  | { ok: true; result: ChatResult }
  /** shown: the reply is on screen, so the turn must end with it. source: where the unusable answer came from, when known. */
  | { ok: false; shown?: string; source?: AiSource; chat: ChatFinishRequest['chat']; why: string }

async function attempt(deps: HybridDeps, req: ChatRequest, ask: ModelAsk, carry: TurnCarry, mode: AiMode, hooks: TurnHooks): Promise<Attempt> {
  const t0 = performance.now()
  const ms = () => Math.round(performance.now() - t0)
  let live = true
  let shown: string | undefined
  const show = (reply: string) => {
    if (!live || shown !== undefined) return
    shown = reply
    hooks.onReply?.(reply)
  }

  const call = deps.generate({
    ...ask,
    mode,
    onText: (json) => {
      if (!live || shown !== undefined) return
      const r = partialReply(json)
      if (!r) return
      if (r.done) show(r.text)
      else hooks.onText?.(r.text)
    },
  })
  // The call may end after the budget did. Its late error must not become an unhandled rejection.
  call.catch(() => {})

  let timer: ReturnType<typeof setTimeout> | undefined
  const budget = deps.replyBudgetMs ?? FIRST_REPLY_BUDGET_MS
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // A reply that is on screen is kept: the wait goes on for its records.
      if (shown === undefined) reject(new AiError('failed', `no reply text after ${budget} ms`))
    }, budget)
  })

  let res: AiResult
  try {
    res = await Promise.race([call, late])
  } catch (err) {
    live = false
    return { ok: false, shown, chat: { source: 'in_cloud', ms: ms() }, why: aiErrorOf(err).message }
  } finally {
    clearTimeout(timer)
  }

  const chat = { source: res.source, model: res.model, ms: res.ms }
  let draft: unknown
  try {
    draft = parseJsonAnswer(res.text)
  } catch (err) {
    return { ok: false, shown, source: res.source, chat, why: aiErrorOf(err).message }
  }
  // The model did not stream, or wrote the fields in another order: show the reply now.
  const reply = (draft as { reply?: unknown } | null)?.reply
  if (typeof reply === 'string' && reply) show(reply)
  try {
    return { ok: true, result: await deps.finish({ context: req.context, draft, carry, chat }) }
  } catch (err) {
    return { ok: false, shown, source: res.source, chat, why: (err as Error).message }
  }
}

/** One chat turn. It rejects only when the last step, the server's own turn, rejects. */
export async function runHybridTurn(deps: HybridDeps, req: ChatRequest, hooks: TurnHooks = {}): Promise<ChatResult> {
  const warn = deps.warn ?? (() => {})

  let plan: ChatPlanResult
  try {
    plan = await deps.plan(req)
  } catch (err) {
    // For example an agent server that is older than the app and has no /api/chat/plan.
    warn(`[chat] plan failed, using the server turn: ${(err as Error).message}`)
    return deps.serverTurn(req, hooks)
  }
  if ('done' in plan) {
    hooks.onReply?.(plan.done.reply)
    return plan.done
  }

  const { ask, lane, carry } = plan
  const first = await attempt(deps, req, ask, carry, ask.mode, hooks)
  if (first.ok) return first.result
  if (first.shown !== undefined) return replyOnly(first.shown, lane, first.chat, 'records not saved')
  warn(`[chat] ${first.source ?? 'model'} answer not usable: ${first.why}`)

  // Only an on-device answer gets a second model call. A cloud answer that failed would fail the same way again.
  if (first.source === 'on_device') {
    const second = await attempt(deps, req, ask, carry, 'only_in_cloud', hooks)
    if (second.ok) return second.result
    if (second.shown !== undefined) return replyOnly(second.shown, lane, second.chat, 'records not saved')
    warn(`[chat] cloud answer not usable: ${second.why}`)
  }

  // Firebase gave no usable answer. The server's own chat model answers, so momo still replies.
  return deps.serverTurn(req, hooks)
}
