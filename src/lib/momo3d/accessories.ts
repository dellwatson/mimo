// Things momo can wear. The shop sells them for points; the 3D model reads the
// ids. No three.js import here, so the shop page stays light. Several can be
// worn at once.

export interface Accessory {
  id: string
  name: string
  /** Points to buy it. */
  price: number
}

export const ACCESSORIES: Accessory[] = [
  { id: 'ribbon', name: 'Ribbon', price: 90 },
  { id: 'sun-hat', name: 'Sun hat', price: 120 },
  { id: 'glasses', name: 'Round glasses', price: 180 },
]

export const accessoryById = (id: string) => ACCESSORIES.find((a) => a.id === id)
