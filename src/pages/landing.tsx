import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Play, Volume2, VolumeX } from 'lucide-react'
import { Link } from 'react-router'
import type { Mood } from '@shared/types.ts'
import { Momo3D } from '@/components/momo-3d'
import { GeminiNote } from '@/components/gemini-note'
import { AUTH_ON, retrySignIn, signIn, signOut, useSession } from '@/lib/auth/session'
import { MOBILE_APP } from '@/lib/platform'
import { onVoiceProblem, speak, stopSpeaking } from '@/lib/speech'
import { createStory, type Story } from '@/lib/landing/story'
import type { Attitude } from '@/lib/momo-attitudes'
import './landing.css'

// The story landing page, at /landing. It has no app header and no tab bar.
// One tap on momo starts the story, and the story plays to its end with no
// input. The engine is /Users/Shared/momo/src/lib/landing/story.ts: this page
// gives it the elements, and shows momo in the pose it asks for.
// Earlier versions of this page are kept at /landing-v1 and /landing-v2.

const MUTE_KEY = 'momo.landing.muted'

function momoSize() {
  const w = window.innerWidth
  const h = window.innerHeight
  const fit = w < 640 ? Math.min(w * 0.46, h * 0.24) : Math.min(w * 0.3, h * 0.38)
  return Math.round(Math.max(w < 640 ? 130 : 160, Math.min(400, fit)))
}

function wasMuted() {
  try {
    return localStorage.getItem(MUTE_KEY) === '1'
  } catch {
    return false
  }
}

/** Top right: Sign in (Firebase Authentication, or the local test user), or Open mimo once signed in. */
function EnterButton() {
  const { status, note, error } = useSession()
  const cls = 'rounded-full bg-[#fbeee4] px-4 py-2 text-sm font-medium text-[#2a0d1b] transition-transform active:scale-[0.97] disabled:opacity-60'
  if (!AUTH_ON || status === 'signed-in')
    return (
      <Link to="/" className={cls}>
        Open mimo
      </Link>
    )
  if (error && status === 'loading')
    return (
      <button type="button" onClick={retrySignIn} className={cls}>
        Try again
      </button>
    )
  return (
    <button type="button" onClick={signIn} disabled={status === 'loading'} className={cls}>
      {status === 'loading' ? (note ? `${note[0].toUpperCase()}${note.slice(1)}…` : 'Loading…') : 'Sign in'}
    </button>
  )
}

/** What mimo says while the account is made, one line every few seconds. */
const WAIT_LINES = [
  "Yay, you're in! Give me a moment. I'm making your account.",
  "Almost there. I'm setting up your points, so every honest review counts.",
  'Still on it. Thank you for waiting!',
]
const WAIT_STEP_MS = 9000

/**
 * mimo's words above its head while the account is made, in the landing voice.
 * After the Google redirect the page has had no tap yet, and browsers keep sound off until one:
 * the words show at once, and the voice plays after the first tap.
 */
function WaitingWords({ muted }: { muted: boolean }) {
  const [i, setI] = useState(0)
  const [needTap, setNeedTap] = useState(false)
  const line = WAIT_LINES[i]

  useEffect(() => onVoiceProblem(() => setNeedTap(true)), [])
  useEffect(() => {
    if (!muted) void speak(line)
    const next = setTimeout(() => setI((n) => Math.min(n + 1, WAIT_LINES.length - 1)), WAIT_STEP_MS)
    return () => clearTimeout(next)
  }, [line, muted])
  useEffect(() => () => stopSpeaking(), [])

  return (
    <button
      type="button"
      onClick={() => {
        setNeedTap(false)
        if (!muted) void speak(line)
      }}
      aria-live="polite"
      className="absolute bottom-full left-1/2 z-[61] mb-5 w-[min(80vw,22rem)] -translate-x-1/2 rounded-3xl bg-[#fbeee4] px-4 py-3 text-center text-sm leading-snug text-[#2a0d1b] shadow-lg"
    >
      {line}
      {needTap && !muted && <span className="mt-1 block text-xs text-[#2a0d1b]/60">Tap to hear mimo</span>}
    </button>
  )
}

/** Why sign-in cannot finish, under the header, with a way out. */
function AuthNotice() {
  const { status, error } = useSession()
  if (!error) return null
  return (
    <div role="alert" className="absolute inset-x-4 top-[calc(4.5rem+env(safe-area-inset-top))] z-[60] mx-auto max-w-md rounded-2xl bg-[#fbeee4] px-4 py-3 text-sm text-[#2a0d1b] shadow-lg md:top-20">
      <p>{error}</p>
      {status === 'loading' && (
        <div className="mt-2 flex gap-3 text-xs font-medium">
          <button type="button" onClick={retrySignIn} className="underline underline-offset-2">
            Try again
          </button>
          <button type="button" onClick={() => void signOut()} className="underline underline-offset-2">
            Sign out
          </button>
        </div>
      )}
    </div>
  )
}

