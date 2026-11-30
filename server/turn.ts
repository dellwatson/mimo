import { z } from 'zod'
import { modeForTurn, type ChatFinishRequest, type ChatPlanResult } from '../shared/hybrid-turn.ts'
import { EVIDENCE_KINDS, FEELINGS, type Ask, type ChatRequest, type ChatResult, type Evidence, type Lane, type Meta, type TraceStep } from '../shared/types.ts'
import { FOUND_RULES, NO_SEARCH_RULE } from './agent/prompt.ts'
import { mergeEvidence, runTool, type ToolContext } from './agent/tools.ts'
import { chat } from './chat/index.ts'
import { renderContext, REPLY_JSON_SCHEMA, ReplySchema, singleTurn, SYSTEM, type ChatDraft } from './chat/contract.ts'
import { chatEvidence } from './evidence.ts'
import { observe } from './observe.ts'
import { READ_BUDGET_MS, readTurn, type Read } from './read.ts'
import { planTurn, type Plan } from './route.ts'
import { answerRecord } from './routine.ts'

// One user turn, from the message to momo's reply and the records.
//
//   1. Jev reads the message (server/read.ts). It has READ_BUDGET_MS to answer.
//   2. The answers pick a lane (server/route.ts):
//      routine  momo's code reads the answer from the user's records. No chat model.
//      advice   momo's code searches the catalog, then one chat model call.
//      talk     one chat model call. Its tools stay available only when Jev did not route the turn.
//   3. What was heard becomes records (server/observe.ts).
//
// Calls for one turn: at most one Jev call, and one chat model call (up to 4
// when the model itself uses tools). Nothing runs outside a turn. No database.
//
// When the app runs the model itself (Firebase AI Logic), the same steps are split in two
// requests: startHybridTurn (steps 1 and 2) and finishHybridTurn (step 3), at the end of this file.

export interface TurnHooks {
  /** The reply text so far, while it is written. */
  onText?: (partial: string) => void
  /** The complete reply text. The app can speak it while the records are still on the way. */
  onReply?: (reply: string) => void
}

const sleep = (ms: number) => new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms))

const LATE: Meta = { tool: 'jev.read', status: 'sample', ms: READ_BUDGET_MS, note: 'no answer inside the budget' }

type Reading = Awaited<ReturnType<typeof readTurn>>

/** Steps 1 and 2 of a turn: everything before the chat model. */
interface Started {
  plan: Plan
  /** Jev's answer: the one inside the budget, or a later one once it arrived. */
  reading: () => Reading | undefined
  /** advice lane: the trace and evidence of the search momo's code ran. */
  pre: ToolContext
  /** advice lane: what that search found, as JSON text. */
  found?: string
  /** routine lane: the finished turn. No chat model is needed. */
  done?: ChatResult
}

async function startTurn(req: ChatRequest, t0: number): Promise<Started> {
  const pack = req.context
  const reading = readTurn(req)
  let settled: Reading | undefined
  void reading.then((r) => (settled = r))
  // Jev routes the turn only when it answers inside the budget. A later answer still labels the records.
  const early = await Promise.race([reading, sleep(READ_BUDGET_MS)])
  const plan: Plan = planTurn(early?.read)
  const pre: ToolContext = { pack, trace: [], evidence: [], memo: new Map() }
  const started: Started = { plan, reading: () => settled ?? early, pre }

  if (plan.record) {
    const a = answerRecord(plan.record, pack)
    if (a) {
      started.done = {
        reply: a.reply,
        mood: a.mood,
        extract: { products: [], feelings: [], facts: [], events: [], observations: [], ask: 'none' },
        evidence: chatEvidence(a.basis, pack),
        meta: { chat: { tool: 'routine', status: 'live', ms: Math.round(performance.now() - t0), note: plan.record.kind }, read: early?.meta ?? LATE, lane: 'routine' },
      }
      return started
    }
  }

  // advice lane: the search runs here, so the model answers in one call.
  if (plan.find) {
    const place = plan.find.place === 'trip' ? (pack.agent?.trip?.city ?? null) : null
    started.found = JSON.stringify(await runTool('find_products', JSON.stringify({ category: plan.find.category, query: null, place }), pre))
  }
  return started
}

/** A routine record that did not come with the turn is answered by the chat model, so the app sees it as talk. */
const laneOf = (plan: Plan): Exclude<Lane, 'routine'> => (plan.lane === 'routine' ? 'talk' : plan.lane)

/** Step 3 of a turn: the model's draft becomes the reply, the records and the evidence. */
function closeTurn(draft: ChatDraft, pack: ChatRequest['context'], t: { read?: Read; readMeta: Meta; lane: Lane; chat: Meta; evidence: Evidence[]; trace: TraceStep[] }): ChatResult {
  const heard = observe(draft, t.read, pack)
  const fromMemory = chatEvidence(draft.basis, pack)
  const fromTools = mergeEvidence([...t.evidence, ...(draft.evidence ?? [])])
  return {
    reply: draft.reply,
    mood: draft.mood,
    ...(draft.attitude !== 'none' ? { attitude: draft.attitude } : {}),
    extract: { ...heard, facts: draft.facts, events: draft.events, ask: askOf(draft, pack.skinCheck) },
    // The memory block first, then what the tools found.
    evidence: [...fromMemory.filter((e) => !fromTools.some((d) => d.kind === e.kind)), ...fromTools],
    meta: { chat: t.chat, read: t.readMeta, lane: t.lane, trace: [...t.trace, ...(draft.trace ?? [])] },
  }
}

