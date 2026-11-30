import { useEffect, useRef, useState } from 'react'
import type { Mood } from '@shared/types.ts'
import { FlatMomo } from '@/components/mascot'
import { ThinkingBadge } from '@/components/thinking'
import { cn } from '@/lib/utils'
import { furById } from '@/lib/momo3d/furs'
import type { Attitude } from '@/lib/momo-attitudes'
import type { Look } from '@/lib/momo2d/scene'
import type { Pose } from '@/lib/momo-pose'
import { onGesture, useAttitude, type MascotRenderer } from '@/state/mascot'
import { useMomo } from '@/state/momo'
import { useVoice, voiceStore } from '@/state/voice'

// The 3D momo for the large spots (home, the voice sheet, the chat). Three.js
// loads only when one of these is on screen. The flat SVG shows until the model
// is ready. When the browser has no WebGL 2, the 2D canvas momo
// (src/lib/momo2d/scene.ts) takes over: it moves from the same pose engine.
// Small avatars use the plush 2D avatar (Mascot): each 3D momo needs its own
// WebGL context.

/**
 * A device with little memory or few cores: the 3D fur makes it slow and hot, so it gets the 2D momo.
 * navigator.deviceMemory is in GB, rounded down (Chrome and the Android web view; Safari has none).
 * Example: a Samsung Galaxy A11 reports 2.
 */
function lowEndDevice(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number }
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory < 4) return true
  return typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency > 0 && nav.hardwareConcurrency <= 2
}

/**
 * The renderer for this device. localStorage `momo.renderer` (`2d` or `3d`) wins when it is set.
 * Without it, a low-end device gets the 2D canvas momo, and every other device the 3D momo.
 */
function devicePrefers(): '3d' | '2d' {
  try {
    const set = localStorage.getItem('momo.renderer')
    if (set === '2d' || set === '3d') return set
  } catch {
    // No storage: decide from the device.
  }
  return lowEndDevice() ? '2d' : '3d'
}

export function Momo3D({
  mood = 'happy',
  attitude: fixed,
  pose,
  look,
  size = 120,
  thinking,
  paused,
  fur: furId,
  wear: wearIds,
  renderer: kind,
  className,
}: {
  mood?: Mood
  /** A named pose over the mood (src/lib/momo-attitudes.ts). Default: the pose of momo's latest reply. */
  attitude?: Attitude
  /** Free pose values over everything else. Keep the same object between renders while it does not change. */
  pose?: Partial<Pose>
  /** The drawing style of the 2D momo (src/lib/momo2d/scene.ts). */
  look?: Look
  size?: number
  thinking?: boolean
  paused?: boolean
  /** A fur color to preview. Default: the one the user wears. */
  fur?: string
  /** Accessories to preview. Default: the ones the user wears. */
  wear?: readonly string[]
  /** '2d' draws momo on a 2D canvas, with no three.js. Default: 3D, unless this device is set to 2D. */
  renderer?: '3d' | '2d'
  className?: string
}) {
  const flat = (kind ?? devicePrefers()) === '2d'
  const host = useRef<HTMLDivElement>(null)
  const fromReply = useAttitude()
  const attitude = fixed ?? fromReply
  const worn = useMomo((s) => s.account?.fur)
  const fur = furById(furId ?? worn)
  const wornItems = useMomo((s) => s.account?.wearing)
  // A stable key, so the same set in another order does not rebuild the model.
  const wearKey = [...(wearIds ?? wornItems ?? [])].sort().join(',')
  const [momo, setMomo] = useState<MascotRenderer>()
  const listening = useVoice((v) => v.phase === 'listening')

  useEffect(() => {
    let alive = true
    let r: MascotRenderer | undefined
    const opts = { size, fur, look, wear: wearKey ? wearKey.split(',') : [] }
    const start = (make: (host: HTMLElement) => MascotRenderer) => {
      if (!alive || !host.current) return
      r = make(host.current)
      setMomo(r)
    }
    const start2D = () => import('@/lib/momo2d/scene').then(({ createMomo2D }) => start((h) => createMomo2D(h, opts)))
    const started = flat
      ? start2D()
      : import('@/lib/momo3d/scene')
          .then(({ createMomo }) => start((h) => createMomo(h, opts)))
          // No WebGL 2, or the three.js chunk failed to load: the 2D momo takes over.
          .catch(start2D)
    started.catch(() => {
      // Neither renderer started: the flat SVG stays.
    })
    return () => {
      alive = false
      r?.dispose()
      setMomo(undefined)
    }
    // A new fur color or accessory rebuilds the model. fur is looked up by id, so the id is the dependency.
  }, [size, fur.id, wearKey, flat, look])

  useEffect(() => {
    momo?.set({ mood, attitude, pose, phase: thinking ? 'thinking' : listening ? 'listening' : 'idle' })
  }, [momo, mood, attitude, pose, thinking, listening])

  // Draw only while it can be seen.
  useEffect(() => {
    if (!momo || !host.current) return
    let onScreen = true
    const update = () => momo.pause(!!paused || !onScreen || document.hidden)
    const io = new IntersectionObserver(([e]) => {
      onScreen = e.isIntersecting
      update()
    })
    io.observe(host.current)
    document.addEventListener('visibilitychange', update)
    update()
    return () => {
      io.disconnect()
      document.removeEventListener('visibilitychange', update)
    }
  }, [momo, paused])

  // Gestures from the app, and a small nod while the person is talking.
  useEffect(() => {
    if (!momo) return
    let nodAt = 0
    let heard = ''
    const offGesture = onGesture((g) => momo.play(g))
    const offVoice = voiceStore.subscribe(() => {
      const { partial } = voiceStore.get()
      if (partial && partial !== heard && performance.now() - nodAt > 900) {
        nodAt = performance.now()
        momo.play('nod')
      }
      heard = partial
    })
    return () => {
      offGesture()
      offVoice()
    }
  }, [momo])

  return (
    <div className={cn('relative inline-block', className)} style={{ width: size, height: size }}>
      <div ref={host} className="size-full" aria-hidden={!!momo} />
      {!momo && (
        <div className="absolute inset-0">
          <FlatMomo mood={mood} size={size} fur={fur} />
        </div>
      )}
      {momo && <span className="sr-only">momo, {mood}</span>}
      {thinking && <ThinkingBadge />}
    </div>
  )
}