export function LandingPage() {
  const { status, note, error } = useSession()
  const waiting = AUTH_ON && status === 'loading' && note === 'making your account' && !error
  // Phones and the apps: the landing page is the onboarding, and one big button goes to the sign-in screen.
  const getStarted = AUTH_ON && status === 'signed-out'
  const [size] = useState(momoSize)
  const [playing, setPlaying] = useState(false)
  const [pose, setPose] = useState<{ attitude?: Attitude; mood: Mood }>({ attitude: 'at-ease', mood: 'happy' })
  const [muted, setMuted] = useState(wasMuted)
  const stage = useRef<HTMLElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const cards = useRef<HTMLDivElement>(null)
  const words = useRef<HTMLDivElement>(null)
  const fx = useRef<HTMLCanvasElement>(null)
  const momo = useRef<HTMLDivElement>(null)
  const aura = useRef<HTMLDivElement>(null)
  const caption = useRef<HTMLParagraphElement>(null)
  const story = useRef<Story | undefined>(undefined)

  useEffect(() => {
    const title = document.title
    document.title = 'mimo · one answer, made for your skin'
    return () => {
      document.title = title
      story.current?.stop()
      story.current = undefined
    }
  }, [])

  const reset = () => {
    story.current = undefined
    setPlaying(false)
    setPose({ attitude: 'at-ease', mood: 'happy' })
  }
  const stop = () => {
    story.current?.stop()
    reset()
  }

  const play = () => {
    if (story.current || !stage.current) return
    setPlaying(true)
    story.current = createStory({
      stage: stage.current,
      world: world.current!,
      cards: cards.current!,
      words: words.current!,
      fx: fx.current!,
      momo: momo.current!,
      aura: aura.current!,
      caption: caption.current!,
      size,
      muted,
      onPose: (attitude, mood) => setPose({ attitude, mood }),
      // In the iOS and Android apps the story is the first-run onboarding: it ends at the sign-in screen.
      onEnd: () => {
        reset()
        if (MOBILE_APP && AUTH_ON) signIn()
      },
    })
    // In development, the console can step the story: __story.advance(10).
    if (import.meta.env.DEV) (window as unknown as { __story?: Story }).__story = story.current
  }

  const toggleMute = () => {
    const next = !muted
    setMuted(next)
    story.current?.setMuted(next)
    try {
      localStorage.setItem(MUTE_KEY, next ? '1' : '0')
    } catch {
      // Private mode: the choice lasts for this visit only.
    }
  }

  return (
    <section ref={stage} className="ld-stage" data-playing={playing} style={{ '--ms': `${size}px` } as CSSProperties}>
      <div ref={world} className="ld-world">
        <header className="absolute inset-x-0 top-0 z-[60] flex items-center justify-between px-5 pt-[calc(1rem+env(safe-area-inset-top))] md:px-10 md:pt-7">
          <Link to="/" className="font-heading text-2xl font-semibold">
            mimo
          </Link>
          <div className="flex items-center gap-2">
            <button type="button" onClick={toggleMute} aria-label={muted ? 'Turn the sound on' : 'Turn the sound off'} aria-pressed={muted} className="grid size-9 place-items-center rounded-full text-[#fbeee4]/70 hover:bg-white/10 hover:text-[#fbeee4]">
              {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
            </button>
            {/* On a phone the big button at the bottom signs in, so the small one shows only once signed in. */}
            <span className={getStarted ? 'max-md:hidden' : undefined}>
              <EnterButton />
            </span>
          </div>
        </header>
        <AuthNotice />
        {!playing && !error && (
          <GeminiNote dark className="absolute top-[calc(4.5rem+env(safe-area-inset-top))] left-1/2 z-[55] w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 md:top-20" />
        )}

        <div className="ld-hero">
          <h1>
            <span>One product.</span> <span>A thousand opinions.</span> <span>One answer for you.</span>
          </h1>
        </div>

        <div className="ld-lane ld-lane-yt">YouTube</div>
        <div className="ld-lane ld-lane-ig">Instagram</div>
        <div className="ld-lane ld-lane-x">X</div>

        <div ref={aura} className="ld-aura" style={{ width: size * 2.2, height: size * 2.2 }} />
        <div ref={momo} className="ld-momo">
          {waiting && !playing && <WaitingWords muted={muted} />}
          {playing ? (
            <Momo3D size={size} fur="sky" attitude={pose.attitude} mood={pose.mood} />
          ) : (
            <button type="button" onClick={play} className="group relative block cursor-pointer rounded-full outline-offset-8" aria-label="Play the story">
              <Momo3D size={size} fur="sky" attitude="at-ease" mood={waiting ? 'excited' : 'happy'} />
              <span className="ld-hint absolute -bottom-9 left-1/2 flex items-center gap-1.5 rounded-full bg-[#fbeee4] px-3.5 py-1.5 text-sm font-medium whitespace-nowrap text-[#2a0d1b] shadow-lg">
                <Play className="size-3.5 fill-current" /> Tap momo to play
              </span>
            </button>
          )}
        </div>

        <div ref={cards} className="ld-cards" aria-hidden />
        <div ref={words} className="ld-words" aria-hidden />
        <p ref={caption} className="ld-caption" aria-live="polite" />
      </div>

      <canvas ref={fx} className="ld-fx" aria-hidden />

      {getStarted && !playing && (
        <button
          type="button"
          onClick={signIn}
          className="absolute inset-x-5 bottom-[calc(2rem+env(safe-area-inset-bottom))] z-[60] mx-auto block h-12 max-w-sm rounded-full bg-[#fbeee4] text-base font-medium text-[#2a0d1b] shadow-lg transition-transform active:scale-[0.98] md:hidden"
        >
          Get started
        </button>
      )}
      {playing && (
        <button type="button" onClick={stop} className="absolute right-4 bottom-3 z-[60] rounded-full px-3 py-1 text-xs text-[#fbeee4]/40 hover:text-[#fbeee4] md:right-8 md:bottom-6">
          Stop
        </button>
      )}
      <p className="absolute bottom-[calc(0.5rem+env(safe-area-inset-bottom))] left-4 z-[5] text-[10px] text-[#fbeee4]/30 md:left-8">The product, the reviews and the notes are invented samples.</p>
    </section>
  )
}
