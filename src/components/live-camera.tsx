import { useEffect, useRef, useState } from 'react'
import { Aperture, Check, Loader2, RotateCcw, SwitchCamera, X } from 'lucide-react'
import { useLocation } from 'react-router'
import { LiveResult } from '@/components/live-result'
import { InlineOrb } from '@/components/thinking'
import { ProductImage } from '@/components/product-image'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { closeLive, flipCamera, liveStore, useLiveOpen, snapshot, startLive, stopLive, tellPicked, useLive, type Candidate, type Stage } from '@/lib/live/session'
import { addScanned, itemFromScan, onShelf, useTalksLeft } from '@/state/momo'

// The live camera window. momo sees and hears the person and talks back
// (/Users/Shared/momo/.claude/worktrees/mimo-firebase/src/lib/live/session.ts).
// The green box comes from the detector on this device; the list comes from momo.
//
// When momo knows the product, the camera turns off and the window shows the result
// (/Users/Shared/momo/.claude/worktrees/mimo-firebase/src/components/live-result.tsx).
//
// On Home it is the stage: in the centre, in a frame, with momo beside it, turned toward it
// (/Users/Shared/momo/.claude/worktrees/mimo-firebase/src/components/talk.tsx). On other pages it is a small floating window.

const HINT: Record<string, string> = { far: 'Closer', blurry: 'Hold still', ok: '' }
const STAGE: Record<Stage, string> = { none: '', shape: 'Shape', brand: 'Brand seen', name: 'Name read', label: 'Label read' }

export function LiveCamera() {
  const open = useLiveOpen()
  if (!open) return null
  return <Window />
}

