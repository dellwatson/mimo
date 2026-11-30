import { CATEGORIES, type Category } from '@shared/types.ts'
import { asksToLook, nextNote, readySpeech, type Clarity, type Note } from '@shared/live-turns.ts'
import { matchProduct } from '@shared/match.ts'
import { liveSocketUrl, liveTicket } from '@/lib/api'
import { createStore, useStore } from '@/lib/store'
import { fetchVoiceLine } from '@/lib/speech'
import { setPuppetMouth } from '@/state/mascot'
import { addLiveTurn, momoStore } from '@/state/momo'
import { openAudio, type LiveAudio } from './audio'
import { DEMO_VIDEO, liveDemoOn } from './demo'
import { EMPTY_VIEW, loadDetector, sharpness, Tracker, type Box, type View } from './detect'
import { presentResult } from './result'

// The live camera: momo sees and hears the person and talks back, in a small window.
//
//   Device:  the camera preview, the green box (/Users/Shared/momo/.claude/worktrees/mimo-firebase/src/lib/live/detect.ts),
//            the mic and the speakers (/Users/Shared/momo/.claude/worktrees/mimo-firebase/src/lib/live/audio.ts).
//   Server:  the relay (/Users/Shared/momo/.claude/worktrees/mimo-firebase/server/live.ts) opens the session through Firebase AI Logic,
//            checks sign-in and the time limits, and keeps one Gemini Live session. It sets the
//            model, the prompt and the show_products tool. This file sends the mic audio, camera
//            frames, short notes and close-ups, and plays and shows what comes back.
//
// momo's voice: Live models answer only in audio, in Gemini's own voice. momo must sound like the
// landing page, so the app does not play Gemini's audio. It takes Gemini's transcript of each reply
// and speaks it sentence by sentence in momo's ElevenLabs voice (POST /api/voice/speak), on the
// same audio timeline, so echo gating, the mouth and interruptions work as before. If the server
// has no voice set up, Gemini's own audio plays instead. Each finished exchange goes into the chat
// and through the record step (addLiveTurn in /Users/Shared/momo/.claude/worktrees/mimo-firebase/src/state/momo.ts).
//
// Who talks when: Gemini waits until the person stops talking, and stops momo when the person
// talks over it. The app asks momo to speak first only under the rules in
// /Users/Shared/momo/.claude/worktrees/mimo-firebase/shared/live-turns.ts.
//
// Cost: the session streams while the window is open. Frames go once a second only while a
// product is in view or the person asked momo to look, else once every 4 s. The session stops
// when the window closes, when the page is hidden, and after IDLE_MS with no voice and no
// product in view. The server has its own limits. No database queries.

const FRAME_MS = 1000
/** With no product in view and no request to look, one frame this often keeps momo's view current. */
const QUIET_FRAME_MS = 4000
const FRAME_SIDE = 768
/** Close-ups (clear product, photo button): large enough to read a label. */
const CLOSE_SIDE = 1600
/** Two small models run each time (objects and hands), about 40 ms together on a laptop GPU. */
const DETECT_MS = 110
const IDLE_MS = 2 * 60_000

/** result: momo knows the product; the camera is off and the window shows what momo knows. */
export type LiveStatus = 'off' | 'starting' | 'live' | 'reconnecting' | 'result' | 'ended' | 'error'
/** How much of the product momo could make out, from the shape alone to the ingredient list. */
export type Stage = 'none' | 'shape' | 'brand' | 'name' | 'label'
const STAGES: Stage[] = ['none', 'shape', 'brand', 'name', 'label']

export interface Candidate {
  brand: string
  name: string
  category?: Category
  /** 0..1, momo's own guess. */
  confidence: number
  /** Set when the product is in momo's catalog. */
  productId?: string
}

