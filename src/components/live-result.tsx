import { useState } from 'react'
import type { ReviewResult } from '@/lib/memory'
import { BookmarkPlus, CheckCircle2, Clock, Keyboard, RotateCcw, Star, X } from 'lucide-react'
import { PRODUCT_BY_ID } from '@shared/catalog.ts'
import { ProductImage } from '@/components/product-image'
import { InlineOrb } from '@/components/thinking'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { pickInstead, typeInstead } from '@/lib/live/result'
import { useLive, type Candidate } from '@/lib/live/session'
import { shareReview, useMomo } from '@/state/momo'

// What momo knows after the live camera turns off: the product, its place on the shelf, its
// ingredients and recent reviews, and the other products it could be. Products and pictures
// first; the long words stay in the chat. Logic: /Users/Shared/momo/.claude/worktrees/mimo-firebase/src/lib/live/result.ts.

const SOURCE: Record<string, string> = { read: 'Read on the label', web: 'Found on the web', catalog: 'Key ingredients' }

export function LiveResult({ onRescan, onClose }: { onRescan: () => void; onClose: () => void }) {
  const r = useLive((s) => s.result)
  const shelfItem = useMomo((s) => (r?.itemId ? s.shelf.find((i) => i.id === r.itemId) : undefined))
  const [typing, setTyping] = useState(false)
  const [typed, setTyped] = useState('')
  if (!r) return null
  const c = r.product

  // Ingredients: what momo read on the label, else what the web lookup found, else momo's catalog.
  const known = c.productId ? PRODUCT_BY_ID.get(c.productId) : undefined
  const [ingredients, from] = r.ingredientsRead.length
    ? [r.ingredientsRead, 'read']
    : shelfItem?.ingredients?.length
      ? [shelfItem.ingredients, 'web']
      : known
        ? [known.keyIngredients, 'catalog']
        : [[], '']
  const reviews = r.reviews ?? []
  const avg = reviews.length ? reviews.reduce((n, x) => n + x.rating, 0) / reviews.length : 0

  return (
    <div className="space-y-3 p-3 md:space-y-4 md:p-4">
      <div className="flex items-start gap-3 md:gap-4">
        <div className="relative size-24 shrink-0 overflow-hidden rounded-2xl bg-neutral-900 md:size-32">
          {r.photo ? <img src={r.photo} alt="" className="size-full object-cover" /> : <ProductImage item={{ brand: c.brand, name: c.name, category: c.category ?? 'moisturizer', productId: c.productId }} className="size-full" />}
          {r.photo && (
            <div className="absolute bottom-1 right-1 size-9 overflow-hidden rounded-lg border-2 border-white shadow md:size-11">
              <ProductImage item={{ brand: c.brand, name: c.name, category: c.category ?? 'moisturizer', productId: c.productId }} size="sm" className="size-full" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs text-muted-foreground">{c.brand || 'Unknown brand'}</p>
          <h3 className="font-heading text-xl leading-tight md:text-2xl">{c.name}</h3>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
            {r.wasNew === true && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 font-medium text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
                <BookmarkPlus className="size-3.5" /> Added to your shelf
              </span>
            )}
            {r.wasNew === false && (
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 font-medium text-sky-900 dark:bg-sky-950 dark:text-sky-100">
                <Clock className="size-3.5" /> On your shelf {r.since}
              </span>
            )}
            {!!reviews.length && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-100">
                <Star className="size-3.5 fill-current" /> {avg.toFixed(1)} · {reviews.length}
              </span>
            )}
          </div>
        </div>
        <Button variant="ghost" size="icon-sm" className="-mr-1 -mt-1 rounded-full" onClick={onClose} aria-label="Close">
          <X />
        </Button>
      </div>

      {/* The question the person asked while showing it: momo thinks with their skin and routine, then answers. */}
      {r.question && r.followUp && (
        <div className="rounded-2xl border border-violet-200 bg-violet-50/70 p-3 dark:border-violet-900 dark:bg-violet-950/40">
          <p className="line-clamp-1 text-xs italic text-muted-foreground">“{r.question}”</p>
          {r.followUp === 'thinking' ? (
            <p className="mt-1.5 flex items-center gap-2 text-sm font-medium">
              <InlineOrb state="searching" /> Checking your skin type and routine…
            </p>
          ) : (
            <p className="mt-1.5 line-clamp-4 text-sm leading-snug">{r.answer ?? 'The answer is in the chat.'}</p>
          )}
        </div>
      )}

      <QuickReview c={c} />

      {ingredients.length > 0 && (
        <div>
          <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{SOURCE[from]}</p>
          <div className="flex flex-wrap gap-1">
            {ingredients.slice(0, 8).map((x) => (
              <span key={x} className="rounded-full border bg-card px-2 py-0.5 text-xs">
                {x}
              </span>
            ))}
            {ingredients.length > 8 && <span className="px-1 py-0.5 text-xs text-muted-foreground">+{ingredients.length - 8}</span>}
          </div>
        </div>
      )}

      {r.reviewsState === 'loading' && <div className="h-16 animate-pulse rounded-2xl bg-muted" />}
      {reviews.length > 0 && (
        <div>
          <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Recent reviews</p>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {reviews.slice(0, 3).map((v) => (
              <div key={v.id} className="w-56 shrink-0 rounded-2xl border bg-card p-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="truncate">
                    {v.user} · {v.skinType}
                  </span>
                  <span className="flex shrink-0 text-amber-500" aria-label={`${v.rating} of 5`}>
                    {Array.from({ length: 5 }, (_, i) => (
                      <Star key={i} className={cn('size-3', i < v.rating ? 'fill-current' : 'opacity-30')} />
                    ))}
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 text-xs leading-snug">{v.text}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="border-t pt-3">
        <p className="mb-2 text-sm text-muted-foreground">Or maybe it's one of these?</p>
        {typing ? (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              typeInstead(typed)
              setTyping(false)
              setTyped('')
            }}
          >
            <Input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Brand and product name" className="h-10 rounded-full px-4" aria-label="Product name" />
            <Button type="submit" className="h-10 rounded-full" disabled={!typed.trim()}>
              Use this
            </Button>
          </form>
        ) : (
          <div className="flex flex-wrap gap-2">
            {r.alternatives.map((a, i) => (
              <Alternative key={`${a.brand} ${a.name} ${i}`} c={a} />
            ))}
            <Button variant="outline" className="h-10 rounded-full" onClick={onRescan}>
              <RotateCcw /> Re-scan
            </Button>
            <Button variant="outline" className="h-10 rounded-full" onClick={() => setTyping(true)}>
              <Keyboard /> Type
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

function Alternative({ c }: { c: Candidate }) {
  return (
    <button type="button" onClick={() => pickInstead(c)} className="flex h-10 max-w-56 items-center gap-2 rounded-full border bg-card py-1 pl-1 pr-3 text-left text-sm hover:bg-accent">
      <ProductImage item={{ brand: c.brand, name: c.name, category: c.category ?? 'moisturizer', productId: c.productId }} size="sm" className="size-8 shrink-0 rounded-full" />
      <span className="truncate">{c.name}</span>
    </button>
  )
}

/**
 * A quick review of the product just shown: stars and a few words. A valid review (momo checks the
 * product is real, never what the words say) earns points, like a review on the product page.
 */
function QuickReview({ c }: { c: Candidate }) {
  const [rating, setRating] = useState(0)
  const [text, setText] = useState('')
  const [state, setState] = useState<'idle' | 'sharing' | 'done'>('idle')
  const [res, setRes] = useState<ReviewResult | 'local' | 'hungry'>()
  const share = async () => {
    if (!rating || text.trim().split(/\s+/).length < 3) return
    setState('sharing')
    const r = await shareReview({ productId: c.productId, brand: c.brand, name: c.name, rating: rating as 1, text: text.trim().slice(0, 400) })
    setRes(r)
    setState('done')
  }
  if (state === 'done') {
    const earned = res === 'local' || (typeof res === 'object' && res.earned)
    const points = typeof res === 'object' ? res.points : 20
    return (
      <div className={cn('flex items-center gap-2 rounded-2xl border p-3 text-sm', earned ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-900 dark:bg-emerald-950/30' : 'bg-muted/50')} role="status">
        {earned ? <CheckCircle2 className="size-5 shrink-0 text-emerald-600" /> : <Star className="size-5 shrink-0 text-muted-foreground" />}
        <span className="min-w-0 flex-1">
          {earned ? (
            <>
              <span className="font-medium">Real product · +{points} points</span>
              <span className="block truncate text-xs text-muted-foreground">Saved in your reviews</span>
            </>
          ) : res === 'hungry' ? (
            'momo is too hungry to check it now. Your review waits.'
          ) : (
            (typeof res === 'object' && res.reason) || 'Your review is kept.'
          )}
        </span>
      </div>
    )
  }
  return (
    <div className="space-y-2 rounded-2xl border p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">How is it on your skin?</p>
        <span className="flex" role="radiogroup" aria-label="Stars">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} stars`} onClick={() => setRating(n)}>
              <Star className={cn('size-6', n <= rating ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground/40')} />
            </button>
          ))}
        </span>
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void share()
        }}
      >
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="A few words for people like you" className="h-10 rounded-full px-4" aria-label="Your review" disabled={state === 'sharing'} />
        <Button type="submit" className="h-10 rounded-full" disabled={!rating || text.trim().split(/\s+/).length < 3 || state === 'sharing'}>
          {state === 'sharing' ? <InlineOrb state="searching" /> : <Star />} {state === 'sharing' ? 'Checking' : 'Share'}
        </Button>
      </form>
    </div>
  )
}
