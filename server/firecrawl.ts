import { CATALOG } from '../shared/catalog.ts'
import type { ProductCheck, ProductIngredients, ProductLookup, ProductSource } from '../shared/product-check.ts'
import { inciActives, matchProduct } from '../shared/match.ts'

// Is this product real? Before a review earns points, momo checks the product:
// - a product in momo's own catalog is known (status catalog);
// - any other product is searched on the web with Firecrawl (POST https://api.firecrawl.dev/v2/search).
//   It is verified when a result names the brand and the product.
// The check never reads the review's stars or words: points never depend on what a review says.
//
// For a product momo does not know, productIngredients() then scrapes one ingredient page
// (POST https://api.firecrawl.dev/v2/scrape, markdown) and reads the INCI list from it, so the shelf
// clash check works for that product too.
//
// Cost: one Firecrawl search (2 credits, no scraping) per product, and for an unknown product at most
// two page scrapes (1 credit each). All results are cached for a day in memory.
// No key (FIRECRAWL_API_KEY): the web check is skipped and the status is sample.

const SEARCH_URL = 'https://api.firecrawl.dev/v2/search'
const SCRAPE_URL = 'https://api.firecrawl.dev/v2/scrape'
const SCRAPE_TIMEOUT_MS = 20_000
const TIMEOUT_MS = 8000
const CACHE_MS = 24 * 60 * 60 * 1000
const CACHE_MAX = 500

export const firecrawlKey = () => process.env.FIRECRAWL_API_KEY?.trim() || undefined

const cache = new Map<string, { at: number; check: ProductCheck }>()

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

const STOP = new Set(['the', 'and', 'for', 'with', 'skin', 'cream', 'gel', 'ml', 'oz', 'new'])

/** The words of a product name that identify it. */
function keyWords(name: string) {
  return norm(name)
    .split(' ')
    .filter((w) => w.length > 2 && !STOP.has(w))
}

/** True when a search result names the brand (if any) and enough of the product name. */
export function namesProduct(r: { title?: string; description?: string; url?: string }, brand: string, name: string) {
  const text = ` ${norm(`${r.title ?? ''} ${r.description ?? ''} ${r.url ?? ''}`)} `
  const b = norm(brand)
  if (b && !text.includes(` ${b} `) && !text.includes(b.replace(/ /g, ''))) return false
  const words = keyWords(name)
  if (!words.length) return !!b
  const hits = words.filter((w) => text.includes(` ${w} `)).length
  return hits >= Math.min(2, words.length)
}

interface SearchResult {
  url?: string
  title?: string
  description?: string
}