export async function runTurn(req: ChatRequest, hooks: TurnHooks = {}): Promise<ChatResult> {
  const s = await startTurn(req, performance.now())
  if (s.done) {
    hooks.onReply?.(s.done.reply)
    return s.done
  }
  // A routine record that did not come with the turn falls through to the chat model, with its tools.
  const tools = s.plan.lane === 'routine' ? 'auto' : s.plan.tools
  const { draft, meta } = await chat(req.context, req.history, req.message, { tools, found: s.found, ...hooks })
  const reading = s.reading()
  return closeTurn(draft, req.context, { read: reading?.read, readMeta: reading?.meta ?? LATE, lane: laneOf(s.plan), chat: meta, evidence: s.pre.evidence, trace: s.pre.trace })
}

// ---------------------------------------------------------------------------
// The same turn when the APP runs the model, through Firebase AI Logic.
// The steps and the costs are in /Users/Shared/momo/shared/hybrid-turn.ts.
// ---------------------------------------------------------------------------

/** What POST /api/chat/plan hands to the app, and POST /api/chat/finish gets back. The server keeps no state between the two. */
type Carry = { lane: Exclude<Lane, 'routine'>; read?: Read; readMeta: Meta; evidence: Evidence[]; trace: TraceStep[]; message?: string }

/** The check of a carry that came back from the app. It keeps the fields it does not name. */
const CarrySchema = z.object({
  lane: z.enum(['advice', 'talk']),
  /** Jev's reading of the message, as it was at the end of the budget. A later answer is lost in this path. */
  read: z.looseObject({ feelings: z.array(z.enum(FEELINGS)) }).optional(),
  readMeta: z.object({ tool: z.string(), status: z.enum(['live', 'cached', 'sample']), ms: z.number(), model: z.string().optional(), note: z.string().optional() }),
  evidence: z.array(z.looseObject({ kind: z.enum(EVIDENCE_KINDS), status: z.enum(['live', 'cached', 'sample']) })),
  trace: z.array(z.looseObject({ tool: z.string(), label: z.string(), status: z.enum(['live', 'cached', 'sample']), ms: z.number() })),
  /** The person's own words, so the finish step can keep them with the records (server/db.ts). */
  message: z.string().max(2000).optional(),
})

const ChatMetaSchema = z.object({ source: z.enum(['on_device', 'in_cloud']), model: z.string().max(80).optional(), ms: z.number().min(0) })

/** Steps 1 and 2 for the app: the finished turn for a records question, or what to ask the model. */
export async function startHybridTurn(req: ChatRequest): Promise<ChatPlanResult> {
  const s = await startTurn(req, performance.now())
  if (s.done) return { done: s.done }
  const lane = laneOf(s.plan)
  const reading = s.reading()
  // The model the app runs has no tools. With no <found> block it must not name a product to buy.
  const system = `${SYSTEM}\n\n${s.found ? FOUND_RULES : NO_SEARCH_RULE}`
  const prompt = singleTurn({ history: req.history, context: renderContext(req.context), found: s.found, message: req.message })
  const carry: Carry = { lane, read: reading?.read, readMeta: reading?.meta ?? LATE, evidence: s.pre.evidence, trace: s.pre.trace, message: req.message }
  return { ask: { system, prompt, schema: REPLY_JSON_SCHEMA, mode: modeForTurn(lane) }, lane, carry }
}

export class BadDraft extends Error {}

/** Step 3 for the app. Throws BadDraft when the draft or the carry does not have the right shape. */
export function finishHybridTurn(req: ChatFinishRequest): ChatResult {
  // A model on the device can leave the pose out. That is a plain reply, not a bad draft.
  const raw = req.draft && typeof req.draft === 'object' ? { attitude: 'none', ...req.draft } : req.draft
  const draft = ReplySchema.safeParse(raw)
  if (!draft.success) throw new BadDraft(`the draft does not follow the reply shape: ${draft.error.issues[0]?.path.join('.')}`)
  const carry = CarrySchema.safeParse(req.carry)
  const chat = ChatMetaSchema.safeParse(req.chat)
  if (!carry.success || !chat.success) throw new BadDraft('the carry or the chat meta does not have the right shape')
  const c = carry.data
  const meta: Meta = { tool: 'firebase', status: 'live', ms: Math.round(chat.data.ms), model: chat.data.model, note: chat.data.source === 'on_device' ? 'on device' : 'in cloud' }
  return closeTurn(draft.data, req.context, { read: c.read as Read | undefined, readMeta: c.readMeta, lane: c.lane, chat: meta, evidence: c.evidence as Evidence[], trace: c.trace as TraceStep[] })
}

/** The model may ask for a skin check only while today's check is still open. */
function askOf(draft: ChatDraft, skinCheck: ChatRequest['context']['skinCheck']): Ask {
  if (draft.ask === 'skin_check' && skinCheck && skinCheck !== 'open') return 'none'
  return draft.ask
}
