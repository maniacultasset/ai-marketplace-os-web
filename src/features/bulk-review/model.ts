/**
 * Bulk review, approve and publish (V2 Week 1, FE-W1-02). Who may be approved or published is
 * V1's own rule (features/listings/model `approveEligibility`, `publishEligibility`) plus the
 * deployment's publish switch (`publishGate`); the server still decides each item (maker-checker,
 * stale version) and the result shows every refusal. Calls carry at most 200 items each.
 */
import type { Listing } from '@/features/listings/model'
import { STATUS_WORD } from '@/lib/listing-chip'
import { approveEligibility, publishEligibility, summarizeBatch, type BatchOutcome, type Eligibility } from '@/features/listings/model'

/** POST /listings/approve and /listings/publish take at most 200 items per call. */
export const BATCH_MAX = 200

export function chunks<T>(rows: readonly T[], size = BATCH_MAX): T[][] {
  const out: T[][] = []
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size))
  return out
}

export type ReviewFilter = 'validated' | 'needs_review' | 'blocked' | 'approved' | 'all'

export const REVIEW_FILTERS: readonly { value: ReviewFilter; label: string }[] = [
  { value: 'validated', label: STATUS_WORD.readyToApprove },
  { value: 'needs_review', label: STATUS_WORD.hasWarnings },
  { value: 'blocked', label: STATUS_WORD.blocked },
  { value: 'approved', label: STATUS_WORD.approvedNotSent },
  { value: 'all', label: 'All' },
]

type Row = Pick<Listing, 'id' | 'status' | 'status_reason' | 'current_version_id' | 'approved_version_id' | 'marketplace'> & Partial<Pick<Listing, 'publish_state' | 'display_state'>>

/**
 * Publish eligibility with the deployment's switch: a listing whose marketplace cannot be sent to
 * now (Amazon paused, publishing not built) is skipped with that reason, never sent.
 */
export function publishable<T extends Row>(rows: readonly T[], open: (marketplace: string) => { ok: boolean; reason: string }): Eligibility<T> {
  const v1 = publishEligibility(rows)
  const out: Eligibility<T> = { eligible: [], skipped: [...v1.skipped] }
  for (const r of v1.eligible) {
    const gate = open(r.marketplace)
    if (gate.ok) out.eligible.push(r)
    else out.skipped.push({ listing: r, reason: gate.reason })
  }
  return out
}

/**
 * Approve eligibility on the bulk screen: V1's multi-item rule always, even for one selected row
 * (only `validated`), so a listing with warnings is approved on its own Review page after they are read.
 */
export function bulkApproveEligibility<T extends Row>(rows: readonly T[]): Eligibility<T> {
  const v1 = approveEligibility(rows)
  if (rows.length !== 1) return v1
  const out: Eligibility<T> = { eligible: [], skipped: [...v1.skipped] }
  for (const r of v1.eligible) {
    if (r.status === 'validated') out.eligible.push(r)
    else out.skipped.push({ listing: r, reason: 'With warnings: approve it on its own' })
  }
  return out
}

/** One action's honest result: done, refused by the server (with why), skipped before sending, or not sent. */
export interface ActionResult<T> {
  action: 'approve' | 'publish'
  done: string[]
  refused: { listingId: string; message: string; requestId: string | null }[]
  skipped: { listing: T; reason: string }[]
  /** A whole call failed (network, 4xx on the request): its items were not processed. */
  notSent: { listingId: string; message: string }[]
}

/** Folds the per-call outcomes into one result, in the order the items were sent. */
export function foldResult<T>(
  action: 'approve' | 'publish',
  skipped: { listing: T; reason: string }[],
  calls: ({ ok: true; outcome: BatchOutcome } | { ok: false; ids: string[]; message: string })[],
): ActionResult<T> {
  const r: ActionResult<T> = { action, done: [], refused: [], skipped, notSent: [] }
  for (const c of calls) {
    if (!c.ok) {
      for (const id of c.ids) r.notSent.push({ listingId: id, message: c.message })
      continue
    }
    for (const item of c.outcome.ok) r.done.push(item.listing_id)
    for (const f of c.outcome.failed) r.refused.push({ listingId: f.item.listing_id, message: f.message, requestId: f.requestId })
  }
  return r
}

export { summarizeBatch }

/** "48 approved · 2 refused · 3 skipped" (only the parts that happened). */
export function resultHeadline(r: ActionResult<unknown>): string {
  const verb = r.action === 'approve' ? 'approved' : 'sent'
  const parts = [
    `${r.done.length.toLocaleString('en-IN')} ${verb}`,
    r.refused.length ? `${r.refused.length.toLocaleString('en-IN')} refused` : null,
    r.notSent.length ? `${r.notSent.length.toLocaleString('en-IN')} not sent` : null,
    r.skipped.length ? `${r.skipped.length.toLocaleString('en-IN')} skipped` : null,
  ].filter(Boolean)
  return parts.join(' · ')
}
