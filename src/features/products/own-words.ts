/**
 * A category in the seller's own words ("tank tops"), pure part. The product saves with category
 * `other_clothing` and the words in `product_type` (ProductCreate, ProductPatch, ProductOut), kept by
 * the backend in short form: "Tank tops" is `tank_tops`.
 *
 * The backend lists `other_clothing` in `GET /catalog/categories` with `enabled: true` only for a brand
 * whose switch is on. That alone offers "Use ‘tank tops’" in the pickers; without it every picker is as
 * it was. The row is never an ordinary choice, a suggestion or a line about marketplace types: its
 * types are placeholders. Words already saved are shown whatever the switch says.
 */
import type { CategoryChoice } from './categories'
import { categoryLabel } from './categories'

export const OTHER_CLOTHING = 'other_clothing'

/** How to write the words: the backend's own sentences (services/intake_values.py `own_words`). */
export const OWN_WORDS_MSG = {
  english: 'Write it in English letters, for example tank tops.',
  short: 'Use at least 2 letters or numbers, for example tank tops.',
  long: 'Use at most 64 letters and numbers, for example tank tops.',
} as const

/** Under the field once the words are chosen. */
export const OWN_WORDS_HINT = 'Kuinn uses these words to write your listing.'

const STORED = /^[a-z0-9_]{2,64}$/
const read = (raw: string) => raw.normalize('NFKC').trim().toLowerCase()

/** The words as the backend stores them: "Tank tops" and "tank-tops" are `tank_tops` (pure). */
export function shortForm(raw: string): string {
  const text = read(raw)
  if (STORED.test(text)) return text
  return text
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

/** Why the words can't be saved, or null (pure). */
export function ownWordsProblem(raw: string): string | null {
  const text = read(raw)
  if (STORED.test(text)) return null
  if (/(?![a-z])\p{L}/u.test(text)) return OWN_WORDS_MSG.english
  const n = shortForm(raw).length
  return n < 2 ? OWN_WORDS_MSG.short : n > 64 ? OWN_WORDS_MSG.long : null
}

/** `tank_tops` as the seller reads it: "Tank tops". Words still being typed keep their own spelling. */
export function ownWordsText(words: string | null | undefined): string {
  const s = (words ?? '').replace(/_+/g, ' ').trim()
  return s ? s[0]!.toUpperCase() + s.slice(1) : ''
}

/** A product's category as the seller reads it: their own words when they used them, else its name (pure). */
export function categoryText(category: string, words?: string | null): string {
  return (category === OTHER_CLOTHING && ownWordsText(words)) || categoryLabel(category)
}

/** The backend offers the seller's own words to this brand (pure). False while the catalog is not read. */
export function offersOwnWords(items: readonly { category: string; enabled: boolean }[] | null | undefined): boolean {
  return !!items?.some((c) => c.category === OTHER_CLOTHING && c.enabled)
}

/** A name without its spaces, marks and capitals: "T-shirts" and "t shirts" are both `tshirts` (pure). */
export const squash = (s: string) => read(s).replace(/[^\p{L}\p{N}]/gu, '')

/**
 * The typed words are the name of a category in the list ("t shirts" is T-shirts), pure. The picker's
 * search compares names the same way (`matchCategory`), so that category's row is always there to pick.
 */
export function isExactCategory(typed: string, choices: readonly CategoryChoice[]): boolean {
  const q = squash(typed)
  return q !== '' && choices.some((c) => squash(c.label) === q || squash(c.value) === q)
}
