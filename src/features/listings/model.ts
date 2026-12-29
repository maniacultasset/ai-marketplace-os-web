/**
 * Listings: contract types and the pure rules the screens follow. Every rule here mirrors the
 * backend (read-only reference under `.backend/apps/api/app/services`):
 *   - edit gate:        services/listing_edit.py `_gate`
 *   - approve / reject: services/review.py `_gate`, `REVIEWABLE`, `bulk_check`, maker_checker.py
 *   - publish:          services/publish.py, services/publish_rules.py `publish_event`
 *   - retry-fields:     services/publish.py `RETRY_FIELDS_REASONS`
 *   - refresh-status:   services/publish.py `refresh_status`
 *   - regenerate:       services/generation.py (`created` → 409, busy → 409)
 * The server still decides; these only hide or explain what it would refuse.
 */
import type { ErrorCode, Schema } from '@/api/types'
import { MARKETPLACES } from '@/components/la/marketplace'
import { STATUS_WORD, WAITING_REASON, waitingLine, waitsForFormat } from '@/lib/listing-chip'
import type { Action } from '@/lib/permissions'

export type Listing = Schema<'ListingOut'>
export type ListingDetail = Schema<'ListingDetail'>
export type CanonicalListing = Schema<'CanonicalListing'>
export type ListingStatus = Schema<'ListingStatus'>
export type MarketplaceState = Schema<'MarketplaceState'>
export type ItemMarketplaceState = Schema<'ItemMarketplaceState'>
export type Marketplace = Schema<'Marketplace'>
export type AuditEvent = Schema<'AuditEventOut'>
export type Submission = Schema<'SubmissionOut'>
export type MarketplacePreview = Schema<'MarketplacePreview'>
export type ValidationSummary = Schema<'ValidationSummary'>
export type ValidationStage = Schema<'ValidationResult'>
export type BatchResult = Schema<'BatchResult'>
export type BatchAccepted = Schema<'BatchAccepted'>
export type BatchItemResult = Schema<'BatchItemResult'>
export type JobAccepted = Schema<'JobAccepted'>
export type GenerateBody = Schema<'GenerateListingRequest'>
export type ApproveItem = Schema<'ApproveItem'>
export type PublishItem = Schema<'PublishItem'>
export type ContentPatch = Schema<'ListingContentPatch'>
export type ErrorSource = Schema<'ErrorSource'>

type Tone = 'muted' | 'brand' | 'success' | 'warning' | 'danger'

export const LISTING_STATUSES: readonly ListingStatus[] = [
  'needs_review',
  'validated',
  'approved',
  'publishing',
  'published',
  'blocked',
  'failed',
  'generating',
  'created',
]

export const STATUS_META: Record<ListingStatus, { label: string; tone: Tone; hint: string }> = {
  created: { label: STATUS_WORD.draft, tone: 'muted', hint: 'Nothing is written yet.' },
  generating: { label: STATUS_WORD.writing, tone: 'brand', hint: 'Kuinn is writing this listing.' },
  validated: { label: STATUS_WORD.readyToApprove, tone: 'brand', hint: 'Passed every check. A reviewer can approve it.' },
  needs_review: { label: STATUS_WORD.hasWarnings, tone: 'warning', hint: 'Passed with warnings. Read them before approving.' },
  approved: { label: STATUS_WORD.approvedNotSent, tone: 'success', hint: 'Approved. It can be sent to the marketplace.' },
  publishing: { label: STATUS_WORD.sending, tone: 'brand', hint: 'Being sent to the marketplace.' },
  published: { label: 'Sent', tone: 'success', hint: 'Sent to the marketplace.' },
  blocked: { label: STATUS_WORD.blocked, tone: 'danger', hint: 'Needs attention before it can move on.' },
  failed: { label: STATUS_WORD.failed, tone: 'danger', hint: 'The last step failed.' },
}

/** `listings.status_reason` values the backend writes (services/*), in plain words. */
const REASON_LABEL: Record<string, string> = {
  // The server keeps this reason after the last answer, until the listing is written again.
  human_task_open: 'Held by a question. The review shows the next step',
  validation_errors: 'Checks found blocking issues',
  corrections_exhausted: 'Kuinn could not fix every issue',
  rejected: 'Rejected by a reviewer',
  generation_failed: 'Writing failed',
  publish_failed: 'Sending failed',
  publish_partial: 'Some fields were not accepted',
  marketplace_rejected: 'The marketplace rejected it',
  marketplace_action_required: 'The marketplace needs an action',
  publish_attempts_exhausted: 'Every try at sending is used',
}

