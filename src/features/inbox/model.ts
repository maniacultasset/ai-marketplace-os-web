/**
 * Inbox: pure model (labels, URL search, counts, gating). No React, no network: unit tested.
 * Contract: GET /issues (IssueOut), POST /issues/{issue_id}/dismiss, GET /tasks (TaskOut).
 * Backend: apps/api/app/api/v1/routers/{issues,tasks}.py, schemas/{issues,tasks}.py, services/issues.py.
 */
import { z } from 'zod'
import { isApiError, isNotFound } from '@/api/errors'
import type { ErrorCode, Schema } from '@/api/types'
import { cantFixAlone } from '@/features/listing-flow/lanes'
import type { IssuesFilters, IssueStatus, Marketplace, TaskStatus } from '@/lib/query-keys'
import { withAcronyms, withoutApiText } from '@/lib/seller-text'

export type Issue = Schema<'IssueOut'>
export type Task = Schema<'TaskOut'>
export type ErrorSource = Schema<'ErrorSource'>
export type Severity = Schema<'Severity'>
export type TaskKind = Task['kind']
export type IssueResolution = NonNullable<Issue['resolution']>

// ---- enums (runtime lists, unit-tested equal to the contract) ----

export const ISSUE_STATUSES = ['open', 'auto_fixed', 'resolved', 'dismissed'] as const satisfies readonly IssueStatus[]
export const TASK_STATUSES = ['open', 'answered', 'applied', 'cancelled'] as const satisfies readonly TaskStatus[]
export const MARKETPLACES = ['amazon', 'flipkart', 'myntra', 'meesho', 'nykaa'] as const satisfies readonly Marketplace[]

export const ISSUE_STATUS_LABEL: Record<IssueStatus, string> = {
  open: 'Open',
  auto_fixed: 'Auto-fixed',
  resolved: 'Resolved',
  dismissed: 'Dismissed',
}

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  open: 'Open',
  answered: 'Answered',
  applied: 'Applied',
  cancelled: 'Cancelled',
}

export const SOURCE_LABEL: Record<ErrorSource, string> = {
  schema: 'Schema check',
  rules_engine: 'Rules engine',
  vision_model: 'Image check',
  ai_model: 'AI model',
  amazon_adapter: 'Amazon',
  flipkart_adapter: 'Flipkart',
  system: 'System',
  health: 'Listing health',
  monitor: 'Listing monitor',
}
export const SOURCES = [
  'schema',
  'rules_engine',
  'vision_model',
  'ai_model',
  'amazon_adapter',
  'flipkart_adapter',
  'system',
  'health',
  'monitor',
] as const satisfies readonly ErrorSource[]

/** The sources whose issues never hold a listing back in Kuinn (backend INERT_ISSUE_SOURCES). */
export const ADVISORY_SOURCES: ReadonlySet<string> = new Set<ErrorSource>(['health', 'monitor'])

export const MARKETPLACE_LABEL: Record<Marketplace, string> = { amazon: 'Amazon', flipkart: 'Flipkart', myntra: 'Myntra', meesho: 'Meesho', nykaa: 'Nykaa Fashion' }

export const TASK_KIND_LABEL: Record<TaskKind, string> = {
  missing_fact: 'Missing fact',
  conflicting_facts: 'Conflicting facts',
  unverified_declaration: 'Unverified declaration',
  approval_or_evidence: 'Approval or evidence',
  permission_decision: 'Permission decision',
  reconnect_account: 'Reconnect account',
  image_replacement: 'Image replacement',
  marketplace_error_review: 'Marketplace error review',
  category_review: 'Category review',
}

export const RESOLUTION_LABEL: Record<IssueResolution, string> = {
  deterministic_fix: 'Fixed automatically',
  ai_correction: 'Rewritten by Kuinn',
  human_answer: 'Answered by a person',
  human_edit: 'Fixed by an edit',
  regenerated: 'Cleared by writing the listing again',
  revalidated_clean: 'Closed after a new check',
  marketplace_cleared: 'Cleared by the marketplace',
  accepted_warning: 'Warning accepted',
}