function Window() {
  const video = useRef<HTMLVideoElement>(null)
  const onHome = useLocation().pathname === '/'
  const status = useLive((s) => s.status)
  const error = useLive((s) => s.error)
  const facing = useLive((s) => s.facing)
  const view = useLive((s) => s.view)
  const detector = useLive((s) => s.detector)
  const stage = useLive((s) => s.stage)
  const candidates = useLive((s) => s.candidates)
  const ingredients = useLive((s) => s.ingredients)
  const shot = useLive((s) => s.shot)
  const momoSays = useLive((s) => s.momoSays)
  const heard = useLive((s) => s.heard)
  const userTalking = useLive((s) => s.userTalking)
  const momoTalking = useLive((s) => s.momoTalking)
  const secondsLeft = useLive((s) => s.secondsLeft)
  const via = useLive((s) => s.via)
  const still = useLive((s) => s.still)
  const [aspect, setAspect] = useState(4 / 3)
  const [picked, setPicked] = useState<string>()
  const [showIngredients, setShowIngredients] = useState(false)

  // A hungry momo cannot keep a live session going: the window closes, and the hungry panel shows.
  const left = useTalksLeft()
  useEffect(() => {
    if (left <= 0) closeLive()
  }, [left])

  // Opening the window starts the session; closing it stops everything.
  useEffect(() => {
    const v = video.current
    if (v && liveStore.get().status === 'off') void startLive(v)
    return () => stopLive()
  }, [])

  const close = closeLive
  const restart = () => video.current && void startLive(video.current)
  const live = status === 'live'
  const isResult = status === 'result'
  const mirror = facing === 'user'
  const b = view.box
  const top = candidates[0]
  const named = top && (stage === 'name' || stage === 'label')

  const pick = (c: Candidate) => {
    const item = itemFromScan({ brand: c.brand, name: c.name, category: c.category ?? 'moisturizer', actives: [], fragranceFree: null })
    if (!onShelf(item)) addScanned(item)
    setPicked(`${c.brand} ${c.name}`)
    tellPicked(c)
  }

  return (
    <section
      aria-label="Live camera"
      style={{ '--ar': aspect } as React.CSSProperties}
      className={cn(
        'fixed z-40 flex flex-col',
        onHome
          ? // The stage: centred, as large as the screen allows. The width leaves room for momo beside it on a
            // computer, and the height (through the width and the video shape) leaves room for the talk buttons.
            'left-1/2 top-[calc(3.75rem+env(safe-area-inset-top))] w-[min(44rem,calc(100vw-1.5rem),calc((100svh-27rem)*var(--ar)))] -translate-x-1/2 rounded-[2rem] bg-gradient-to-br from-rose-200 via-amber-100 to-sky-200 p-1.5 shadow-2xl md:top-[calc(4.5rem+env(safe-area-inset-top))] md:w-[min(46rem,calc(100vw-26rem),calc((100svh-25rem)*var(--ar)))] dark:from-rose-900 dark:via-amber-900 dark:to-sky-900'
          : 'right-3 top-[calc(3.75rem+env(safe-area-inset-top))] w-[min(10.5rem,46vw)] rounded-3xl border bg-background/95 shadow-xl backdrop-blur md:bottom-6 md:right-6 md:top-auto md:w-[22rem]',
      )}
    >
      <div className={cn('flex flex-col overflow-hidden bg-background', onHome ? 'rounded-[1.6rem]' : 'rounded-3xl')}>
      {/* The result scrolls inside the window, so the window never covers the talk buttons. */}
      {isResult && (
        <div className={cn('overflow-y-auto', onHome && 'max-h-[calc(100svh-19rem)] md:max-h-[calc(100svh-17rem)]')}>
          <LiveResult onRescan={restart} onClose={close} />
        </div>
      )}
      {/* Hidden, not removed, while the result shows: Re-scan starts the camera on the same video element. */}
      <div className={cn('relative w-full bg-neutral-900', isResult && 'hidden')} style={{ aspectRatio: aspect }}>
        <video
          ref={video}
          playsInline
          muted
          onLoadedMetadata={(e) => e.currentTarget.videoWidth && setAspect(e.currentTarget.videoWidth / e.currentTarget.videoHeight)}
          // The camera can change its frame size later (a turned phone, the other camera): the box frame follows.
          onResize={(e) => e.currentTarget.videoWidth && setAspect(e.currentTarget.videoWidth / e.currentTarget.videoHeight)}
          className={cn('size-full object-contain', mirror && '-scale-x-100')}
        />

        {b && !still && (
          <div
            className={cn(
              'pointer-events-none absolute rounded-xl border-2 transition-[left,top,width,height,border-color] duration-75',
              view.clarity === 'ok' ? 'border-emerald-400 shadow-[0_0_0_3px_rgba(52,211,153,0.35)]' : 'border-dashed border-amber-300',
            )}
            style={{ left: `${(mirror ? 1 - b.x - b.w : b.x) * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
          >
            {(named || HINT[view.clarity]) && (
              <span
                className={cn(
                  'absolute bottom-1 left-1/2 max-w-[calc(100%+2rem)] -translate-x-1/2 truncate whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium',
                  view.clarity === 'ok' ? 'bg-emerald-400 text-emerald-950' : 'bg-amber-300 text-amber-950',
                )}
              >
                {named ? `${top.brand} ${top.name}` : HINT[view.clarity]}
              </span>
            )}
          </div>
        )}

        {/* Demo: the clip is over. The sharpest moment stays on screen, with its box, while momo reads the label. */}
        {still && live && (
          <>
            <img src={still.url} alt="" className="absolute inset-0 size-full object-contain" />
            {still.box && (
              <div
                className="pointer-events-none absolute animate-pulse rounded-xl border-2 border-emerald-400 shadow-[0_0_0_3px_rgba(52,211,153,0.35)]"
                style={{ left: `${still.box.x * 100}%`, top: `${still.box.y * 100}%`, width: `${still.box.w * 100}%`, height: `${still.box.h * 100}%` }}
              />
            )}
            <span className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/60 px-3 py-1.5 text-sm font-medium text-white backdrop-blur">
              <InlineOrb state="searching" /> Reading the label…
            </span>
          </>
        )}

        {shot && !still && <img src={shot} alt="" className="absolute bottom-2 left-2 h-16 rounded-lg border-2 border-white object-cover shadow" />}

        <div className="absolute inset-x-2 top-2 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 rounded-full bg-black/50 px-2 py-1 text-[11px] font-medium text-white">
            <span className={cn('size-2 rounded-full', live ? 'bg-rose-500' : 'bg-neutral-400', live && 'animate-pulse')} />
            {status === 'starting' ? 'Starting…' : status === 'reconnecting' ? 'Reconnecting…' : live ? (
              <>
                <span className="md:hidden">Live</span>
                <span className="hidden md:inline">{momoTalking ? 'momo is talking' : userTalking ? 'Listening' : 'Live'}</span>
              </>
            ) : (
              'Stopped'
            )}
            {stage !== 'none' && <span className="hidden text-white/70 md:inline">· {STAGE[stage]}</span>}
            {live && via === 'firebase' && <span className="hidden text-white/70 lg:inline">· Firebase AI Logic</span>}
            {live && secondsLeft !== undefined && secondsLeft <= 60 && <span className="text-amber-200">· {secondsLeft}s left</span>}
          </span>
          <span className="flex gap-1">
            <Button variant="secondary" size="icon-sm" className="rounded-full bg-black/50 text-white hover:bg-black/70" onClick={flipCamera} disabled={!live} aria-label="Switch camera">
              <SwitchCamera />
            </Button>
            <Button variant="secondary" size="icon-sm" className="rounded-full bg-black/50 text-white hover:bg-black/70" onClick={close} aria-label="Close the live camera">
              <X />
            </Button>
          </span>
        </div>

        {live && (
          <button
            type="button"
            onClick={snapshot}
            aria-label="Take a sharp photo of the product"
            className="absolute bottom-2 right-2 flex size-10 items-center md:size-12 justify-center rounded-full border-4 border-white/80 bg-white/30 text-white shadow-lg backdrop-blur transition-transform active:scale-90"
          >
            <Aperture className="size-5 md:size-6" />
          </button>
        )}

        {(status === 'ended' || status === 'error') && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70 p-4 text-center text-sm text-white">
            <p>{error ?? 'The live camera stopped.'}</p>
            <Button size="sm" className="rounded-full" onClick={restart}>
              <RotateCcw /> Start again
            </Button>
          </div>
        )}
        {status === 'starting' && (
          <div className="absolute inset-0 flex items-center justify-center text-white">
            <Loader2 className="size-6 animate-spin" />
          </div>
        )}
      </div>

      <div className={cn('space-y-2 p-2 md:p-3', isResult && 'pt-0 md:pt-0')}>
        {/* The small window on a phone has no room for words: momo's words show under momo. */}
        <p className={cn('min-h-5 leading-snug', onHome ? 'line-clamp-2 font-heading text-base md:text-lg' : 'hidden text-sm md:line-clamp-2')} aria-live="polite">
          {momoSays || (live ? 'Show me a product and tell me about it.' : '')}
        </p>
        {heard && <p className={cn('text-xs italic text-muted-foreground', onHome ? 'line-clamp-1' : 'hidden md:line-clamp-1')}>“{heard}”</p>}

        {candidates.length > 0 && !isResult && (
          <ul className={onHome ? 'flex gap-2 overflow-x-auto pb-1' : 'space-y-1'} aria-label="Possible products">
            {candidates.map((c, i) => {
              const key = `${c.brand} ${c.name}`
              const chosen = picked === key
              return (
                <li key={key + i} className={onHome ? 'w-44 shrink-0 md:w-52' : undefined}>
                  <button
                    type="button"
                    onClick={() => pick(c)}
                    className={cn('flex w-full items-center gap-2 rounded-xl border px-1.5 py-1 text-left hover:bg-accent md:px-2 md:py-1.5', i > 2 && !onHome && 'max-md:hidden', i === 0 && 'border-emerald-300 bg-emerald-50/60 dark:bg-emerald-950/30', chosen && 'ring-2 ring-emerald-400')}
                  >
                    <ProductImage item={{ brand: c.brand, name: c.name, category: c.category ?? 'moisturizer', productId: c.productId }} size="sm" className="size-7 shrink-0 md:size-9" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[11px] text-muted-foreground">{c.brand || 'Unknown brand'}</span>
                      <span className="block truncate text-xs font-medium leading-tight md:text-sm">{c.name}</span>
                    </span>
                    {chosen ? <Check className="size-4 text-emerald-600" /> : <span className="text-[10px] tabular-nums text-muted-foreground md:text-xs">{Math.round(c.confidence * 100)}%</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        {ingredients.length > 0 && !isResult && (
          <div>
            <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => setShowIngredients((v) => !v)}>
              {showIngredients ? 'Hide ingredients' : `Ingredients read (${ingredients.length})`}
            </button>
            {showIngredients && <p className="mt-1 max-h-24 overflow-y-auto rounded-lg bg-muted p-2 text-[11px] leading-relaxed text-muted-foreground">{ingredients.join(', ')}</p>}
          </div>
        )}

        {live && detector === 'off' && <p className="text-[11px] text-muted-foreground">The green box could not load on this device. momo still sees the camera.</p>}
      </div>
      </div>
    </section>
  )
}