/** What momo found, shown after the camera turns off. Filled in steps: the product first, then the rest. */
export interface LiveResult {
  product: Candidate
  /** What momo may have mistaken it for. */
  alternatives: Candidate[]
  /** The sharpest look at the product, from the camera. */
  photo?: string
  /** Ingredients momo read on the label. Never predicted ones. */
  ingredientsRead: string[]
  stage: Stage
  /** The shelf item. */
  itemId?: string
  /** True when momo added it to the shelf just now; false when it was there already. */
  wasNew?: boolean
  /** "since last week", when it was on the shelf already. */
  since?: string
  /** What momo said about it. */
  line?: string
  reviews?: { id: string; user: string; skinType: string; rating: number; weeks: number; text: string; at: string }[]
  reviewsState?: 'loading' | 'done' | 'none'
  /** What the person asked while showing it ("why does my face get oily with this?"). */
  question?: string
  /** momo answers the question after its line: thinking, then the answer from the chat model. */
  followUp?: 'thinking' | 'answered'
  answer?: string
}

export interface LiveState {
  status: LiveStatus
  /** The demo clip plays instead of the camera (?demo=live). */
  demo: boolean
  result?: LiveResult
  error?: string
  facing: 'user' | 'environment'
  view: View
  detector: 'loading' | 'on' | 'off'
  /** What momo says now, or said last. */
  momoSays: string
  /** What the person says now. */
  heard: string
  userTalking: boolean
  momoTalking: boolean
  candidates: Candidate[]
  stage: Stage
  /** Only ingredients momo read on the label, never predicted ones. */
  ingredients: string[]
  /** The last close-up, as a small data URL, while it is sent. */
  shot?: string
  /** Seconds left in this session, from the server's limits. */
  secondsLeft?: number
  /** How the server reaches Gemini Live: through Firebase AI Logic, or with a Gemini key (fallback). */
  via?: 'firebase' | 'gemini'
  /** The demo clip is over and momo reads the label: the sharpest moment, held on screen with its box. */
  still?: { url: string; box?: Box }
}

const OFF: LiveState = {
  status: 'off',
  demo: false,
  result: undefined,
  still: undefined,
  facing: 'environment',
  view: EMPTY_VIEW,
  detector: 'loading',
  momoSays: '',
  heard: '',
  userTalking: false,
  momoTalking: false,
  candidates: [],
  stage: 'none',
  ingredients: [],
}

export const liveStore = createStore<LiveState>(null, OFF)
export const useLive = <T,>(sel: (s: LiveState) => T) => useStore(liveStore, sel)
const ui = liveStore.set

/** What momo knows about the person, for the server's prompt. The server cleans and limits it. */
function context() {
  const s = momoStore.get()
  const shelf = s.shelf.map((i) => `${i.brand} ${i.name}`.trim()).slice(0, 20)
  const skin = [s.profile.skinType && `${s.profile.skinType} skin`, s.profile.sensitivity && `${s.profile.sensitivity} sensitivity`].filter(Boolean).join(', ')
  return { skin, shelf }
}

// What comes from the relay: Gemini's own messages, and the relay's own events.
interface InlinePart {
  inlineData?: { mimeType?: string; data?: string }
}
interface ServerContent {
  modelTurn?: { parts?: InlinePart[] }
  turnComplete?: boolean
  interrupted?: boolean
  inputTranscription?: { text?: string }
  outputTranscription?: { text?: string }
}
interface FunctionCall {
  id?: string
  name: string
  args?: unknown
}
type RelayEvent = { type: 'ready'; seconds: number; model: string; via?: 'firebase' | 'gemini' } | { type: 'reconnecting' } | { type: 'ended'; reason: string }
type FromRelay = { relay?: RelayEvent; serverContent?: ServerContent; toolCall?: { functionCalls?: FunctionCall[] } }

// --- One session -----------------------------------------------------------------

let run: Run | undefined

