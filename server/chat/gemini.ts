import { REPLY_JSON_SCHEMA, ReplySchema, SYSTEM, userTurn, type ChatProvider } from './contract.ts'

// Chat provider: Gemini (Gemini Developer API), with the same GEMINI_API_KEY as the live camera.
// The server uses it when the app cannot run the model itself (no Firebase AI Logic in the browser),
// or when OpenAI fails. One call per turn, with no tools: like the model in the app.
// GEMINI_CHAT_MODEL picks the model; the default is the same cloud model as the app.

const API = 'https://generativelanguage.googleapis.com/v1beta/models'
const key = () => process.env.GEMINI_API_KEY?.trim() || undefined
const model = () => process.env.GEMINI_CHAT_MODEL?.trim() || 'gemini-3.5-flash-lite'
/** A spoken reply must not keep the person waiting. */
const TIMEOUT_MS = 30_000

interface GeminiAnswer {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[]
  modelVersion?: string
  promptFeedback?: { blockReason?: string }
}

export const geminiChat: ChatProvider = {
  name: 'gemini',
  get model() {
    return model()
  },
  available: () => !!key(),
  async reply({ history, onReply, ...turn }) {
    const contents: { role: 'user' | 'model'; parts: { text: string }[] }[] = []
    for (const t of history) {
      if (!contents.length && t.role === 'momo') continue // the first turn must be the user's
      contents.push({ role: t.role === 'momo' ? 'model' : 'user', parts: [{ text: t.text }] })
    }
    contents.push({ role: 'user', parts: [{ text: userTurn(turn) }] })

    const res = await fetch(`${API}/${model()}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key()! },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents,
        generationConfig: { responseMimeType: 'application/json', responseJsonSchema: REPLY_JSON_SCHEMA },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`)
    const body = (await res.json()) as GeminiAnswer
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('')
    if (!text) throw new Error(`Gemini returned no reply (${body.promptFeedback?.blockReason ?? body.candidates?.[0]?.finishReason ?? 'empty'})`)
    const draft = ReplySchema.parse(JSON.parse(text))
    onReply?.(draft.reply)
    return { ...draft, model: body.modelVersion ?? model() }
  },
}
