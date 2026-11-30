// The product check before a review earns points. Firecrawl is mocked: no network, no credits.
import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { inciActives } from '../shared/match.ts'
import { checkProduct, isValidProduct, namesProduct, parseIngredients, productIngredients } from './firecrawl.ts'

describe('parseIngredients', () => {
  it('reads a comma line after "Ingredients:", with links and brackets', () => {
    const md = 'Some text\n\n**Ingredients:** [Water](https://x/water), Glycerin, Niacinamide, Butylene Glycol, Salicylic Acid, 1,2-Hexanediol, Allantoin (Comfrey), Phenoxyethanol.\n\nMore text'
    assert.deepEqual(parseIngredients(md), ['Water', 'Glycerin', 'Niacinamide', 'Butylene Glycol', 'Salicylic Acid', '1,2-Hexanediol', 'Allantoin (Comfrey)', 'Phenoxyethanol'])
  })

  it('reads one ingredient per line, with end commas and escaped "more" links', () => {
    const md = '## Ingredients overview\n\nWater,\n\nButylene Glycol,\n\nGlycerin,\n\nNiacinamide,\n\n\\[more\\]Hamamelis Virginiana (Witch Hazel) Extract,\n\nSalicylic Acid,\n\n1,2-Hexanediol,\n\n## Skim through\n\nThis toner is a long sentence about the product and how it feels.'
    assert.deepEqual(parseIngredients(md), ['Water', 'Butylene Glycol', 'Glycerin', 'Niacinamide', 'Hamamelis Virginiana (Witch Hazel) Extract', 'Salicylic Acid', '1,2-Hexanediol'])
  })

  it('finds nothing in a page with no ingredient list', () => {
    assert.equal(parseIngredients('# Best toners of 2026\n\nWe tried ten toners, and these are the ingredients we like most in them.'), undefined)
  })
})

describe('inciActives', () => {
  it('maps INCI names to actives, and counts lactic acid only near the top', () => {
    const list = ['Water', 'Glycerin', 'Sodium Hyaluronate', 'Niacinamide', 'Retinyl Palmitate', 'Palmitoyl Tripeptide-1', 'Ascorbyl Glucoside', 'Ceramide NP', 'Zinc Oxide']
    assert.deepEqual(inciActives(list), ['retinoid', 'vitamin_c', 'niacinamide', 'hyaluronic_acid', 'ceramides', 'peptides', 'spf'])
    const filler = Array.from({ length: 20 }, (_, i) => `Extract ${i}`)
    assert.deepEqual(inciActives(['Water', ...filler, 'Lactic Acid', 'Salicylic Acid']), ['bha'])
    assert.deepEqual(inciActives(['Water', 'Lactic Acid', ...filler]), ['aha'])
  })
})

const realFetch = globalThis.fetch
let calls = 0

function mockSearch(web: { url: string; title: string; description?: string }[], status = 200) {
  calls = 0
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    calls += 1
    const body = JSON.parse(String(init?.body)) as { query: string; limit: number }
    assert.ok(body.query.length > 0 && body.limit === 5)
    return new Response(JSON.stringify({ success: true, data: { web } }), { status })
  }) as typeof fetch
}

afterEach(() => {
  globalThis.fetch = realFetch
  delete process.env.FIRECRAWL_API_KEY
})

describe('namesProduct', () => {
  it('needs the brand and enough words of the name', () => {
    const r = { title: 'Some By Mi AHA BHA PHA 30 Days Miracle Toner 150ml', url: 'https://example.com/p' }
    assert.equal(namesProduct(r, 'Some By Mi', 'AHA BHA PHA 30 Days Miracle Toner'), true)
    assert.equal(namesProduct(r, 'COSRX', 'AHA BHA PHA 30 Days Miracle Toner'), false)
    assert.equal(namesProduct(r, 'Some By Mi', 'Snail Mucin Essence'), false)
  })
})

