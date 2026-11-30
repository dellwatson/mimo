import type { ChatTurn, ContextPack, Meta } from '../../shared/types.ts'
import { claude } from './claude.ts'
import { renderContext, type ChatDraft, type ChatInput, type ChatProvider } from './contract.ts'
import { geminiChat } from './gemini.ts'
import { local } from './local.ts'
import { openaiChat } from './openai.ts'

// Picks the chat providers for a turn. CHAT_PROVIDER names the first one to try; then every other
// provider that has a key, in this order; then local (sample replies). When a provider fails, the
// turn goes to the next one at once. Each provider is tried once per turn: no retries, no waits.
// To add a provider, implement ChatProvider in this folder and list it here.

const PROVIDERS: ChatProvider[] = [openaiChat, geminiChat, claude]

/** The providers to try for one turn, in order. Empty: only local is left. */
export function chatProviders(): ChatProvider[] {
  const ready = PROVIDERS.filter((p) => p.available())
  const named = ready.find((p) => p.name === process.env.CHAT_PROVIDER)
  return named ? [named, ...ready.filter((p) => p !== named)] : ready
}

/** The provider that answers first, for the health check. */
export function chatProvider(): ChatProvider {
  return chatProviders()[0] ?? local
}

/** How this turn runs: with or without tools, with what momo's code found, and where the reply text goes while it is written. */
export type ChatOptions = Pick<ChatInput, 'tools' | 'found' | 'onText' | 'onReply'>

export async function chat(pack: ContextPack, history: ChatTurn[], message: string, options: ChatOptions): Promise<{ draft: ChatDraft; meta: Meta }> {
  const input: ChatInput = { context: renderContext(pack), history, message, pack, ...options }
  const t0 = performance.now()
  const ms = () => Math.round(performance.now() - t0)
  const failed: string[] = []
  for (const p of chatProviders()) {
    try {
      const draft = await p.reply(input)
      const tools = draft.trace?.length ? `${draft.trace.length} tool call${draft.trace.length > 1 ? 's' : ''}` : ''
      const note = [failed.length ? `${failed.join(', ')} failed` : '', tools].filter(Boolean).join(' · ') || undefined
      return { draft, meta: { tool: p.name, status: 'live', ms: ms(), model: draft.model ?? p.model, note } }
    } catch (err) {
      console.warn(`[chat] ${p.name} failed, trying the next provider:`, (err as Error).message)
      failed.push(p.name)
    }
  }
  return { draft: await local.reply(input), meta: { tool: 'local', status: 'sample', ms: ms(), note: failed.length ? `${failed.join(', ')} failed` : undefined } }
}