export function statusReasonLabel(reason: string | null | undefined): string | null {
  if (!reason) return null
  return REASON_LABEL[reason] ?? sentence(reason)
}

/** What the marketplace itself reports ("Amazon reports: processing"). A listing's own chip is `listingChip`. */
export const MARKETPLACE_STATE_META: Record<MarketplaceState | ItemMarketplaceState, { label: string; tone: Tone }> = {
  not_submitted: { label: 'No status yet', tone: 'muted' },
  processing: { label: 'Processing', tone: 'brand' },
  pending_review: { label: STATUS_WORD.inReview, tone: 'warning' },
  live: { label: STATUS_WORD.live, tone: 'success' },
  partially_live: { label: STATUS_WORD.partlyLive, tone: 'warning' },
  inactive: { label: 'Inactive', tone: 'muted' },
  rejected: { label: STATUS_WORD.rejected, tone: 'danger' },
  removed: { label: STATUS_WORD.removed, tone: 'muted' },
}

export const SOURCE_LABEL: Record<ErrorSource, string> = {
  schema: 'Schema',
  rules_engine: 'Rules',
  vision_model: 'Image check',
  ai_model: 'Kuinn',
  amazon_adapter: 'Amazon mapping',
  flipkart_adapter: 'Flipkart mapping',
  system: 'System',
  health: 'Listing health',
  monitor: 'Listing monitor',
}

/** `snake_case` → "Snake case". */
export function sentence(slug: string): string {
  const s = slug.replace(/[_.]+/g, ' ').trim()
  return s ? s[0]!.toUpperCase() + s.slice(1) : s
}

export const isBusy = (status: ListingStatus) => status === 'generating' || status === 'publishing'

const REVIEWABLE: ReadonlySet<ListingStatus> = new Set(['validated', 'needs_review'])
const RETRY_REASONS = new Set(['publish_failed', 'publish_partial', 'marketplace_rejected'])
const RETRY_FIELDS_REASONS = new Set(['publish_partial', 'publish_failed'])

/** publish_rules.publish_event: the event a publish request would fire, or null (409). */
export function publishEvent(
  status: ListingStatus,
  reason: string | null | undefined,
): 'publish' | 'retry_publish' | 'resume_publish' | null {
  if (status === 'approved') return 'publish'
  if (status === 'failed' && reason && RETRY_REASONS.has(reason)) return 'retry_publish'
  if (status === 'blocked' && reason === 'marketplace_action_required') return 'resume_publish'
  return null
}

/** Reject reasons (backend batches.py REASON_CODES; the contract only says "slug"). */
export const REJECT_REASONS = [
  { code: 'inaccurate_fact', label: 'Inaccurate fact' },
  { code: 'off_brand_voice', label: 'Off-brand voice' },
  { code: 'policy_violation', label: 'Policy violation' },
  { code: 'poor_quality', label: 'Poor quality' },
  { code: 'wrong_category', label: 'Wrong category' },
  { code: 'image_issue', label: 'Image issue' },
  { code: 'other', label: 'Other' },
] as const
export type RejectReason = (typeof REJECT_REASONS)[number]['code']

/* ---------------------------------------------------------------------------------------------- */
/* Maker-checker hint                                                                              */
/* ---------------------------------------------------------------------------------------------- */

export type MakerHint = 'edited' | 'regenerated' | null

/**
 * Whether the history shows that `meId` contributed to the current version chain (so the server
 * would answer MAKER_CHECKER_VIOLATION). Walks newest first and stops at the latest regeneration,
 * which starts a new chain (maker_checker.py). Only certain contributions are reported: the server
 * stays the authority (a generation by me is not in the audit log, so it can still refuse).
 */
