/**
 * Live confirmation proof (hi-fi p14). Build note: "Live means confirmed. Only render Live with a
 * marketplace status, a listing ID and a last-sync time." The API does not expose `external_id`,
 * `live_confirmed_at` or `last_synced_at` yet (analysis plan Appendix A, p14), so the proof is
 * assembled from what it does expose:
 *
 *   - marketplace status: `marketplace_state` (GET /listings/{id}/status, fresher than the detail);
 *   - listing ID: the backend builds `live_url` from the marketplace's own ID once it is live
 *     (status_sync_outcome.py, registry.live_url; Amazon only, Flipkart returns none);
 *   - confirmation time: the `resolved_at` of the submission whose outcome is `live`.
 *
 * All three must be present to say Live. Otherwise the page says what is missing.
 *
 * On Amazon the time is of one send. After an update of a listing that was live already it does not say
 * that the update shows there, so such a listing is `updated`, and `updating` until the update is done.
 */
import type { Schema } from '@/api/types'
import type { Listing, Submission } from '@/features/listings/model'
import { needsYourInfo } from '@/lib/listing-chip'

export type ListingStatusOut = Schema<'ListingStatusOut'>

/** `earlier`: the newest try sent nothing, and the marketplace still works on the send before it. */
export type ProofState = 'live' | 'updating' | 'earlier' | 'unconfirmed' | 'partial' | 'not-buyable' | 'waiting' | 'problem' | 'not-sent'

export interface Proof {
  state: ProofState
  marketplaceState: Listing['marketplace_state']
  liveUrl: string | null
  /** The marketplace's ID, read from the live link the backend built from it. */
  externalId: string | null
  latest: Submission | null
  confirmedAt: string | null
  /** Live, and the newest send is an update that Amazon took: only its own time is told, never that it was confirmed. */
  updated: boolean
  sentAt: string | null
  attempt: number | null
  variants: { live: number; total: number } | null
  /** How the last send ended when it left nothing on the marketplace: it said no, or the send failed. */
  refused: 'rejected' | 'error' | null
  skus: string[]
  /** What stops us from saying Live, in plain words. */
  missing: string[]
}

const TAKEN: ReadonlySet<Submission['outcome']> = new Set(['accepted', 'live', 'superseded'])

/**
 * The newest send changed a listing that was there before it. A `patch` can also finish a first send, so it
 * counts only after a send that was live, or when no send made the listing: it was brought in from Amazon.
 */
function isUpdate([latest, ...older]: readonly Submission[]): boolean {
  if (!latest || latest.operation === 'create') return false
  return latest.operation === 'update' || older.some((s) => s.outcome === 'live') || !older.some((s) => s.operation === 'create')
}

/**
 * The marketplace took a later version of a listing that Kuinn sent whole before, so a value of an older send can
 * still be there that the newest one left out. A `patch` counts too: a change that adds a size is one. It also is
 * how chosen fields go again, so what is said on this must be true of that as well. A part counts as taken.
 */
export function changedThere(sends: readonly Submission[]): boolean {
  const took = (s: Submission) => TAKEN.has(s.outcome) || s.outcome === 'partially_accepted'
  return sends.some((s, i) => took(s) && (s.operation === 'update' || (s.operation === 'patch' && sends.slice(i + 1).some((o) => o.operation !== 'patch' && took(o) && o.listing_version_id !== s.listing_version_id))))
}

/** amazon.in/dp/B0C9X12345 → "B0C9X12345". Only the shapes the backend builds. */
export function externalIdFromUrl(url: string | null | undefined): string | null {
  if (!url) return null
  const m = /\/dp\/([A-Z0-9]{10})(?:[/?#]|$)/i.exec(url)
  return m ? m[1]!.toUpperCase() : null
}

/** "B0C9X12345" → "B0C9X••••" (the design masks the tail; the full ID stays in the link). */
export function maskId(id: string): string {
  return id.length <= 5 ? id : `${id.slice(0, 5)}••••`
}

export function liveProof(
  listing: Pick<Listing, 'status' | 'marketplace_state' | 'live_url'> & Partial<Pick<Listing, 'display_state' | 'marketplace'>> & { external_id?: string | null },
  status: Pick<ListingStatusOut, 'status' | 'marketplace_state'> | null | undefined,
  submissionsNewestFirst: readonly Submission[],
): Proof {
  const marketplaceState = status?.marketplace_state ?? listing.marketplace_state
  const listingStatus = status?.status ?? listing.status
  const latest = submissionsNewestFirst[0] ?? null
  const liveSub = submissionsNewestFirst.find((s) => s.outcome === 'live') ?? null
  const confirmedAt = liveSub?.resolved_at ?? null
  const liveUrl = listing.live_url ?? null
  // SI9 sends the marketplace's own ID; older backends only the link built from it.
  const externalId = listing.external_id || externalIdFromUrl(liveUrl)
  const items = (liveSub ?? latest)?.items ?? []
  const variants = items.length ? { live: items.filter((i) => i.marketplace_state === 'live').length, total: items.length } : null

  // The listing keeps `not_submitted` when a send is refused, and `blocked` when a person must act.
  const ended = latest?.outcome === 'rejected' || latest?.outcome === 'error' ? latest.outcome : null
  const refused = marketplaceState === 'not_submitted' && listingStatus !== 'publishing' && listingStatus !== 'published' ? ended : null

  const missing: string[] = []
  if (marketplaceState !== 'live') missing.push('the marketplace has not reported it live')
  if (!liveUrl) missing.push('Kuinn does not have the marketplace’s listing ID yet')
  if (!confirmedAt) missing.push('no confirmed sync time is recorded')

  const update = listing.marketplace === 'amazon' && isUpdate(submissionsNewestFirst)

  let state: ProofState
  if (!missing.length) state = update && latest?.outcome === 'accepted' ? 'updating' : 'live'
  else if (marketplaceState === 'live') state = 'unconfirmed'
  else if (marketplaceState === 'partially_live') state = 'partial'
  // SI9: published + inactive is on the marketplace with its ID, but not buyable yet. With an open
  // problem it does not clear by itself: that is a problem, below.
  else if (marketplaceState === 'inactive' && listingStatus === 'published' && !needsYourInfo(listing)) state = 'not-buyable'
  // Every send is on record before it goes out. The newest one on record was taken, so the try that failed sent
  // nothing. A send that was refused is on record itself: that is a problem, below.
  else if (listingStatus === 'failed' && marketplaceState === 'processing' && latest && TAKEN.has(latest.outcome)) state = 'earlier'
  else if (marketplaceState === 'rejected' || marketplaceState === 'removed' || marketplaceState === 'inactive' || listingStatus === 'failed' || refused)
    state = 'problem'
  else if (listingStatus === 'published' || listingStatus === 'publishing' || latest) state = 'waiting'
  else state = 'not-sent'

  return {
    state,
    marketplaceState,
    liveUrl,
    externalId,
    latest,
    confirmedAt,
    updated: state === 'updating' || (state === 'live' && update && latest?.outcome === 'live'),
    sentAt: latest?.sent_at ?? null,
    attempt: latest?.attempt ?? null,
    variants,
    refused,
    skus: [...new Set(items.map((i) => i.seller_sku))],
    missing,
  }
}
