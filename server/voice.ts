import { createHash } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { authMode, sessionOf } from './auth.ts'

// momo's voice and ears on the server, with ElevenLabs. Mounted at /api/voice.
//   POST /speak   { text }        -> { audio: base64 mp3, words: [{ t, n }] }
//                 The same voice, model and settings as the landing page clips
//                 (scripts/landing-voice.ts, style "plain"), so the app sounds like the landing page.
//                 t: when the word starts (seconds), n: its length, for momo's mouth.
//   POST /listen  audio body      -> { text }
//                 Speech-to-text (Scribe), for browsers whose own speech recognition does not work (Brave, for example).
//
// Cost: ElevenLabs characters for each spoken line (each line is cached in memory), and one
// transcription for each spoken turn. No timers. Limits per user per day stop one account from
// spending the credits.

const key = () => process.env.ELEVENLABS_API_KEY?.trim() || undefined
const voiceId = () => process.env.ELEVENLABS_VOICE_ID?.trim() || undefined
const ttsModel = () => process.env.ELEVENLABS_MODEL ?? 'eleven_multilingual_v2'
const sttModel = () => process.env.ELEVENLABS_STT_MODEL ?? 'scribe_v1'

/** "plain" in scripts/landing-voice.ts. */
const SETTINGS = { stability: 0.45, similarity_boost: 0.8, style: 0.35 }
const MAX_TEXT = 600
const MAX_AUDIO = 8_000_000
const DAILY = { chars: 20_000, listens: 150 }
const CACHE_MAX = 120

export const voiceLive = () => !!(key() && voiceId())

export interface SpokenLine {
  audio: string
  words: { t: number; n: number }[]
}

const cache = new Map<string, SpokenLine>()
const used = new Map<string, { day: string; chars: number; listens: number }>()

function usage(who: string) {
  const day = new Date().toISOString().slice(0, 10)
  let u = used.get(who)
  if (!u || u.day !== day) {
    if (used.size > 5000) used.clear()
    u = { day, chars: 0, listens: 0 }
    used.set(who, u)
  }
  return u
}

/** The caller, when sign-in is on. Voice costs credits, so only signed-in users may use it. */
async function caller(c: Context): Promise<string | undefined> {
  if (authMode() === 'off') return 'anyone'
  return (await sessionOf(c))?.id
}

/** When each word starts, from the start time of each character (the same method as scripts/landing-voice.ts). */
function wordTimes(text: string, a: { characters: string[]; character_start_times_seconds: number[] } | null): SpokenLine['words'] {
  const words = text.split(/\s+/).filter(Boolean)
  if (!a) return words.map((w, i) => ({ t: 0.06 + i * 0.3, n: w.length }))
  const out: SpokenLine['words'] = []
  let i = 0
  for (const w of words) {
    while (i < a.characters.length && /\s/.test(a.characters[i])) i++
    out.push({ t: Math.round((a.character_start_times_seconds[i] ?? out.at(-1)?.t ?? 0) * 1000) / 1000, n: w.length })
    i += w.length
  }
  return out
}

/** One line in momo's voice. One ElevenLabs call, or none when the line is cached. */
export async function speakLine(text: string): Promise<SpokenLine> {
  const id = createHash('sha256').update(`${voiceId()}|${ttsModel()}|${text}`).digest('hex')
  const hit = cache.get(id)
  if (hit) return hit
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId()}/with-timestamps?output_format=mp3_44100_64`, {
    method: 'POST',
    headers: { 'xi-api-key': key()!, 'content-type': 'application/json' },
    body: JSON.stringify({ text, model_id: ttsModel(), voice_settings: SETTINGS }),
    signal: AbortSignal.timeout(20_000),
  })
  if (!res.ok) throw new Error(`ElevenLabs speak ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const body = (await res.json()) as { audio_base64: string; alignment: { characters: string[]; character_start_times_seconds: number[] } | null }
  const line = { audio: body.audio_base64, words: wordTimes(text, body.alignment) }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!)
  cache.set(id, line)
  return line
}

/** What was said in a recording. One ElevenLabs call. */
export async function transcribe(audio: ArrayBuffer, type: string): Promise<string> {
  const form = new FormData()
  form.append('model_id', sttModel())
  const ext = type.includes('mp4') ? 'm4a' : type.includes('mpeg') ? 'mp3' : type.includes('ogg') ? 'ogg' : type.includes('wav') ? 'wav' : 'webm'
  form.append('file', new Blob([audio], { type }), `turn.${ext}`)
  const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': key()! }, body: form, signal: AbortSignal.timeout(30_000) })
  if (res.status === 401 && (await res.clone().text()).includes('speech_to_text')) throw new VoiceSetupError('The ElevenLabs key has no Speech to Text permission. Turn it on for this key in the ElevenLabs dashboard (API keys).')
  if (!res.ok) throw new Error(`ElevenLabs listen ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return String(((await res.json()) as { text?: string }).text ?? '').trim()
}

export class VoiceSetupError extends Error {}

export const voiceRoutes = new Hono()

voiceRoutes.post('/speak', async (c) => {
  if (!voiceLive()) return c.json({ error: 'no ElevenLabs key or voice id on the server' }, 501)
  const who = await caller(c)
  if (!who) return c.json({ error: 'sign in first' }, 401)
  const { text } = (await c.req.json().catch(() => ({}))) as { text?: string }
  const line = String(text ?? '').trim().slice(0, MAX_TEXT)
  if (!line) return c.json({ error: 'text is required' }, 400)
  const u = usage(who)
  if (u.chars + line.length > DAILY.chars) return c.json({ error: 'the voice is resting until tomorrow' }, 429)
  u.chars += line.length
  try {
    return c.json<SpokenLine>(await speakLine(line))
  } catch (err) {
    u.chars -= line.length
    console.warn('[voice.speak]', (err as Error).message)
    return c.json({ error: 'the voice did not answer' }, 502)
  }
})

voiceRoutes.post('/listen', async (c) => {
  if (!key()) return c.json({ error: 'no ElevenLabs key on the server' }, 501)
  const who = await caller(c)
  if (!who) return c.json({ error: 'sign in first' }, 401)
  const audio = await c.req.arrayBuffer()
  if (!audio.byteLength) return c.json({ error: 'no audio' }, 400)
  if (audio.byteLength > MAX_AUDIO) return c.json({ error: 'the recording is too long' }, 413)
  const u = usage(who)
  if (u.listens >= DAILY.listens) return c.json({ error: 'listening is resting until tomorrow' }, 429)
  u.listens += 1
  try {
    return c.json({ text: await transcribe(audio, c.req.header('content-type') ?? 'audio/webm') })
  } catch (err) {
    u.listens -= 1
    if (err instanceof VoiceSetupError) return c.json({ error: err.message }, 503)
    console.warn('[voice.listen]', (err as Error).message)
    return c.json({ error: 'momo could not hear that. Try again.' }, 502)
  }
})
