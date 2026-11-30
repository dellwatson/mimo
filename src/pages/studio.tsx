import { useEffect, useMemo, useRef, useState } from 'react'
import { MOODS, type Mood } from '@shared/types.ts'
import { Momo3D } from '@/components/momo-3d'
import { ATTITUDE_MIX, ATTITUDE_NAMES, LAYERS, LAYER_NAMES, partOf, type Attitude, type Layer } from '@/lib/momo-attitudes'
import type { Pose } from '@/lib/momo-pose'
import { DEMO_SCORE, playScore, type Cue } from '@/lib/momo-score'
import { LOOKS, type Look } from '@/lib/momo2d/scene'
import { ACCESSORIES } from '@/lib/momo3d/accessories'
import { FURS } from '@/lib/momo3d/furs'
import { canSpeak, speak, stopSpeaking } from '@/lib/speech'
import { cn } from '@/lib/utils'
import { playGesture, type Gesture } from '@/state/mascot'

// The momo studio: every control of the character on one page. Open /studio;
// it has no link in the navigation. The 2D momo is the main view, and the 3D
// model can stand next to it on the same pose.
//
//   Poses   whole attitudes, and the parts each one is mixed from
//   Parts   one part for each layer (hands, eyes, brows, mouth, body, marks)
//   Tune    each pose value on a slider
//   Styles  the looks of the 2D drawing
//   Design  fur color and accessories
//   Motion  mood, gestures, thinking, voice
//   Puppet  the pointer moves momo
// The score on the left plays cues on a time line.

const TABS = ['Poses', 'Parts', 'Tune', 'Styles', 'Design', 'Motion', 'Puppet'] as const
type Tab = (typeof TABS)[number]
const GESTURES: Gesture[] = ['hop', 'wiggle', 'wave', 'squish', 'nod', 'droop', 'perk']

/** Each pose value with the range of its slider. */
const TUNE: [keyof Pose, number, number][] = [
  ['y', 0, 0.4], ['squash', -0.15, 0.25], ['lean', -0.2, 0.2], ['tilt', -0.3, 0.3], ['turn', -0.5, 0.5],
  ['armL', -0.4, 1.5], ['armR', -0.4, 1.5],
  ['handLF', 0, 1], ['handLX', -1.3, 0.2], ['handLY', -0.9, 0.9], ['handRF', 0, 1], ['handRX', -0.2, 1.3], ['handRY', -0.9, 0.9],
  ['eyeOpen', 0, 1.2], ['eyeSize', 0.7, 1.3], ['pupil', 0.4, 1.3], ['lookX', -1, 1], ['lookY', -1, 1],
  ['lid', 0, 1], ['lidTilt', -0.5, 0.5], ['eyeSmile', 0, 1], ['wink', -1, 1],
  ['browY', -0.05, 0.06], ['browTilt', -0.5, 0.5], ['browL', -0.03, 0.06],
  ['smile', 0, 1.3], ['frown', 0, 1], ['open', 0, 1.2], ['oh', 0, 1], ['mouthX', -0.1, 0.1], ['mouthTilt', -0.4, 0.4],
  ['blush', 0, 1.3], ['sweat', 0, 1], ['tear', 0, 1], ['sparkle', 0, 1],
]

const chip = 'rounded-full border bg-card px-2.5 py-1 text-xs hover:border-primary/40'
const chipOn = 'border-primary bg-primary text-primary-foreground'

function Chips<T extends string>({ items, value, onPick }: { items: readonly T[]; value?: T | readonly T[]; onPick: (v: T) => void }) {
  const on = (v: T) => (Array.isArray(value) ? value.includes(v) : v === value)
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((v) => (
        <button key={v} type="button" onClick={() => onPick(v)} className={cn(chip, on(v) && chipOn)}>
          {v}
        </button>
      ))}
    </div>
  )
}

