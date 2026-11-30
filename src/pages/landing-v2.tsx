import { useEffect, useRef, useState } from 'react'
import { Play, Volume2, VolumeX } from 'lucide-react'
import { Link } from 'react-router'
import type { Mood } from '@shared/types.ts'
import { Momo3D } from '@/components/momo-3d'
import { createStory, type Story } from '@/lib/landing/story-v2'
import type { Attitude } from '@/lib/momo-attitudes'
import './landing-v2.css'

// The story landing page, at /landing. It has no app header and no tab bar.
// One tap on momo starts the story, and the story plays to its end with no
// input. The engine is /Users/Shared/momo/src/lib/landing/story.ts: this page
// gives it the elements, and shows momo in the pose and the fur it asks for.
// The first version of this page is kept at /landing-v1.

const MUTE_KEY = 'momo.landing.muted'
const HEADLINE = ['Real skin.', 'Real reviews.', 'No ads.']

const momoSize = () => Math.round(Math.max(150, Math.min(300, window.innerWidth - 150, window.innerHeight * 0.3)))

function wasMuted() {
  try {
    return localStorage.getItem(MUTE_KEY) === '1'
  } catch {
    return false
  }
}

export function LandingV2Page() {
  const [size] = useState(momoSize)
  const [playing, setPlaying] = useState(false)
  const [pose, setPose] = useState<{ attitude?: Attitude; mood: Mood }>({ attitude: 'at-ease', mood: 'happy' })
  const [fur, setFur] = useState('sky')
  const [muted, setMuted] = useState(wasMuted)
  const stage = useRef<HTMLElement>(null)
  const world = useRef<HTMLDivElement>(null)
  const cards = useRef<HTMLDivElement>(null)
  const words = useRef<HTMLDivElement>(null)
  const fx = useRef<HTMLCanvasElement>(null)
  const momo = useRef<HTMLDivElement>(null)
  const aura = useRef<HTMLDivElement>(null)
  const caption = useRef<HTMLParagraphElement>(null)
  const heads = useRef<(HTMLSpanElement | null)[]>([])
  const story = useRef<Story | undefined>(undefined)

  useEffect(() => {
    const title = document.title
    document.title = 'momo · real skin, real reviews'
    return () => {
      document.title = title
      story.current?.stop()
      story.current = undefined
    }
  }, [])

  const stop = () => {
    story.current?.stop()
    story.current = undefined
    setPlaying(false)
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
      heads: heads.current.filter((h): h is HTMLSpanElement => !!h),
      size,
      muted,
      onPose: (attitude, mood) => setPose({ attitude, mood }),
      onFur: setFur,
      onEnd: () => {
        story.current = undefined
        setPlaying(false)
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
    <section ref={stage} className="l2-stage">
      <div ref={world} className="l2-world">
        <header className="l2-page absolute inset-x-0 top-0 z-[60] flex items-center justify-between px-5 pt-[calc(1rem+env(safe-area-inset-top))] md:px-10 md:pt-7">
          <Link to="/" className="font-heading text-2xl font-semibold">
            momo
          </Link>
          <div className="flex items-center gap-2">
            <button type="button" onClick={toggleMute} aria-label={muted ? 'Turn the sound on' : 'Turn the sound off'} aria-pressed={muted} className="grid size-9 place-items-center rounded-full text-[#fbeee4]/70 hover:bg-white/10 hover:text-[#fbeee4]">
              {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
            </button>
            <Link to="/" className="rounded-full bg-[#fbeee4] px-4 py-2 text-sm font-medium text-[#2a0d1b] transition-transform active:scale-[0.97]">
              Open momo
            </Link>
          </div>
        </header>

        <div className="l2-page l2-hero">
          <h1>
            {HEADLINE.map((t, i) => (
              <span key={t} ref={(el) => void (heads.current[i] = el)}>
                {t}
                {i < HEADLINE.length - 1 ? ' ' : ''}
              </span>
            ))}
          </h1>
          <p>Tell momo how a product went on your skin. It files the honest reviews and throws out the paid ones.</p>
        </div>

        <div ref={aura} className="l2-aura" style={{ width: size * 2.1, height: size * 2.1 }} />
        <div ref={momo} className="l2-momo">
          {playing ? (
            <Momo3D size={size} fur={fur} attitude={pose.attitude} mood={pose.mood} />
          ) : (
            <button type="button" onClick={play} className="group relative block cursor-pointer rounded-full outline-offset-8" aria-label="Play the story">
              <Momo3D size={size} fur={fur} attitude="at-ease" mood="happy" />
              <span className="l2-hint absolute -bottom-10 left-1/2 flex items-center gap-1.5 rounded-full bg-[#fbeee4] px-3.5 py-1.5 text-sm font-medium whitespace-nowrap text-[#2a0d1b] shadow-lg">
                <Play className="size-3.5 fill-current" /> Tap momo to play
              </span>
            </button>
          )}
        </div>

        <div ref={cards} className="l2-cards" aria-hidden />
        <div ref={words} className="l2-words" aria-hidden />
      </div>

      <canvas ref={fx} className="l2-fx" aria-hidden />
      <p ref={caption} className="l2-caption" aria-live="polite" />

      {playing && (
        <button type="button" onClick={stop} className="absolute right-4 bottom-3 z-[60] rounded-full px-3 py-1 text-xs text-[#fbeee4]/40 hover:text-[#fbeee4] md:right-8 md:bottom-6">
          Stop
        </button>
      )}
      <p className="l2-page absolute bottom-2 left-4 z-[5] text-[10px] text-[#fbeee4]/30 md:left-8">The ads are invented. The reviews are samples.</p>
    </section>
  )
}
