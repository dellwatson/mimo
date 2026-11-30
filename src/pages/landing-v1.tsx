import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, Coins, EyeOff, Play, RotateCcw, Star, Users } from 'lucide-react'
import { Link } from 'react-router'
import type { Mood } from '@shared/types.ts'
import { Mascot } from '@/components/mascot'
import { Momo3D } from '@/components/momo-3d'
import { POINTS } from '@/lib/memory'
import type { Attitude } from '@/lib/momo-attitudes'
import { furById } from '@/lib/momo3d/furs'
import { cn } from '@/lib/utils'
import { playGesture, puppetVoice } from '@/state/mascot'
import './landing-v1.css'

// The story landing page, at /landing. It has no app header and no tab bar.
// One tap on momo plays a short story about reviews:
//   1. a five-star review comes in, then more of them
//   2. all of them are paid for or gifted, and none says how long the product was used
//   3. they cover momo, and momo pushes them away
//   4. one honest review comes in: masked name, time of use, points whatever it says
//   5. more of them, from people with the same skin type
//   6. the way into the app
// momo's words show as a caption. There is no sound: puppetVoice moves the
// mouth. The ads are invented, and the reviews are samples.

type Act = 0 | 1 | 2 | 3 | 4 | 5 | 6

interface Ad {
  id: number
  x: number
  y: number
  r: number
  z: number
  out?: { bx: number; by: number; d: number }
}

const HANDLES = ['@glow.with.kay', '@skin.by.rin', '@dewy.daily', '@lux.shelfie', '@the.glass.girl', '@bare.and.bright', '@serum.sam']
const TAGS = ['Sponsored', '#ad', 'Gifted', 'Affiliate link', 'Paid partnership']
const CLAIMS = [
  'BEST serum EVER!!',
  'Glass skin in 3 days',
  'Holy grail. Run, do not walk.',
  'Obsessed. 10 out of 10.',
  'Changed my life overnight',
  'You NEED this. Link in bio.',
  'Unboxing! Already in love',
  'Code GLOW20 for 20% off',
]
const USED = ['Used: 1 day', 'Used: not said', 'Unboxed today', 'Used: once']
const AVATARS = ['from-rose-300 to-orange-200', 'from-fuchsia-300 to-pink-200', 'from-amber-300 to-rose-200', 'from-violet-300 to-fuchsia-200']

const REALS = [
  { user: 'ra******ni', fur: 'lilac', rating: 2, text: 'Too heavy for me in this weather. Shiny within an hour.', tags: ['oily skin', 'Jakarta', '3 weeks'] },
  { user: 'mo*****ka', fur: 'mint', rating: 3, text: 'Good after sport, no sting with sweat. A little shine by evening.', tags: ['combination skin', 'Jakarta', '8 weeks'] },
  { user: 'sun*******ly', fur: 'peach', rating: 5, text: 'Light, and it never ran into my eyes on a full day outside.', tags: ['combination skin', 'Tokyo', '12 weeks'] },
] as const
/** The skin type of the visitor in the story. */
const MY_SKIN = 'combination skin'

const MOOD: Partial<Record<Attitude, Mood>> = {
  pleased: 'happy', love: 'happy', touched: 'happy', proud: 'happy',
  wow: 'excited', cheer: 'excited', idea: 'excited',
  curious: 'curious', doubtful: 'curious',
  worried: 'concerned', unimpressed: 'concerned', peek: 'concerned',
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const ABORT = Symbol('abort')

/** Where ad number i goes, in percent of the stage. The first ones stay around momo; the later ones cover it. */
function slot(i: number, narrow: boolean): Ad {
  const a = i * 2.39996 + 0.5
  const cover = i >= 16
  const rad = cover ? 0.05 + (((i * 53) % 19) / 19) * 0.24 : 0.3 + (((i * 37) % 17) / 17) * 0.14
  const x = clamp(50 + Math.cos(a) * rad * (narrow ? 70 : 115), narrow ? 32 : 10, narrow ? 68 : 90)
  let y = clamp(42 + Math.sin(a) * rad * (narrow ? 120 : 95), 13, 80)
  // On a phone a card is as wide as momo, so the first ones go above and below.
  if (narrow && !cover) y = i % 2 ? 70 + ((i * 7) % 10) : 12 + ((i * 5) % 8)
  return { id: i, x, y, r: ((i * 29) % 13) - 6, z: cover ? 20 : 5 }
}

const momoSize = () => Math.round(Math.max(170, Math.min(320, window.innerWidth - 64, window.innerHeight * 0.32)))

function Stars({ value, className = 'size-3.5' }: { value: number; className?: string }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${value} of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} className={cn(className, i <= value ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground/40')} />
      ))}
    </span>
  )
}

