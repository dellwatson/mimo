import { authToken } from '@/lib/auth/session'

// momo's voice and ears.
// - Voice: the landing page voice (ElevenLabs, through POST /api/voice/speak in
//   /Users/Shared/momo/.claude/worktrees/mimo-firebase/server/voice.ts), played through Web Audio
//   like the landing page clips. The browser's own voice speaks only when the server has no voice
//   at all. Any other failure is reported (onVoiceProblem), never covered by a different voice.
// - Ears: the browser's own speech recognition first (Chrome, Safari: no API call). Some browsers
//   have the recognition object but no service behind it (Brave, for example: error "network").
//   Then momo records the turn and the server transcribes it (POST /api/voice/listen).

interface Recognition {
  lang: string
  interimResults: boolean
  continuous: boolean
  maxAlternatives: number
  start(): void
  stop(): void
  abort(): void
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}

type RecognitionCtor = new () => Recognition

const Ctor = (): RecognitionCtor | undefined => {
  const w = globalThis as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}

const BASE = ((import.meta.env.VITE_API_BASE as string | undefined) ?? '').replace(/\/$/, '')

const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
export const canListen = () => !!Ctor() || canRecord()
export const canSpeak = () => typeof speechSynthesis !== 'undefined' || typeof AudioContext !== 'undefined'

const MUTE_KEY = 'momo.voice.muted'
export function isMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1'
  } catch {
    return false
  }
}
export function setMuted(on: boolean) {
  try {
    localStorage.setItem(MUTE_KEY, on ? '1' : '0')
  } catch {
    // Not saved; it still applies to this visit.
  }
  if (on) stopSpeaking()
}

async function authHeaders(): Promise<Record<string, string>> {
  const token = await authToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

// --- Voice -------------------------------------------------------------------

let voice: SpeechSynthesisVoice | null | undefined
function pickVoice(): SpeechSynthesisVoice | null {
  if (voice !== undefined) return voice
  const all = speechSynthesis.getVoices()
  if (!all.length) return null // Voices load late in Chrome. Try again next time.
  const en = all.filter((v) => v.lang.startsWith('en'))
  const liked = ['Samantha', 'Ava', 'Google US English', 'Microsoft Aria', 'Karen', 'Moira']
  voice = liked.map((n) => en.find((v) => v.name.includes(n))).find(Boolean) ?? en.find((v) => v.localService) ?? en[0] ?? null
  return voice
}

/** What the mascot's mouth follows: start, each spoken word, and end. */
export type VoiceBeat = { kind: 'start' } | { kind: 'end' } | { kind: 'word'; length: number }
const beats = new Set<(b: VoiceBeat) => void>()
export function onVoiceBeat(fn: (b: VoiceBeat) => void): () => void {
  beats.add(fn)
  return () => beats.delete(fn)
}
const beat = (b: VoiceBeat) => beats.forEach((fn) => fn(b))

/** Counts each speak and each stop, so a line that arrives after a stop stays silent. */
let generation = 0
let stopAudio: (() => void) | undefined
/** False once the server says it has no voice: the browser's voice speaks from then on. */
let serverVoice = true

/** Why the landing voice could not play, for the screen. */
const problems = new Set<(message: string) => void>()
export function onVoiceProblem(fn: (message: string) => void): () => void {
  problems.add(fn)
  return () => problems.delete(fn)
}
const problem = (message: string) => {
  console.warn('[voice]', message)
  problems.forEach((fn) => fn(message))
}

// One audio context for the whole visit, as on the landing page. Browsers keep it silent until a
// tap; every tap or key press resumes it (some browsers suspend it again in the background).
let ctx: AudioContext | undefined
function audioContext(): AudioContext | undefined {
  if (ctx) return ctx
  const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (C) ctx = new C()
  return ctx
}
if (typeof window !== 'undefined') {
  const unlock = () => {
    const c = audioContext()
    if (c && c.state !== 'running') void c.resume()
  }
  window.addEventListener('pointerdown', unlock, { capture: true })
  window.addEventListener('keydown', unlock, { capture: true })
}

const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)).buffer

export function stopSpeaking() {
  generation++
  stopAudio?.()
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel()
  beat({ kind: 'end' })
}

