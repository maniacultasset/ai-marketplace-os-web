/**
 * Does Amazon show this product with a price Kuinn sent? Then a price saved here changes nothing there
 * until a new version goes out. Unknown counts as no, so the page never says it without knowing.
 */
import type { Issue } from '@/features/inbox/model'
import type { Listing } from '@/features/listings/model'
import type { Schema } from '@/api/types'

const THERE: ReadonlySet<Listing['marketplace_state']> = new Set(['live', 'partially_live', 'inactive'])
const PRICE = /(^|\.)facts\.(mrp|selling_price)$/

/** The listing is on Amazon as Kuinn last read it. */
export const isThere = (listing: Pick<Listing, 'marketplace' | 'marketplace_state'>): boolean => listing.marketplace === 'amazon' && THERE.has(listing.marketplace_state)

/** The listing is on Amazon as Kuinn last read it, and no open problem is about its price. */
export function priceMayBeThere(listing: Listing, issues: readonly Pick<Issue, 'listing_id' | 'field_path'>[]): boolean {
  return isThere(listing) && !issues.some((i) => i.listing_id === listing.id && PRICE.test(i.field_path))
}

export type PriceField = 'selling_price' | 'mrp'

/** The product's prices that go to Amazon. Of a style only its sizes are sold, and a size with its own value does not take the style's. */
export const sharedPrices = (sizes: readonly Partial<Record<PriceField, string | null>>[]): PriceField[] =>
  (['selling_price', 'mrp'] as const).filter((f) => !sizes.length || sizes.some((s) => s[f] == null))

type Sent = Pick<Schema<'SubmissionOut'>, 'operation' | 'outcome'>
/** Taken whole; `superseded` was taken before a newer send. */
const TAKEN: ReadonlySet<Sent['outcome']> = new Set(['accepted', 'live', 'superseded'])

/** A whole send carries the price. A `patch` may not: the sends of a listing brought in from Amazon never do. */
const WHOLE: ReadonlySet<Sent['operation']> = new Set(['create', 'update'])

export const priceWasSent = (sends: readonly Sent[]): boolean => sends.some((s) => WHOLE.has(s.operation) && TAKEN.has(s.outcome))