export function makerHint(eventsNewestFirst: readonly AuditEvent[], meId: string | null | undefined): MakerHint {
  if (!meId) return null
  for (const e of eventsNewestFirst) {
    const mine = e.actor_type === 'user' && e.actor_user_id === meId
    if (e.action === 'listing.edited' && mine) return 'edited'
    const regen =
      e.action === 'listing.regenerate_requested' ||
      (e.action === 'listing.rejected' && e.after?.['status'] === 'generating')
    if (regen) return mine ? 'regenerated' : null
  }
  return null
}

/** The day's writing budget is spent: one sentence for every refused write. The budget's day ends at midnight UTC. */
export const WRITING_BUDGET_TEXT = 'Today’s budget for writing is spent. Writing can start again after 5:30 am IST.'

/**
 * Who wrote the text of the current version. The backend copies `confidence_score` and
 * `generated_by_agent_run_id` into an edited version (listing_edit.py), so the version cannot say;
 * the history can: the newest of an edit and a (re)generation request decides. Generation itself
 * writes no audit event, so with nothing else the first version is Kuinn's, except for a listing
 * brought in from the marketplace (`listing.adopted`): its text is the marketplace's. `unknown`
 * for that one and while unread.
 */
export function contentAuthor(
  eventsNewestFirst: readonly AuditEvent[] | null | undefined,
  /** False while older pages are unread: no deciding event yet then means "don't know". */
  complete = true,
): 'agent' | 'team' | 'unknown' {
  if (!eventsNewestFirst) return 'unknown'
  for (const e of eventsNewestFirst) {
    if (e.action === 'listing.edited') return 'team'
    if (e.action === 'listing.regenerate_requested' || (e.action === 'listing.rejected' && e.after?.['status'] === 'generating')) return 'agent'
  }
  return complete && !broughtIn(eventsNewestFirst) ? 'agent' : 'unknown'
}

/** The listing was brought in from the marketplace, so its first text is not Kuinn's. */
export const broughtIn = (events: readonly AuditEvent[]): boolean => events.some((e) => e.action === 'listing.adopted')

/* ---------------------------------------------------------------------------------------------- */
/* What the current user can do with one listing                                                   */
/* ---------------------------------------------------------------------------------------------- */

export interface ActionState {
  /** Render the control at all (role holds the action, feature built, relevant for the status). */
  show: boolean
  enabled: boolean
  /** Why it is disabled, in one sentence. */
  reason?: string
}

export interface ListingActions {
  generate: ActionState
  edit: ActionState
  validate: ActionState
  regenerate: ActionState
  approve: ActionState
  reject: ActionState
  publish: ActionState & { label: string }
  retryFields: ActionState
  refreshStatus: ActionState
}

export interface ListingActionInput {
  listing: Pick<
    Listing,
    'status' | 'status_reason' | 'current_version_id' | 'approved_version_id'
  > &
    Partial<Pick<Listing, 'marketplace' | 'publish_state' | 'display_state'>>
  /** Latest validation of the listing (ListingDetail.validation). */
  validation?: Pick<ValidationSummary, 'passed' | 'listing_version_id'> | null
  can: (action: Action) => boolean
  maker?: MakerHint
  /**
   * SI10 `ListingDetail.can_approve` / `approve_hint`: the server's own maker-checker answer for
   * this caller and version. When sent (not null) it wins over `maker`; absent on older backends.
   */
  canApprove?: boolean | null
  approveHint?: ApproveHint | null
  /** BUILT['listings.publish']. */
  publishBuilt: boolean
}

export type ApproveHint = 'own_work' | 'no_other_approver' | 'not_approver' | 'owner_can_enable'

/** Why the server says this caller can't approve (SI10 `approve_hint`). */
export const APPROVE_HINT_COPY: Record<ApproveHint, string> = {
  own_work: 'You made this version, so a teammate approves it.',
  no_other_approver: 'A teammate must approve this. Invite one in Team.',
  owner_can_enable: 'You made this version. Turn on owner approval in Settings, or invite a reviewer.',
  not_approver: 'Your role doesn’t approve listings.',
}

/** For someone who may not edit, such as a reviewer. */
export const ASK_FOR_EDIT = 'Ask an operator or owner to edit the text.'

/** The server says no and names no reason: the version was approved once, and no version is approved twice. */
const APPROVED_BEFORE = 'This version was approved before.'

