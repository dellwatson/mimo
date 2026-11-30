// Distortion waves (libraries.dev/waves): a colourful wave that opens from the
// button that was tapped and carries one screen into the next.
//
// The kit is SwiftUI only, so this works in the iOS app alone. There,
// /Users/Shared/momo/src-tauri/gen/apple/Sources/app/MomoWave.swift puts a
// picture of the page on top, the page changes under it, and the wave runs from
// the first picture to a second one. On the web and on Android there is no
// handler, and the change happens at once.

export type WaveStyle = 'vertical' | 'horizontal' | 'center'
export type WavePalette = 'colorful' | 'green' | 'ocean' | 'sunset' | 'mono'

interface Handler {
  postMessage(message: unknown): Promise<unknown>
}

const handler = (): Handler | undefined => (globalThis as { webkit?: { messageHandlers?: { momoWave?: Handler } } }).webkit?.messageHandlers?.momoWave

/** True in the iOS app, where the wave can run. */
export const canWave = () => !!handler()

/** Waits for the browser to draw this many frames, so the new screen is on screen. */
const frames = (n: number) =>
  new Promise<void>((done) => {
    const step = () => (n-- <= 0 ? done() : requestAnimationFrame(step))
    requestAnimationFrame(step)
  })

/** A position on the page: the viewport position plus the scroll position. */
const onPage = (x: number, y: number) => ({ x: x + scrollX, y: y + scrollY })

/**
 * Runs `change` under a wave that opens from `from`. Without the iOS app, or
 * when the wave cannot start, `change` runs at once with no wave.
 * `at`: where the user touched (event.clientX / clientY), for the wave to lean that way.
 */
export async function withWave(
  change: () => unknown,
  opts: { from?: Element | null; at?: { x: number; y: number }; style?: WaveStyle; palette?: WavePalette },
): Promise<void> {
  const h = handler()
  if (!h || !opts.from) {
    await change()
    return
  }
  const r = opts.from.getBoundingClientRect()
  let started = false
  try {
    started =
      (await h.postMessage({
        cmd: 'start',
        style: opts.style ?? 'vertical',
        palette: opts.palette,
        source: { ...onPage(r.x, r.y), width: r.width, height: r.height },
        focus: opts.at && onPage(opts.at.x, opts.at.y),
      })) === true
  } catch {
    // No wave this time; the change still happens.
  }
  try {
    await change()
  } finally {
    if (started) {
      await frames(3)
      h.postMessage({ cmd: 'reveal' }).catch(() => h.postMessage({ cmd: 'cancel' }).catch(() => {}))
    }
  }
}