/** Plays one line in the landing voice. 'played', or 'none' when the server has no voice (the browser voice speaks). */
async function speakServer(text: string, gen: number): Promise<'played' | 'none' | 'failed'> {
  if (!serverVoice) return 'none'
  const c = audioContext()
  if (!c) return 'none'
  let line: { audio: string; words: { t: number; n: number }[] }
  try {
    const res = await fetch(`${BASE}/api/voice/speak`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await authHeaders()) }, body: JSON.stringify({ text }) })
    if (res.status === 501) {
      serverVoice = false
      return 'none'
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      problem(`momo's voice did not load (${res.status}${body.error ? `: ${body.error}` : ''}).`)
      return 'failed'
    }
    line = await res.json()
  } catch {
    problem("momo's voice did not load (no connection to the server).")
    return 'failed'
  }
  if (gen !== generation) return 'played'
  if (c.state !== 'running') await c.resume().catch(() => undefined)
  if (c.state !== 'running') {
    problem('Tap the page once so momo can speak.')
    return 'failed'
  }
  let buffer: AudioBuffer
  try {
    buffer = await c.decodeAudioData(fromBase64(line.audio))
  } catch {
    problem("momo's voice could not be played.")
    return 'failed'
  }
  if (gen !== generation) return 'played'
  return new Promise((resolve) => {
    const src = c.createBufferSource()
    src.buffer = buffer
    src.connect(c.destination)
    const t0 = c.currentTime + 0.03
    let raf = 0
    let next = 0
    let over = false
    const finish = () => {
      if (over) return
      over = true
      cancelAnimationFrame(raf)
      if (stopAudio === halt) stopAudio = undefined
      beat({ kind: 'end' })
      resolve('played')
    }
    // The mouth moves on each word, at the time ElevenLabs gave for it.
    const tick = () => {
      const at = c.currentTime - t0
      while (next < line.words.length && line.words[next].t <= at) beat({ kind: 'word', length: line.words[next++].n })
      raf = requestAnimationFrame(tick)
    }
    const halt = () => {
      try {
        src.stop()
      } catch {
        // It had not started yet.
      }
      finish()
    }
    stopAudio = halt
    src.onended = finish
    src.start(t0)
    beat({ kind: 'start' })
    tick()
  })
}

/**
 * One line in the landing voice, for a page that plays it on its own audio timeline (the live camera).
 * null: the server has no voice set up. undefined: this line failed (the reason is reported).
 */
export async function fetchVoiceLine(text: string): Promise<{ audio: string; words: { t: number; n: number }[] } | null | undefined> {
  if (!serverVoice) return null
  try {
    const res = await fetch(`${BASE}/api/voice/speak`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await authHeaders()) }, body: JSON.stringify({ text }) })
    if (res.status === 501) {
      serverVoice = false
      return null
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      problem(`momo's voice did not load (${res.status}${body.error ? `: ${body.error}` : ''}).`)
      return undefined
    }
    return await res.json()
  } catch {
    problem("momo's voice did not load (no connection to the server).")
    return undefined
  }
}

function speakBrowser(text: string): Promise<void> {
  if (typeof speechSynthesis === 'undefined') return Promise.resolve()
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text)
    const v = pickVoice()
    if (v) u.voice = v
    u.lang = v?.lang ?? 'en-US'
    u.pitch = 1.15
    u.rate = 1.03
    let started = false
    let ended = false
    // Some engines never fire onend. Allow about 90 ms per character.
    const guard = setTimeout(() => done(), 1500 + text.length * 90)
    const done = () => {
      ended = true
      clearTimeout(guard)
      beat({ kind: 'end' })
      resolve()
    }
    const start = () => {
      if (started || ended) return
      started = true
      beat({ kind: 'start' })
    }
    u.onstart = start
    // Some engines speak but never fire onstart.
    setTimeout(() => speechSynthesis.speaking && start(), 400)
    u.onboundary = (e) => {
      if (e.name !== 'word') return
      const word = text.slice(e.charIndex).match(/^\S+/)?.[0] ?? ''
      beat({ kind: 'word', length: e.charLength || word.length || 4 })
    }
    u.onend = done
    u.onerror = done
    speechSynthesis.speak(u)
  })
}

/**
 * Says the text out loud in the landing voice. Resolves when momo stops talking, at once when muted.
 * The browser's own voice speaks only when the server has no voice set up.
 */
export async function speak(text: string): Promise<void> {
  if (isMuted() || !text.trim()) return
  stopSpeaking()
  const gen = generation
  const how = await speakServer(text, gen)
  if (how === 'none' && gen === generation) await speakBrowser(text)
}

// --- Ears --------------------------------------------------------------------

export interface Listening {
  /** The final transcript. Empty when the user said nothing. */
  result: Promise<string>
  stop(): void
}

/**
 * Desktop Chromium can keep the microphone open through a pause, so a story is
 * not cut at the first breath; this file then ends the turn itself, after
 * STORY_PAUSE_MS of silence. Safari and the phone browsers repeat or drop words
 * in that mode, so there the browser still ends the turn at the first pause.
 */