class Run {
  stopped = false
  ws?: WebSocket
  ready = false
  audio?: LiveAudio
  camera?: MediaStream
  video?: HTMLVideoElement
  tracker = new Tracker()
  timers: ReturnType<typeof setInterval>[] = []
  endsAt = 0
  frameAt = -Infinity
  // Turn-taking inputs, in performance.now() milliseconds.
  userHeardAt = -Infinity
  momoAt = -Infinity
  claritySince = 0
  clarity: Clarity = 'none'
  objectAt = -Infinity
  askedAt = -Infinity
  noteAt = -Infinity
  unclearNotes = 0
  seen = false
  activeAt = performance.now()
  /** True between the person's turn and momo's answer, so captions start fresh. */
  newMomoTurn = true
  newUserTurn = true
  /** This exchange, for the chat: what the person said, and momo's reply so far. */
  userText = ''
  momoText = ''
  /** How much of momoText has gone to the voice. */
  spokenUpTo = 0
  /** momo's ElevenLabs voice. False when the server has none: Gemini's audio plays then. */
  momoVoice = true
  /** Clips play in order; an interruption drops the ones still on the way. */
  voiceChain: Promise<void> = Promise.resolve()
  voiceGen = 0
  /** Loud mic chunks in a row while momo talks: the person talking over momo. */
  loudRun = 0
  loudAt = -Infinity
  /** The demo clip plays instead of the camera. */
  demo = liveDemoOn()
  clipEnded = false
  /** The sharpest look at the product so far, cropped to the box. Sent as the close-up when the live view is not clear. */
  best?: { canvas: HTMLCanvasElement; sharp: number; frame?: string; box?: Box }
  bestAt = -Infinity
  /** When momo named the product with enough confidence. The window then shows the result. */
  foundAt?: number
  /** momo is sure of the product: its live reply is not spoken, the result line says it instead. */
  quietReply = false
  /** What the person said since the window opened (the last 400 characters). */
  lastHeard = ''
  heardBefore = ''
  newTurnHeard = false

  async start(video: HTMLVideoElement) {
    this.video = video
    // The ticket first: when the server says no (not set up, limits), nothing else opens.
    const { ticket } = await liveTicket(context())
    if (this.stopped) return
    ui({ demo: this.demo })
    if (this.demo) {
      // The clip waits on its first frame until momo is connected, then plays (startClip).
      video.srcObject = null
      video.src = DEMO_VIDEO
      video.loop = false
      video.onended = () => this.onClipEnd()
    } else {
      const facing = liveStore.get().facing
      const [camera, audio] = await Promise.all([openCamera(facing), openAudio((b64) => this.sendAudio(b64), () => this.onVoice())])
      this.camera = camera
      this.audio = audio
      if (this.stopped) return this.release()
      video.srcObject = camera
      await video.play().catch(() => undefined)
      setPuppetMouth(() => audio.momoLevel())
    }

    void loadDetector().then(
      (det) => {
        if (this.stopped) return
        ui({ detector: 'on' })
        this.timers.push(setInterval(() => this.detect(det), DETECT_MS))
      },
      (err) => {
        console.warn('[live] detector', err)
        ui({ detector: 'off' })
      },
    )

    const ws = new WebSocket(liveSocketUrl(ticket))
    this.ws = ws
    ws.onmessage = (e) => this.onMessage(e.data)
    ws.onclose = () => this.end(this.ready ? 'The live session ended. Tap Start again to talk.' : 'The live camera could not connect.')
    this.timers.push(setInterval(() => this.tick(), FRAME_MS))
  }

  send(message: object) {
    const ws = this.ws
    if (!ws || ws.readyState !== WebSocket.OPEN || !this.ready) return false
    ws.send(JSON.stringify(message))
    return true
  }

