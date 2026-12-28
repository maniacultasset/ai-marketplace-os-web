/**
 * The fabrics Kuinn offers. The backend stores the seller's own words, but a marketplace takes a
 * clothing fabric only from its own list, and one it refuses blocks the listing. So a fabric is offered
 * only where every marketplace takes it (fabrics.test.ts checks each one). All clothing categories share
 * one list. Two fabrics are never mapped to one: a fabric not offered here is typed under "Other".
 */
import { APPAREL_CATEGORIES } from './categories'
import { OTHER_CLOTHING } from './own-words'

export const FABRIC_TYPES = [
  'Cotton',
  'Cotton Blend',
  'Cotton Lycra',
  'Linen',
  'Rayon',
  'Viscose',
  'Modal',
  'Silk',
  'Chanderi',
  'Georgette',
  'Chiffon',
  'Crepe',
  'Polyester',
  'Denim',
  'Wool',
  'Khadi',
  'Muslin',
  'Velvet',
  'Net',
] as const

const OWN_LIST_HINT = 'Marketplaces take one main fabric from their own list. Kuinn will ask you if this one is not on it.'

/**
 * The words around a fabric typed under "Other": an example the marketplaces take, and that they have
 * their own list. Other clothing and lamps have no fabric list, so they get no such hint; nothing is
 * claimed for a category that is not known.
 */
export function otherFabric(category: string): { example?: string; hint?: string } {
  const c = category.trim()
  if (APPAREL_CATEGORIES.some((x) => x.value === c)) return { example: 'Satin', hint: OWN_LIST_HINT }
  return c === OTHER_CLOTHING || c === 'home_decor_lamps' ? { example: 'Cotton Flex' } : {}
}
