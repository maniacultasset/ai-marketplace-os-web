/**
 * "Approve and resend" (SI11 F3, P:D3): one click by a teammate who may approve and did not make
 * the version, on a version that goes out again (a fix Kuinn prepared, or any change to a listing
 * the marketplace already saw). Two calls: approve, then publish. There is no automatic publish on
 * approval in the backend, and the button never repeats a call on its own.
 *
 * Maker-checker: the server's own answer (ListingDetail.can_approve / approve_hint) decides. The
 * maker or editor of the version, including a seller whose fact answer made it (T51), sees
 * "Sent to a teammate for approval" and no button.
 */
import type { Action } from '@/lib/permissions'
import { describeError } from '@/api/errors'
import { startWork } from '@/api/work'
import { approveItems, publishItems, summarizeBatch, type ActionState, type BatchAccepted, type BatchResult, type Listing, type ListingDetail } from '@/features/listings/model'
import { OWN_EDIT_COPY } from '@/features/team-account/approver'
import { needsYourInfo, onlyWaitsForFormat, waitingLine } from '@/lib/listing-chip'
import { wasSent, type Resolution } from './resolution-model'

export type ResendView =
  /** The approve button reads "Approve and resend" and publishes after the approval. */
  | { kind: 'approve_and_resend'; state: ActionState }
  /** The viewer made this version: a teammate approves and resends it. */
  | { kind: 'teammate' }
  /** Not a resend, or the viewer can't send: the normal footer. */
  | { kind: 'none' }

export const TEAMMATE_TEXT = 'Sent to a teammate for approval'

export interface ResendInput {
  resolution: Pick<Resolution, 'state' | 'attempts'> | null | undefined
  listing: Pick<ListingDetail, 'marketplace' | 'status' | 'can_approve' | 'approve_hint'>
  /** listingActions(...).approve: role, status, checks and maker-checker already folded in. */
  approve: ActionState
  can: (a: Action) => boolean
  publishBuilt: boolean
}

/** A version that goes out again once approved: a prepared fix, or a change after a send. */
export function isResend(r: ResendInput['resolution']): boolean {
  if (!r) return false
  return r.state === 'fix_ready' || wasSent(r)
}

export function resendView({ resolution, listing, approve, can, publishBuilt }: ResendInput): ResendView {
  // Flipkart publishing is off: only Amazon listings are resent from here.
  if (listing.marketplace !== 'amazon' || !isResend(resolution)) return { kind: 'none' }
  // Only a version waiting for review is approved here; an approved one is published from the banner.
  if (listing.status !== 'validated' && listing.status !== 'needs_review') return { kind: 'none' }
  if (listing.can_approve === false && listing.approve_hint === 'own_work') return { kind: 'teammate' }
  if (!approve.show || !can('listing:publish') || !publishBuilt) return { kind: 'none' }
  return { kind: 'approve_and_resend', state: approve }
}

export type ResendOutcome =
  | { step: 'sent'; jobId: string | null }
  /** Nothing was approved, so nothing was sent. */
  | { step: 'approve_failed'; message: string; requestId: string | null; result?: BatchResult }
  /** The approval stands; the send was refused. The Publish button on the page tries again. */
  | { step: 'publish_failed'; message: string; requestId: string | null }

export interface ResendCalls {
  approve: (items: ReturnType<typeof approveItems>) => Promise<BatchResult>
  publish: (items: ReturnType<typeof publishItems>) => Promise<BatchAccepted>
}

type Row = Pick<Listing, 'id' | 'status' | 'status_reason' | 'current_version_id' | 'approved_version_id'>

const refId = (e: unknown): string | null =>
  e && typeof e === 'object' && 'correlationId' in e ? ((e as { correlationId?: string | null }).correlationId ?? null) : null