const canHold = () => typeof navigator !== 'undefined' && (navigator as { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile === false

/** How long a pause ends a spoken turn while the microphone is held open. */
const STORY_PAUSE_MS = 1400
/** The same, when the words so far already are a complete answer (opts.quick). */
const QUICK_PAUSE_MS = 600
/** Recording: stop when nothing is heard for this long, and never record longer than the limit. */
const NO_SPEECH_MS = 8000
const MAX_RECORD_MS = 60_000

export interface ListenOptions {
  lang?: string
  /** True when the words so far are a complete answer, for example one that picks a chip. The turn then ends sooner. */
  quick?: (text: string) => boolean
}

/** The browser has a recognition object but no service behind it (error "network" in Brave). */
class NoBrowserEars extends Error {}

const BROKEN_KEY = 'mimo.ears.recorder'
const browserEarsBroken = () => {
  try {
    return sessionStorage.getItem(BROKEN_KEY) === '1'
  } catch {
    return false
  }
}
const markBrowserEarsBroken = () => {
  try {
    sessionStorage.setItem(BROKEN_KEY, '1')
  } catch {
    // This visit only.
  }
}

function listenBrowser(C: RecognitionCtor, onPartial?: (text: string) => void, opts: ListenOptions = {}): Listening {
  const rec = new C()
  const hold = canHold()
  rec.lang = opts.lang ?? 'en-US'
  rec.interimResults = true
  rec.continuous = hold
  rec.maxAlternatives = 1
  let finalText = ''
  let partial = ''
  let pause: ReturnType<typeof setTimeout> | undefined
  const result = new Promise<string>((resolve, reject) => {
    rec.onresult = (e) => {
      partial = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]
        if (r.isFinal) finalText += r[0].transcript
        else partial += r[0].transcript
      }
      const text = (finalText + partial).trim()
      onPartial?.(text)
      if (!hold) return
      // Each new word restarts the pause. Before the first word, the browser's own no-speech limit applies.
      clearTimeout(pause)
      pause = setTimeout(() => rec.stop(), opts.quick?.(text) ? QUICK_PAUSE_MS : STORY_PAUSE_MS)
    }
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return
      clearTimeout(pause)
      if (e.error === 'network' || e.error === 'service-not-allowed' || e.error === 'language-not-supported') return reject(new NoBrowserEars(e.error))
      reject(new Error(e.error === 'not-allowed' ? 'Microphone access was blocked.' : `Listening failed: ${e.error}`))
    }
    rec.onend = () => {
      clearTimeout(pause)
      resolve((finalText + partial).trim())
    }
  })
  rec.start()
  return { result, stop: () => rec.stop() }
}

async function transcribe(blob: Blob): Promise<string> {
  const res = await fetch(`${BASE}/api/voice/listen`, { method: 'POST', headers: { 'Content-Type': blob.type || 'audio/webm', ...(await authHeaders()) }, body: blob })
  const body = (await res.json().catch(() => ({}))) as { text?: string; error?: string }
  if (!res.ok) throw new Error(body.error ?? `Listening failed (${res.status}).`)
  return body.text ?? ''
}

/** Records one turn, ends it after a pause, and lets the server write down what was said. */
function listenRecorder(onPartial?: (text: string) => void): Listening {
  let stopNow = () => {}
  let stopAsked = false
  const result = (async () => {
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    } catch (e) {
      throw new Error((e as Error).name === 'NotAllowedError' ? 'Microphone access was blocked.' : 'The microphone could not start.')
    }
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t))
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
    const chunks: Blob[] = []
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    const stopped = new Promise<void>((res) => (rec.onstop = () => res()))
    const stop = () => rec.state !== 'inactive' && rec.stop()
    stopNow = stop

    // A simple voice detector: the loudness of the microphone, against the room's own noise.
    const ctx = new AudioContext()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    ctx.createMediaStreamSource(stream).connect(analyser)
    const buf = new Float32Array(analyser.fftSize)
    const t0 = performance.now()
    let floor = 0.01
    let heard = false
    let lastLoud = t0
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(buf)
      let sum = 0
      for (const v of buf) sum += v * v
      const rms = Math.sqrt(sum / buf.length)
      const now = performance.now()
      if (!heard && now - t0 < 400) floor = Math.max(floor, rms)
      if (rms > Math.max(0.02, floor * 2.5)) {
        heard = true
        lastLoud = now
      }
      if ((heard && now - lastLoud > STORY_PAUSE_MS) || (!heard && now - t0 > NO_SPEECH_MS) || now - t0 > MAX_RECORD_MS) stop()
    }, 100)

    rec.start(250)
    if (stopAsked) stop()
    await stopped
    clearInterval(timer)
    stream.getTracks().forEach((t) => t.stop())
    void ctx.close()
    if (!heard || !chunks.length) return ''
    onPartial?.('…')
    return transcribe(new Blob(chunks, { type: rec.mimeType || type || 'audio/webm' }))
  })()
  return {
    result,
    stop: () => {
      stopAsked = true
      stopNow()
    },
  }
}

/** Listens for one answer, or one story. It ends after a pause. */
export function listen(onPartial?: (text: string) => void, opts: ListenOptions = {}): Listening {
  stopSpeaking()
  const C = Ctor()
  if (C && !browserEarsBroken()) {
    let current = listenBrowser(C, onPartial, opts)
    let stopped = false
    const result = current.result.catch((e: unknown) => {
      // No service behind the browser's recognition: record instead, now and for the rest of this visit.
      if (e instanceof NoBrowserEars && canRecord() && !stopped) {
        markBrowserEarsBroken()
        current = listenRecorder(onPartial)
        return current.result
      }
      throw e
    })
    return {
      result,
      stop: () => {
        stopped = true
        current.stop()
      },
    }
  }
  if (canRecord()) return listenRecorder(onPartial)
  return { result: Promise.reject(new Error('This browser cannot listen.')), stop() {} }
}