  sendAudio(data: string) {
    this.send({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data } } })
  }

  sendTurn(text: string, jpeg?: string) {
    this.send({ clientContent: { turns: [{ role: 'user', parts: [{ text }, ...(jpeg ? [{ inlineData: { mimeType: 'image/jpeg', data: jpeg } }] : [])] }], turnComplete: true } })
  }

  onVoice() {
    const now = performance.now()
    this.userHeardAt = now
    this.activeAt = now
    // Gemini stops its own reply when the person talks over it, but momo's voice plays after Gemini is done.
    // Three loud chunks in a row (about 300 ms) while momo talks: the person wants to talk, so momo stops.
    this.loudRun = now - this.loudAt < 250 ? this.loudRun + 1 : 1
    this.loudAt = now
    if (this.momoVoice && this.loudRun >= 3 && this.audio && this.audio.momoUntil() > now + 150) this.hush()
  }

  /** Stops momo's voice now, and drops the clips still on the way. */
  hush() {
    this.audio?.interrupt()
    this.voiceGen++
    this.spokenUpTo = this.momoText.length
  }

  /** Sends the finished sentences of momo's reply to the voice. `all`: the reply is complete. */
  speakReady(all: boolean) {
    if (this.quietReply) {
      this.spokenUpTo = this.momoText.length
      return
    }
    const { chunk, upTo } = readySpeech(this.momoText, this.spokenUpTo, all)
    this.spokenUpTo = upTo
    if (!chunk) return
    const gen = this.voiceGen
    const line = fetchVoiceLine(chunk)
    this.voiceChain = this.voiceChain
      .then(async () => {
        const l = await line
        if (gen !== this.voiceGen || this.stopped) return
        if (l === null) {
          // No voice on the server: from now on Gemini's own audio plays.
          this.momoVoice = false
          return
        }
        if (l) await this.audio?.playClip(l.audio)
      })
      .catch((err) => console.warn('[live] voice', err))
  }

  /** The exchange is over: both sides go into the chat. */
  finishTurn(cut = false) {
    const user = this.userText.trim()
    const momo = this.momoText.trim()
    this.userText = ''
    this.momoText = ''
    this.spokenUpTo = 0
    if (user || momo) addLiveTurn(user, momo && cut ? `${momo}…` : momo)
  }

  onMessage(data: unknown) {
    if (typeof data !== 'string' || this.stopped) return
    let m: FromRelay
    try {
      m = JSON.parse(data)
    } catch {
      return
    }
    if (m.relay) {
      const e = m.relay
      if (e.type === 'ready') {
        this.ready = true
        this.endsAt = performance.now() + e.seconds * 1000
        ui({ status: 'live', error: undefined, secondsLeft: e.seconds, via: e.via })
        if (this.demo && !this.audio) void this.startClip()
      } else if (e.type === 'reconnecting') {
        this.ready = false
        ui({ status: 'reconnecting' })
      } else if (e.type === 'ended') this.end(e.reason)
      return
    }
    if (m.serverContent) this.onContent(m.serverContent)
    if (m.toolCall?.functionCalls) this.onTools(m.toolCall.functionCalls)
  }

  onContent(m: ServerContent) {
    const now = performance.now()
    if (m.interrupted) {
      this.hush()
      if (this.momoText) this.finishTurn(true)
      this.newMomoTurn = true
    }
    if (m.inputTranscription?.text) {
      const text = m.inputTranscription.text
      this.userHeardAt = now
      this.activeAt = now
      const heard = this.newUserTurn ? text : liveStore.get().heard + text
      this.newUserTurn = false
      if (asksToLook(heard)) {
        // A new "look at this" starts a new product: momo may say "can't see" again.
        // The words arrive after the person stops talking, so the sharpest look at the product stays.
        if (now - this.askedAt > 8000) this.resetProduct(false)
        this.askedAt = now
      }
      this.userText = heard
      // A pause splits a question into two turns ("can you tell me" / "why my face looks oily"): keep them all.
      if (this.newTurnHeard) {
        this.heardBefore = this.lastHeard
        this.newTurnHeard = false
      }
      this.lastHeard = `${this.heardBefore} ${heard.trim()}`.trim().slice(-400)
      ui({ heard: heard.trim() })
    }
    for (const p of m.modelTurn?.parts ?? []) {
      if (p.inlineData?.data && p.inlineData.mimeType?.startsWith('audio/')) {
        // Gemini's own voice plays only when the server has no momo voice.
        if (!this.momoVoice) this.audio?.play(p.inlineData.data)
        this.momoAt = now
      }
    }
    if (m.outputTranscription?.text) {
      this.newTurnHeard = true
      this.momoAt = now
      const said = this.newMomoTurn ? m.outputTranscription.text : liveStore.get().momoSays + m.outputTranscription.text
      this.newMomoTurn = false
      this.newUserTurn = true
      this.momoText = said.trimStart()
      ui({ momoSays: this.momoText })
      if (this.momoVoice) this.speakReady(false)
    }
    if (m.turnComplete) {
      if (this.momoVoice) this.speakReady(true)
      this.finishTurn()
      this.newMomoTurn = true
    }
  }

  onTools(calls: FunctionCall[]) {
    const functionResponses = calls.map((c) => {
      if (c.name !== 'show_products') return { id: c.id, name: c.name, response: { error: 'unknown function' } }
      const shown = showProducts((c.args ?? {}) as ShowArgs)
      if (STAGES.indexOf(liveStore.get().stage) >= STAGES.indexOf('name')) this.seen = true
      if (sureOf(liveStore.get()) && this.foundAt === undefined) {
        // The result says it in one go: "Ooh, it's ...!" Its live "Is it ...?" would only repeat it.
        this.foundAt = performance.now()
        this.quietReply = true
        this.hush()
      }
      return { id: c.id, name: c.name, response: shown }
    })
    this.send({ toolResponse: { functionResponses } })
  }

  /** A new product: momo may ask for a better view again. `clearBest`: forget the sharpest look too. */
  resetProduct(clearBest = true) {
    this.unclearNotes = 0
    this.seen = false
    if (clearBest) this.best = undefined
  }

  /** Demo: plays the clip, and gives its sound to momo as the mic. */
  async startClip() {
    const v = this.video
    if (!v || this.stopped) return
    // The box should follow the product from the clip's first frame: wait for the detector (4 s at most).
    await Promise.race([loadDetector().catch(() => undefined), new Promise((done) => setTimeout(done, 4000))])
    if (this.stopped) return
    v.muted = false
    // Without a recent tap the browser may refuse sound: then the clip plays muted, and momo still hears it.
    await v.play().catch(() => {
      v.muted = true
      return v.play()
    })
    const clip = (v as HTMLVideoElement & { captureStream(): MediaStream }).captureStream()
    const audio = await openAudio((b64) => this.sendAudio(b64), () => this.onVoice(), clip)
    if (this.stopped) return audio.stop()
    this.audio = audio
    setPuppetMouth(() => audio.momoLevel())
  }

  /** Demo: the clip is over. Silence tells Gemini the person stopped talking, and momo gets the sharpest look it had. */
  onClipEnd() {
    if (this.stopped) return
    this.clipEnded = true
    if (this.best?.frame) ui({ still: { url: this.best.frame, box: this.best.box } })
    let n = 0
    const silence = setInterval(() => (++n > 40 ? clearInterval(silence) : this.sendAudio(SILENCE)), 100)
    this.timers.push(silence)
    if (!this.seen) {
      this.seen = true
      this.noteAt = performance.now()
      void this.closeUp('[camera: here is the clearest look at the product. Read the brand and the exact product name printed on the label (lotion, serum, oil, cream...), then call show_products. If the name is readable, use stage name.]', liveStore.get().view.box)
    }
  }

  /** The camera turns off, and the window shows what momo knows about the product. */
  toResult() {
    const s = liveStore.get()
    const [product, ...alternatives] = s.candidates
    if (!product || this.stopped) return
    const photo = this.best?.canvas.toDataURL('image/jpeg', 0.85)
    this.finishTurn()
    this.stopped = true
    this.release()
    ui({
      status: 'result',
      userTalking: false,
      momoTalking: false,
      heard: '',
      view: EMPTY_VIEW,
      result: { product, alternatives: alternatives.slice(0, 3), photo, ingredientsRead: s.ingredients, stage: s.stage, question: QUESTION.test(this.lastHeard) ? this.lastHeard : undefined },
    })
    presentResult()
  }

  detect(det: Awaited<ReturnType<typeof loadDetector>>) {
    const v = this.video
    if (!v || v.readyState < 2) return
    const now = performance.now()
    let view: View
    try {
      view = this.tracker.update(det, v, now)
    } catch (err) {
      console.warn('[live] detect', err)
      return
    }
    if (view.box) {
      // An object after a long gap is a new product.
      if (now - this.objectAt > 6000) this.resetProduct()
      this.objectAt = now
      this.activeAt = now
    }
    if (view.clarity !== this.clarity) {
      this.clarity = view.clarity
      this.claritySince = now
    }
    // Four times a second while the product is clear: keep the sharpest look at it.
    if (view.clarity === 'ok' && view.box && now - this.bestAt > 250) {
      this.bestAt = now
      const c = drawFrame(v, CLOSE_SIDE, view.box)
      // A box from the hand holding it is the product for sure; a box from the object detector alone may be a thing in the room.
      const sharp = sharpness(c, c.width, c.height, { x: 0, y: 0, w: 1, h: 1 }) * (view.label === 'held' ? 2 : 1)
      // The whole frame too (small), so the window can hold this moment on screen while momo reads the label.
      if (!this.best || sharp > this.best.sharp) this.best = { canvas: c, sharp, frame: drawFrame(v, FRAME_SIDE).toDataURL('image/jpeg', 0.8), box: view.box }
    }
    ui({ view })
  }

  /** Once a second: a camera frame when it is useful, the talking flags, a note if the rules allow one, and the idle check. */
  tick() {
    const v = this.video
    const a = this.audio
    if (!v || !a || !this.ready) return
    const now = performance.now()
    // momo named the product: once momo and the person are quiet (and the demo clip is over), show the result.
    if (this.foundAt !== undefined) {
      // momo's own live reply is not spoken now, so only the person has to be quiet.
      const quiet = now - this.userHeardAt > 1200
      if (((!this.demo || this.clipEnded) && quiet) || now - this.foundAt > 9000) return this.toResult()
    }
    const detecting = liveStore.get().detector === 'on'
    // Frames are the costly part of the stream. Without the detector, momo needs every one.
    const looking = !detecting || now - this.objectAt < 6000 || now - this.askedAt < 20_000
    if (v.videoWidth && !this.clipEnded && (looking || now - this.frameAt >= QUIET_FRAME_MS)) {
      if (this.send({ realtimeInput: { video: { mimeType: 'image/jpeg', data: jpeg(v, FRAME_SIDE, 0.7) } } })) this.frameAt = now
    }
    const momoUntil = a.momoUntil()
    ui({ userTalking: now - this.userHeardAt < 900, momoTalking: momoUntil > now, secondsLeft: Math.max(0, Math.round((this.endsAt - now) / 1000)) })
    if (detecting) {
      const note = nextNote({
        now,
        userHeardAt: this.userHeardAt,
        momoUntil,
        momoAt: this.momoAt,
        clarity: this.clarity,
        claritySince: this.claritySince,
        objectAt: this.objectAt,
        askedAt: this.askedAt,
        noteAt: this.noteAt,
        unclearNotes: this.unclearNotes,
        seen: this.seen,
      })
      if (note) this.sendNote(note)
    }
    if (now - this.activeAt > IDLE_MS) this.end('The live camera stopped after two quiet minutes.')
  }

  sendNote(note: Note) {
    this.noteAt = performance.now()
    if (note.kind === 'clear') {
      this.seen = true
      void this.closeUp('[camera: the product is now close and steady. Here is a sharp close-up. Name it if you can, call show_products, and ask once if you are right. If you already named it, stay quiet.]', liveStore.get().view.box)
      return
    }
    this.unclearNotes++
    const why = {
      none: 'The person wants you to look, but the camera sees no product.',
      far: 'The product is small and far away in the picture.',
      blurry: 'The product is blurry.',
    }[note.clarity]
    this.sendTurn(`[camera: ${why} If you cannot tell what it is, tell the person in a few words how to show it better. If you already know it, stay quiet.]`)
  }

  /** Sends a sharp close-up with a note. The sharpest of a few frames, cropped to the product. */
  async closeUp(note: string, box?: Box) {
    const v = this.video
    if (!v || !v.videoWidth || !this.ready) return
    // The live view is not clear (moving, gone, or the clip is over): the sharpest earlier look is better.
    const clearNow = liveStore.get().view.clarity === 'ok' && !this.clipEnded
    const canvas = !clearNow && this.best ? this.best.canvas : await sharpestFrame(v, box)
    if (this.stopped) return
    const url = canvas.toDataURL('image/jpeg', 0.85)
    ui({ shot: url })
    setTimeout(() => liveStore.get().shot === url && ui({ shot: undefined }), 2500)
    this.sendTurn(note, url.slice(url.indexOf(',') + 1))
  }

  async flip() {
    const v = this.video
    if (!v) return
    const facing = liveStore.get().facing === 'user' ? 'environment' : 'user'
    const next = await openCamera(facing)
    if (this.stopped) return next.getTracks().forEach((t) => t.stop())
    this.camera?.getTracks().forEach((t) => t.stop())
    this.camera = next
    v.srcObject = next
    await v.play().catch(() => undefined)
    ui({ facing })
  }

  end(message?: string) {
    if (this.stopped) return
    // Words said but not answered yet still belong in the chat.
    this.finishTurn()
    this.stopped = true
    this.release()
    ui({ status: message ? 'ended' : 'off', error: message, userTalking: false, momoTalking: false, view: EMPTY_VIEW })
  }

  release() {
    this.timers.forEach(clearInterval)
    this.timers = []
    setPuppetMouth(undefined)
    this.audio?.stop()
    this.audio = undefined
    this.camera?.getTracks().forEach((t) => t.stop())
    this.camera = undefined
    if (this.video) {
      this.video.srcObject = null
      if (this.demo) {
        this.video.onended = null
        this.video.pause()
        this.video.removeAttribute('src')
        this.video.load()
      }
    }
    if (this.ws) {
      this.ws.onclose = null
      this.ws.onmessage = null
      this.ws.close()
    }
  }
}

