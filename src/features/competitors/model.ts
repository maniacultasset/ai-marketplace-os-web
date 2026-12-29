/**
 * Competitors (V2 Week 4) screen logic, pure.
 *
 * The server picks the comparable products, keeps their order and works out where the own price
 * sits (min, median, max, below / within / above). This file only words what it sends: no price
 * maths, no float. Rupees read as in the rest of the app; another currency stays the decimal string Amazon gave.
 * A missing price, own item or price position reads "not available" with its reason, never 0.
 */
import { isApiError, type ApiError } from '@/api/errors'
import type { JobEnvelope, Schema } from '@/api/types'
import { lookup } from '@/components/la/health-model'
import { formatMoney } from '@/features/products/intake-model'
import { waitWords, type Refusal } from '@/features/marketplace-listings/model'

export type CompetitorsRead = Schema<'CompetitorsOut'>
export type ComparableSet = Schema<'ComparableSetOut'>
export type ComparableItem = Schema<'ComparableItem'>
export type MarketAmount = Schema<'MarketAmount'>
export type PricePosition = Schema<'PricePositionOut'>
export type CannotMeasure = NonNullable<CompetitorsRead['cannot_measure']>[number]
export type Pricing = ComparableSet['pricing']

/** Each reason a value is missing, in words. */
export const CANNOT_MEASURE: Record<CannotMeasure, string> = {
  reviews: 'Reviews are never read.',
  ratings: 'Ratings are never read.',
  product_type: 'Amazon did not give a product type.',
  sales_rank: 'No sales rank in this category.',
  price: 'Amazon did not give a price.',
  currency: 'A price was in another currency, so it is not compared.',
  too_few_prices: 'Too few prices to place your price among them.',
  pricing_role_missing: 'Amazon refused the price read for your account’s role.',
  marketplace_unsupported: 'Competitors are read for Amazon listings only.',
  marketplace_access_pending: 'Amazon has not given Kuinn access to its catalog for this account yet.',
}

export const cannotMeasureLabel = (reason: string) => lookup<string>(CANNOT_MEASURE, reason, 'Some data was not available.')

/** Kuinn never reads these on purpose: a note, not a fault. */
export const NEVER_READ: readonly string[] = ['reviews', 'ratings']

/** The reasons worth showing as gaps, in the server's order, one each (never-read ones dropped). */
export function gapReasons(...lists: (readonly string[] | null | undefined)[]): string[] {
  const out: string[] = []
  for (const list of lists) for (const r of list ?? []) if (!NEVER_READ.includes(r) && !out.includes(r)) out.push(r)
  return out
}

/** Rupees as everywhere in the app ("₹799"), any other currency as sent with its code; null when there is none. */
export function amountText(a: MarketAmount | null | undefined): string | null {
  if (!a) return null
  // An amount that is not whole paise comes back as sent: it keeps its code.
  const rupees = a.currency === 'INR' ? formatMoney(a.amount) : null
  return rupees && rupees !== a.amount ? rupees : `${a.currency} ${a.amount}`
}

export const POSITION_LABEL: Record<PricePosition['own'], string> = {
  below: 'Below the others',
  within: 'Within the others’ range',
  above: 'Above the others',
}

export const positionLabel = (own: string) => lookup<string>(POSITION_LABEL, own, 'Not known')

/** One line about how complete the prices are, or null when they are. */
export function pricingNote(set: Pick<ComparableSet, 'pricing' | 'partial'>): string | null {
  if (set.pricing === 'role_missing') return 'Kuinn can’t read prices on your Amazon account yet, so no prices are compared.'
  if (set.pricing === 'partial' || set.partial) return 'Some products came back without a price. Only the prices Amazon gave are compared.'
  return null
}

/** What the read shows: an Amazon-only notice, no refresh yet, or a set. */
export type CompetitorsView = { kind: 'unsupported' } | { kind: 'none' } | { kind: 'set'; set: ComparableSet }

export function competitorsView(read: Pick<CompetitorsRead, 'comparables' | 'cannot_measure'>): CompetitorsView {
  if (read.cannot_measure?.includes('marketplace_unsupported')) return { kind: 'unsupported' }
  if (!read.comparables) return { kind: 'none' }
  return { kind: 'set', set: read.comparables }
}