async function search(query: string, key: string): Promise<SearchResult[]> {
  const res = await fetch(SEARCH_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, limit: 5, sources: ['web'], timeout: TIMEOUT_MS }),
    signal: AbortSignal.timeout(TIMEOUT_MS + 1000),
  })
  if (!res.ok) throw new Error(`firecrawl ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const body = (await res.json()) as { success?: boolean; data?: { web?: SearchResult[] } | SearchResult[] }
  // v2 groups results by source (data.web). An older shape is a plain array.
  const data = body.data
  return Array.isArray(data) ? data : (data?.web ?? [])
}

const sourcesOf = (rs: SearchResult[]): ProductSource[] => rs.filter((r) => r.url).slice(0, 3).map((r) => ({ url: r.url!, title: (r.title ?? r.url!).slice(0, 120) }))

/** The catalog product this review is about, by id or by name. */
export function catalogProduct(p: { productId?: string; brand: string; name: string }) {
  return (p.productId && CATALOG.find((x) => x.id === p.productId)) || matchProduct(`${p.brand} ${p.name}`)?.product
}

export async function checkProduct(p: { productId?: string; brand: string; name: string }): Promise<ProductCheck> {
  const started = Date.now()
  const known = catalogProduct(p)
  const brand = known?.brand ?? p.brand.trim()
  const name = known?.name ?? p.name.trim()
  // "ingredients" brings ingredient databases (INCIDecoder, Skinsort) to the top, which also name the product.
  const query = `${brand} ${name} ingredients`.replace(/\s+/g, ' ').trim()
  const cacheKey = norm(`${brand} ${name}`)

  const hit = cache.get(cacheKey)
  if (hit && Date.now() - hit.at < CACHE_MS) return { ...hit.check, ms: Date.now() - started, note: 'cached' }

  const key = firecrawlKey()
  let check: ProductCheck
  if (!key) {
    check = known
      ? { status: 'catalog', query, sources: [], ms: 0, note: 'known product; web check skipped (no FIRECRAWL_API_KEY)' }
      : { status: 'sample', query, sources: [], ms: 0, note: 'web check skipped (no FIRECRAWL_API_KEY)' }
    return { ...check, ms: Date.now() - started }
  }
  try {
    const results = await search(query, key)
    const named = results.filter((r) => namesProduct(r, brand, name))
    check = known
      ? { status: 'catalog', query, sources: sourcesOf(named.length ? named : results), ms: 0 }
      : named.length
        ? { status: 'verified', query, sources: sourcesOf(named), ms: 0 }
        : { status: 'unverified', query, sources: sourcesOf(results), ms: 0, note: 'no web page names this brand and product' }
  } catch (err) {
    console.warn('[firecrawl]', (err as Error).message)
    // A failed search is not a failed product: a known product still counts.
    check = known ? { status: 'catalog', query, sources: [], ms: 0, note: 'web check failed' } : { status: 'error', query, sources: [], ms: 0, note: 'web check failed' }
    return { ...check, ms: Date.now() - started }
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!)
  cache.set(cacheKey, { at: Date.now(), check })
  return { ...check, ms: Date.now() - started }
}

/** A product counts for points when momo knows it, the web names it, or the web check is off (sample). */
export const isValidProduct = (c: ProductCheck) => c.status === 'catalog' || c.status === 'verified' || c.status === 'sample'

// --- Ingredients ---------------------------------------------------------------

/** Pages that list ingredients cleanly, best first. Other pages that name the product come after. */
const INGREDIENT_HOSTS = ['incidecoder.com', 'skinsort.com', 'skincarisma.com', 'cosdna.com', 'inci.guide']

const COMMON_INCI = /\b(aqua|water|glycerin|butylene glycol|propanediol|dimethicone|phenoxyethanol|ethylhexylglycerin|pentylene glycol|sodium|extract|oil|acid|alcohol)\b/i

/** One ingredient name, without markdown escapes, "more" links, list marks, or end commas. */
const cleanItem = (x: string) =>
  x
    .replace(/\\([[\]()*_])/g, '$1')
    .replace(/\[(more|less|show more|read more)\]|\b(show|read) (more|less)\b/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.*•-]+|[\s.,;*]+$/g, '')
    .trim()

/** Splits one INCI line at the commas that are not inside brackets. */
function splitInci(line: string): string[] {
  const body = line.replace(/^.*?ingredients?\s*(list)?\s*[:\-–]\s*/i, '')
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (ch === '(' || ch === '[') depth++
    if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1)
    // A comma between two digits is part of a name (1,2-Hexanediol).
    const inName = /\d/.test(body[i - 1] ?? '') && /\d/.test(body[i + 1] ?? '')
    if (ch === ',' && depth === 0 && !inName) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out.map(cleanItem).filter((x) => x && x.length <= 80)
}

function looksLikeInci(list: string[]) {
  if (list.length < 5 || list.length > 150) return false
  const wordy = list.filter((x) => x.split(' ').length > 6).length
  return wordy <= 1 && list.some((x) => COMMON_INCI.test(x))
}

/**
 * Reads the INCI list from a page's markdown. It looks after each "ingredients" word for a
 * comma-separated line, or for a run of short lines (one ingredient per line).
 */
export function parseIngredients(markdown: string): string[] | undefined {
  const text = markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`>|]/g, ' ')
    .replace(/\*\*?/g, '')
  const starts = [...text.matchAll(/ingredients?/gi)].map((m) => m.index!)
  for (const start of starts) {
    const lines = text.slice(start, start + 6000).split('\n').map((l) => l.trim())
    for (const line of lines.slice(0, 25)) {
      if ((line.match(/,/g) ?? []).length < 4) continue
      const list = splitInci(line.replace(/^#{1,6}\s+/, ''))
      if (looksLikeInci(list)) return list.slice(0, 80)
    }
    const run: string[] = []
    for (const line of lines.slice(1, 120)) {
      // A heading ends the list.
      if (/^#{1,6}\s/.test(line)) {
        if (run.length) break
        continue
      }
      const item = cleanItem(line.replace(/^([-*•]|\d+[.)])\s+/, ''))
      if (!item) continue
      if (item.length <= 60 && item.split(' ').length <= 6 && !/[.!?]$/.test(item)) run.push(item)
      else if (run.length) break
    }
    if (looksLikeInci(run)) return run.slice(0, 80)
  }
  return undefined
}

async function scrape(url: string, key: string): Promise<string | undefined> {
  const res = await fetch(SCRAPE_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, formats: ['markdown'], onlyMainContent: true, timeout: SCRAPE_TIMEOUT_MS }),
    signal: AbortSignal.timeout(SCRAPE_TIMEOUT_MS + 2000),
  })
  if (!res.ok) throw new Error(`firecrawl scrape ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const body = (await res.json()) as { data?: { markdown?: string } }
  return body.data?.markdown
}

const hostRank = (url: string) => {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '')
    const i = INGREDIENT_HOSTS.findIndex((h) => host === h || host.endsWith(`.${h}`))
    return i < 0 ? INGREDIENT_HOSTS.length : i
  } catch {
    return INGREDIENT_HOSTS.length + 1
  }
}

const ingredientCache = new Map<string, { at: number; value: ProductIngredients | null }>()

/**
 * Is the product real, and what is in it. A catalog product needs no scrape (momo knows its formula).
 * For a product Firecrawl verified, it scrapes up to two pages, ingredient databases first.
 */
export async function productIngredients(p: { productId?: string; brand: string; name: string }): Promise<ProductLookup> {
  const check = await checkProduct(p)
  const key = firecrawlKey()
  if (!key || check.status !== 'verified') return { check }
  const cacheKey = norm(`${p.brand} ${p.name}`)
  const hit = ingredientCache.get(cacheKey)
  if (hit && Date.now() - hit.at < CACHE_MS) return { check, ingredients: hit.value ?? undefined }

  let value: ProductIngredients | null = null
  const pages = [...check.sources].sort((a, b) => hostRank(a.url) - hostRank(b.url)).slice(0, 2)
  for (const page of pages) {
    try {
      const md = await scrape(page.url, key)
      const list = md ? parseIngredients(md) : undefined
      if (list) {
        value = { list, actives: inciActives(list), source: page }
        break
      }
    } catch (err) {
      console.warn('[firecrawl.scrape]', (err as Error).message)
    }
  }
  if (ingredientCache.size >= CACHE_MAX) ingredientCache.delete(ingredientCache.keys().next().value!)
  ingredientCache.set(cacheKey, { at: Date.now(), value })
  return { check, ingredients: value ?? undefined }
}