// --- Helpers ---------------------------------------------------------------------

/** Words that make the person's last turn a question momo should answer after naming the product. */
const QUESTION = /\?|\b(why|what|how|which|should|can you|could you|is it|does it|do i)\b/i

/** 100 ms of silence, 16 kHz 16-bit PCM, base64. */
const SILENCE = btoa(String.fromCharCode(...new Uint8Array(3200)))

/** momo is sure enough to stop the camera: the name or the label was read, or the brand with high confidence. */
function sureOf(s: LiveState): boolean {
  const top = s.candidates[0]
  if (!top) return false
  return ((s.stage === 'name' || s.stage === 'label') && top.confidence >= 0.6) || (s.stage === 'brand' && top.confidence >= 0.8)
}

async function openCamera(facing: 'user' | 'environment'): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
}

/** One frame as base64 JPEG, at most `side` px on the long side. Never mirrored: label text must read the right way. */
function jpeg(v: HTMLVideoElement, side: number, quality: number, box?: Box): string {
  const url = drawFrame(v, side, box).toDataURL('image/jpeg', quality)
  return url.slice(url.indexOf(',') + 1)
}

function drawFrame(v: HTMLVideoElement, side: number, box?: Box): HTMLCanvasElement {
  const vw = v.videoWidth
  const vh = v.videoHeight
  // A close-up keeps a margin around the box, so the edges of the label are in the picture.
  const r = box ? pad(box, 0.25) : { x: 0, y: 0, w: 1, h: 1 }
  const sw = r.w * vw
  const sh = r.h * vh
  const k = Math.min(1, side / Math.max(sw, sh))
  const c = document.createElement('canvas')
  c.width = Math.round(sw * k)
  c.height = Math.round(sh * k)
  c.getContext('2d')!.drawImage(v, r.x * vw, r.y * vh, sw, sh, 0, 0, c.width, c.height)
  return c
}

