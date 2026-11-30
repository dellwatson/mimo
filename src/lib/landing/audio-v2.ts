import type { Take } from './lines-v2'

// Sound for the story landing page: the recorded voice clips, and small sound
// effects made with Web Audio (no files). Everything starts after the tap
// that starts the story, so the browser allows it.

export type Sfx = 'pop' | 'tick' | 'send' | 'hit' | 'shatter' | 'boom' | 'charge' | 'crack' | 'glass' | 'rebuild' | 'ok'

export interface StoryAudio {
  /** Loads the clips, so a line starts with no delay. */
  preload(files: string[]): Promise<void>
  /** Plays the clip of a take. A take with no clip, or a clip that did not load, is silent. */
  voice(take: Take, gain?: number): void
  sfx(name: Sfx, gain?: number, rate?: number): void
  setMuted(on: boolean): void
  close(): void
}

export function createAudio(muted: boolean): StoryAudio {
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return { preload: async () => {}, voice() {}, sfx() {}, setMuted() {}, close() {} }
  const ctx = new Ctor()
  void ctx.resume()
  const master = ctx.createGain()
  master.gain.value = muted ? 0 : 1
  master.connect(ctx.destination)
  const fxBus = ctx.createGain()
  fxBus.gain.value = 0.5
  fxBus.connect(master)
  const buffers = new Map<string, AudioBuffer>()

  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
  const nd = noise.getChannelData(0)
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1

  /** A burst of filtered noise. */
  function burst(type: BiquadFilterType, freq: number, dur: number, gain: number, rate = 1) {
    const src = ctx.createBufferSource()
    src.buffer = noise
    src.playbackRate.value = rate
    const f = ctx.createBiquadFilter()
    f.type = type
    f.frequency.value = freq
    const g = ctx.createGain()
    g.gain.setValueAtTime(gain, ctx.currentTime)
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur)
    src.connect(f).connect(g).connect(fxBus)
    src.start(ctx.currentTime, Math.random() * 0.5, dur + 0.05)
  }

  /** A tone that slides from one pitch to another. */
  function tone(type: OscillatorType, f0: number, f1: number, dur: number, gain: number, attack = 0.005) {
    const o = ctx.createOscillator()
    o.type = type
    o.frequency.setValueAtTime(f0, ctx.currentTime)
    o.frequency.exponentialRampToValueAtTime(f1, ctx.currentTime + dur)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, ctx.currentTime)
    g.gain.exponentialRampToValueAtTime(gain, ctx.currentTime + attack)
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur)
    o.connect(g).connect(fxBus)
    o.start()
    o.stop(ctx.currentTime + dur + 0.05)
  }

  return {
    async preload(files) {
      await Promise.all(
        files.map(async (file) => {
          try {
            const res = await fetch(`/landing/voice/${file}`)
            if (!res.ok) return
            buffers.set(file, await ctx.decodeAudioData(await res.arrayBuffer()))
          } catch {
            // The clip is missing or broken: this line plays with no sound.
          }
        }),
      )
    },
    voice(take, gain = 1) {
      const buf = take.file && buffers.get(take.file)
      if (!buf) return
      const src = ctx.createBufferSource()
      src.buffer = buf
      const g = ctx.createGain()
      g.gain.value = gain
      src.connect(g).connect(master)
      src.start()
    },
    sfx(name, gain = 1, rate = 1) {
      if (ctx.state !== 'running') return
      switch (name) {
        case 'pop':
          tone('sine', 520 * rate, 880 * rate, 0.09, 0.25 * gain)
          break
        case 'tick':
          tone('triangle', 1400 * rate, 900 * rate, 0.04, 0.16 * gain, 0.002)
          break
        case 'send':
          burst('bandpass', 1800 * rate, 0.22, 0.2 * gain)
          break
        case 'ok':
          tone('sine', 660 * rate, 990 * rate, 0.16, 0.2 * gain)
          break
        case 'hit':
          tone('sine', 180 * rate, 60, 0.12, 0.5 * gain, 0.002)
          break
        case 'shatter':
          burst('highpass', 2600 * rate, 0.28, 0.45 * gain, rate)
          break
        case 'boom':
          tone('sine', 130 * rate, 34, 0.7, 0.9 * gain, 0.004)
          burst('lowpass', 300, 0.5, 0.5 * gain)
          break
        case 'charge':
          tone('sawtooth', 60, 520, 3.6, 0.22 * gain, 2.8)
          break
        case 'crack':
          burst('highpass', 4200 * rate, 0.09, 0.6 * gain, 1.6)
          tone('square', 2200 * rate, 300, 0.05, 0.12 * gain, 0.001)
          break
        case 'glass':
          burst('highpass', 3200, 1.1, 0.8 * gain, 1.3)
          burst('bandpass', 6400, 1.6, 0.35 * gain, 2)
          tone('sine', 110, 30, 0.9, 0.8 * gain, 0.004)
          break
        case 'rebuild':
          tone('sine', 180, 900, 1.7, 0.2 * gain, 1.2)
          burst('bandpass', 3000, 1.6, 0.12 * gain, 0.6)
          break
      }
    },
    setMuted(on) {
      master.gain.value = on ? 0 : 1
    },
    close() {
      void ctx.close()
    },
  }
}
