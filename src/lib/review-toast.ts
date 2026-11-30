import { toast } from 'sonner'
import type { ProductCheck } from '@shared/product-check.ts'
import { POINTS, type ReviewResult } from '@/lib/memory'

// What the user sees after sharing a review: how momo checked the product, and the points.

const CHECKED: Record<ProductCheck['status'], string> = {
  catalog: 'momo knows this product',
  verified: 'Firecrawl found it on the web',
  sample: 'web check skipped (no Firecrawl key)',
  unverified: 'not found on the web yet',
  error: 'the web check did not answer',
}

export function checkLine(c: ProductCheck) {
  const first = c.sources[0]
  return first ? `${CHECKED[c.status]}: ${first.title}` : CHECKED[c.status]
}

const HUNGRY = { description: 'Feed momo a snack in the shop, or come back tomorrow for free talks.' }

/** Runs the share and keeps one toast up to date: checking, then the points or the reason (or momo is hungry). */
export async function shareWithToast(run: () => Promise<ReviewResult | 'local' | 'hungry' | undefined>) {
  const id = toast.loading('Checking the product…', { description: 'momo looks in its catalog, then on the web with Firecrawl' })
  const r = await run()
  if (!r) return toast.dismiss(id)
  if (r === 'hungry') return toast('momo is too hungry for a review', { id, ...HUNGRY })
  if (r === 'local') return toast.success(`Thank you. +${POINTS.review} points`, { id, description: undefined })
  if (r.earned) return toast.success(`+${r.points} points`, { id, description: checkLine(r.check) })
  return toast('Review saved, no points yet', { id, description: r.reason })
}