/** Every ErrorCode in the contract (unit-tested equal to openapi.json), for URL validation. */
export const ERROR_CODES = [
  'ACCOUNT_PERMISSION_DENIED', 'API_REJECTED_PARTIAL', 'AI_CREDIT_EXHAUSTED', 'AI_PROVIDER_KEY_INVALID', 'AUTH_EXPIRED', 'BANNED_TERM', 'BATCH_TOO_LARGE',
  'BUDGET_EXCEEDED', 'BULK_APPROVE_REQUIRES_VALIDATED', 'BYTE_BUDGET_EXCEEDED', 'CATEGORY_MISMATCH',
  'CATEGORY_NOT_MAPPED', 'COMPLIANCE_DECLARATION_MISSING', 'CRITICAL_FACT_MISSING', 'CROSS_FIELD_MISMATCH',
  'DUPLICATE_SKU_IN_FILE', 'DUPLICATE_SUBMISSION_BLOCKED', 'FACTS_CHANGED_SINCE_APPROVAL', 'FACT_LEVEL_INVALID',
  'FACT_MISMATCH', 'FACT_NEEDS_CONFIRMATION', 'FACT_SOURCE_FORBIDDEN', 'FIELD_TOO_LONG', 'FIELD_TOO_SHORT',
  'GENERATION_FAILED', 'HEADER_DUPLICATE_COLUMN', 'HEADER_MISSING_COLUMN', 'HEADER_UNKNOWN_COLUMN',
  'IDENTIFIER_DUPLICATE', 'IDENTIFIER_INVALID', 'IDENTIFIER_MISSING', 'IMAGE_NON_COMPLIANT', 'IMPORT_FAILED',
  'IDEMPOTENCY_KEY_REUSED', 'INTERNAL_ERROR', 'INVALID_STATUS_TRANSITION', 'JOB_TIMEOUT', 'JSON_INVALID',
  'KEYWORD_DUPLICATE', 'LAST_OWNER_REQUIRED', 'LISTING_ARCHIVED', 'LISTING_BUSY', 'LISTING_PAUSED',
  'MAKER_CHECKER_VIOLATION', 'MARKETPLACE_UNAVAILABLE', 'MARKETPLACE_UNCONFIRMED', 'MARKETPLACE_UNKNOWN_ERROR',
  'MARKETPLACE_ACCOUNT_CONFLICT', 'METHOD_NOT_ALLOWED', 'MFA_ENROLLMENT_REQUIRED', 'MFA_STEP_UP_REQUIRED', 'MISSING_ATTRIBUTE', 'MODEL_UNAVAILABLE', 'NOT_FOUND',
  'NOT_IMPLEMENTED', 'OAUTH_STATE_INVALID', 'PAYLOAD_TOO_LARGE', 'PERMISSION_DENIED', 'PATTERN_MISMATCH',
  'PRICE_ABOVE_MRP', 'PUBLISH_FAILED', 'RATE_LIMITED', 'REQUIRED_FIELD_MISSING', 'RETRY_EXHAUSTED',
  'SCHEMA_INVALID', 'SELLER_SKU_CONFLICT', 'SKU_CONFLICT', 'STALE_VERSION', 'SUBMISSION_ATTEMPTS_EXHAUSTED',
  'SUBMISSION_IN_FLIGHT', 'SUBMISSION_NOT_APPLIED', 'TENANT_SUSPENDED', 'TIMEOUT', 'TOKEN_LIMIT', 'UNAUTHENTICATED',
  'UNKNOWN_FACT_KEY', 'UNSUPPORTED_CLAIM', 'VALIDATION_FAILED', 'VALUE_NOT_ALLOWED',
  'VARIANT_MATRIX_INCOMPLETE', 'VARIATION_INVALID',
  // V2 Week 1: listing health, fixes and the monitor.
  'CONTENT_DRIFT', 'FIX_VERIFY_FAILED', 'HEALTH_CONTENT_WEAK', 'HEALTH_SCORE_DROP', 'LISTING_NOT_BUYABLE',
  'LISTING_NOT_IN_KUINN', 'LISTING_SUPPRESSED',
] as const satisfies readonly ErrorCode[]

