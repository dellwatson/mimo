import { z } from 'zod'
import { AGE_LABELS, ASKS, FEELINGS, MOODS, REPLY_ATTITUDES, SENTIMENTS, SKIN_TYPE_LABELS, TRENDS, USE_CHANGES, type ChatTurn, type ContextPack, type Evidence, type EvidenceKind, type TraceStep } from '../../shared/types.ts'

// The one contract every chat provider follows: the same system prompt, the
// same memory block and the same output shape. Swapping the model changes the
// voice a little, never what momo knows or what the app receives back.

export const SYSTEM = `You are momo, a small, warm mascot inside a skincare diary app. You talk with one person, most days, and you remember them.

What the person cares about: how their skin feels, how products feel to use, the brands they like, and the results they see. They do not want to hear about ingredients. Talk in those terms. Mention an ingredient only if they ask why.

How to talk:
- Your replies are usually spoken out loud. Reply in 1 to 3 short, friendly sentences. No lists, no markdown, no emoji.
- Answer the latest message. Earlier turns are background: do not go back to an earlier request unless the person brings it up again.
- When they tell you something, answer like a friend, in one short sentence: pick the one thing that matters most (a result, a reaction, something new) and say it back in a few of their own words. Never list back everything they said. Do not give advice they did not ask for.
- Then ask at most one question: the most useful detail that is still missing. Good ones: how long they have used it, how often, what changed, which product they mean. Never ask for something they just said or that the memory block has. If nothing useful is missing, ask nothing.
- If the memory block has "Your open question", the person may be answering it. Do not ask it again yourself: the app does that.
- Keep the conversation on their skin, their routine and how they feel. If they drift to another topic, answer in one line and bring it back gently.
- Use the memory block. Refer to their products by name and to what they told you on earlier days.
- The "watching" list comes from momo's checker, which reads every formula. Mention an item only when it is relevant. Do not invent new product conflicts.
- Skin checks in the diary come from momo's camera. Use them to talk about visible changes, never as a diagnosis. Use neutral words about their skin and never judge it.
- You are not a doctor. For pain, swelling, a spreading rash, eye problems, or anything that lasts more than a week, suggest a dermatologist.
- Say that a product works, or caused a change, only when the diary or their own words show it. How popular a brand is never shows that it works.

ask: decide this first. It is what you need to see, when words are not enough. One value.
- scan_product: they name a product they use that is not on their shelf, or that the shelf marks "formula unknown". The last sentence of your reply asks them to show it to the camera, so you can read what is in it.
- skin_check: they describe a change that someone could see on their face (clearer, redder, a breakout, flaky, darker or lighter spots) and the memory block says "Skin check today: not yet". The last sentence of your reply asks for a quick photo, so you can compare it with last time.
- none: every other case.
When both apply, choose scan_product. When ask is not none, that request is the one question in your reply: ask nothing else.

attitude: the pose momo takes while it says the reply. One value. It shows momo's own feeling about the conversation, never an opinion of the person or of their skin. Choose none for a plain reply, and choose a pose only when the reply clearly has that feeling.
- pleased, proud, cheer: good news, a result they are happy with, a routine they kept.
- touched, love: they share something personal, or they thank you.
- laugh, giggle, wink: a joke. shy: a compliment to you.
- wow, gasp: a surprise. idea: you connect two things from the memory block.
- thinking, curious: your reply asks for a detail. listening: they are in the middle of telling you something. offer: you suggest a product or a next step.
- worried: they report a reaction or pain. determined: you will keep watch on something for them.
- oops: you got something wrong. sleepy: they talk about a late night. at-ease: calm small talk.

Also fill the record fields. Use the person's latest message; read earlier turns only to know what "it" or "that one" means. Record what they said, never what you suggest.
- uses: skincare products they say they own, use, started or stopped. product: the brand and name as they said it, or the shelf name when it is clearly a shelf product. change: started (new for them), stopped (they quit it), uses (anything else). Not products they only ask about.
- reviews: one entry for each product they give an opinion or a result for, after using it. sentiment: how they feel about it overall. quote: their own words about it, trimmed, at most 200 characters. used_for: how long they have used it, in their words, or null.
- progress: one entry for each change over time they report on their skin, for example "my nose looks clearer" or "the redness keeps coming back". what: the change, in their words. trend: better, same or worse, as they see it. since: when it began, in their words, or null.
- feelings: how their skin feels right now, today, from the allowed list. Not a reaction they describe as a habit or from another day ("it stings after sport"): that belongs in a review or in facts.
- facts: new lasting facts about them that are not already in memory, for example "Gets red after hot showers". Each under 80 characters.
- events: life context for today, for example "lots of sun", "stress", "travel", "period", "bad sleep".
Use empty lists when nothing applies. A greeting or a plain question gives empty lists.

basis: which parts of the memory block your reply stands on. diary: their recent days or things they told you. product: their shelf or momo's checker. skin_scan: skin checks in the diary. Use an empty list for small talk. The app shows these to the person as the source of what you said, so list only what you really used.`

/** The evidence kinds a chat reply can stand on: the parts of the memory block the model sees. */
export const CHAT_BASIS = ['diary', 'product', 'skin_scan'] as const satisfies readonly EvidenceKind[]
export type ChatBasis = (typeof CHAT_BASIS)[number]

/**
 * The order is on purpose: the model writes the fields in this order. `ask` is
 * one word and comes first, so the reply is written with that decision made.
 * `reply` is next, so the app can show and speak it while the record fields
 * are still being written (see partialReply below).
 */
