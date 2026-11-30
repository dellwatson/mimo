import type { Active } from './types.ts'

// Product check: is a product real, and what is in it. The server side is
// /Users/Shared/momo/.claude/worktrees/mimo-firebase/server/firecrawl.ts (POST /api/products/lookup).

/** Points for sharing. The same for any review or story, whatever it says. */
export const POINTS = { review: 20, story: 10 } as const

/** How sign-in works on this server. firebase: Firebase Authentication. dev: a local test user. off: no sign-in. */
export type AuthMode = 'firebase' | 'dev' | 'off'

export interface ProductSource {
  url: string
  title: string
}

/** The ingredient list Firecrawl read from a web page, and the actives momo found in it. */
export interface ProductIngredients {
  list: string[]
  actives: Active[]
  source: ProductSource
}

/** POST /api/products/lookup: is the product real, and what is in it. */
export interface ProductLookup {
  check: ProductCheck
  ingredients?: ProductIngredients
}

/**
 * How momo checked that the product is real.
 * catalog: momo knows the formula. verified: Firecrawl found it on the web.
 * unverified: nothing found yet. sample: no Firecrawl key, so the check was skipped.
 */
export interface ProductCheck {
  status: 'catalog' | 'verified' | 'unverified' | 'sample' | 'error'
  query: string
  sources: ProductSource[]
  ms: number
  note?: string
}