function AdCard({ ad }: { ad: Ad }) {
  const i = ad.id
  return (
    <div
      className="l1-ad rounded-2xl border border-black/5 bg-white p-3 text-sm shadow-[0_8px_24px_-8px_rgb(120_30_50/0.35)]"
      data-out={!!ad.out}
      style={
        {
          left: `${ad.x}%`,
          top: `${ad.y}%`,
          zIndex: ad.z,
          '--r': `${ad.out ? ad.r * 6 : ad.r}deg`,
          '--bx': `${ad.out?.bx ?? 0}px`,
          '--by': `${ad.out?.by ?? 0}px`,
          '--bd': `${ad.out?.d ?? 0}ms`,
        } as React.CSSProperties
      }
    >
      <div className="flex items-center gap-2">
        <span className={cn('size-7 shrink-0 rounded-full bg-gradient-to-br', AVATARS[i % AVATARS.length])} />
        <span className="min-w-0 flex-1 truncate text-xs font-medium">{HANDLES[i % HANDLES.length]}</span>
        <span className="rounded-full bg-neutral-900 px-2 py-0.5 text-[10px] font-medium text-white">{TAGS[i % TAGS.length]}</span>
      </div>
      <p className="mt-2 font-semibold leading-snug">{CLAIMS[i % CLAIMS.length]}</p>
      <div className="mt-1.5 flex items-center justify-between">
        <Stars value={5} />
        <span className="text-[11px] text-muted-foreground">{USED[i % USED.length]}</span>
      </div>
    </div>
  )
}

function RealCard({ r, on, same, children }: { r: (typeof REALS)[number]; on: boolean; same: boolean; children?: React.ReactNode }) {
  return (
    <li className="l1-real relative w-full max-w-72 rounded-2xl border bg-card p-3 text-left text-sm shadow-[0_10px_30px_-12px_rgb(60_40_30/0.3)] sm:w-64" data-on={on} aria-hidden={!on}>
      {children}
      <div className="flex items-center gap-2.5">
        <Mascot fur={furById(r.fur)} size={32} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium">{r.user}</p>
          <Stars value={r.rating} className="size-3" />
        </div>
      </div>
      <p className="mt-1.5 leading-snug">{r.text}</p>
      <p className="mt-1.5 flex flex-wrap gap-1 text-[11px] text-muted-foreground">
        {r.tags.map((t) => (
          <span key={t} className={cn('rounded-full bg-muted px-2 py-0.5 transition-colors duration-500', same && t === MY_SKIN && 'bg-primary text-primary-foreground')}>
            {t}
          </span>
        ))}
      </p>
    </li>
  )
}