const off = (reason?: string): ActionState => ({ show: true, enabled: false, reason })
const on: ActionState = { show: true, enabled: true }
const hidden: ActionState = { show: false, enabled: false }

const BUSY_REASON: Record<'generating' | 'publishing', string> = {
  generating: 'Kuinn is writing this listing. Try again when it finishes.',
  publishing: 'Kuinn is sending this listing. Try again when it finishes.',
}

export function listingActions({ listing, validation, can, maker, canApprove, approveHint, publishBuilt }: ListingActionInput): ListingActions {
  const { status, status_reason: reason, current_version_id: current, approved_version_id: approved } = listing
  const busy = status === 'generating' || status === 'publishing' ? BUSY_REASON[status] : null
  const hasVersion = !!current && status !== 'created'

  const generate: ActionState = can('listing:generate') && status === 'created' ? on : hidden

  const edit: ActionState = !can('listing:edit')
    ? hidden
    : busy
      ? off(busy)
      : !hasVersion
        ? off('Write the listing first.')
        : on

  const validate: ActionState = !can('listing:edit')
    ? hidden
    : status === 'generating'
      ? off(BUSY_REASON.generating)
      : !current
        ? off('Write the listing first.')
        : on

  const regenerate: ActionState = !can('listing:regenerate')
    ? hidden
    : busy
      ? off(busy)
      : status === 'created'
        ? off('Write this listing first.')
        : on

  let approve: ActionState
  if (!can('listing:approve')) approve = hidden
  else if (busy) approve = off(busy)
  else if (!hasVersion) approve = off('There is no content to approve yet.')
  else if (status === 'approved' || (approved && approved === current)) approve = off('This version is already approved.')
  else if (waitsForFormat(listing)) approve = off(waitingLine(listing.marketplace ?? ''))
  else if (!REVIEWABLE.has(status))
    approve = off(
      status === 'blocked'
        ? 'Blocked listings can’t be approved. Fix the issues or write it again first.'
        : status === 'published'
          ? 'Already sent. Edit it or write it again to review a new version.'
          : 'Only listings that are ready or need review can be approved.',
    )
  else if (!validation || !validation.passed || validation.listing_version_id !== current)
    approve = off(
      can('listing:edit')
        ? 'Approval needs a passing check on this version. Run checks first.'
        : 'Approval needs a passing check on this version. Ask an operator or owner to run checks.',
    )
  else if (canApprove === false) approve = off(approveHint ? APPROVE_HINT_COPY[approveHint] : `${APPROVED_BEFORE} ${can('listing:edit') ? 'Edit the text to make a new one.' : ASK_FOR_EDIT}`)
  else if (canApprove === true) approve = on
  else if (maker)
    approve = off(
      maker === 'edited'
        ? 'You edited this version, so another reviewer must approve it.'
        : 'You asked for this version, so another reviewer must approve it.',
    )
  else approve = on

  const reject: ActionState = !can('listing:approve')
    ? hidden
    : busy
      ? off(busy)
      : !hasVersion || !REVIEWABLE.has(status)
        ? off('Only listings that are ready or need review can be rejected.')
        : on

  const event = publishEvent(status, reason)
  const publishLabel =
    event === 'retry_publish' ? 'Send again' : event === 'resume_publish' ? 'Resume sending' : `Send to ${MARKETPLACES.find((m) => m.id === listing.marketplace)?.name ?? 'the marketplace'}`
  let publish: ActionState
  if (!publishBuilt || !can('listing:publish')) publish = hidden
  else if (busy) publish = off(busy)
  else if (status === 'blocked' && reason === 'publish_attempts_exhausted')
    publish = off('All three tries at sending this version are used. Edit it or write it again to try again.')
  else if (!event)
    publish = off(status === 'published' ? 'Already sent.' : 'Approve this listing before you send it.')
  else if (!current || approved !== current)
    publish = off('The content changed after approval. Approve the current version first.')
  else publish = on

  const retryFields: ActionState =
    publishBuilt && can('listing:publish') && status === 'failed' && !!reason && RETRY_FIELDS_REASONS.has(reason)
      ? on
      : hidden

  const refreshStatus: ActionState =
    publishBuilt && can('listing:publish') && (status === 'published' || (status === 'failed' && reason === 'publish_partial'))
      ? on
      : hidden

  return {
    generate,
    edit,
    validate,
    regenerate,
    approve,
    reject,
    publish: { ...publish, label: publishLabel },
    retryFields,
    refreshStatus,
  }
}

