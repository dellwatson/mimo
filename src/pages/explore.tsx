import { useMemo, useState } from 'react'
import { AlertTriangle, Check, MessageSquareText, Star } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { CATALOG, PRODUCT_BY_ID } from '@shared/catalog.ts'
import { PEER_REVIEWS, ratingOf } from '@shared/reviews.ts'
import { type Category, type Product, type ShelfItem, type SkinType } from '@shared/types.ts'
import { InfoTip } from '@/components/info-tip'
import { ProductImage } from '@/components/product-image'
import { AgentMode } from '@/components/site-header'
import { sameProduct } from '@/lib/memory'
import { cn } from '@/lib/utils'
import { CompareSection } from '@/pages/compare'
import { trialAlerts, useMomo } from '@/state/momo'

// Explore leads with products, ranked by momo's own data: reviews from people with
// the same skin type. Each card adds what momo checked: on the shelf or not, and
// any watcher note. The words behind it sit in (i) popovers.

const TABS = [
  { key: 'for-you', label: 'For you' },
  { key: 'reviews', label: 'Reviews' },
  { key: 'brands', label: 'Your brands' },
] as const
type Tab = (typeof TABS)[number]['key']

export const asItem = (p: Product): ShelfItem => ({ id: `__${p.id}`, productId: p.id, brand: p.brand, name: p.name, category: p.category, actives: p.actives, fragranceFree: p.fragranceFree, when: p.time, addedAt: '' })

/** A product as a card. Tap: its reviews page. `reveal`: the picture dissolves in, for products momo just found. */
export function ProductCard({ p, reveal, className }: { p: Product; reveal?: boolean; className?: string }) {
  const skinType = useMomo((s) => s.profile.skinType)
  const shelf = useMomo((s) => s.shelf)
  const item = asItem(p)
  const owned = shelf.some((i) => sameProduct(i, item))
  const mine = ratingOf(p.id, skinType)
  const all = ratingOf(p.id)
  const r = mine.n ? mine : all
  const noted = !owned && trialAlerts(item).some((a) => a.level !== 'tip')
  return (
    <Link to={`/explore/reviews/${p.id}`} className={cn('group relative flex w-40 shrink-0 flex-col rounded-3xl border bg-card p-2.5 hover:border-primary/40', className)}>
      <ProductImage item={item} size="sm" reveal={reveal} className="aspect-square w-full rounded-2xl" />
      {owned && (
        <span className="absolute right-4 top-4 flex size-6 items-center justify-center rounded-full bg-emerald-600 text-white" title="On your shelf">
          <Check className="size-3.5" />
        </span>
      )}
      {noted && (
        <span className="absolute right-4 top-4 flex size-6 items-center justify-center rounded-full bg-amber-400 text-amber-950" title="momo has a note for your shelf">
          <AlertTriangle className="size-3.5" />
        </span>
      )}
      <p className="mt-2 truncate text-[11px] text-muted-foreground">{p.brand}</p>
      <p className="line-clamp-2 text-sm font-medium leading-snug">{p.name}</p>
      <div className="mt-auto flex items-center gap-2 pt-1.5 text-xs text-muted-foreground">
        {r.n ? (
          <span className="flex items-center gap-0.5" title={mine.n ? `${mine.n} reviews from ${skinType} skin` : `${all.n} reviews`}>
            <Star className="size-3 fill-amber-400 text-amber-400" /> {r.avg.toFixed(1)}
            <span className="opacity-70">({r.n})</span>
          </span>
        ) : null}
        <span className="ml-auto">${p.price}</span>
      </div>
    </Link>
  )
}

/** Products with reviews, best first. With a skin type: stars from that skin only. */
function ranked(skinType: SkinType | undefined, by: 'stars' | 'count') {
  return CATALOG.map((p) => ({ p, r: ratingOf(p.id, skinType) }))
    .filter((x) => x.r.n > 0)
    .sort((a, b) => (by === 'stars' ? b.r.avg - a.r.avg || b.r.n - a.r.n : b.r.n - a.r.n || b.r.avg - a.r.avg))
    .slice(0, 12)
    .map((x) => x.p)
}

