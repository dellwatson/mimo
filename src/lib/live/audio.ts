// Microphone in, voice out, for the live camera.
//
// In:  the microphone as 16 kHz 16-bit PCM, in chunks of 100 ms (what the Live API takes).
// Out: momo's voice as 24 kHz 16-bit PCM from the Live API, played without gaps.
//
// The Firebase SDK has a helper for this (startAudioConversation), but it hides the
// transcripts and the loudness. momo needs both: the loudness moves momo's mouth and
// tells the turn-taking rules (/Users/Shared/momo/.claude/worktrees/mimo-firebase/shared/live-turns.ts)
// when the person talks.

const IN_RATE = 16_000
const OUT_RATE = 24_000

/** Mic loudness (RMS, 0..1) that counts as the person talking. */
const VOICE_RMS = 0.02
/**
 * While momo talks, the speakers leak into the mic. Quieter chunks than this are sent as
 * silence, so momo's own voice does not cut momo off. The person can still interrupt by
 * talking at a normal level.
 */
const BARGE_RMS = 0.06

// Collects about 100 ms of mic audio, resamples it to 16 kHz and posts it with its loudness.
// Posting each 128-sample block would send hundreds of messages a second.
const WORKLET = `
class MicChunks extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.out = options.processorOptions.outRate
    this.size = Math.round(sampleRate / 10)
    this.buf = new Float32Array(this.size)
    this.n = 0
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (!ch) return true
    for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = ch[i]
      if (this.n === this.size) this.flush()
    }
    return true
  }
  flush() {
    const len = Math.round(this.size * this.out / sampleRate)
    const pcm = new Int16Array(len)
    const step = this.size / len
    let sum = 0
    for (let i = 0; i < len; i++) {
      const x = i * step
      const a = Math.floor(x)
      const b = Math.min(a + 1, this.size - 1)
      const s = Math.max(-1, Math.min(1, this.buf[a] + (this.buf[b] - this.buf[a]) * (x - a)))
      sum += s * s
      pcm[i] = s < 0 ? s * 32768 : s * 32767
    }
    this.port.postMessage({ pcm, rms: Math.sqrt(sum / len) }, [pcm.buffer])
    this.n = 0
  }
}
registerProcessor('mic-chunks', MicChunks)
`

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

function fromBase64(b64: string): Uint8Array {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

export interface LiveAudio {
  /** Queues one chunk of momo's voice (base64 24 kHz PCM). */
  play(b64: string): void
  /** Queues one clip in momo's ElevenLabs voice (base64 mp3), on the same timeline. Resolves once it is queued. */
  playClip(b64: string): Promise<void>
  /** Stops momo's voice now (the person interrupted). */
  interrupt(): void
  /** performance.now() time when the queued voice ends. In the past when momo is quiet. */
  momoUntil(): number
  /** Loudness of momo's voice now, 0..1, for the mouth. */
  momoLevel(): number
  stop(): void
}

/**
 * Opens the mic and the speakers. Call it from a click or tap: browsers start audio
 * only after a user action. `onChunk` gets each mic chunk to send; `onVoice` is called
 * when the person is heard. `input`: a stream to use instead of the mic (the demo video's sound).
 */
export async function openAudio(onChunk: (b64: string) => void, onVoice: () => void, input?: MediaStream): Promise<LiveAudio> {
  const ctx = new AudioContext()
  if (ctx.state === 'suspended') await ctx.resume()
  let mic: MediaStream | undefined
  try {
    mic = input ?? (await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }))
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))
    await ctx.audioWorklet.addModule(url)
    URL.revokeObjectURL(url)
  } catch (err) {
    mic?.getTracks().forEach((t) => t.stop())
    void ctx.close()
    throw err
  }

  const stream = mic
  const source = ctx.createMediaStreamSource(stream)
  const node = new AudioWorkletNode(ctx, 'mic-chunks', { processorOptions: { outRate: IN_RATE } })
  source.connect(node)

  // momo's voice goes through an analyser, so the mouth can follow it.
  const out = ctx.createGain()
  const meter = ctx.createAnalyser()
  meter.fftSize = 512
  out.connect(meter)
  meter.connect(ctx.destination)
  const wave = new Float32Array(meter.fftSize)

  let next = 0
  let playing: AudioBufferSourceNode[] = []
  const momoUntil = () => performance.now() + Math.max(0, next - ctx.currentTime) * 1000
  const momoTalking = () => next > ctx.currentTime

  node.port.onmessage = (e: MessageEvent<{ pcm: Int16Array; rms: number }>) => {
    const { pcm, rms } = e.data
    const talking = momoTalking()
    if (rms > (talking ? BARGE_RMS : VOICE_RMS)) onVoice()
    // Silence keeps the stream steady for the server's own turn detection.
    if (talking && rms < BARGE_RMS) pcm.fill(0)
    onChunk(toBase64(new Uint8Array(pcm.buffer)))
  }

  return {
    play(b64) {
      const bytes = fromBase64(b64)
      const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2))
      if (!pcm.length) return
      const buf = ctx.createBuffer(1, pcm.length, OUT_RATE)
      const ch = buf.getChannelData(0)
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768
      const src = ctx.createBufferSource()
      src.buffer = buf
      src.connect(out)
      next = Math.max(ctx.currentTime + 0.02, next)
      src.start(next)
      next += buf.duration
      playing.push(src)
      src.onended = () => (playing = playing.filter((s) => s !== src))
    },
    async playClip(b64) {
      const bytes = fromBase64(b64)
      const buf = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
      const src = ctx.createBufferSource()
      src.buffer = buf
      src.connect(out)
      next = Math.max(ctx.currentTime + 0.02, next)
      src.start(next)
      next += buf.duration
      playing.push(src)
      src.onended = () => (playing = playing.filter((s) => s !== src))
    },
    interrupt() {
      playing.forEach((s) => s.stop())
      playing = []
      next = ctx.currentTime
    },
    momoUntil,
    momoLevel() {
      if (!momoTalking()) return 0
      meter.getFloatTimeDomainData(wave)
      let sum = 0
      for (const v of wave) sum += v * v
      return Math.min(1, Math.sqrt(sum / wave.length) * 5)
    },
    stop() {
      node.port.onmessage = null
      playing.forEach((s) => s.stop())
      source.disconnect()
      node.disconnect()
      stream.getTracks().forEach((t) => t.stop())
      void ctx.close()
    },
  }
}
