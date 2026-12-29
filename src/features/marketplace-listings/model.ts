/**
 * Listings on Amazon (V2 Week 2): the latest read of each Amazon listing, the catalog import that
 * reads them, and Bring into Kuinn. Draft pending the team's flow review.
 *
 * Every word here comes from the backend's own rules (routers/listing_health.py,
 * services/catalog_imports.py, services/health_adopt.py). The screen never computes an order or a
 * number: rows come in the server's order, counts and waits come from the server.
 */
import { z } from 'zod'
import { isApiError, type ApiError } from '@/api/errors'
import type { JobEnvelope, Schema } from '@/api/types'
import { fieldLabel } from '@/features/listing-flow/format'
import { STATUS_WORD } from '@/lib/listing-chip'
import { LISTINGS_ON_AMAZON } from '@/lib/page-names'
import type { SnapshotFilters } from '@/lib/query-keys'

export type ListingSnapshot = Schema<'ListingSnapshotOut'>
export type AdoptOut = Schema<'AdoptOut'>

/** The listing's name on screen: its title, else its SKU. */
export const rowName = (s: Pick<ListingSnapshot, 'title' | 'seller_sku'>) => s.title || `SKU ${s.seller_sku}`

export const marketplaceListingsSearchSchema = z.object({
  account: z.string().uuid().optional().catch(undefined),
  kuinn: z.enum(['yes', 'no']).optional().catch(undefined),
  suppressed: z.enum(['yes']).optional().catch(undefined),
})
export type MarketplaceListingsSearch = z.infer<typeof marketplaceListingsSearchSchema>

/** The page's search as the snapshot list's filters (absent: no filter). */
export function snapshotFilters(s: MarketplaceListingsSearch): SnapshotFilters {
  return {
    accountId: s.account,
    inKuinn: s.kuinn === undefined ? undefined : s.kuinn === 'yes',
    suppressed: s.suppressed === 'yes' ? true : undefined,
  }
}

export const KUINN_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'no', label: 'Not in Kuinn' },
  { value: 'yes', label: 'In Kuinn' },
] as const
export type KuinnFilter = (typeof KUINN_FILTERS)[number]['value']

type Tone = 'success' | 'attention' | 'danger' | 'neutral'

/**
 * How the marketplace shows the listing, from its newest read: a suppression signal first, then
 * the BUYABLE / DISCOVERABLE statuses. A glyph and words with every tone (never colour alone).
 */
export function liveState(s: Pick<ListingSnapshot, 'suppressed' | 'suppressed_signal' | 'statuses'>): { label: string; glyph: string; tone: Tone } {
  if (s.suppressed_signal === 'listing_suppressed') return { label: 'Suppressed on Amazon', glyph: '✕', tone: 'danger' }
  if (s.suppressed_signal === 'search_suppressed') return { label: 'Hidden from search', glyph: '!', tone: 'attention' }
  if (s.suppressed_signal === 'buyable_not_discoverable') return { label: 'Buyable, not in search', glyph: '!', tone: 'attention' }
  if (s.suppressed) return { label: 'Suppressed on Amazon', glyph: '✕', tone: 'danger' }
  const st = s.statuses ?? []
  const buyable = st.includes('BUYABLE')
  const found = st.includes('DISCOVERABLE')
  if (buyable && found) return { label: 'Live', glyph: '✓', tone: 'success' }
  if (buyable) return { label: 'Buyable, not in search', glyph: '!', tone: 'attention' }
  if (found) return { label: STATUS_WORD.liveNotBuyable, glyph: '!', tone: 'attention' }
  return { label: 'Not buyable', glyph: '–', tone: 'neutral' }
}

/** Where the read came from, in words. */
export const ORIGIN_LABEL: Record<ListingSnapshot['origin'], string> = {
  catalog_import: 'Read from Amazon',
  status_sync: 'Status check',
  monitor: 'Monitoring',
  fix_verify: 'Fix check',
  scan_refresh: 'Health check',
}