/** `BANNED_TERM` → "Banned term"; `PRICE_ABOVE_MRP` → "Price above MRP". */
export function humanizeCode(code: string): string {
  const ACRONYM: Record<string, string> = { mrp: 'MRP', sku: 'SKU', hsn: 'HSN', gst: 'GST', api: 'API', ai: 'AI', json: 'JSON', oauth: 'OAuth' }
  const words = code.toLowerCase().split('_').filter(Boolean)
  if (words.length === 0) return code
  return words
    .map((w, i) => ACRONYM[w] ?? (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ')
}

// ---- URL search (route `validateSearch`) ----

export const INBOX_TABS = ['issues', 'tasks'] as const
export type InboxTab = (typeof INBOX_TABS)[number]

export const inboxSearchSchema = z.object({
  /** Which column shows below lg (both show at lg). */
  tab: z.enum(INBOX_TABS).optional().catch(undefined),
  status: z.enum(ISSUE_STATUSES).optional().catch(undefined),
  source: z.enum(SOURCES).optional().catch(undefined),
  marketplace: z.enum(MARKETPLACES).optional().catch(undefined),
  code: z.enum(ERROR_CODES).optional().catch(undefined),
  listing: z.uuid().optional().catch(undefined),
  tasks: z.enum(TASK_STATUSES).optional().catch(undefined),
})
export type InboxSearch = z.infer<typeof inboxSearchSchema>

/** URL search → the GET /issues filters (and the issues.list query key). */
export function issuesFiltersFrom(s: InboxSearch): IssuesFilters {
  return { status: s.status, source: s.source, marketplace: s.marketplace, errorCode: s.code, listingId: s.listing }
}

/** Whether any issue filter beyond the status is applied. */
export function hasIssueFilters(s: InboxSearch): boolean {
  return !!(s.source || s.marketplace || s.code || s.listing)
}

// ---- counts (the backend's exact counts; never a number read from a partial page) ----

export type InboxCounts = Schema<'InboxCounts'>

/** A count. `more` stays in the shape `fmtCount` reads; Inbox counts are exact, so it is false. */
export interface InboxCount {
  n: number
  more: boolean
}

/** The Inbox's numbers: All (`open`), Questions, Issues, and the issues no question stands for. */
export interface InboxCountsView {
  open: InboxCount
  questions: InboxCount
  issues: InboxCount
  alone: InboxCount
}

/** Badge cap: past this the sidebar says "99+" (the Inbox header says the exact number). */
export const BADGE_CAP = 99

/**
 * B28 (after B16): the one set of Inbox numbers the sidebar badge, the Inbox header and tabs, and
 * Home show. The backend's exact counts (`GET /home/summary` `inbox`, every open row by the lists'
 * own definition) whenever they are loaded. Before they are, the loaded open lists only while both
 * are complete: then they hold every row and count the same. With more pages to read and no exact
 * counts yet, null: no screen shows a number from a partial page (prod 15 Nov: "312 open items" in
 * the Inbox while the badge said "50+", then "74+", from the first pages of 50).
 */
export function inboxCounts(
  tasks: readonly Pick<Task, 'id'>[] | null,
  tasksMore: boolean,
  issues: readonly Pick<Issue, 'human_task_id'>[] | null,
  issuesMore: boolean,
  exact?: InboxCounts | null,
): InboxCountsView | null {
  const c = (n: number): InboxCount => ({ n, more: false })
  if (exact) {
    return { open: c(exact.open_items), questions: c(exact.questions), issues: c(exact.issues), alone: c(exact.issues_without_question) }
  }
  if (!tasks || !issues || tasksMore || issuesMore) return null
  const open = new Set(tasks.map((t) => t.id).filter(Boolean))
  const alone = issues.filter((i) => !i.human_task_id || !open.has(i.human_task_id)).length
  return { open: c(tasks.length + alone), questions: c(tasks.length), issues: c(issues.length), alone: c(alone) }
}

/** One open list as `listsNewerThanSummary` reads it: every row loaded, and when it was read. */
export interface ListRead {
  complete: boolean
  at: number
}

/**
 * Whether the Inbox counts its loaded open lists instead of the summary: both lists hold every
 * row (low volume) and one of them was read after the summary. A mutation re-reads only the list
 * it changed (closing a question re-reads tasks, a dismiss re-reads issues) and the lists answer
 * before the summary, so the header counts the rows on screen ("3 open items" never sits over 2
 * rows) until the summary's next read, which is newer again and wins.
 */
export function listsNewerThanSummary(summaryAt: number, tasks: ListRead, issues: ListRead): boolean {
  return tasks.complete && issues.complete && Math.max(tasks.at, issues.at) > summaryAt
}

const num = (c: InboxCount) => `${c.n.toLocaleString('en-IN')}${c.more ? '+' : ''}`
const many = (c: InboxCount, one: string, several: string) => `${num(c)} ${c.n === 1 && !c.more ? one : several}`

/**
 * "19 questions to answer, 2 other things to fix. The ones that block a listing come first." Says
 * what All counts, so it never reads as the All issues tab's number (which also has the issues a
 * question stands for). `blockingFirst`: the open list on screen has rows that block a listing and
 * rows that do not (`blockingComeFirst`), so the order is said only when it is true. Null at zero.
 */
export function inboxCaption(c: InboxCountsView | null, blockingFirst: boolean): string | null {
  if (!c || (c.open.n === 0 && !c.open.more)) return null
  const parts: string[] = []
  const asked = c.questions.n > 0 || c.questions.more
  if (asked) parts.push(`${many(c.questions, 'question', 'questions')} to answer`)
  if (c.alone.n || c.alone.more) parts.push(many(c.alone, `${asked ? 'other ' : ''}thing to fix`, `${asked ? 'other ' : ''}things to fix`))
  const order = blockingFirst ? ' The ones that block a listing come first.' : ''
  return `${parts.join(', ')}.${order}`
}

/** "Includes 2 that a question covers": why All issues is more than the things to fix. Null at zero. */
export function coveredLine(c: InboxCountsView | null): string | null {
  const covered = c ? c.issues.n - c.alone.n : 0
  return covered > 0 ? `Includes ${covered.toLocaleString('en-IN')} that a question covers` : null
}

/** The sidebar badge from the Inbox numbers: the All count, "99+" past 99, null at zero or unknown. */
export function badgeFromCounts(c: InboxCountsView | null): string | null {
  if (!c || c.open.n <= 0) return null
  return c.open.n > BADGE_CAP ? `${BADGE_CAP}+` : String(c.open.n)
}

export interface SeveritySplit {
  errors: number
  warnings: number
}

export function severitySplit(issues: readonly Pick<Issue, 'severity'>[]): SeveritySplit {
  let errors = 0
  let warnings = 0
  for (const i of issues) {
    if (i.severity === 'error') errors++
    else warnings++
  }
  return { errors, warnings }
}

/** Muted meta line for the issues toolbar, e.g. "3 errors · 9 warnings loaded". */
export function issuesMeta(split: SeveritySplit, hasMore: boolean): string {
  const parts: string[] = []
  if (split.errors) parts.push(`${split.errors} ${split.errors === 1 ? 'error' : 'errors'}`)
  if (split.warnings) parts.push(`${split.warnings} ${split.warnings === 1 ? 'warning' : 'warnings'}`)
  if (parts.length === 0) return ''
  return `${parts.join(' · ')} ${hasMore ? 'loaded, more below' : 'loaded'}`
}

// ---- actions ----

/**
 * Dismiss is shown only for an open warning (services/issues.py: anything else is
 * 409 INVALID_STATUS_TRANSITION) and only when the role holds listing:approve.
 */
export function canDismiss(issue: Pick<Issue, 'status' | 'severity'>, roleAllows: boolean): boolean {
  return roleAllows && issue.status === 'open' && issue.severity === 'warning'
}

/**
 * A fix Kuinn made on its own. Code fixes close as `auto_fixed` (`deterministic_fix`); an AI rewrite
 * of the failed field closes as `resolved` with `ai_correction`, because the database allows
 * `auto_fixed` only with `deterministic_fix` (ck_listing_issues_auto_fixed). Both are the trail.
 */
export function isAutoFix(i: Pick<Issue, 'status' | 'resolution'>): boolean {
  return i.status === 'auto_fixed' || (i.status === 'resolved' && i.resolution === 'ai_correction')
}

/** The sentence to lead with: the plain-language version when the backend has one. */
export function issueHeadline(issue: Pick<Issue, 'message' | 'plain_message'>): string {
  return withAcronyms(withoutApiText(issue.plain_message?.trim() || issue.message))
}

/** TaskOut.suggestions is `list[Any]`: show scalars as text, skip objects we cannot render honestly. */
export function suggestionTexts(suggestions: readonly unknown[], max = 4): string[] {
  const out: string[] = []
  for (const s of suggestions) {
    if (typeof s === 'string' && s.trim()) out.push(s.trim())
    else if (typeof s === 'number' || typeof s === 'boolean') out.push(String(s))
    else if (s && typeof s === 'object' && 'label' in s && typeof s.label === 'string' && s.label.trim())
      out.push(s.label.trim())
    if (out.length >= max) break
  }
  return out
}

/** Outcome copy for a failed dismiss (pure, so the branches are unit tested). */
export function dismissFailure(err: unknown): { kind: 'info' | 'error'; title: string; description?: string } {
  if (isApiError(err) && err.type === 'INVALID_STATUS_TRANSITION')
    return { kind: 'info', title: 'This issue is already closed', description: 'The list now shows its latest state.' }
  if (isNotFound(err)) return { kind: 'info', title: 'This issue no longer exists', description: 'The list has been refreshed.' }
  return { kind: 'error', title: "Couldn't dismiss the warning" }
}

/** Short id for display next to a copy affordance: first 8 hex chars. */
export const shortId = (id: string) => id.slice(0, 8)

/**
 * Account tasks a refused publish opens (backend publish_outcome.py `_TASKS`): an error with no
 * mapping (`marketplace_error_review`) or a missing account or category permission
 * (`permission_decision`). They take no answer (POST /tasks/{id}/answer is for fact questions);
 * the refused listing's issues point at them through `human_task_id`.
 */
export const ACCOUNT_REVIEW_KINDS = ['marketplace_error_review', 'permission_decision'] as const satisfies readonly TaskKind[]
export type AccountReviewKind = (typeof ACCOUNT_REVIEW_KINDS)[number]

export function isAccountReviewTask(t: Pick<Task, 'kind'>): t is Pick<Task, 'kind'> & { kind: AccountReviewKind } {
  return (ACCOUNT_REVIEW_KINDS as readonly string[]).includes(t.kind)
}

/** The issues linked to a task, newest first. */
export function linkedIssues(taskId: string, issues: readonly Issue[]): Issue[] {
  return issues.filter((i) => i.human_task_id === taskId).sort((a, b) => Date.parse(b.last_seen_at) - Date.parse(a.last_seen_at))
}

const SELLER_PORTAL: Record<Issue['marketplace'], string> = {
  amazon: 'Amazon Seller Central',
  flipkart: 'Flipkart Seller Hub',
  myntra: 'your Myntra seller account',
  meesho: 'your Meesho seller account',
  nykaa: 'your Nykaa Fashion seller account',
}

/**
 * What the person does about an account task, in plain words. `publishingPaused`: Amazon publishing
 * is switched off (publishGate), so the listing is not sent again yet.
 */
export function accountTaskHelp(kind: AccountReviewKind, marketplace: Issue['marketplace'] | null, publishingPaused = false, target?: string | null): string | null {
  // A barcode proof or a weekly limit is no category approval: the task's own words say what to do.
  if (kind === 'permission_decision' && target && !target.startsWith('account.category_approvals')) return null
  const mp = marketplace ? MARKETPLACE_LABEL[marketplace] : 'The marketplace'
  if (kind === 'permission_decision')
    return `${mp} needs an approval on your seller account for this category. Ask for it in ${marketplace ? SELLER_PORTAL[marketplace] : 'your seller account'}. ${
      publishingPaused ? `Sending to ${mp} is paused for now, so the listing waits after that.` : 'Once it is approved, open the listing to send it again.'
    }`
  return `${cantFixAlone(marketplace)} After a change, write the listing again.`
}

/** Refusals whose stored question is a step for the seller; every other target of this kind stores words for our staff. */
const SELLER_STEP: ReadonlySet<string> = new Set(['account.review.refused_price', 'account.review.catalog_record'])

export function hasSellerStep(t: Pick<Task, 'kind' | 'target_path'>): boolean {
  return t.kind === 'marketplace_error_review' && SELLER_STEP.has(t.target_path ?? '')
}

/** Every error behind the task is about the country of origin, which a person corrects on the product. */
export function isCountryRefusal(t: Pick<Task, 'kind' | 'target_path'>, issues: readonly Pick<Issue, 'field_path'>[]): boolean {
  return (
    t.kind === 'marketplace_error_review' &&
    !!t.target_path?.startsWith('account.review.') &&
    issues.length > 0 &&
    issues.every((i) => /^(variants\[[^\]]+\]\.)?facts\.country_of_origin$/.test(i.field_path))
  )
}

export const countryStep = (marketplace: Issue['marketplace'] | null) =>
  `Correct the country of origin on the product. If a new version appears, it needs approval, then it can be sent. If none appears, correct it in ${marketplace ? SELLER_PORTAL[marketplace] : 'your seller account'}. If the country is right, ask support.`

/**
 * One live account task covers every listing the same refusal hit (one per account and kind, or
 * per category): its issues grouped by listing, in the order given (newest first).
 */
export function issuesByListing(issues: readonly Issue[]): { listingId: string; issues: Issue[] }[] {
  const groups = new Map<string, Issue[]>()
  for (const i of issues) {
    const list = groups.get(i.listing_id)
    if (list) list.push(i)
    else groups.set(i.listing_id, [i])
  }
  return [...groups].map(([listingId, list]) => ({ listingId, issues: list }))
}