describe('checkProduct', () => {
  it('without a key: a catalog product counts, an unknown one is a sample', async () => {
    const known = await checkProduct({ productId: 'cerave-hydrating-cleanser', brand: 'CeraVe', name: 'Hydrating Cream Cleanser' })
    assert.equal(known.status, 'catalog')
    const unknown = await checkProduct({ brand: 'Nobrand', name: 'Invented Serum' })
    assert.equal(unknown.status, 'sample')
    assert.ok(isValidProduct(unknown))
  })

  it('with a key: verified when a result names the product, and cached after', async () => {
    process.env.FIRECRAWL_API_KEY = 'fc-test'
    mockSearch([{ url: 'https://shop.example/miracle-toner', title: 'Some By Mi AHA BHA PHA 30 Days Miracle Toner' }])
    const first = await checkProduct({ brand: 'Some By Mi', name: 'AHA BHA PHA 30 Days Miracle Toner' })
    assert.equal(first.status, 'verified')
    assert.equal(first.sources[0].url, 'https://shop.example/miracle-toner')
    const again = await checkProduct({ brand: 'Some By Mi', name: 'AHA BHA PHA 30 Days Miracle Toner' })
    assert.equal(again.status, 'verified')
    assert.equal(calls, 1)
  })

  it('with a key: unverified when no result names it, and no points', async () => {
    process.env.FIRECRAWL_API_KEY = 'fc-test'
    mockSearch([{ url: 'https://blog.example/serums', title: 'Ten serums we love' }])
    const r = await checkProduct({ brand: 'Madeup Labs', name: 'Glow Potion Twelve' })
    assert.equal(r.status, 'unverified')
    assert.equal(isValidProduct(r), false)
  })

  it('scrapes an ingredient page for a verified product: ingredient databases first, then cached', async () => {
    process.env.FIRECRAWL_API_KEY = 'fc-test'
    const scraped: string[] = []
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { url?: string }
      if (String(url).endsWith('/v2/search'))
        return Response.json({
          success: true,
          data: {
            web: [
              { url: 'https://shop.example/glow-dew-serum', title: 'Dewlab Glow Dew Serum' },
              { url: 'https://incidecoder.com/products/dewlab-glow-dew-serum', title: 'Dewlab Glow Dew Serum ingredients' },
            ],
          },
        })
      scraped.push(body.url!)
      return Response.json({ success: true, data: { markdown: 'Ingredients: Water, Glycerin, Ascorbic Acid, Ferulic Acid, Sodium Hyaluronate, Phenoxyethanol' } })
    }) as typeof fetch
    const first = await productIngredients({ brand: 'Dewlab', name: 'Glow Dew Serum' })
    assert.equal(first.check.status, 'verified')
    assert.deepEqual(first.ingredients?.actives, ['vitamin_c', 'hyaluronic_acid'])
    assert.equal(first.ingredients?.source.url, 'https://incidecoder.com/products/dewlab-glow-dew-serum')
    await productIngredients({ brand: 'Dewlab', name: 'Glow Dew Serum' })
    assert.deepEqual(scraped, ['https://incidecoder.com/products/dewlab-glow-dew-serum'])
  })

  it('does not scrape a catalog product', async () => {
    process.env.FIRECRAWL_API_KEY = 'fc-test'
    mockSearch([{ url: 'https://example.com/cerave', title: 'CeraVe Foaming Facial Cleanser' }])
    const r = await productIngredients({ productId: 'cerave-foaming-cleanser', brand: 'CeraVe', name: 'Foaming Facial Cleanser' })
    assert.equal(r.check.status, 'catalog')
    assert.equal(r.ingredients, undefined)
    assert.equal(calls, 1)
  })

  it('a failed search keeps a catalog product valid, and an unknown one is an error', async () => {
    process.env.FIRECRAWL_API_KEY = 'fc-test'
    mockSearch([], 500)
    assert.equal((await checkProduct({ productId: 'paulas-choice-bha', brand: "Paula's Choice", name: 'BHA' })).status, 'catalog')
    const r = await checkProduct({ brand: 'Other Labs', name: 'Night Balm Seven' })
    assert.equal(r.status, 'error')
    assert.equal(isValidProduct(r), false)
  })
})
