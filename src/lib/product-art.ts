import { PRODUCT_BY_ID } from '@shared/catalog.ts'
import type { Category, ShelfItem } from '@shared/types.ts'

// A drawn stand-in for product photography: a bottle, jar or tube on the
// product's own colors, as an SVG image. ProductSwatch shows this picture, and
// the img-fx reveal (src/components/product-image.tsx) dissolves into the same
// picture, so the reveal ends on what then stays on screen.

type Shape = 'pump' | 'dropper' | 'jar' | 'tube'

const SHAPE: Record<Category, Shape> = {
  cleanser: 'pump',
  toner: 'pump',
  serum: 'dropper',
  treatment: 'dropper',
  eye: 'dropper',
  moisturizer: 'jar',
  mask: 'jar',
  sunscreen: 'tube',
}

export type ArtItem = Pick<ShelfItem, 'name' | 'category' | 'productId'>

/** Soft colors from the name, for products momo does not know. */
function hashedSwatch(key: string): [string, string] {
  let h = 0
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) % 360
  return [`oklch(0.95 0.03 ${h})`, `oklch(0.84 0.07 ${(h + 25) % 360})`]
}

export const swatchOf = (item: ArtItem): [string, string] => (item.productId && PRODUCT_BY_ID.get(item.productId)?.swatch) || hashedSwatch(item.name)

const INK = 'fill="#262626"'
const BODY = 'fill="#fff" fill-opacity=".78" stroke="#000" stroke-opacity=".06" stroke-width=".6"'
/** A label on the body, in the darker product color. */
const label = (x: number, y: number, w: number, h: number, c: string) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.5" fill="${c}" fill-opacity=".55"/>`

function draw(shape: Shape, c: string): string {
  switch (shape) {
    case 'dropper':
      return `<rect x="45.5" y="27" width="9" height="14" rx="4.5" ${INK} fill-opacity=".8"/>
<rect x="43" y="40" width="14" height="5" rx="1.2" ${INK} fill-opacity=".7"/>
<rect x="37" y="45" width="26" height="42" rx="5" ${BODY}/>${label(41, 58, 18, 16, c)}`
    case 'pump':
      return `<rect x="50" y="21" width="13" height="4" rx="1.2" ${INK} fill-opacity=".7"/>
<rect x="48" y="25" width="4" height="11" ${INK} fill-opacity=".7"/>
<rect x="41" y="35" width="18" height="8" rx="2" ${INK} fill-opacity=".6"/>
<rect x="35" y="43" width="30" height="44" rx="6" ${BODY}/>${label(39, 57, 22, 17, c)}`
    case 'jar':
      return `<rect x="26" y="55" width="48" height="9" rx="2.5" ${INK} fill-opacity=".6"/>
<rect x="26" y="64" width="48" height="23" rx="6" ${BODY}/>${label(33, 69, 34, 12, c)}`
    case 'tube':
      return `<path d="M38 29h24l-2.4 7H40.4z" fill="#fff" fill-opacity=".65"/>
<rect x="38.5" y="36" width="23" height="41" rx="3" ${BODY}/>${label(41.5, 48, 17, 18, c)}
<rect x="41.5" y="77" width="17" height="10" rx="3" ${INK} fill-opacity=".6"/>`
  }
}

const cache = new Map<string, string>()

/** The product picture as an SVG data URL. 512 px intrinsic size, so a canvas draws it sharp. */
export function productArt(item: ArtItem): string {
  const [a, b] = swatchOf(item)
  const shape = SHAPE[item.category] ?? 'pump'
  const key = `${shape}|${a}|${b}`
  const hit = cache.get(key)
  if (hit) return hit
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 100 100">
<defs><radialGradient id="g" cx=".3" cy=".1" r="1.1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient></defs>
<rect width="100" height="100" fill="url(#g)"/>
<ellipse cx="50" cy="88" rx="21" ry="2.4" fill="#000" fill-opacity=".09"/>
${draw(shape, b)}
</svg>`
  const url = `data:image/svg+xml,${encodeURIComponent(svg)}`
  cache.set(key, url)
  return url
}
