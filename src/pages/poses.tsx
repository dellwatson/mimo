import { useState } from 'react'
import { MOODS, type Mood } from '@shared/types.ts'
import { Momo3D } from '@/components/momo-3d'
import { ATTITUDE_NAMES, type Attitude } from '@/lib/momo-attitudes'
import { cn } from '@/lib/utils'
import { playGesture, type Gesture } from '@/state/mascot'

// A trial page for the 2D momo and the attitudes (src/lib/momo-attitudes.ts).
// It has no link in the navigation: open /poses. The 3D momo is next to the
// 2D one, so the two can be compared on the same pose.

const GESTURES: Gesture[] = ['hop', 'wiggle', 'wave', 'squish', 'nod', 'droop', 'perk']

function Chips<T extends string>({ items, value, onPick }: { items: readonly T[]; value?: T; onPick: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((v) => (
        <button
          key={v}
          type="button"
          onClick={() => onPick(v)}
          className={cn('rounded-full border bg-card px-3 py-1 text-sm hover:border-primary/40', v === value && 'border-primary bg-primary text-primary-foreground')}
        >
          {v}
        </button>
      ))}
    </div>
  )
}

export function PosesPage() {
  const [mood, setMood] = useState<Mood>('happy')
  const [attitude, setAttitude] = useState<Attitude>()
  const [both, setBoth] = useState(false)
  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 py-6">
      <div className="flex flex-wrap items-end justify-center gap-6">
        <figure className="text-center">
          <Momo3D renderer="2d" size={280} mood={mood} attitude={attitude} />
          <figcaption className="text-xs text-muted-foreground">2D</figcaption>
        </figure>
        {both && (
          <figure className="text-center">
            <Momo3D renderer="3d" size={280} mood={mood} attitude={attitude} />
            <figcaption className="text-xs text-muted-foreground">3D</figcaption>
          </figure>
        )}
      </div>
      <label className="flex items-center justify-center gap-2 text-sm">
        <input type="checkbox" checked={both} onChange={(e) => setBoth(e.target.checked)} /> Compare with 3D
      </label>
      <section className="space-y-2">
        <h2 className="text-sm font-medium">Attitude</h2>
        <Chips items={ATTITUDE_NAMES} value={attitude} onPick={(a) => setAttitude(a === attitude ? undefined : a)} />
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-medium">Mood</h2>
        <Chips items={MOODS} value={mood} onPick={setMood} />
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-medium">Gesture</h2>
        <Chips items={GESTURES} onPick={playGesture} />
      </section>
    </div>
  )
}