/**
 * POST /competitors/listings/{id}/refresh refusals (backend services/market_data/competitors.py):
 * 429 a recent refresh or too many at once, with Retry-After; 409 AUTH_EXPIRED no active Amazon
 * account; 422 a listing not on Amazon. A 501 is not a refusal: the screen hides.
 * The wait is the server's Retry-After; the windows are not repeated here.
 */
export function refreshRefusal(err: unknown): Refusal | null {
  if (!isApiError(err)) return null
  const e: ApiError = err
  if (e.status === 429)
    return {
      title: 'Not yet',
      line: `Kuinn read this listing’s competitors recently, or other refreshes are still running. Try again in about ${waitWords(e.retryAfter)}.`,
      testId: 'refresh-wait',
    }
  if (e.type === 'AUTH_EXPIRED')
    return {
      title: 'Connect Amazon first',
      line: 'Kuinn needs a working Amazon connection to read competitors.',
      testId: 'refresh-reconnect',
      link: { to: '/marketplaces', label: 'Go to marketplaces' },
    }
  if (e.status === 422 && e.type === 'VALIDATION_FAILED')
    return { title: 'Amazon only', line: 'Competitors are read for Amazon listings only.', testId: 'refresh-amazon-only' }
  return null
}

/**
 * The refresh job in words (GET /jobs/{id}). The job envelope does not say whether the worker
 * read anything: a refresh can end `succeeded` having stopped first (the listing has no item on
 * Amazon). So a finished job is judged only from the read taken after it ended (`outcome`):
 * 'loading' until that read lands, then the view (still no set reads "nothing read"), or
 * 'error' when that read failed (the page shows the load error, so no outcome is claimed).
 * `before` is the id of the set on the screen when the refresh was asked for: the same id after it
 * means nothing new was stored, so the page never calls the earlier results refreshed.
 */
export type RefreshOutcome = CompetitorsView | 'loading' | 'error' | null

export function refreshJobView(
  job: Pick<JobEnvelope, 'status'> | null | undefined,
  outcome?: RefreshOutcome,
  before?: string | null,
): { title: string; tone: 'neutral' | 'success' | 'attention'; working: boolean } | null {
  if (!job) return null
  switch (job.status) {
    case 'queued':
    case 'running':
      return { title: 'Reading competitors from Amazon…', tone: 'neutral', working: true }
    case 'succeeded':
    case 'partial':
      if (outcome === 'loading') return { title: 'Refresh finished, loading the results…', tone: 'neutral', working: true }
      if (outcome === 'error') return { title: 'Refresh finished', tone: 'neutral', working: false }
      if (outcome?.kind === 'none') return { title: 'Kuinn read nothing this time. The listing needs an item on Amazon first.', tone: 'neutral', working: false }
      if (before && outcome?.kind === 'set' && outcome.set.id === before)
        return { title: 'Kuinn read nothing new this time. The earlier results stay below.', tone: 'neutral', working: false }
      return { title: 'Refresh finished', tone: 'success', working: false }
    default:
      return { title: 'The refresh did not finish. The last results stay below.', tone: 'attention', working: false }
  }
}

/** No working Amazon account, so Kuinn can read nothing: who can connect it, with the way there. */
export function connectWords(state: 'none' | 'reconnect', canConnect: boolean, shown: boolean) {
  const goal = shown ? 'refresh these products' : 'see similar products'
  if (state === 'none')
    return canConnect
      ? { title: `Connect Amazon to ${goal}`, line: 'No Amazon account is connected, so Kuinn can’t read them.', button: 'Connect Amazon' }
      : { title: 'No Amazon account is connected', line: 'Kuinn can’t read similar products until one is. An owner or admin can connect it.', button: null }
  return canConnect
    ? { title: `Connect Amazon again to ${goal}`, line: 'Amazon no longer accepts the connection, so Kuinn can’t read them.', button: 'Reconnect Amazon' }
    : { title: 'Amazon has to be connected again', line: 'Kuinn can’t read similar products until it is. An owner or admin can reconnect it.', button: null }
}
