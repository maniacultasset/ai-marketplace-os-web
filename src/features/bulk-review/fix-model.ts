/**
 * Bulk "Fix selected" (V2 Week 2, POST /listing-health/fixes). Draft pending the team's flow review.
 *
 * Each selected listing's latest finished health check is the fix's scan; a listing with none, or
 * whose latest check failed or could not read the listing, is skipped before sending. The server answers every item in
 * request order: a fix (and its job), only seller questions (all three ids null), or the code that
 * refused it. Every drafted version waits for a second person's approval; nothing is published here.
 */
import type { Schema } from '@/api/types'

export type FixBatchItemOut = Schema<'HealthFixBatchItemOut'>
type ErrorCode = Schema<'ErrorCode'>

/** One fix item the server refused, in words (backend health_fix_requests.py, `_FIX_BATCH`). */
export function fixItemLine(code: ErrorCode | null | undefined, message?: string | null): string {
  // The API words the one refusal its code does not tell apart: an edit that is not published yet.
  if (code === 'INVALID_STATUS_TRANSITION' && message) return message
  switch (code) {
    case 'NOT_FOUND':
      return 'Its health check was not found. Check the listing again.'
    case 'LISTING_NOT_IN_KUINN':
      return 'It is not a Kuinn listing on this seller account, so Kuinn can’t write a fix.'
    case 'STALE_VERSION':
      return 'The listing or Kuinn’s checks changed after its last health check. Check it again, then ask for the fix.'
    case 'LISTING_BUSY':
      return 'Kuinn is already fixing or writing it.'
    case 'VALIDATION_FAILED':
      return 'Nothing in its health check is something Kuinn can rewrite or ask you about.'
    case 'LISTING_PAUSED':
      return 'The listing is paused. Kuinn doesn’t change it in this state.'
    case 'LISTING_ARCHIVED':
      return 'The listing is archived. Kuinn doesn’t change it in this state.'
    case 'INVALID_STATUS_TRANSITION':
      return 'Its current status doesn’t allow a rewrite. Try again once Kuinn has written it.'
    default:
      return 'Kuinn couldn’t ask for this fix.'
  }
}

export interface FixRunResult<T> {
  /** Listings Kuinn is fixing (a fix id), each waiting for a person's approval once checked. */
  fixing: { listingId: string; fixId: string }[]
  /** Listings where Kuinn only asked the seller questions (no fix written). */
  questions: string[]
  refused: { listingId: string; line: string }[]
  /** A whole call failed: its items were not processed. */
  notSent: { listingId: string; message: string }[]
  skipped: { listing: T; reason: string }[]
}

export type FixCall = { ok: true; scanToListing: Map<string, string>; data: FixBatchItemOut[] } | { ok: false; ids: string[]; message: string }

/** Folds the per-call answers into one result, in the order the items were sent. */
export function foldFixes<T>(skipped: { listing: T; reason: string }[], calls: FixCall[]): FixRunResult<T> {
  const r: FixRunResult<T> = { fixing: [], questions: [], refused: [], notSent: [], skipped }
  for (const c of calls) {
    if (!c.ok) {
      for (const id of c.ids) r.notSent.push({ listingId: id, message: c.message })
      continue
    }
    for (const item of c.data) {
      const listingId = c.scanToListing.get(item.scan_id) ?? item.scan_id
      if (item.error_code) r.refused.push({ listingId, line: fixItemLine(item.error_code, item.message) })
      else if (item.fix_id) r.fixing.push({ listingId, fixId: item.fix_id })
      else r.questions.push(listingId)
    }
  }
  return r
}

/** "3 being fixed · 1 with questions for you · 2 refused · 1 skipped" (only the parts that happened). */
export function fixHeadline(r: FixRunResult<unknown>): string {
  const n = (k: number) => k.toLocaleString('en-IN')
  return [
    `${n(r.fixing.length)} being fixed`,
    r.questions.length ? `${n(r.questions.length)} with questions for you` : null,
    r.refused.length ? `${n(r.refused.length)} refused` : null,
    r.notSent.length ? `${n(r.notSent.length)} not sent` : null,
    r.skipped.length ? `${n(r.skipped.length)} skipped` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Why a listing is skipped before sending, from its latest finished health check (or none). */
export function scanSkipReason(scan: { status: string } | null | undefined): string | null {
  if (!scan) return 'No health check yet'
  // The scans list holds finished scans only: not succeeded is failed or unavailable.
  if (scan.status === 'unavailable') return 'Its last health check could not read the listing. Check it again.'
  if (scan.status !== 'succeeded') return 'Its last health check failed. Check the listing again.'
  return null
}
