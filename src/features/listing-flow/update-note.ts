/**
 * What an update of a listing on Amazon carries, for the place where a person sends it. Only for a send of
 * the whole listing after an earlier whole one. What is not known counts as no, so the page never says it of
 * a send that carries less: a copy with chosen fields, the rest of a send taken in part, or the changed text
 * of a listing brought in from Amazon. Nor of a listing that Amazon does not show: nothing goes out to that.
 */
import type { AuditEvent, Listing, Submission } from '@/features/listings/model'
import type { ListingVersion } from '@/features/listings/versions'
import type { Issue } from '@/features/inbox/model'
import { isThere, priceWasSent } from '@/features/products-add/price-on-amazon'
import { problemOf } from './live-problem'

export const UPDATE_NOTE =
  'This update sends what you changed in Kuinn. What you changed only in Seller Central stays as it is. If you changed the same thing in both places, Amazon gets the value from Kuinn. What you removed in Kuinn stays on Amazon until you remove it in Seller Central.'

const ASKED = 'listing.resend_requested'
/** The request and the version it made are one transaction, so they have one time. */
const ONE_WRITE_MS = 1000

export function sendsUpdate({
  listing,
  sends,
  versions,
  history,
  issues,
}: {
  listing: Pick<Listing, 'id' | 'marketplace' | 'marketplace_state' | 'current_version_id'>
  /** Newest first; null until read. */
  sends: readonly Submission[] | null
  versions: readonly Pick<ListingVersion, 'id' | 'created_at'>[] | null
  history: readonly Pick<AuditEvent, 'action' | 'occurred_at'>[] | null
  issues: readonly Issue[] | null
}): boolean {
  if (!isThere(listing) || !sends || !history || !issues || !priceWasSent(sends)) return false
  if (issues.some((i) => i.status === 'open' && i.listing_id === listing.id && problemOf(i)?.kind === 'gone')) return false
  const version = versions?.find((v) => v.id === listing.current_version_id)
  if (!version) return false
  if (sends.find((s) => s.listing_version_id === version.id)?.outcome === 'partially_accepted') return false
  const made = Date.parse(version.created_at)
  return !history.some((e) => e.action === ASKED && Math.abs(Date.parse(e.occurred_at) - made) < ONE_WRITE_MS)
}