function pad(b: Box, m: number): Box {
  const x = Math.max(0, b.x - b.w * m)
  const y = Math.max(0, b.y - b.h * m)
  return { x, y, w: Math.min(1, b.x + b.w * (1 + m)) - x, h: Math.min(1, b.y + b.h * (1 + m)) - y }
}

/** Takes 5 frames over about 0.6 s and keeps the sharpest. A shaky hand blurs some frames, not all. */
async function sharpestFrame(v: HTMLVideoElement, box?: Box): Promise<HTMLCanvasElement> {
  let best: HTMLCanvasElement | undefined
  let bestSharp = -1
  for (let i = 0; i < 5; i++) {
    if (i) await new Promise((r) => setTimeout(r, 120))
    const c = drawFrame(v, CLOSE_SIDE, box)
    const s = sharpness(c, c.width, c.height, { x: 0, y: 0, w: 1, h: 1 })
    if (s > bestSharp) {
      best = c
      bestSharp = s
    }
  }
  return best!
}

interface ShowArgs {
  stage?: string
  candidates?: { brand?: string; name?: string; category?: string; confidence?: number }[]
  ingredients?: string[]
}

/** Fills the list from a show_products call. Returns what the model gets back. */
function showProducts(args: ShowArgs) {
  const stage = STAGES.includes(args.stage as Stage) ? (args.stage as Stage) : 'shape'
  const candidates: Candidate[] = (args.candidates ?? [])
    .filter((c) => c.brand || c.name)
    .slice(0, 5)
    .map((c) => {
      const brand = String(c.brand ?? '').trim().slice(0, 60)
      const name = String(c.name ?? '').trim().slice(0, 80)
      const m = matchProduct(`${brand} ${name}`)
      const category = CATEGORIES.includes(c.category as Category) ? (c.category as Category) : m?.product.category
      return m
        ? { brand: m.product.brand, name: m.product.name, category: m.product.category, confidence: clamp01(c.confidence), productId: m.product.id }
        : { brand, name, category, confidence: clamp01(c.confidence) }
    })
  const ingredients = (args.ingredients ?? []).map((i) => String(i).slice(0, 80)).filter(Boolean).slice(0, 40)
  ui({ candidates, stage, ingredients: ingredients.length ? ingredients : liveStore.get().ingredients })
  const shelf = momoStore.get().shelf
  const same = (c: Candidate) => (i: (typeof shelf)[number]) => (i.productId && c.productId ? i.productId === c.productId : `${i.brand} ${i.name}`.toLowerCase() === `${c.brand} ${c.name}`.toLowerCase())
  return {
    shown: candidates.length,
    inMomoCatalog: candidates.filter((c) => c.productId).map((c) => `${c.brand} ${c.name}`),
    onTheirShelf: candidates.filter((c) => shelf.some(same(c))).map((c) => `${c.brand} ${c.name}`),
  }
}