/* ---------------------------------------------------------------------------------------------- */
/* Bulk actions on the review queue                                                                */
/* ---------------------------------------------------------------------------------------------- */

export interface Eligibility<T> {
  eligible: T[]
  skipped: { listing: T; reason: string }[]
}

type BulkRow = Pick<Listing, 'id' | 'status' | 'status_reason' | 'current_version_id' | 'approved_version_id'> & Partial<Pick<Listing, 'publish_state' | 'display_state'>>

/** review.py: every item needs its current version; a multi-item approve accepts only `validated`. */
export function approveEligibility<T extends BulkRow>(rows: readonly T[]): Eligibility<T> {
  const multi = rows.length > 1
  const out: Eligibility<T> = { eligible: [], skipped: [] }
  for (const r of rows) {
    if (!r.current_version_id || r.status === 'created') out.skipped.push({ listing: r, reason: 'No content yet' })
    else if (r.approved_version_id && r.approved_version_id === r.current_version_id)
      out.skipped.push({ listing: r, reason: 'Already approved' })
    else if (waitsForFormat(r)) out.skipped.push({ listing: r, reason: WAITING_REASON })
    else if (!REVIEWABLE.has(r.status)) out.skipped.push({ listing: r, reason: STATUS_META[r.status].label })
    else if (multi && r.status !== 'validated')
      out.skipped.push({ listing: r, reason: 'With warnings: approve it on its own' })
    else out.eligible.push(r)
  }
  return out
}

/** publish.py: a publish event for the status, and the approved version is the current one. */
export function publishEligibility<T extends BulkRow>(rows: readonly T[]): Eligibility<T> {
  const out: Eligibility<T> = { eligible: [], skipped: [] }
  for (const r of rows) {
    if (isBusy(r.status)) out.skipped.push({ listing: r, reason: STATUS_META[r.status].label })
    else if (!publishEvent(r.status, r.status_reason)) out.skipped.push({ listing: r, reason: 'Not approved' })
    else if (!r.current_version_id || r.approved_version_id !== r.current_version_id)
      out.skipped.push({ listing: r, reason: 'Changed after approval' })
    else out.eligible.push(r)
  }
  return out
}

export const approveItems = (rows: readonly BulkRow[]): ApproveItem[] =>
  rows.map((r) => ({ listing_id: r.id, listing_version_id: r.current_version_id!, decision: 'approve', regenerate: false }))

export const publishItems = (rows: readonly BulkRow[]): PublishItem[] =>
  rows.map((r) => ({ listing_id: r.id, listing_version_id: r.current_version_id }))

/** Per-item refusal copy (review.py / publish.py `_MESSAGES`, rewritten for people). */
export const ITEM_ERROR_COPY: Partial<Record<ErrorCode, string>> = {
  MAKER_CHECKER_VIOLATION: 'You asked for or edited this version, so someone else must approve it.',
  STALE_VERSION: 'The listing changed or its checks are out of date. Open it, run checks, and try again.',
  BULK_APPROVE_REQUIRES_VALIDATED: 'It has warnings. Read them, then approve it on its own.',
  INVALID_STATUS_TRANSITION: 'Its current status doesn’t allow this.',
  LISTING_BUSY: 'Kuinn is writing or sending it right now.',
  LISTING_PAUSED: 'The listing is paused.',
  LISTING_ARCHIVED: 'The listing is archived.',
  IMAGE_NON_COMPLIANT: 'An image blocks approval. Fix or replace it first.',
  AUTH_EXPIRED: 'Connect or reconnect the marketplace account first.',
  SUBMISSION_ATTEMPTS_EXHAUSTED: 'Every try at sending this version is used.',
  DUPLICATE_SUBMISSION_BLOCKED: 'Nothing changed since the last attempt, so it was not sent again.',
  SUBMISSION_IN_FLIGHT: 'This listing was sent and the marketplace has not answered yet.',
  NOT_IMPLEMENTED: 'Sending to this marketplace is not available yet.',
  NOT_FOUND: 'Not found. It may have been removed.',
  BUDGET_EXCEEDED: WRITING_BUDGET_TEXT,
  PERMISSION_DENIED: 'Your role can’t do this.',
  VALIDATION_FAILED: 'The marketplace check found blocking issues. Fix them, then approve.',
  AI_CREDIT_EXHAUSTED: 'AI is paused. Your work is saved.',
  AI_PROVIDER_KEY_INVALID: 'AI is paused. Your work is saved.',
}

