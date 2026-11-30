import { ACCESSORIES } from '../src/lib/momo3d/accessories.ts'
import { FURS } from '../src/lib/momo3d/furs.ts'

// Everything the shop sells, with the price in points.
//
// Cosmetics (furs, accessories) are bought once and owned. Treats are eaten:
// they can be bought again, they cheer momo up, and each one feeds momo some talks.
//
// Talks: every chat turn, spoken turn, live camera exchange and review eats one talk, because
// each one costs an AI call. FREE_TALKS come back every day; talks from treats carry over.

export type ShopKind = 'fur' | 'accessory' | 'treat'

export interface ShopItem {
  id: string
  name: string
  price: number
  kind: ShopKind
  /** Treats only: how many talks this treat gives momo. */
  talks?: number
}

/** Talks momo has each day for free. */
export const FREE_TALKS = 10

/** Cheapest first. */
export const TREATS: ShopItem[] = [
  { id: 'rice-cracker', name: 'Rice cracker', price: 15, kind: 'treat', talks: 2 },
  { id: 'mochi-snack', name: 'Mochi snack', price: 30, kind: 'treat', talks: 4 },
  { id: 'fruit-cup', name: 'Fruit cup', price: 35, kind: 'treat', talks: 5 },
  { id: 'boba', name: 'Boba', price: 40, kind: 'treat', talks: 6 },
  { id: 'matcha-treat', name: 'Matcha treat', price: 45, kind: 'treat', talks: 7 },
  { id: 'strawberry-daifuku', name: 'Strawberry daifuku', price: 50, kind: 'treat', talks: 8 },
  { id: 'honey-toast', name: 'Honey toast', price: 70, kind: 'treat', talks: 12 },
  { id: 'party-cake', name: 'Party cake', price: 120, kind: 'treat', talks: 22 },
]

export const SHOP: ShopItem[] = [
  // A fur with price 0 is owned from the start, so it is not for sale.
  ...FURS.filter((f) => f.price > 0).map((f) => ({ id: f.id, name: f.name, price: f.price, kind: 'fur' as const })),
  ...ACCESSORIES.map((a) => ({ id: a.id, name: a.name, price: a.price, kind: 'accessory' as const })),
  ...TREATS,
]

export const shopItem = (id: string) => SHOP.find((i) => i.id === id)
