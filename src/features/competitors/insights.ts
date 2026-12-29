/**
 * What a research says beside its products (`comparables.insights`), pure: the words and the order of it.
 *
 * The server writes the sentences and works out every count from the stored research and the product as it is now.
 * A name, state, result, kind, action or source can be added there later: one this app does not know is shown
 * without a word of its own and without a button. A number that is missing is "Not known", never 0.
 */
import type { Schema } from '@/api/types'
import { OLD_DATA_MS } from '@/features/listing-health/model'

export type Insights = Schema<'ResearchInsightsOut'>
export type AdviceLine = Schema<'AdviceOut'>
export type Gap = Schema<'GapOut'>
export type Brief = Schema<'BriefOut'>

export const NOT_KNOWN = 'Not known'

const word = (words: Readonly<Record<string, string>>, key: string): string | null => (Object.hasOwn(words, key) ? words[key]! : null)

/** "4 of 5": how many of the products show it. */
export const countOf = ({ products, of }: { products: readonly string[]; of: number }): string => (products.length > 0 && of >= products.length ? `${products.length} of ${of}` : NOT_KNOWN)

/** The usual number of photos; `known` only when the count of some products is missing. */
export function usualPhotos(usual: Insights['usual_images']): { count: string; known: string | null } {
  if (!usual || usual.count < 1) return { count: NOT_KNOWN, known: null }
  return { count: String(usual.count), known: usual.products.length > 0 && usual.products.length < usual.of ? `Known for ${countOf(usual)}` : null }
}

/** The product's page on Amazon India. Only a real ASIN goes in the address. */
export const amazonPage = (asin: string): string | null => (/^[A-Z0-9]{10}$/.test(asin) ? `https://www.amazon.in/dp/${asin}` : null)

const PLACES = ['product_facts', 'listing_text', 'photos'] as const
export type Place = (typeof PLACES)[number]
export const placeOf = (action: string | null | undefined): Place | null => PLACES.find((p) => p === action) ?? null

/** What to do next comes first: the lines with a place to act. Each part keeps the server's order. */
export function splitAdvice(lines: readonly AdviceLine[]): { todo: AdviceLine[]; more: AdviceLine[] } {
  return { todo: lines.filter((a) => placeOf(a.action)), more: lines.filter((a) => !placeOf(a.action)) }
}

const HEAD: Readonly<Record<string, string>> = { price: 'Price', facts: 'Details', photos: 'Photos', words: 'Words', stand_out: 'What stands out' }
export const adviceHead = (kind: string) => word(HEAD, kind)

const STATE: Readonly<Record<string, string>> = {
  in_text: 'In your listing text',
  no_text: 'You told us yours',
  varies: 'Yours differs by size or colour',
  not_in_text: 'Not in your listing text',
  // Also when it was told for some sizes only, or read from a photo and not confirmed: the gap says which.
  not_told: 'Kuinn is not sure of yours yet',
  not_applicable: 'Does not apply to your product',
}
/** How it is with the seller's own product. */
export const stateText = (state: string) => word(STATE, state)

/** The product editor's field for each fact (`?edit=`). */
const EDIT_KEY: Readonly<Record<string, string>> = { fit: 'fit', fabric: 'fabric_type', sleeve: 'sleeve_length', pattern: 'pattern', gsm: 'gsm', neck: 'neckline', color: 'color' }
/** Where the editor's details begin, for a fact it has no field for. */
const FIRST_DETAIL = 'fabric_type'
export const editKey = (name: string) => word(EDIT_KEY, name) ?? FIRST_DETAIL
export const hasField = (name: string) => word(EDIT_KEY, name) !== null

/** Where on the product: its editor at a field, or a detail read from a photo, which only its own Confirm confirms. */
export type ProductPlace = { edit: string } | { check: string }

/** `unconfirmed`: the details read from a photo that wait for a Confirm. The server says "not told" of these too. */
export function gapPlace(name: string, unconfirmed: readonly string[]): ProductPlace {
  const key = editKey(name)
  return hasField(name) && unconfirmed.includes(key) ? { check: key } : { edit: key }
}

/** An advice names no field: the price is one, and what Kuinn is not sure of begins with the first of those gaps. */
export function advicePlace(line: Pick<AdviceLine, 'kind'>, gaps: readonly Gap[], unconfirmed: readonly string[]): ProductPlace {
  if (line.kind === 'price') return { edit: 'selling_price' }
  const open = line.kind === 'facts' ? gaps.find((g) => g.result === 'not_told') : undefined
  return open ? gapPlace(open.name, unconfirmed) : { edit: FIRST_DETAIL }
}

/** "Kuinn does not know your price yet", with the way to it. The server also says it when the sizes have different prices. */
export const asksPrice = (line: Pick<AdviceLine, 'kind' | 'action'>) => line.kind === 'price' && line.action === 'product_facts'

type Priced = Pick<Schema<'ProductOut'>, 'id' | 'parent_product_id' | 'selling_price'>
/** Every size of the style has a price, its own or the style's: another one for the style changes nothing. */
export function sizesHavePrices(styleId: string, products: readonly Priced[]): boolean {
  const sizes = products.filter((p) => p.parent_product_id === styleId)
  return sizes.length > 0 && (products.some((p) => p.id === styleId && p.selling_price != null) || sizes.every((s) => s.selling_price != null))
}

/** "sleeve length" → "Sleeve length"; "GSM" stays. */
export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Older than 7 days, as in the health report. */
export function isOld(at: string, now = new Date()): boolean {
  return now.getTime() - Date.parse(at) > OLD_DATA_MS
}

/** "18 Dec 2025": with the year, because it can be a year ago. */
export const readDay = (at: string) => new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
