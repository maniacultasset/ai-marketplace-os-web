/**
 * Pure rules of the review screen (p13), mirroring the backend:
 *   - Send back: POST /listings/approve with `decision: reject`, which needs `reason_code`
 *     (batches.py REASON_CODES) and `feedback` (non-blank, ≤ 2000); `regenerate: true` asks the
 *     agent to rewrite it with the note (review.py `reject_regenerate`), otherwise it is blocked.
 *   - Edit: PATCH /listings/{id}/content, ListingContent (mkos_schemas/listing.py): title ≤ 500,
 *     1..10 bullets ≤ 1000 each, description ≤ 5000, none blank. Keywords and attributes are not
 *     sent, so the backend keeps them (listing_edit.py); their own section cards edit them
 *     (sections-model.ts). Every path an edit changes is locked against a regenerate.
 *   - Approve all: the product's other listings that a multi-item approve accepts (`validated`).
 */
import type { Schema } from '@/api/types'
import { approveEligibility, type ActionState, type ApproveItem, type Listing, type RejectReason } from '@/features/listings/model'
import type { ListingVersion } from '@/features/listings/versions'
import { priceGiven, priceQuestion, type PriceQuestion } from '@/features/products/price-question'
import type { ResolutionAction } from './resolution-model'
import { codePoints, CONTROL_MSG, hasStrayControlChars } from '@/lib/validation'

type BatchResult = Schema<'BatchResult'>
type ErrorItem = Schema<'ErrorItem'>

export const FEEDBACK_MAX = 2000
export const TITLE_MAX = 500

/**
 * The title length each marketplace's rules block at (backend packages/schemas/fixtures/
 * rules.seed.json, content.title max_length). GET /rules does not return a rule's limit, so the
 * editor warns from this table; the server's check still decides. 500 stays the hard cap.
 */
export const MARKETPLACE_TITLE_LIMIT: Partial<Record<string, number>> = { amazon: 200, flipkart: 150 }

/** "Amazon allows 200 characters. ..." when the title is over the marketplace's limit, else null. */
export function titleLimitWarning(title: string, marketplace: string, mp: string): string | null {
  const limit = MARKETPLACE_TITLE_LIMIT[marketplace]
  if (!limit || codePoints(title.trim()) <= limit) return null
  return `${mp} allows ${limit} characters. Shorten the title, or this version will be blocked by the checks.`
}
export const BULLET_MAX = 1000
export const BULLETS_MAX = 10
export const DESCRIPTION_MAX = 5000


export interface SendBackInput {
  reason: RejectReason | ''
  note: string
  rewrite: boolean
}

export function validateSendBack(v: SendBackInput): { reason?: string; note?: string } {
  const e: { reason?: string; note?: string } = {}
  if (!v.reason) e.reason = 'Choose a reason.'
  const note = v.note.trim()
  if (!note) e.note = 'Write what should change.'
  else if (hasStrayControlChars(note)) e.note = CONTROL_MSG
  else if (codePoints(note) > FEEDBACK_MAX) e.note = `Shorten the note to ${FEEDBACK_MAX.toLocaleString('en-IN')} characters or fewer.`
  return e
}

export function sendBackItem(listing: Pick<Listing, 'id' | 'current_version_id'>, v: SendBackInput): ApproveItem {
  return {
    listing_id: listing.id,
    listing_version_id: listing.current_version_id!,
    decision: 'reject',
    reason_code: v.reason || null,
    feedback: v.note.trim(),
    regenerate: v.rewrite,
  }
}

export interface EditDraft {
  title: string
  bullets: string
  description: string
}

export const splitBullets = (text: string) =>
  text
    .split('\n')
    .map((b) => b.trim())
    .filter(Boolean)