/** "about 3 hours" from a Retry-After in seconds (the server's number, rounded up for words). */
export function waitWords(seconds: number | null | undefined): string {
  const s = Math.max(0, seconds ?? 0)
  if (s < 90) return 'a minute'
  const minutes = Math.ceil(s / 60)
  if (minutes < 90) return `${minutes} minutes`
  const hours = Math.ceil(s / 3600)
  return hours === 1 ? 'an hour' : `${hours} hours`
}

export interface Refusal {
  title: string
  line: string
  testId: string
  /** Where to go to put it right (only when there is one place). */
  link?: { to: '/marketplaces' | '/products' | '/marketplace-listings'; label: string }
  /** Asking again for the same read gives the same answer, so it is not offered again beside it. */
  lasting?: boolean
}

/**
 * POST /listing-health/catalog-imports refusals (backend services/catalog_imports.py): 429
 * RATE_LIMITED is the one-day cooldown with Retry-After; 409 AUTH_EXPIRED an account that must
 * reconnect; 404 an unknown account; 422 a Flipkart account. A 501 is not a refusal: the action
 * hides (`importOff`).
 */
export function importRefusal(err: unknown): Refusal | null {
  if (!isApiError(err)) return null
  const e: ApiError = err
  if (e.status === 429)
    return {
      title: 'Read recently',
      line: `Kuinn read this account’s listings less than a day ago. You can read them again in about ${waitWords(e.retryAfter)}.`,
      testId: 'import-cooldown',
    }
  if (e.type === 'AUTH_EXPIRED')
    return {
      title: 'Reconnect Amazon first',
      line: 'Amazon needs you to sign in again before Kuinn can read your listings.',
      testId: 'import-reconnect',
      link: { to: '/marketplaces', label: 'Go to marketplaces' },
    }
  if (e.status === 404)
    return { title: 'Account not found', line: 'This Amazon account is no longer connected to your brand.', testId: 'import-no-account', link: { to: '/marketplaces', label: 'Go to marketplaces' } }
  if (e.status === 422) return { title: 'Amazon only', line: 'Kuinn reads existing listings from Amazon accounts only.', testId: 'import-amazon-only' }
  return null
}

export const importOff = (err: unknown) => isApiError(err) && err.type === 'NOT_IMPLEMENTED'

/** The import job in words (GET /jobs/{id}). A finished import may be partial: never "all imported". */
export function importJobView(job: Pick<JobEnvelope, 'status' | 'error'> | null | undefined): { title: string; line: string; tone: 'neutral' | 'success' | 'attention' | 'danger'; working: boolean } | null {
  if (!job) return null
  switch (job.status) {
    case 'queued':
      return { title: 'Waiting to start', line: 'Kuinn starts reading your Amazon listings shortly. Nothing is changed on Amazon.', tone: 'neutral', working: true }
    case 'running':
      return { title: 'Reading your Amazon listings…', line: 'This can take a while for a large catalog. You can leave this page; the list updates when it ends.', tone: 'neutral', working: true }
    case 'succeeded':
      return { title: 'Finished reading', line: 'The list below shows the latest read of each listing Kuinn could read.', tone: 'success', working: false }
    case 'partial':
      return { title: 'Finished reading, with gaps', line: 'Kuinn read some of your listings, not all. The list below shows the ones it read.', tone: 'attention', working: false }
    case 'cancelled':
      return { title: 'Reading stopped', line: 'The reading was stopped. The list keeps what was read before it stopped.', tone: 'attention', working: false }
    default: {
      const code = job.error?.error_code
      // A refused account: only the server's words say how long to wait and what to check. The words of
      // the other codes can name a job, not something a seller knows.
      const said = code === 'ACCOUNT_PERMISSION_DENIED' ? job.error?.errors?.[0]?.message?.trim() : null
      return {
        title: 'Kuinn did not finish reading',
        line: code === 'AUTH_EXPIRED' ? 'Amazon needs you to sign in again. Reconnect, then read them again.' : said || 'Kuinn could not read your listings this time. You can start it again.',
        tone: 'danger',
        working: false,
      }
    }
  }
}

