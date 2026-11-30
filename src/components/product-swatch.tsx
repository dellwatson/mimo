import type { ShelfItem } from '@shared/types.ts'
import { productArt } from '@/lib/product-art'
import { cn } from '@/lib/utils'

// A drawn stand-in for product photography: a bottle or jar on the product's own
// colors. The picture is in src/lib/product-art.ts; the img-fx reveal in
// src/components/product-image.tsx ends on the same picture.

type SwatchItem = Pick<ShelfItem, 'brand' | 'name' | 'category' | 'productId'>

export function ProductSwatch({ item, className, size = 'md' }: { item: SwatchItem; className?: string; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <div className={cn('relative overflow-hidden rounded-xl', className)} aria-hidden>
      <img src={productArt(item)} alt="" draggable={false} className="absolute inset-0 size-full select-none object-cover" />
      {size !== 'sm' && item.brand && (
        <span className="absolute left-3 top-2.5 text-[10px] font-medium uppercase tracking-[0.18em] text-black/45">
          {item.brand}
        </span>
      )}
    </div>
  )
}