export function validateEdit(d: EditDraft): Partial<Record<keyof EditDraft, string>> {
  const e: Partial<Record<keyof EditDraft, string>> = {}
  const title = d.title.trim()
  if (!title) e.title = 'Write a title.'
  else if (hasStrayControlChars(title)) e.title = CONTROL_MSG
  else if (codePoints(title) > TITLE_MAX) e.title = `Shorten the title to ${TITLE_MAX} characters or fewer.`
  const bullets = splitBullets(d.bullets)
  if (!bullets.length) e.bullets = 'Write at least one key feature, one per line.'
  else if (bullets.length > BULLETS_MAX) e.bullets = `Use ${BULLETS_MAX} key features or fewer.`
  else if (bullets.some((b) => hasStrayControlChars(b))) e.bullets = CONTROL_MSG
  else {
    const long = bullets.findIndex((b) => codePoints(b) > BULLET_MAX)
    if (long >= 0) e.bullets = `Shorten key feature ${long + 1} to ${BULLET_MAX.toLocaleString('en-IN')} characters or fewer.`
  }
  const description = d.description.trim()
  if (!description) e.description = 'Write a description.'
  else if (hasStrayControlChars(description)) e.description = CONTROL_MSG
  else if (codePoints(description) > DESCRIPTION_MAX)
    e.description = `Shorten the description to ${DESCRIPTION_MAX.toLocaleString('en-IN')} characters or fewer.`
  return e
}

export const editToContent = (d: EditDraft) => ({ title: d.title.trim(), bullets: splitBullets(d.bullets), description: d.description.trim() })

type Row = Pick<Listing, 'id' | 'status' | 'status_reason' | 'current_version_id' | 'approved_version_id' | 'marketplace'> & Partial<Pick<Listing, 'publish_state' | 'display_state'>>

/** "Approve all N": every listing of the product a batch approve would accept. Shown only for 2+. */
export function approveAllTargets<T extends Row>(siblings: readonly T[]): T[] {
  return siblings.length > 1 ? approveEligibility(siblings).eligible : []
}

/**
 * SI9: approve refuses a version the marketplace check blocks (per item 422 VALIDATION_FAILED with
 * the blocking items). Returns those items for `listingId`, blocking first, or null when the item
 * was not refused for that reason.
 */
export function approveBlockers(result: Pick<BatchResult, 'items'>, listingId: string): ErrorItem[] | null {
  const item = result.items.find((i) => i.listing_id === listingId)
  if (!item?.error || item.error.error_code !== 'VALIDATION_FAILED') return null
  const items = item.error.errors ?? []
  return [...items.filter((e) => e.severity === 'error'), ...items.filter((e) => e.severity !== 'error')]
}

const FACT_TASKS: ReadonlySet<string> = new Set(['missing_fact', 'conflicting_facts'])

/**
 * Whether the seller answered a fact question about this product after its text was written
 * (`textWrittenAt`): the text does not use that answer until the listing is generated again (backend
 * tasks.py: resuming is not automatic), so Review offers Regenerate. A version with no time is
 * never "older" (no false prompt). `named`, when the server sends it, is the sections an unused
 * answer feeds: none named means none waits (a skipped question), but the server names none for a
 * size's own fact (`variants[...]`), so that answer still counts.
 */
export function answeredAfter(
  tasks: readonly (Pick<Schema<'TaskOut'>, 'kind' | 'product_id' | 'answered_at'> & { target_path?: string | null })[],
  productId: string,
  versionCreatedAt: string | null | undefined,
  named?: readonly unknown[] | null,
): boolean {
  const since = versionCreatedAt ? Date.parse(versionCreatedAt) : NaN
  if (Number.isNaN(since)) return false
  return tasks.some(
    (t) =>
      FACT_TASKS.has(t.kind) &&
      t.product_id === productId &&
      !!t.answered_at &&
      Date.parse(t.answered_at) > since &&
      (named?.length !== 0 || !!t.target_path?.startsWith('variants[')),
  )
}

/**
 * Whether none of `open` still waits for an answer about this product. It proves that a listing
 * blocked on a question has none left only when `open` is every open question of the brand. A price
 * that is on the product counts as answered: the server closes its question when the listing is
 * written again.
 */
export function noneLeftToAnswer(open: readonly QuestionRow[], productId: string, product: Parameters<typeof priceGiven>[1]): boolean {
  return open.every((t) => t.product_id !== productId || priceGiven(t, product))
}