export function LandingV1Page() {
  const [size] = useState(momoSize)
  const [act, setAct] = useState<Act>(0)
  const [attitude, setAttitude] = useState<Attitude>('at-ease')
  const [ads, setAds] = useState<Ad[]>([])
  const [line, setLine] = useState<{ words: string[]; at: number } | null>(null)
  const [shout, setShout] = useState<{ id: number; text: string; side: -1 | 1 } | null>(null)
  /** 0: no honest review yet. 1: the first one. 3: all three. */
  const [reals, setReals] = useState<0 | 1 | 3>(0)
  const [points, setPoints] = useState(false)
  const [same, setSame] = useState(false)
  const [ring, setRing] = useState(0)
  const stop = useRef<AbortController | undefined>(undefined)

  const finish = useCallback(() => {
    stop.current?.abort()
    puppetVoice({ kind: 'end' })
    setAds([])
    setLine(null)
    setShout(null)
    setReals(3)
    setPoints(true)
    setSame(true)
    setAttitude('cheer')
    setAct(6)
  }, [])

  const play = useCallback(async () => {
    stop.current?.abort()
    const ac = new AbortController()
    stop.current = ac
    const narrow = window.innerWidth < 640
    const wait = (ms: number) =>
      new Promise<void>((res, rej) => {
        const t = setTimeout(res, ms)
        ac.signal.addEventListener('abort', () => (clearTimeout(t), rej(ABORT)), { once: true })
      })
    const say = async (text: string, hold = 420) => {
      const words = text.split(' ')
      puppetVoice({ kind: 'start' })
      for (let i = 0; i < words.length; i++) {
        setLine({ words, at: i })
        puppetVoice({ kind: 'word', length: words[i].length })
        await wait(200 + words[i].length * 36 + (/[.,?!]$/.test(words[i]) ? 240 : 0))
      }
      puppetVoice({ kind: 'end' })
      await wait(hold)
    }
    let n = 0
    const post = async (count: number, gap: number) => {
      for (let i = 0; i < count; i++) {
        const ad = slot(n++, narrow)
        setAds((a) => [...a, ad])
        await wait(gap)
      }
    }
    let shouts = 0
    const cry = (text: string, side: -1 | 1) => setShout({ id: ++shouts, text, side })

    setAds([])
    setLine(null)
    setShout(null)
    setReals(0)
    setPoints(false)
    setSame(false)

    try {
      // 1. One review, then more.
      setAct(1)
      setAttitude('curious')
      await wait(500)
      await post(1, 500)
      await say('Oh. A review.')
      setAttitude('pleased')
      await say('Five stars. Nice.')
      setAttitude('wow')
      await post(3, 260)
      await say('Five stars. Five stars. Five stars.', 300)

      // 2. All paid, none says how long.
      setAct(2)
      setAttitude('doubtful')
      void post(6, 230).catch(() => {})
      n += 6
      cry('hmm.', 1)
      await say('All gifted. All on day one.')
      setAttitude('unimpressed')
      void post(6, 200).catch(() => {})
      n += 6
      await say('Nobody says how long they used it.')

      // 3. Too many. momo pushes them away.
      setAct(3)
      setAttitude('worried')
      void post(14, 110).catch(() => {})
      n += 14
      cry('again?', -1)
      await say('Too loud. I cannot hear you.', 200)
      setAttitude('peek')
      await wait(900)
      setLine(null)
      setAttitude('determined')
      playGesture('squish')
      await wait(450)
      cry('Enough.', 1)
      playGesture('hop')
      setRing((r) => r + 1)
      const far = Math.max(window.innerWidth, window.innerHeight)
      setAds((all) =>
        all.map((ad) => {
          const dx = ad.x - 50 || 0.5
          const dy = ad.y - 40
          const len = Math.hypot(dx, dy)
          return { ...ad, out: { bx: (dx / len) * far, by: (dy / len) * far, d: Math.round(len * 5) } }
        }),
      )
      await wait(1300)
      setAds([])

      // 4. One honest review.
      setAct(4)
      setAttitude('at-ease')
      await say('There. Quiet.')
      setAttitude('curious')
      await say('Now. Who really used it?', 250)
      setReals(1)
      await wait(700)
      setAttitude('touched')
      await say('Three stars. Eight weeks. No name.')
      setPoints(true)
      setAttitude('love')
      playGesture('wiggle')
      await say('That earns points. Whatever it says.')

      // 5. More of them, with the same skin type.
      setAct(5)
      setReals(3)
      setAttitude('idea')
      await wait(500)
      setSame(true)
      await say('And I show you people with skin like yours.')
      setAttitude('proud')
      await say('Real use. Real skin. No ads.', 700)

      // 6. The way in.
      setLine(null)
      setAttitude('cheer')
      setAct(6)
    } catch (e) {
      if (e !== ABORT) throw e
    }
  }, [])

  useEffect(() => {
    const title = document.title
    document.title = 'momo · honest reviews from real skin'
    // Less motion asked for: show the end of the story. The play button is still there.
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) finish()
    return () => {
      document.title = title
      stop.current?.abort()
      puppetVoice({ kind: 'end' })
    }
  }, [finish])

  // Before the story starts, momo waves now and then.
  useEffect(() => {
    if (act !== 0) return
    const t = setInterval(() => playGesture('wave'), 5000)
    return () => clearInterval(t)
  }, [act])

  const playing = act > 0 && act < 6
  const calm = act >= 4

  return (
    <div className="bg-background">
      <section className="l1-stage" data-act={act}>
        <div className="l1-wash l1-wash-loud" />
        <div className="l1-wash l1-wash-hot" />
        <div className="l1-wash l1-wash-calm" />

        <header className="absolute inset-x-0 top-0 z-50 flex items-center justify-between px-5 pt-[calc(1rem+env(safe-area-inset-top))] md:px-8">
          <Link to="/" className="font-heading text-2xl font-semibold text-[#4a1c27]">
            momo
          </Link>
          <Link to="/" className="rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-sm transition-transform active:scale-[0.97]">
            Open momo
          </Link>
        </header>

        {act === 0 && (
          <div className="l1-fade absolute inset-x-0 top-[calc(4.75rem+env(safe-area-inset-top))] z-20 px-6 text-center">
            <h1 className="font-heading text-[clamp(2rem,6.5vw,3.75rem)] leading-[1.05] font-semibold text-balance text-[#4a1c27]">
              Honest reviews, <em className="text-primary">from real skin.</em>
            </h1>
            <p className="mx-auto mt-2 max-w-md text-sm text-balance text-muted-foreground md:text-base">From people who used the product. Not from people paid to love it.</p>
          </div>
        )}

        {(act === 2 || act === 3) && (
          <div className="l1-chip absolute top-[calc(4.5rem+env(safe-area-inset-top))] left-1/2 z-40 -translate-x-1/2 rounded-full bg-neutral-900 px-4 py-1.5 text-center text-xs whitespace-nowrap text-white shadow-lg">
            <span className="font-semibold tabular-nums">{(ads.length * 173 + 311).toLocaleString('en-US')}</span> reviews · 4.9 stars · <span className="font-semibold">0</span> with time of use
          </div>
        )}

        <div className="l1-ads absolute inset-0" aria-hidden>
          {ads.map((ad) => (
            <AdCard key={ad.id} ad={ad} />
          ))}
        </div>

        <div className="l1-momo" style={act === 0 ? ({ '--momo-top': '52%' } as React.CSSProperties) : undefined}>
          {act === 0 ? (
            <button type="button" onClick={play} className="group relative block cursor-pointer rounded-full outline-offset-8" aria-label="Play the story">
              <Momo3D size={size} attitude={attitude} mood="happy" />
              <span className="absolute -bottom-9 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-sm font-medium whitespace-nowrap shadow-md transition-transform group-hover:scale-105 group-active:scale-95">
                <Play className="size-3.5 fill-primary text-primary" /> Tap momo to play
              </span>
            </button>
          ) : (
            <Momo3D size={size} attitude={attitude} mood={MOOD[attitude] ?? 'calm'} />
          )}
        </div>

        {ring > 0 && <div key={ring} className="l1-ring" />}
        {shout && (
          <div
            key={shout.id}
            className={cn('l1-shout text-[clamp(2rem,8vw,4.5rem)]', act === 3 ? 'text-white [text-shadow:0_3px_0_#8f1f3d]' : 'text-primary')}
            style={
              {
                '--sx': `calc(-50% + ${shout.side * Math.min(size * 0.8, window.innerWidth * 0.26)}px)`,
                '--sy': `calc(-50% - ${size * 0.5}px)`,
                '--sr': `${shout.side * 8}deg`,
              } as React.CSSProperties
            }
          >
            {shout.text}
          </div>
        )}

        {calm && (
          <div className="absolute inset-x-0 top-[47%] z-20 px-6">
            <div className={cn('mb-4 flex items-center justify-center gap-2 transition-opacity duration-500', reals ? 'opacity-100' : 'opacity-0')}>
              <span className="rounded-full border border-dashed border-amber-400 bg-white/70 px-2 py-0.5 text-[11px] text-amber-800">sample reviews</span>
              {same && <span className="l1-chip rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-medium text-primary-foreground">skin like yours</span>}
            </div>
            <ul className="l1-reals justify-items-center sm:flex sm:justify-center sm:gap-3">
              {REALS.map((r, i) => (
                <RealCard key={r.user} r={r} on={reals === 3 || (reals === 1 && i === 1)} same={same}>
                  {i === 1 && points && (
                    <span className="l1-chip absolute -top-3 -right-2 z-10 flex items-center gap-1 rounded-full bg-amber-400 px-2.5 py-1 text-xs font-semibold text-amber-950 shadow-md">
                      <Coins className="size-3.5" /> +{POINTS.review} points
                    </span>
                  )}
                </RealCard>
              ))}
            </ul>
          </div>
        )}

        {line && (
          <p className="absolute bottom-[calc(1.75rem+env(safe-area-inset-bottom))] left-1/2 z-40 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-2xl bg-white/95 px-5 py-2.5 text-center font-heading text-lg leading-snug font-medium shadow-lg md:text-2xl" aria-live="polite">
            {line.words.map((w, i) => (
              <span key={i} className="l1-word" data-on={i <= line.at} data-now={i === line.at}>
                {w}{' '}
              </span>
            ))}
          </p>
        )}

        {act === 6 && (
          <div className="l1-fade absolute inset-x-0 bottom-[calc(1.5rem+env(safe-area-inset-bottom))] z-40 px-6 text-center">
            <h2 className="font-heading text-[clamp(1.5rem,5vw,2.5rem)] leading-tight font-semibold text-[#4a1c27]">Tell momo how it went.</h2>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <Link to="/" className="flex items-center gap-1.5 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground shadow-md transition-transform active:scale-[0.97]">
                Open momo <ArrowRight className="size-4" />
              </Link>
              <Link to="/explore?tab=reviews" className="rounded-full border bg-white px-5 py-2.5 text-sm font-medium transition-transform active:scale-[0.97]">
                Read reviews
              </Link>
              <button type="button" onClick={play} className="flex items-center gap-1.5 rounded-full px-3 py-2.5 text-sm text-muted-foreground hover:text-foreground">
                <RotateCcw className="size-3.5" /> Replay
              </button>
            </div>
          </div>
        )}

        {playing && (
          <button type="button" onClick={finish} className="absolute right-4 bottom-[calc(0.5rem+env(safe-area-inset-bottom))] z-50 rounded-full px-3 py-1 text-xs text-black/50 hover:text-black md:right-8 md:bottom-8 md:text-sm">
            Skip
          </button>
        )}
      </section>

      <section className="mx-auto grid max-w-4xl gap-3 px-5 py-12 sm:grid-cols-3">
        {[
          { icon: EyeOff, title: 'No names', text: 'A review shows a masked name, a skin type, a city, and the weeks of use.' },
          { icon: Coins, title: 'Points for honesty', text: `Each review earns ${POINTS.review} points. Two stars earn the same as five.` },
          { icon: Users, title: 'Skin like yours', text: 'momo shows first the reviews from people with your skin type.' },
        ].map(({ icon: Icon, title, text }) => (
          <div key={title} className="rounded-2xl border bg-card p-4">
            <span className="grid size-10 place-items-center rounded-full bg-accent text-primary">
              <Icon className="size-5" />
            </span>
            <h3 className="mt-3 font-heading text-xl">{title}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{text}</p>
          </div>
        ))}
      </section>
      <footer className="mx-auto max-w-4xl px-5 pb-10 text-xs text-muted-foreground">momo · a skincare companion, not medical advice · the ads in the story are invented, and the reviews are samples</footer>
    </div>
  )
}