export interface BatchOutcome {
  ok: BatchItemResult[]
  failed: { item: BatchItemResult; code: ErrorCode | null; message: string; requestId: string | null }[]
}

export function summarizeBatch(result: Pick<BatchResult, 'items'>): BatchOutcome {
  const out: BatchOutcome = { ok: [], failed: [] }
  for (const item of result.items) {
    if (item.http_status >= 200 && item.http_status < 300 && !item.error) {
      out.ok.push(item)
      continue
    }
    const code = item.error?.error_code ?? null
    const message =
      (code && ITEM_ERROR_COPY[code]) ?? item.error?.errors?.[0]?.message ?? `Refused (HTTP ${item.http_status}).`
    out.failed.push({ item, code, message, requestId: item.error?.request_id ?? null })
  }
  return out
}

/* ---------------------------------------------------------------------------------------------- */
/* History                                                                                         */
/* ---------------------------------------------------------------------------------------------- */

/** An event's `review`. Read as partial: `self_approval` (ADR-0031) is absent on older backends. */
export type AuditReview = Partial<Schema<'AuditReviewOut'>>

const HISTORY_LABEL: Record<string, string> = {
  'listing.edited': 'Edited the content',
  'listing.approved': 'Approved',
  // ADR-0031: written beside its `listing.approved`, which useListingHistory folds it into.
  'listing.self_approved': 'Self-approved by the owner',
  'listing.approve_denied': 'Approval refused (maker-checker)',
  'listing.rejected': 'Rejected',
  'listing.regenerate_requested': 'Asked Kuinn to write it again',
  'listing.publish_requested': 'Asked to send',
  'listing.resend_requested': 'Asked to send your version again',
  'listing.revalidated': 'Re-ran the checks',
  'listing.auto_fixed': 'Fixed automatically',
  'listing.fact_answered': 'Added your answer to the listing',
}

/** The row's label. An owner's approval of its own work says so (`review.self_approval`, ADR-0031). */
export function historyLabel(action: string, review?: AuditReview | null): string {
  if (action === 'listing.approved' && review?.self_approval) return 'Approved by the owner (own work)'
  return HISTORY_LABEL[action] ?? sentence(action.replace(/^listing\./, ''))
}

/**
 * A self-approval writes two events (ADR-0031): `listing.approved` with `review.self_approval` and a
 * `listing.self_approved` beside it. The approval row already says "own work", so the extra event
 * is dropped when its approval is on the same page of history (same request, or written within a
 * minute of it); a lone one stays, labelled "Self-approved by the owner".
 */
export function foldSelfApprovals<E extends Pick<AuditEvent, 'action' | 'occurred_at' | 'request_id'> & { review?: AuditReview | null }>(events: readonly E[]): E[] {
  const approvals = events.filter((e) => e.action === 'listing.approved' && e.review?.self_approval)
  if (!events.some((e) => e.action === 'listing.self_approved')) return events as E[]
  return events.filter(
    (e) =>
      e.action !== 'listing.self_approved' ||
      !approvals.some((a) =>
        a.request_id && e.request_id
          ? a.request_id === e.request_id
          : Math.abs(Date.parse(a.occurred_at) - Date.parse(e.occurred_at)) <= 60_000,
      ),
  )
}

/**
 * The reason on a history row, in plain words, or null when there is nothing a seller can read.
 * An approve or reject names the version decided on (the API's `review`, see `reviewDetail`).
 * Reject reasons are codes (`inaccurate_fact`); other reasons are free backend text, often an action
 * code (`publish`) or an internal fix trail (`[reformat content.title v1 a863…->89ed…]`): those
 * are dropped. A reviewer's note (`after.note`) is shown with the reject.
 */
