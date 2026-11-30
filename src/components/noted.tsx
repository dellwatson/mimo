import { Check, Minus, Package, PackageMinus, PackagePlus, Star, TrendingDown, TrendingUp } from 'lucide-react'
import { starsOf, type Observation } from '@shared/types.ts'
import { shortName, type Message } from '@/lib/memory'
import { cn } from '@/lib/utils'
import { shareWithToast } from '@/lib/review-toast'
import { postReview } from '@/state/momo'

// What momo heard in the user's message, as small chips under its reply:
// products used, reviews and progress. A review heard in a story stays private
// until the user taps Post. The points for it never depend on what it says.

const USE = { uses: { icon: Package, word: 'Uses' }, started: { icon: PackagePlus, word: 'Started' }, stopped: { icon: PackageMinus, word: 'Stopped' } } as const
// The trend is the user's own report. It is shown as an arrow, in neutral colors.
const TREND = { better: { icon: TrendingUp, word: 'better' }, same: { icon: Minus, word: 'the same' }, worse: { icon: TrendingDown, word: 'worse' } } as const

const CHIP = 'inline-flex max-w-full items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-[11px] text-accent-foreground'

function Chip({ o, posted, onPost }: { o: Observation; posted: boolean; onPost: () => void }) {
  if (o.kind === 'product_use') {
    const { icon: Icon, word } = USE[o.change]
    return (
      <li className={CHIP}>
        <Icon className="size-3 shrink-0" aria-hidden />
        <span className="truncate">
          {word} {shortName(o.product)}
        </span>
      </li>
    )
  }
  if (o.kind === 'progress') {
    const { icon: Icon, word } = TREND[o.trend]
    return (
      <li className={CHIP} title={o.since ? `Since ${o.since}` : undefined}>
        <Icon className="size-3 shrink-0" aria-label={`You said: ${word}`} />
        <span className="truncate">{o.what}</span>
      </li>
    )
  }
  return (
    <li className={CHIP} title={o.quote}>
      <Star className="size-3 shrink-0" aria-hidden />
      <span className="truncate">
        {shortName(o.product)} · {starsOf(o.sentiment)}/5
      </span>
      {posted ? (
        <span className="inline-flex items-center gap-0.5 font-medium text-primary">
          <Check className="size-3" aria-hidden /> Posted
        </span>
      ) : (
        <button type="button" onClick={onPost} className="rounded-full bg-primary px-1.5 font-medium text-primary-foreground hover:opacity-90">
          Post review
        </button>
      )}
    </li>
  )
}

export function Noted({ m, className }: { m: Pick<Message, 'id' | 'noted' | 'posted'>; className?: string }) {
  if (!m.noted?.length) return null
  return (
    <ul className={cn('flex flex-wrap gap-1', className)} aria-label="What momo noted">
      {m.noted.map((o, i) => (
        <Chip key={i} o={o} posted={!!m.posted?.includes(i)} onPost={() => void shareWithToast(async () => postReview(m.id, i))} />
      ))}
    </ul>
  )
}
