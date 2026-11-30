import type { Take } from './lines'

// Sound for the story landing page: the recorded voice clips in
// /Users/Shared/momo/public/landing/voice and the sound effect files in
// /Users/Shared/momo/public/landing/sfx. Everything starts after the tap that
// starts the story, so the browser allows it.
//
// The sound effect files are the originals of the hex page
// (https://anoma.ly/hex/). They are placeholders: replace them with momo's
// own sounds before the page is public.

export const SFX = [
  'aura', 'blast', 'boom', 'bubble', 'casings', 'charge', 'dizzy', 'glass-crack-1', 'glass-crack-2', 'glass-rebuild',
  'glass-shatter', 'glass-tinkle', 'hit', 'inhale', 'knock', 'pop', 'powerup', 'ricochet', 'send', 'shatter', 'spinup',
  'submit', 'success', 'swoosh', 'thump', 'tick', 'vortex', 'zap',
] as const
export type Sfx = (typeof SFX)[number]

export interface StoryAudio {
  /** Loads the voice clips and the sound effects, so each one starts with no delay. */
  preload(voiceFiles: string[]): Promise<void>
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
  fxBus.gain.value = 0.55
  fxBus.connect(master)
  const buffers = new Map<string, AudioBuffer>()

  async function load(url: string) {
    try {
      const res = await fetch(url)
      if (!res.ok) return
      buffers.set(url, await ctx.decodeAudioData(await res.arrayBuffer()))
    } catch {
      // The file is missing or broken: this sound does not play.
    }
  }

  function play(url: string, to: AudioNode, gain: number, rate = 1) {
    const buf = buffers.get(url)
    if (!buf || ctx.state !== 'running') return
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.playbackRate.value = rate
    const g = ctx.createGain()
    g.gain.value = gain
    src.connect(g).connect(to)
    src.start()
  }

  return {
    async preload(voiceFiles) {
      await Promise.all([...voiceFiles.map((f) => load(`/landing/voice/${f}`)), ...SFX.map((n) => load(`/landing/sfx/${n}.mp3`))])
    },
    voice(take, gain = 1) {
      if (take.file) play(`/landing/voice/${take.file}`, master, gain)
    },
    sfx(name, gain = 1, rate = 1) {
      play(`/landing/sfx/${name}.mp3`, fxBus, gain, rate)
    },
    setMuted(on) {
      master.gain.value = on ? 0 : 1
    },
    close() {
      void ctx.close()
    },
  }
}