/**
 * When the text `answeredAfter` compares with was written: the newest version that is not a hand
 * edit. The server names the sections an unused answer feeds (`affected_sections`), which shows the
 * banner by itself; this is for a server that names none. An edit uses no answer (its own content
 * carries no time either), so it never moves this. `versions` are the loaded rows of
 * GET /listings/{id}/versions, newest first. While they do not name the current version yet, a later
 * time on the listing itself wins: Kuinn just wrote it. With edits only, the oldest loaded one
 * stands in, so an answer newer than it is unused for sure.
 */
export function textWrittenAt(
  listing: Pick<Listing, 'current_version_id'> & { content?: { created_at?: string | null } | null },
  versions: readonly Pick<ListingVersion, 'id' | 'origin' | 'created_at'>[],
): string | null {
  const own = listing.content?.created_at ?? null
  const written = (versions.find((v) => v.origin !== 'edit') ?? versions.at(-1))?.created_at
  if (!written) return own
  const listed = versions.some((v) => v.id === listing.current_version_id)
  return !listed && own && Date.parse(own) > Date.parse(written) ? own : written
}

/**
 * The review page's Approve before its own checks land. The server's `can_approve` decides when it
 * is there; without it, the maker comes from the history, so Approve waits while the history is
 * read or re-read (a saved edit re-reads it: the stale one names the old maker and showed Approve
 * as allowed for a moment, prod Chrome pass 12 Nov, B10). It also waits for what Kuinn fixed.
 */
export function reviewApproveState(
  approve: ActionState,
  { canApprove, historySettled, fixesPending }: { canApprove: boolean | null | undefined; historySettled: boolean; fixesPending: boolean },
): ActionState {
  if (!approve.enabled) return approve
  const serverDecides = canApprove === true || canApprove === false
  if (!serverDecides && !historySettled) return { show: true, enabled: false, reason: 'Checking who worked on this version…' }
  if (fixesPending) return { show: true, enabled: false, reason: 'Checking what Kuinn fixed…' }
  return approve
}

/**
 * The reason beside an Approve button that is off: the button's own (its hint never shows on a
 * phone). Null while Approve is on or hidden, and for the short "Checking…" waits.
 */
export function approveOffReason(approve: ActionState): string | null {
  if (!approve.show || approve.enabled || !approve.reason) return null
  return /^Checking .*…$/.test(approve.reason) ? null : approve.reason
}

type QuestionRow = Pick<Schema<'TaskOut'>, 'id' | 'kind' | 'product_id' | 'target_path' | 'question'>

/**
 * Where an `answer` step goes: straight to the price field when the open question is the MRP or the
 * selling price, else the Inbox. `given`: every question is a price the product has by now, so the
 * next step is to generate the listing again. A question not among the loaded rows opens the Inbox.
 */
export function answerStep(
  taskIds: readonly string[],
  open: readonly QuestionRow[],
  product: Parameters<typeof priceGiven>[1],
): { given: true } | { given: false; taskId: string | null; price: PriceQuestion | null } {
  const rows = taskIds.map((id) => ({ id, task: open.find((t) => t.id === id) }))
  const left = rows.filter((r) => !r.task || !priceGiven(r.task, product))
  if (rows.length && !left.length) return { given: true }
  const prices = left.flatMap((r) => (r.task ? (priceQuestion(r.task) ?? []) : []))
  // MRP first, as on the form: the selling price is checked against it.
  const price = prices.find((p) => p.field === 'mrp') ?? prices[0] ?? null
  return { given: false, taskId: left[0]?.id ?? null, price }
}

/**
 * The next step beside that reason: what "What Kuinn did" offers, else the question the listing
 * waits on. Only for a listing that is stuck; an approved or published one waits for nothing.
 */
export function approveOffAction(
  status: Listing['status'],
  action: ResolutionAction | undefined,
  questions: readonly { id: string }[],
): ResolutionAction | null {
  // Approved once, so only a new text goes on: also while the version is up for review.
  if (action?.kind === 'edit_content') return action
  if (status !== 'blocked' && status !== 'failed') return null
  if (action && action.kind !== 'none') return action
  return questions[0] ? { kind: 'answer', taskId: questions[0].id } : null
}