const cueText = (c: Cue) =>
  [c.attitude === null ? 'attitude: none' : c.attitude && `attitude: ${c.attitude}`, c.gesture && `gesture: ${c.gesture}`, c.look && `look: ${c.look}`, c.mood && `mood: ${c.mood}`].filter(Boolean).join(', ')

export function StudioPage() {
  const [tab, setTab] = useState<Tab>('Poses')
  const [mood, setMood] = useState<Mood>('happy')
  const [attitude, setAttitude] = useState<Attitude>()
  const [parts, setParts] = useState<Partial<Record<Layer, string>>>({})
  const [tune, setTune] = useState<Partial<Pose>>({})
  const [puppet, setPuppet] = useState<Partial<Pose>>({})
  const [look, setLook] = useState<Look>('soft')
  const [fur, setFur] = useState(FURS[0].id)
  const [wear, setWear] = useState<string[]>([])
  const [thinking, setThinking] = useState(false)
  const [both, setBoth] = useState(false)
  const [cue, setCue] = useState(-1)
  const stop = useRef<() => void>(undefined)

  // One pose object for the renderers: the parts, then the sliders, then the puppet.
  const pose = useMemo<Partial<Pose>>(
    () => Object.assign({}, ...LAYER_NAMES.map((l) => (parts[l] ? partOf(parts[l]) : {})), tune, tab === 'Puppet' ? puppet : {}),
    [parts, tune, puppet, tab],
  )

  const reset = () => {
    setAttitude(undefined)
    setParts({})
    setTune({})
    setPuppet({})
  }

  const endScore = () => {
    stop.current?.()
    stop.current = undefined
    setCue(-1)
  }
  const play = () => {
    endScore()
    reset()
    stop.current = playScore(
      DEMO_SCORE,
      (c, i) => {
        setCue(i)
        if (c.attitude !== undefined) setAttitude(c.attitude ?? undefined)
        if (c.look) setLook(c.look)
        if (c.mood) setMood(c.mood)
        if (c.gesture) playGesture(c.gesture)
      },
      endScore,
    )
  }
  useEffect(() => () => stop.current?.(), [])

  /** Puppet: the pointer on the stage moves the eyes, the turn and the tilt. A press opens the mouth. */
  const onStage = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tab !== 'Puppet') return
    const r = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width) * 2 - 1
    const y = -(((e.clientY - r.top) / r.height) * 2 - 1)
    setPuppet({ lookX: x, lookY: y, turn: x * 0.35, tilt: x * 0.12, lean: -y * 0.1, ...(e.buttons ? { open: 0.9, smile: 0.9 } : {}) })
  }

  const mix = attitude ? ATTITUDE_MIX[attitude] : []

  return (
    <div className="mx-auto grid max-w-6xl gap-4 px-4 py-5 lg:grid-cols-[15rem_1fr_22rem]">
      {/* Score */}
      <aside className="order-3 space-y-2 lg:order-1">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium">Score</h2>
          <button type="button" onClick={cue >= 0 || stop.current ? endScore : play} className={cn(chip, 'px-3')}>
            {cue >= 0 ? 'Stop' : 'Play'}
          </button>
        </div>
        <ol className="max-h-[28rem] overflow-auto rounded-lg border bg-card p-1 font-mono text-[11px] leading-5">
          {DEMO_SCORE.map((c, i) => (
            <li key={i} className={cn('flex gap-2 rounded px-1.5', i === cue && 'bg-amber-200/70 text-foreground')}>
              <span className="w-9 shrink-0 text-right text-muted-foreground">{c.at.toFixed(1)}</span>
              <span>{cueText(c)}</span>
            </li>
          ))}
        </ol>
      </aside>

      {/* Stage */}
      <section className="order-1 space-y-3 lg:order-2">
        <div className="flex flex-wrap items-end justify-center gap-4" onPointerMove={onStage} onPointerDown={onStage} onPointerUp={onStage}>
          <Momo3D renderer="2d" size={320} look={look} mood={mood} attitude={attitude} pose={pose} fur={fur} wear={wear} thinking={thinking} />
          {both && <Momo3D renderer="3d" size={320} mood={mood} attitude={attitude} pose={pose} fur={fur} wear={wear} thinking={thinking} />}
        </div>
        <p className="min-h-5 text-center font-mono text-xs text-muted-foreground">{attitude ? `${attitude} = ${mix.length ? mix.join(' + ') : 'own values'}` : `mood: ${mood}`}</p>
        <div className="flex flex-wrap items-center justify-center gap-3 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={both} onChange={(e) => setBoth(e.target.checked)} /> Compare with 3D
          </label>
          <button type="button" onClick={reset} className={cn(chip, 'px-3')}>
            Reset pose
          </button>
        </div>
      </section>

      {/* Controls */}
      <section className="order-2 space-y-3 lg:order-3">
        <div className="flex flex-wrap gap-1 border-b pb-2">
          {TABS.map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} className={cn('rounded-md px-2.5 py-1 text-sm', t === tab ? 'bg-foreground text-background' : 'hover:bg-muted')}>
              {t}
            </button>
          ))}
        </div>

        {tab === 'Poses' && <Chips items={ATTITUDE_NAMES} value={attitude} onPick={(a) => setAttitude(a === attitude ? undefined : a)} />}

        {tab === 'Parts' && (
          <div className="space-y-3">
            {LAYER_NAMES.map((l) => (
              <div key={l} className="space-y-1.5">
                <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{l}</h3>
                <Chips items={Object.keys(LAYERS[l])} value={parts[l]} onPick={(p) => setParts((s) => ({ ...s, [l]: s[l] === p ? undefined : p }))} />
              </div>
            ))}
          </div>
        )}

        {tab === 'Tune' && (
          <div className="grid max-h-[30rem] grid-cols-[5.5rem_1fr_2.5rem] items-center gap-x-2 gap-y-1 overflow-auto pr-1 font-mono text-[11px]">
            {TUNE.map(([key, min, max]) => (
              <label key={key} className="contents">
                <span className={cn(tune[key] === undefined && 'text-muted-foreground')}>{key}</span>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={(max - min) / 100}
                  value={tune[key] ?? Math.min(max, Math.max(min, 0))}
                  onChange={(e) => setTune((s) => ({ ...s, [key]: Number(e.target.value) }))}
                  onDoubleClick={() => setTune(({ [key]: _, ...s }) => s)}
                />
                <span className="text-right">{tune[key]?.toFixed(2) ?? ''}</span>
              </label>
            ))}
          </div>
        )}

        {tab === 'Styles' && <Chips items={LOOKS} value={look} onPick={setLook} />}

        {tab === 'Design' && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {FURS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-label={f.name}
                  title={f.name}
                  onClick={() => setFur(f.id)}
                  className={cn('size-8 rounded-full border-2', f.id === fur ? 'border-foreground' : 'border-transparent')}
                  style={{ background: `linear-gradient(135deg, ${f.tip}, ${f.root})` }}
                />
              ))}
            </div>
            <Chips items={ACCESSORIES.map((a) => a.id)} value={wear} onPick={(id) => setWear((w) => (w.includes(id) ? w.filter((x) => x !== id) : [...w, id]))} />
          </div>
        )}

        {tab === 'Motion' && (
          <div className="space-y-3">
            <Chips items={MOODS} value={mood} onPick={setMood} />
            <Chips items={GESTURES} onPick={playGesture} />
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => setThinking((t) => !t)} className={cn(chip, thinking && chipOn)}>
                thinking
              </button>
              {canSpeak() && (
                <>
                  <button type="button" onClick={() => void speak('Hello! I am momo. Tell me how your skin feels today, and I will remember it.')} className={chip}>
                    say a line
                  </button>
                  <button type="button" onClick={stopSpeaking} className={chip}>
                    stop voice
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {tab === 'Puppet' && <p className="text-sm text-muted-foreground">Move the pointer over momo. Press to open the mouth.</p>}
      </section>
    </div>
  )
}