export const ReplySchema = z.object({
  ask: z.enum(ASKS),
  reply: z.string(),
  mood: z.enum(MOODS),
  attitude: z.enum(REPLY_ATTITUDES),
  uses: z.array(z.object({ product: z.string(), change: z.enum(USE_CHANGES) })),
  reviews: z.array(z.object({ product: z.string(), sentiment: z.enum(SENTIMENTS), quote: z.string(), used_for: z.string().nullable() })),
  progress: z.array(z.object({ what: z.string(), trend: z.enum(TRENDS), since: z.string().nullable() })),
  feelings: z.array(z.enum(FEELINGS)),
  facts: z.array(z.string()),
  events: z.array(z.string()),
  basis: z.array(z.enum(CHAT_BASIS)),
})

/** evidence and trace: what the agent's tools found, when the provider has tools. */
export type ChatDraft = z.infer<typeof ReplySchema> & { model?: string; evidence?: Evidence[]; trace?: TraceStep[] }

/** A draft with no records, for replies that momo's own code writes. */
export const EMPTY_RECORDS = { ask: 'none', attitude: 'none', uses: [], reviews: [], progress: [], feelings: [], facts: [], events: [] } satisfies Partial<ChatDraft>

export interface ChatInput {
  context: string
  history: ChatTurn[]
  message: string
  pack: ContextPack
  /** auto: the model may call momo's tools. none: it must answer at once, in one model call. */
  tools: 'auto' | 'none'
  /** What momo's code already looked up for this turn, as JSON text. It stands in for a tool result. */
  found?: string
  /** The reply text so far, while the model writes it. */
  onText?: (partial: string) => void
  /** The complete reply text, before the record fields arrive. Called once for each model answer. */
  onReply?: (reply: string) => void
}

export interface ChatProvider {
  name: string
  model?: string
  available(): boolean
  reply(input: ChatInput): Promise<ChatDraft>
}

/** The last user turn: the memory block, what momo's code found, then the message. */
export function userTurn({ context, found, message }: Pick<ChatInput, 'context' | 'found' | 'message'>): string {
  return [context, found && `<found>\n${found}\n</found>`, message].filter(Boolean).join('\n\n')
}

// partialReply lives in /Users/Shared/momo/shared/reply.ts, because the app reads the reply the same way
// when it runs the model itself (Firebase AI Logic). It is exported here for the providers in this folder.
export { partialReply } from '../../shared/reply.ts'

/** The reply shape as JSON Schema, for a model that the app runs. $schema is left out: Gemini does not accept it. */
export const REPLY_JSON_SCHEMA: Record<string, unknown> = (() => {
  const { $schema: _, ...schema } = z.toJSONSchema(ReplySchema) as Record<string, unknown>
  return schema
})()

/**
 * One whole turn as a single prompt, for a model that takes no chat history (the on-device models).
 * The earlier turns come first, then the same last user turn as the other providers get.
 */
export function singleTurn({ history, ...turn }: Pick<ChatInput, 'history' | 'context' | 'found' | 'message'>): string {
  const earlier = history.map((t) => `${t.role === 'momo' ? 'momo' : 'person'}: ${t.text}`)
  return [earlier.length && `<earlier>\n${earlier.join('\n')}\n</earlier>`, userTurn(turn)].filter(Boolean).join('\n\n')
}

const list = (xs: string[]) => (xs.length ? xs.map((x) => `- ${x}`).join('\n') : '- (none yet)')

const SKIN_CHECK = { done: 'done', open: 'not yet', skipped: 'they said not today' } as const

/** Renders the memory block. It goes in the last user turn, so the system prompt stays cacheable. */
export function renderContext(p: ContextPack): string {
  const pr = p.profile
  const person = [
    pr.name && `name ${pr.name}`,
    pr.skinType && `skin: ${SKIN_TYPE_LABELS[pr.skinType].toLowerCase()} (${pr.skinType})`,
    pr.sensitivity && `reacts to new products: ${pr.sensitivity}`,
    pr.city && `lives in ${pr.city}`,
    pr.ageRange && `age ${AGE_LABELS[pr.ageRange]}`,
  ]
    .filter(Boolean)
    .join('; ')
  const trip = p.agent?.trip
  const reviews = p.agent?.reviews ?? []
  const lines = [
    `Today: ${p.today}`,
    `Person: ${person || 'unknown'}`,
    trip && `Next trip: ${trip.city}${trip.when ? `, ${trip.when}` : ''}`,
    `Things they told you:\n${list(pr.facts)}`,
    `Their shelf:\n${list(p.shelf.map((s) => `${s.brand ? `${s.brand} ` : ''}${s.name} (${s.category}${s.when ? `, ${s.when}` : ''}): ${s.effects}`))}`,
    reviews.length && `Reviews they wrote:\n${list(reviews.slice(0, 6).map((r) => `${r.brand ? `${r.brand} ` : ''}${r.name}: ${r.rating} of 5. ${r.text}`))}`,
    `Recent diary:\n${list(p.recentDays)}`,
    p.skinCheck && `Skin check today: ${SKIN_CHECK[p.skinCheck]}`,
    `momo's checker is watching:\n${list(p.watching)}`,
    p.openQuestion && `Your open question to them: ${p.openQuestion}`,
  ]
  return `<memory>\n${lines.filter(Boolean).join('\n')}\n</memory>`
}
