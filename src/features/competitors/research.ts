/**
 * Similar products of a product that is not on Amazon yet, pure: what the read says and the words for it.
 *
 * GET /competitors/products/{id} is the only state there is. `last_refresh` tells whether a read runs, ended or
 * failed, so a reload shows the same as before. A size or a colour answers for its style (`product_id`).
 */
import { isApiError } from '@/api/errors'
import type { Schema } from '@/api/types'
import { clock } from '@/features/listing-flow/format'
import { waitWords } from '@/features/marketplace-listings/model'
import { cannotMeasureLabel, gapReasons, type ComparableSet } from './model'

export type ResearchRead = Schema<'ProductResearchOut'>
export type FactSource = Schema<'FactSourceOut'>
type LastRead = NonNullable<ResearchRead['last_refresh']>

/** The first view shows this many; the rest open on a press. */
export const FIRST_VIEW = 5

/** How often a running read is looked at again. */
export const FOLLOW_MS = 2_000

/** `failed`: it ended without an answer. Null: there was none, or a person cancelled it. */
export function lastRead(last: LastRead | null | undefined): 'running' | 'failed' | 'done' | null {
  if (!last || last.status === 'cancelled') return null
  if (last.status === 'queued' || last.status === 'running') return 'running'
  return last.status === 'failed' || last.status === 'dead_letter' || last.stopped ? 'failed' : 'done'
}

/** The product has no category that Amazon knows, so no read can start. */
export const categoryMissing = (read: Pick<ResearchRead, 'cannot_measure'>) => !!read.cannot_measure?.includes('product_type')

export type ResearchView =
  | { kind: 'none' }
  | { kind: 'found'; set: ComparableSet }
  /** Amazon was asked and showed nothing. */
  | { kind: 'nothing'; set: ComparableSet }
  /** Empty because the search was cut short or refused: that is not "nothing found". */
  | { kind: 'unfinished'; set: ComparableSet; why: string }

export function researchView(read: Pick<ResearchRead, 'comparables'>): ResearchView {
  const set = read.comparables
  if (!set) return { kind: 'none' }
  if (set.items?.length) return { kind: 'found', set }
  const why = set.cannot_measure ?? []
  if (why.includes('marketplace_unsupported')) return { kind: 'unfinished', set, why: 'Kuinn can’t search Amazon with this account yet.' }
  if (why.includes('marketplace_access_pending')) return { kind: 'unfinished', set, why: cannotMeasureLabel('marketplace_access_pending') }
  if (set.partial) return { kind: 'unfinished', set, why: 'Amazon did not answer in full.' }
  return { kind: 'nothing', set }
}

/** What to say beside the prices. The product's own missing price, its type and the refused price read have words of their own. */
export const priceGaps = (set: Pick<ComparableSet, 'cannot_measure'>) =>
  gapReasons(set.cannot_measure).filter((r) => r !== 'price' && r !== 'product_type' && r !== 'pricing_role_missing')

/** "today, 10:42", or "14 Oct, 10:42". */
export function when(iso: string, now?: Date): string {
  const c = clock(iso, now)
  return c && !c.includes(',') ? `today, ${c}` : c
}

const FROM: Record<string, string> = {
  amazon_catalog: 'from Amazon’s catalog, read',
  amazon_price: 'from Amazon’s prices, read',
  amazon_listing: 'from your offer on Amazon, read',
  // Saved, not typed: it may have come from a file or from Amazon first.
  kuinn: 'saved in Kuinn',
}

/** Where a fact comes from and when: "from Amazon’s catalog, read today, 10:42". A source this app does not know yet stays neutral. */
export const sourceText = (s: FactSource, now?: Date) => `${Object.hasOwn(FROM, s.source) ? FROM[s.source] : 'from another source, read'} ${when(s.at, now)}`

/** Each different source once, in the order of the products: they are the same for a whole read. */
export function sourcesOf(sources: readonly (FactSource | null | undefined)[], now?: Date): string | null {
  const texts = new Set(sources.flatMap((s) => (s ? [sourceText(s, now)] : [])))
  return texts.size ? [...texts].join('; ') : null
}

export interface ResearchRefusal {
  title: string
  line: string
  to: 'category' | 'marketplaces' | null
}

/**
 * POST /competitors/products/{id}/refresh refusals: 429 a read not long ago or too many at once, with
 * Retry-After; 409 AUTH_EXPIRED no Amazon account that works; 422 no type Amazon knows. Null: any other error.
 */
export function researchRefusal(err: unknown): ResearchRefusal | null {
  if (!isApiError(err)) return null
  if (err.status === 429)
    return { title: 'Not yet', line: `Kuinn read these a short time ago, or other reads are still running. Try again in about ${waitWords(err.retryAfter)}.`, to: null }
  if (err.type === 'AUTH_EXPIRED') {
    // The server names which of the two it is: never connected, or not any more.
    const again = err.details[0]?.loc.at(-1) === 'reconnect'
    return { title: again ? 'Connect Amazon again first' : 'Connect Amazon first', line: 'Kuinn reads similar products through your Amazon account.', to: 'marketplaces' }
  }
  if (err.status === 422) return { ...categoryNeeded(null), to: 'category' }
  return null
}

/** The product has no category, or one Kuinn cannot match to an Amazon type yet. */
export const categoryNeeded = (category: string | null | undefined) =>
  category
    ? { title: 'Choose a more exact category', line: 'Kuinn can’t match this product’s category to one on Amazon yet, so it can’t search for similar products.' }
    : { title: 'Choose a category first', line: 'Kuinn searches Amazon by category, so it needs the right one for this product.' }