/**
 * Bring into Kuinn refusals (backend services/health_adopt.py). The 422 VALIDATION_FAILED at
 * `snapshot_id` covers three reasons the API does not tell apart (a variation, an inactive seller
 * account, a SKU Kuinn cannot use), so the line names all three; a VALIDATION_FAILED at another
 * field is the listing's own text (missing, or over a limit), named by its field.
 *
 * `on`: the list of listings, or the report page of one, which has no list to point at.
 */
export function adoptRefusal(err: unknown, on: 'list' | 'report' = 'list'): Refusal | null {
  if (!isApiError(err)) return null
  const e: ApiError = err
  if (on === 'report' && adoptListStale(err))
    return {
      title: e.type === 'STALE_VERSION' ? 'The marketplace shows a newer version' : 'Listing read not found',
      line: e.type === 'STALE_VERSION' ? 'Kuinn has a newer read of this listing.' : 'Kuinn no longer has this version of the listing.',
      testId: e.type === 'STALE_VERSION' ? 'adopt-stale' : 'adopt-not-found',
      link: { to: '/marketplace-listings', label: `Find it in ${LISTINGS_ON_AMAZON}` },
      lasting: true,
    }
  if (e.type === 'STALE_VERSION')
    return { title: 'Amazon shows a newer version', line: 'Kuinn has a newer read of this listing. The list now shows it; bring that one in.', testId: 'adopt-stale' }
  if (e.type === 'SKU_CONFLICT')
    return {
      title: 'This SKU is already a Kuinn product',
      line: 'Another product in Kuinn uses this SKU (a deleted one counts too), so Kuinn can’t bring this listing in.',
      testId: 'adopt-sku-conflict',
      link: { to: '/products', label: 'Go to products' },
      lasting: true,
    }
  if (e.type === 'CATEGORY_NOT_MAPPED')
    // Several categories share the type, none has it, or the one that has it is off: the API tells none of these apart.
    return {
      title: 'No single category fits',
      line: 'This Amazon product type fits more than one Kuinn category, as with jeans and trousers, or none yet. Kuinn can’t choose for you, so it can’t bring this listing in. Change it in Seller Central for now.',
      testId: 'adopt-category',
      lasting: true,
    }
  if (e.type === 'IDEMPOTENCY_KEY_REUSED')
    return { title: 'Try again', line: 'This request was already sent with different details. Try again.', testId: 'adopt-key' }
  if (e.status === 404) return { title: 'Listing read not found', line: 'This read is gone or belongs to another brand. The list has been read again.', testId: 'adopt-not-found' }
  if (e.type === 'VALIDATION_FAILED') {
    const loc = e.details[0]?.loc ?? []
    // The API splits `content.bullets[2]` into ["body", "content", "bullets", 2]: put the index back.
    const field =
      loc[0] === 'body' ? loc.slice(1).reduce<string>((p, seg) => (typeof seg === 'number' ? `${p}[${seg}]` : p ? `${p}.${seg}` : String(seg)), '') : ''
    if (!field || field === 'snapshot_id')
      return {
        title: 'Kuinn can’t bring this listing in',
        line: 'Kuinn brings in single listings only. This one is a variation, its seller account is not active, or its SKU is one Kuinn can’t use. You can still check its health here.',
        testId: 'adopt-not-standalone',
        lasting: true,
      }
    if (field === 'attributes')
      return {
        title: 'Its text doesn’t fit Kuinn',
        line: 'It has more attributes than Kuinn can hold, so Kuinn can’t bring it in.',
        testId: 'adopt-attributes',
        lasting: true,
      }
    return {
      title: 'Its text doesn’t fit Kuinn',
      line: `${fieldLabel(field)} is missing or longer than Kuinn allows. Kuinn never cuts text; fix it on Amazon, read your listings again, then try.`,
      testId: 'adopt-text',
      lasting: true,
    }
  }
  return null
}

export const adoptOff = (err: unknown) => isApiError(err) && err.type === 'NOT_IMPLEMENTED'

/** A refusal that means the list is out of date (a newer read exists, or this one is gone). */
export const adoptListStale = (err: unknown) => isApiError(err) && (err.type === 'STALE_VERSION' || err.status === 404)