export function historyReason(e: {
  action: string
  reason?: string | null
  after?: Record<string, unknown> | null
  review?: AuditReview | null
}): string | null {
  const note = typeof e.after?.['note'] === 'string' ? (e.after['note'] as string).trim() : ''
  if (e.action === 'listing.rejected' || e.review) {
    const code = e.review?.reason_code ?? (e.action === 'listing.rejected' ? e.reason : null)
    const label = code ? (REJECT_REASONS.find((r) => r.code === code)?.label ?? sentence(code)) : null
    const version = e.review?.version ? `Version ${e.review.version}` : null
    const decided = [version, label].filter(Boolean).join(' · ')
    const parts = [decided, e.action === 'listing.rejected' && note ? `Note: “${note}”` : null].filter(Boolean)
    return parts.length ? parts.join('. ') : null
  }
  const r = e.reason?.trim()
  // A request to send again names its fields as paths (`content.title of SKU`), for the server.
  if (!r || e.action === 'listing.resend_requested') return null
  if (/^[a-z0-9_.-]+$/.test(r)) return null
  if (/^\[.*\]$/.test(r) || /\b[0-9a-f]{12,}\b/i.test(r) || /\b(?:attributes|facts|content|images|variants)[.[][a-z0-9_]/i.test(r)) return null
  return r
}

/**
 * What an approve or reject event decided (the API's `review`): "Version 2 · Poor quality". The
 * API leaves the reviewer's free-text note out of `review`. Null for other events, or
 * an older API without it (prod QA 9 Nov: "Rejected · a person" said nothing about which version
 * or why).
 */
export function reviewDetail(review: AuditReview | null | undefined): string | null {
  if (!review) return null
  const parts: string[] = []
  if (review.version) parts.push(`Version ${review.version}`)
  if (review.reason_code) parts.push(sentence(review.reason_code))
  return parts.length ? parts.join(' · ') : null
}

/** The status an audit `before`/`after` snapshot names, when it is a known one. */
export function snapshotStatus(snap: Record<string, unknown> | null | undefined): ListingStatus | null {
  const s = snap?.['status']
  return typeof s === 'string' && s in STATUS_META ? (s as ListingStatus) : null
}

export const JOB_KIND_LABEL: Record<string, string> = {
  listing_generate: 'Writing',
  listing_publish: 'Sending',
  listing_status_sync: 'Marketplace status check',
}

export const STAGE_LABEL: Record<string, string> = {
  load_context: 'Loading product and brand',
  retrieve_brand: 'Reading brand guidelines',
  content_agent: 'Writing content',
  keyword_agent: 'Choosing keywords',
  attribute_agent: 'Filling attributes',
  image_agent: 'Checking images',
  merge_outputs: 'Assembling the listing',
  validate_schema: 'Checking the schema',
  validate_rules: 'Running rules',
  validate_vision: 'Checking images',
  correct: 'Fixing issues',
  quality_check: 'Final quality check',
}

/**
 * The Validation tab's blocking count: the rules run's, or the server's open blocking issues on
 * the current version (the marketplace check and its dry run included), whichever is larger, so
 * it agrees with Review (prod QA 9 Nov, item 14). `marketplace`: the rules passed but other
 * checks block.
 */
export function validationBlocking(
  v: { passed: boolean; blocking_count: number } | null | undefined,
  l: { display_state?: Schema<'ListingOut'>['display_state']; needs_you_count?: number } | null | undefined,
): { blocking: number; marketplace: boolean } {
  const server = l?.display_state === 'needs_you' ? (l.needs_you_count ?? 0) : 0
  const blocking = Math.max(v?.blocking_count ?? 0, server)
  return { blocking, marketplace: !!v?.passed && (v.blocking_count ?? 0) === 0 && server > 0 }
}

/**
 * Why a blocked listing with no open issue is blocked, in plain words ("Rejected by a reviewer",
 * "Held by a question ..."), or null when it is not blocked or issues explain it
 * (prod QA 9 Nov, item 23: "Blocked · 0 open issues").
 */
export function blockedReason(l: { status: ListingStatus; status_reason?: string | null }, openIssues: number): string | null {
  if (l.status !== 'blocked' || openIssues > 0) return null
  return statusReasonLabel(l.status_reason) ?? 'Blocked: open the listing to see why'
}
