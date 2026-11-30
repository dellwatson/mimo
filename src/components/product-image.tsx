import { lazy, Suspense, useEffect, useState, type CSSProperties } from 'react'
import type { ShelfItem } from '@shared/types.ts'
import { ProductSwatch } from '@/components/product-swatch'
import { Skeleton } from '@/components/ui/skeleton'
import { productArt } from '@/lib/product-art'
import { cn } from '@/lib/utils'

// Product pictures that appear the way an AI image does: a churning pixel
// mosaic that dissolves into the product. From Image (libraries.dev/image,
// npm img-fx). img-fx and three.js load only when a reveal is on screen, and
// all cards share one WebGL context.
//
// Use it only where momo has just found products (a search, a scan), not
// on every list: a reveal on each visit would be noise. After the reveal the
// card becomes the plain ProductSwatch, which shows the same picture.
// The theme is pinned to light: momo has no dark mode yet.

const ImageGeneration = lazy(() => import('img-fx').then((m) => ({ default: m.ImageGeneration })))

let webgl: boolean | undefined
function hasWebGL(): boolean {
  if (webgl !== undefined) return webgl
  try {
    const gl = document.createElement('canvas').getContext('webgl2') ?? document.createElement('canvas').getContext('webgl')
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    webgl = !!gl
  } catch {
    webgl = false
  }
  return webgl
}

/** False with reduced motion or without WebGL: then cards show the plain picture at once. */
const canChurn = () => typeof window !== 'undefined' && !matchMedia('(prefers-reduced-motion: reduce)').matches && hasWebGL()

const FILL: CSSProperties = { display: 'block', width: '100%', height: '100%' }

/** After this long the card shows the plain picture, revealed or not. */
const GIVE_UP_MS = 7000

type Item = Pick<ShelfItem, 'brand' | 'name' | 'category' | 'productId'>

/** A product picture. With `reveal`, it churns first and then dissolves into the product. */
export function ProductImage({ item, className, size, reveal }: { item: Item; className?: string; size?: 'sm' | 'md' | 'lg'; reveal?: boolean }) {
  const [done, setDone] = useState(() => !reveal || !canChurn())
  useEffect(() => {
    if (done) return
    const t = setTimeout(() => setDone(true), GIVE_UP_MS)
    return () => clearTimeout(t)
  }, [done])

  if (done) return <ProductSwatch item={item} className={className} size={size} />
  return (
    <div className={cn('relative overflow-hidden rounded-xl', className)} aria-hidden>
      <Suspense fallback={<Skeleton className="size-full rounded-none" />}>
        <ImageGeneration
          preset="pixels-organic"
          theme="light"
          images={[productArt(item)]}
          autoReveal
          revealDelayRange={[0.4, 1.1]}
          onCycle={(e) => e.phase === 'visible' && setDone(true)}
          style={FILL}
        >
          <div style={FILL} />
        </ImageGeneration>
      </Suspense>
    </div>
  )
}

/** A loading card: the churn alone, while momo looks for products. */
export function ProductChurn({ className }: { className?: string }) {
  if (!canChurn()) return <Skeleton className={className} />
  return (
    <div className={cn('relative overflow-hidden rounded-xl', className)} aria-hidden>
      <Suspense fallback={<Skeleton className="size-full rounded-none" />}>
        <ImageGeneration preset="pixels-organic" theme="light" style={FILL}>
          <div style={FILL} />
        </ImageGeneration>
      </Suspense>
    </div>
  )
}
