/**
 * The colours Kuinn offers, per category. The backend stores the seller's own words, but a marketplace
 * takes a colour only from its own list for the category, and one it refuses blocks the listing. So a
 * colour is offered only where every marketplace takes it (colours.test.ts checks each one).
 * Two colours are never mapped to one: a colour not offered here is typed under "Other".
 */
import { APPAREL_CATEGORIES } from './categories'
import { OTHER_CLOTHING } from './own-words'

/** Every category takes these. */
const COMMON = ['Black', 'White', 'Off White', 'Cream', 'Beige', 'Brown', 'Grey', 'Blue', 'Green', 'Yellow', 'Red', 'Gold', 'Silver'] as const

const CLOTHING = [
  'Black',
  'White',
  'Off White',
  'Cream',
  'Beige',
  'Brown',
  'Grey',
  'Navy Blue',
  'Blue',
  'Teal',
  'Green',
  'Olive',
  'Mint',
  'Yellow',
  'Mustard',
  'Orange',
  'Peach',
  'Red',
  'Maroon',
  'Pink',
  'Purple',
  'Lavender',
  'Gold',
  'Silver',
  'Multicolour',
] as const

const isClothing = (category: string) => APPAREL_CATEGORIES.some((c) => c.value === category)

/** The colours to offer. With no category yet, or one this build does not know, only those every category takes. */
export function coloursFor(category: string): readonly string[] {
  const c = category.trim()
  return isClothing(c) || c === OTHER_CLOTHING ? CLOTHING : COMMON
}

const OWN_LIST_HINT = 'Marketplaces take one main colour from their own list. Kuinn will ask you if this one is not on it.'

/**
 * The words around a colour typed under "Other": an example the marketplaces take, and that they have
 * their own list. Other clothing has no list (any colour is taken), so it gets no such hint; nothing is
 * claimed for a category that is not known.
 */
export function otherColour(category: string): { example?: string; hint?: string } {
  const c = category.trim()
  if (isClothing(c)) return { example: 'Rust', hint: OWN_LIST_HINT }
  if (c === 'home_decor_lamps') return { example: 'Brass', hint: OWN_LIST_HINT }
  return c === OTHER_CLOTHING ? { example: 'Rani Pink' } : {}
}