const clamp01 = (n: unknown) => Math.max(0, Math.min(1, Number.isFinite(Number(n)) ? Number(n) : 0))

// --- Public API ------------------------------------------------------------------

/** Starts the live camera. Call it from a click or tap. */
export async function startLive(video: HTMLVideoElement) {
  if (run && !run.stopped) return
  ui({ ...OFF, facing: liveStore.get().facing, status: 'starting' })
  const r = new Run()
  run = r
  try {
    await r.start(video)
  } catch (err) {
    // A run that was stopped while it started (the window closed) reports nothing.
    if (r.stopped || run !== r) return
    r.end()
    ui({ status: 'error', error: explain(err) })
  }
}

export function stopLive() {
  run?.end()
  run = undefined
  ui({ status: 'off', error: undefined, result: undefined })
}

/** The photo button: a sharp close-up of the product for momo to read, while the stream goes on. */
export function snapshot() {
  const r = run
  if (!r || r.stopped || liveStore.get().status !== 'live') return
  r.noteAt = performance.now()
  r.seen = true
  void r.closeUp('[snapshot: the person pressed the photo button. Read the product and its label closely. Call show_products with what you can read. List ingredients only if you can read them.]', liveStore.get().view.box)
}

export const flipCamera = () => void run?.flip()

/** Tells momo which product the person picked from the list. momo answers by voice. */
export function tellPicked(c: Candidate) {
  const r = run
  if (!r || r.stopped) return
  r.seen = true
  r.sendTurn(`[app: the person tapped "${c.brand} ${c.name}" in the list: that is the product. Confirm in a few words.]`)
}

// Whether the live camera window is open. The window starts the session when it opens.
const openStore = createStore<{ open: boolean }>(null, { open: false })
export const openLive = () => openStore.set({ open: true })
export const useLiveOpen = () => useStore(openStore, (s) => s.open)
export function closeLive() {
  stopLive()
  openStore.set({ open: false })
}

export const isLiveOn = (s: LiveState) => s.status === 'starting' || s.status === 'live' || s.status === 'reconnecting'

function explain(err: unknown): string {
  const e = err as Error & { name?: string }
  if (e?.name === 'NotAllowedError') return 'Camera or microphone access was blocked. Allow both in the browser, then try again.'
  if (e?.name === 'NotFoundError') return 'No camera or microphone was found.'
  return e?.message ?? String(err)
}

// A hidden page stops the stream: nobody is looking, and it still costs.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && run && !run.stopped) run.end('The live camera stopped because the page was hidden.')
  })
}