/** Approve, then publish, once each. A refused approval never publishes. */
export async function approveThenPublish(listing: Row, calls: ResendCalls): Promise<ResendOutcome> {
  const work = startWork()
  let approved: BatchResult
  try {
    approved = await calls.approve(approveItems([listing]))
  } catch (e) {
    return { step: 'approve_failed', message: describeError(e), requestId: refId(e) }
  }
  const a = summarizeBatch(approved)
  if (!a.ok.some((i) => i.listing_id === listing.id)) {
    const f = a.failed[0]
    return { step: 'approve_failed', message: f?.message ?? 'The approval was not recorded.', requestId: f?.requestId ?? null, result: approved }
  }
  // Publish right away: nothing is re-read in between (a re-read waiting on a 429 left the
  // listing approved and never sent). The approved version is the one just approved.
  let sent: BatchAccepted
  try {
    // The approved version is the current one: publish exactly that.
    sent = await work.send(() => calls.publish(publishItems([listing])))
  } catch (e) {
    return { step: 'publish_failed', message: describeError(e), requestId: refId(e) }
  }
  const p = summarizeBatch(sent)
  const ok = p.ok.find((i) => i.listing_id === listing.id)
  if (ok) return { step: 'sent', jobId: ok.job_id ?? null }
  const f = p.failed[0]
  return { step: 'publish_failed', message: f?.message ?? 'The send was not accepted.', requestId: f?.requestId ?? null }
}

/**
 * What a saved edit says instead of who approves it, while nobody can approve the version the
 * server answered with (`saved`); null when it can be approved. `before` is the listing the edit
 * was made on, `approve` the page's own Approve for `saved`. "Blocked" is said only of a blocked
 * status, where Approve is off too. A status that is not blocked can still hold something for the
 * seller (a photo problem the checks opened): Approve is on then and the server refuses it, so the
 * message says only that something needs them.
 */
export function savedHeldLine({
  saved,
  before,
  approve,
  ownApproval,
}: {
  saved: Pick<Listing, 'marketplace' | 'status' | 'status_reason'> & Partial<Pick<Listing, 'display_state' | 'needs_you_count' | 'publish_state'>>
  before: Pick<Listing, 'status'> & Partial<Pick<Listing, 'display_state'>>
  approve: ActionState
  ownApproval: boolean
}): string | null {
  if (onlyWaitsForFormat(saved)) return waitingLine(saved.marketplace)
  const wasBlocked = before.status === 'blocked'
  if (saved.status === 'blocked') return `The checks ran again and the listing is ${wasBlocked ? 'still' : 'now'} blocked. What to do next is on this page.`
  if (needsYourInfo(saved)) return `The checks ran again. Something ${wasBlocked || needsYourInfo(before) ? 'still needs' : 'needs'} you before it can be approved.`
  // An owner who may approve their own edit still can't while a check is missing, for example.
  return ownApproval && !approve.enabled && approve.reason ? `The checks ran again. ${approve.reason}` : null
}

interface SavedToast {
  ownApproval: boolean
  resendEdit: boolean
  mp: string
  /** savedHeldLine(): said instead of who approves. */
  held: string | null
}

/**
 * The toast after one section's inline save (client feedback 16 and item 17). With owner approval
 * on, the owner is told they may approve it themselves (as the full edit dialog says), never that
 * a teammate must; on a resend, that approving sends it again. A version nobody can approve yet
 * says that instead.
 */
export function sectionSavedToast(label: string, { ownApproval, resendEdit, mp, held }: SavedToast): { title: string; description: string } {
  if (held) return { title: `${label} saved`, description: `Kept as your edit and locked. ${held}` }
  if (ownApproval)
    return { title: `${label} saved`, description: `Kept as your edit and locked. ${resendEdit ? OWN_EDIT_COPY.toastResend(mp) : OWN_EDIT_COPY.toast}` }
  if (resendEdit) return { title: TEAMMATE_TEXT, description: `Saved as a new version. A teammate approves it and sends it to ${mp} again.` }
  return { title: `${label} saved`, description: 'Kept as your edit and locked. The checks ran again. Someone else approves it.' }
}

/** The same after the full edit dialog. */
export function editSavedToast({ ownApproval, resendEdit, mp, held }: SavedToast): { title: string; description: string } {
  const title = 'Saved as a new version'
  if (held) return { title, description: held }
  if (ownApproval) return { title, description: resendEdit ? OWN_EDIT_COPY.toastResend(mp) : OWN_EDIT_COPY.toast }
  if (resendEdit) return { title: TEAMMATE_TEXT, description: `Saved as a new version. A teammate approves it and sends it to ${mp} again.` }
  return { title, description: 'The checks ran again. Someone else approves your edit.' }
}