/** For you: what people with the same skin rate highest, and what people talk about most. */
function ForYouTab() {
  const skinType = useMomo((s) => s.profile.skinType)
  const rails = useMemo(() => {
    const out: { key: string; title: string; about: string; items: Product[]; icon: typeof Star }[] = []
    if (skinType) out.push({ key: 'skin', title: `Loved by ${skinType} skin`, about: `The highest stars from people with ${skinType} skin.`, items: ranked(skinType, 'stars'), icon: Star })
    out.push({ key: 'most', title: 'Most reviewed', about: 'The products people share the most about, from every skin type.', items: ranked(undefined, 'count'), icon: MessageSquareText })
    return out.filter((r) => r.items.length)
  }, [skinType])

  return (
    <div className="space-y-8">
      {!skinType && <p className="text-sm text-muted-foreground">Tell momo your skin type, and this page shows what people with the same skin love.</p>}
      {rails.map((r) => (
        <section key={r.key}>
          <div className="mb-3 flex items-center gap-2">
            <r.icon className="size-4 text-primary" />
            <h2 className="font-heading text-xl">{r.title}</h2>
            <span className="rounded-full border border-dashed border-amber-300 px-2 py-0.5 text-[11px] text-amber-800">sample</span>
            <InfoTip label={`About ${r.title}`}>
              <p>{r.about}</p>
              <p className="text-muted-foreground">Sample reviews for this prototype. Real reviews are anonymous, and each one earns the same points, whatever it says.</p>
            </InfoTip>
          </div>
          <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-2">
            {r.items.map((p) => (
              <ProductCard key={p.id} p={p} reveal />
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

const CATS: (Category | 'all')[] = ['all', 'sunscreen', 'serum', 'treatment', 'cleanser', 'moisturizer', 'mask']

function ReviewsTab() {
  const profile = useMomo((s) => s.profile)
  const [same, setSame] = useState(!!profile.skinType)
  const [cat, setCat] = useState<Category | 'all'>('all')

  const products = useMemo(() => {
    const n = new Map<string, number>()
    for (const r of PEER_REVIEWS) if (!same || r.skinType === profile.skinType) n.set(r.productId, (n.get(r.productId) ?? 0) + 1)
    return [...n.entries()]
      .map(([id, count]) => ({ p: PRODUCT_BY_ID.get(id)!, count }))
      .filter((x) => x.p && (cat === 'all' || x.p.category === cat))
      .sort((a, b) => b.count - a.count)
  }, [same, cat, profile.skinType])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {profile.skinType && (
          <button type="button" onClick={() => setSame((v) => !v)} className={cn('rounded-full border px-3 py-1 text-xs', same ? 'border-primary bg-primary text-primary-foreground' : 'hover:border-primary/40')}>
            {profile.skinType} skin
          </button>
        )}
        {CATS.map((c) => (
          <button key={c} type="button" onClick={() => setCat(c)} className={cn('rounded-full border px-3 py-1 text-xs capitalize', cat === c ? 'border-foreground/60 bg-accent' : 'text-muted-foreground hover:text-foreground')}>
            {c}
          </button>
        ))}
        <span className="ml-auto flex items-center gap-1 rounded-full border border-dashed border-amber-300 px-2 py-0.5 text-[11px] text-amber-800">
          sample
          <InfoTip label="About these reviews" className="size-4">
            <p>Sample reviews, written for this prototype. They are not from real users.</p>
            <p className="text-muted-foreground">Real reviews are anonymous: skin type, age group and city, never a name. Each one earns the same points, whatever it says.</p>
          </InfoTip>
        </span>
      </div>
      {!products.length && <p className="text-sm text-muted-foreground">No reviews match yet.</p>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
        {products.map(({ p }) => (
          <ProductCard key={p.id} p={p} className="w-auto" />
        ))}
      </div>
    </div>
  )
}

export function ExplorePage() {
  const [params, setParams] = useSearchParams()
  const tab = (TABS.find((t) => t.key === params.get('tab'))?.key ?? 'for-you') as Tab
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <div className="mb-4 flex items-center gap-2">
        <h1 className="font-heading text-4xl font-medium tracking-tight">Explore</h1>
        <InfoTip label="How Explore works" className="mt-1">
          <p>momo ranks products by reviews from people with your skin type, and checks each one against your shelf and diary.</p>
          <p>A product momo does not know is checked on the web (Firecrawl) when you add it.</p>
          <div className="border-t pt-2">
            <AgentMode full />
          </div>
        </InfoTip>
      </div>
      <div className="mb-6 flex gap-1 rounded-full border bg-card p-1 text-sm" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setParams(t.key === 'for-you' ? {} : { tab: t.key }, { replace: true })}
            className={cn('flex-1 rounded-full px-3 py-1.5', tab === t.key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'for-you' && <ForYouTab />}
      {tab === 'reviews' && <ReviewsTab />}
      {tab === 'brands' && <CompareSection />}
    </div>
  )
}
