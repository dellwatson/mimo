import { Apple, Cake, Candy, Cherry, Cookie, Croissant, CupSoda, Leaf, Loader2, Sparkles, Utensils } from 'lucide-react'
import { Link } from 'react-router'
import { FREE_TALKS, TREATS } from '@shared/shop.ts'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useBuy } from '@/lib/use-buy'
import { cn } from '@/lib/utils'
import { useMomo, useTalksLeft } from '@/state/momo'

// Treats feed momo. Every AI turn (chat, voice, live camera, review) eats one talk; momo has
// FREE_TALKS each day, and treats add more. A hungry momo waits for a snack: the chat and the mic
// are replaced by the panel below. Rules and prices: /Users/Shared/momo/.claude/worktrees/mimo-firebase/shared/shop.ts.

const TREAT_ICON: Record<string, typeof Cookie> = {
  'rice-cracker': Cookie,
  'mochi-snack': Candy,
  'fruit-cup': Apple,
  boba: CupSoda,
  'matcha-treat': Leaf,
  'strawberry-daifuku': Cherry,
  'honey-toast': Croissant,
  'party-cake': Cake,
}

export function TreatIcon({ id, className }: { id: string; className?: string }) {
  const Icon = TREAT_ICON[id] ?? Sparkles
  return <Icon className={className} />
}

/** The treats, each with its price and the talks it gives. */
export function TreatGrid({ className }: { className?: string }) {
  const points = useMomo((s) => s.account?.points ?? 0)
  const { busy, buy } = useBuy()
  return (
    <ul className={cn('grid grid-cols-4 gap-2', className)}>
      {TREATS.map((t) => (
        <li key={t.id}>
          <button
            type="button"
            disabled={points < t.price || !!busy}
            onClick={() => void buy(t.id, `momo loved the ${t.name.toLowerCase()}: +${t.talks} talks`)}
            className="flex w-full flex-col items-center gap-0.5 rounded-2xl border bg-card px-1 py-2 text-[11px] hover:border-primary/40 disabled:opacity-45 disabled:hover:border-border"
            aria-label={`${t.name}: ${t.price} points, ${t.talks} talks`}
          >
            {busy === t.id ? <Loader2 className="size-7 animate-spin text-primary" /> : <TreatIcon id={t.id} className="size-7 text-primary" />}
            <span className="line-clamp-1 font-medium">{t.name}</span>
            <span className="text-emerald-700">+{t.talks} talks</span>
            <span className="text-muted-foreground">{t.price} pts</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** Shown in place of the chat input and the mic while momo is hungry. */
export function HungryPanel({ className }: { className?: string }) {
  const points = useMomo((s) => s.account?.points ?? 0)
  return (
    <div className={cn('space-y-3 rounded-3xl border border-amber-200 bg-amber-50/70 p-4 text-center dark:border-amber-900 dark:bg-amber-950/30', className)} role="status">
      <div>
        <p className="font-heading text-xl">momo is hungry</p>
        <p className="text-sm text-muted-foreground">A snack gives momo more talks. Your free {FREE_TALKS} talks come back tomorrow.</p>
      </div>
      <TreatGrid />
      <p className="text-xs text-muted-foreground">
        {points} points.{' '}
        <Link to="/shop" className="underline underline-offset-2">
          Shop
        </Link>{' '}
        · Subscription auto-feed: coming soon
      </p>
    </div>
  )
}

/** Talks left, next to the points in the header. Amber when momo is about to be hungry. */
export function TalksChip() {
  const left = useTalksLeft()
  const low = left <= 2
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Link to="/shop" />}
        className={cn('flex items-center gap-1 rounded-full border bg-card px-2.5 py-1 text-sm font-medium tabular-nums hover:border-primary/40', low && 'border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200')}
        aria-label={`${left} talks left. Open the shop for treats`}
      >
        <Utensils className="size-4" /> {left}
      </TooltipTrigger>
      <TooltipContent>{left ? `${left} talks left. Each chat, voice or live turn eats one.` : 'momo is hungry. A treat gives more talks.'}</TooltipContent>
    </Tooltip>
  )
}
