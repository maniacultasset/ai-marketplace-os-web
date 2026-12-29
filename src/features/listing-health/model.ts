/**
 * Listing Health (V2 Week 1) screen logic, pure. The server scores, bands, orders the fixes and
 * runs the four safety checks; this file picks which scan to show, words the fix states and
 * checks, and reads values out of the listing for the before/after.
 */
import { isApiError, type ApiError } from '@/api/errors'
import type { Schema, V1Paths } from '@/api/types'
import { CRITICAL_REASON, fieldLabel, lookup, UNKNOWN_META, type UngradedReason } from '@/components/la/health-model'
import { clock } from '@/features/listing-flow/format'
import { AI_PAUSED_CODES, AI_PAUSED_NEXT, isAiPausedError } from '@/features/ai-credit/model'

export type HealthScan = Schema<'HealthScanOut'>
export type HealthScanSummary = Schema<'HealthScanSummaryOut'>
export type HealthFix = Schema<'HealthFixOut'>
/** The single-fix read: the only one that carries `changes` (absent on an older backend). */
export type HealthFixDetail = V1Paths['/listing-health/fixes/{fix_id}']['get']['responses'][200]['content']['application/json']
export type HealthFixAccepted = Schema<'HealthFixAcceptedOut'>
export type HealthFixEvent = Schema<'HealthFixEventOut'>
export type HealthFixCheck = Schema<'HealthFixCheckOut'>
type ListingStatus = Schema<'ListingStatus'>
export type FixState = HealthFix['state']
export type ScanStatus = HealthScan['status']

/** A scan stops moving at these: poll until one of them. */
export const TERMINAL_SCAN: readonly ScanStatus[] = ['succeeded', 'unavailable', 'failed']
export const isScanDone = (s: ScanStatus | null | undefined) => !!s && TERMINAL_SCAN.includes(s)

type PickableScan = Pick<HealthScanSummary, 'status' | 'listing_version_id' | 'snapshot_id'>
type ScannedListing = Pick<Schema<'ListingDetail'>, 'current_version_id' | 'status'> & { status_reason?: string | null }

/**
 * Whether a scan is of the listing as it is now: of its current version, or of what the marketplace
 * shows (a snapshot scan carries no version) once published, or once a reviewer turned the last
 * change down: the server then scans, and fixes from, the live listing again.
 */
export const isCurrentScan = (scan: Omit<PickableScan, 'status'>, listing: ScannedListing | null | undefined) =>
  !!listing &&
  ((!!listing.current_version_id && scan.listing_version_id === listing.current_version_id) ||
    (!!scan.snapshot_id && (listing.status === 'published' || (listing.status === 'blocked' && listing.status_reason === 'rejected'))))

/**
 * The scan to show for a listing: the newest finished scan of it as it is now (`isCurrentScan`), else
 * the newest finished scan (the list is newest first, the server's order). So a new scan of a
 * published listing is never hidden behind the older scan of its draft.
 */
export function scanForListing<T extends PickableScan>(scans: readonly T[], listing: ScannedListing | null | undefined): T | null {
  const done = scans.filter((s) => s.status === 'succeeded')
  return done.find((s) => isCurrentScan(s, listing)) ?? done[0] ?? null
}

/**
 * Review's sentence for a Critical score. The score is advice: the listing can still be approved, so
 * it never says "blocks". It names no actor, because a reviewer approves but may not edit. A problem
 * found on an earlier version may be gone, and a sent listing has no approval ahead of it. `approved`:
 * the current version has its approval, which it keeps when sending fails or stops. `chip`: the score
 * card's own chip reads Critical, so the line says why, whatever the number.
 */
export function criticalLine({ status, approved, earlier, chip }: { status: ListingStatus; approved: boolean; earlier: boolean; chip: boolean }): string {
  if (earlier) return 'This score is from an earlier version, which had a serious problem. The current version has not been scored yet.'
  const why = chip ? `${CRITICAL_REASON} ` : ''
  if (status === 'published' || status === 'publishing') return `${why}Kuinn found a serious problem.`
  return `${why}Kuinn found a serious problem. It should be fixed before ${approved || status === 'approved' ? 'this is sent' : 'approval'}.`
}

export const SCAN_REASON: Record<HealthScan['reason'], string> = {
  creation_gate: 'When the draft was written',
  manual: 'Scanned on request',
  bulk: 'Bulk scan',
  monitor: 'Monitoring',
  fix_verify: 'After a fix',
}

/** Why a scan ran, in words; a reason this build does not know reads plainly. */
export const scanReason = (reason: string | null | undefined) => lookup<string>(SCAN_REASON, reason, 'Scan')

/** "Scanned 9 Dec, 10:00", or "Scanned today, 10:00". Null for a time that can't be read. */
export function scannedText(scan: Pick<HealthScanSummary, 'finished_at' | 'created_at'>, now = new Date()): string | null {
  const at = clock(scan.finished_at ?? scan.created_at, now)
  return at ? `Scanned ${at.includes(',') ? at : `today, ${at}`}` : null
}

/** Content older than this gets its date shown (tech lead plan, line 127). */
export const OLD_DATA_MS = 7 * 24 * 60 * 60 * 1000

/**
 * The date of the marketplace data a report read, once it is over 7 days old: the server's
 * `data_as_of` (old when it was scanned), else its `fetched_at` when it has grown old since. Null for
 * fresh data and for a draft (it has no `fetched_at`).
 */
export function dataAsOf(report: Pick<NonNullable<HealthScan['report']>, 'data_as_of' | 'listing_ref'>, now = new Date()): string | null {
  if (report.data_as_of) return report.data_as_of
  const at = report.listing_ref?.fetched_at
  return at && now.getTime() - Date.parse(at) > OLD_DATA_MS ? at : null
}

/** The server's `score_change` in words; null when it sends none (nothing to compare). */
export function scoreChangeText(change: number | null | undefined): string | null {
  if (change == null) return null
  if (change === 0) return 'Same score as the last scan'
  return `${change > 0 ? 'Up' : 'Down'} ${Math.abs(change)} since the last scan`
}

/**
 * Why a scan failed and what to do next, by its `error_code` (backend workers/health_jobs.py). Null
 * for a code with no line here: the screen then says only that the scan did not finish. The budget
 * can be the brand's or Kuinn's own, and CATEGORY_NOT_MAPPED also means no category at all, so
 * neither line says more than that.
 */
const SCAN_FAILURE: Record<string, string> = {
  BUDGET_EXCEEDED: 'Today’s scan allowance is used. It resets at 5:30 am IST; scan again after that.',
  CATEGORY_NOT_MAPPED: 'The category is missing, or Kuinn can’t score it yet. Check the category on the product.',
  JOB_TIMEOUT: 'The scan took too long. Scan again.',
  NOT_FOUND: 'Kuinn could not find this listing any more.',
  ...Object.fromEntries(AI_PAUSED_CODES.map((c) => [c, 'AI is paused. Scan again once it is back.'])),
}

export const scanFailure = (code: string | null | undefined): string | null => lookup<string | null>(SCAN_FAILURE, code, null)

/**
 * The same for a listing read from the marketplace. It may have no product in Kuinn, so no line sends
 * the seller to one: CATEGORY_NOT_MAPPED here means the marketplace's product type fits none of
 * Kuinn's categories, or more than one (backend listing_health/inputs.py `snapshot_category`).
 */
const SNAPSHOT_SCAN_FAILURE: Record<string, string> = {
  BUDGET_EXCEEDED: 'Today’s health checks are used up. You can check again after 5:30 am IST.',
  CATEGORY_NOT_MAPPED: 'Kuinn can’t match this kind of product to one of its categories yet, so it can’t score this listing.',
  JOB_TIMEOUT: 'It took too long. Check it again.',
  NOT_FOUND: 'Kuinn no longer has this version of the listing.',
  ...Object.fromEntries(AI_PAUSED_CODES.map((c) => [c, 'AI is paused. Check it again once it is back.'])),
}

export const snapshotScanFailure = (code: string | null | undefined): string | null => lookup<string | null>(SNAPSHOT_SCAN_FAILURE, code, null)

/**
 * Why a marketplace snapshot was read (ListingSnapshotOut `origin`). `scan_refresh` is the fresh
 * read a scan of a published listing makes (owner-approved 10 Dec).
 * TODO(contract 3.0.0): drop the local widening once `pnpm gen:api` brings `scan_refresh` in.
 * No screen lists snapshots yet; this is ready for the one that will.
 */
export type SnapshotOrigin = Schema<'ListingSnapshotOut'>['origin'] | 'scan_refresh'

export const SNAPSHOT_ORIGIN: Record<SnapshotOrigin, string> = {
  status_sync: 'Read with the status check',
  catalog_import: 'Read from the catalog',
  monitor: 'Read by monitoring',
  fix_verify: 'Read to check a fix',
  scan_refresh: 'Read for a scan',
}

export const snapshotOrigin = (origin: string | null | undefined) => lookup<string>(SNAPSHOT_ORIGIN, origin, 'Read from the marketplace')

/**
 * The words when no issue reaches Medium, by why (if at all) the report is ungraded and whether
 * the status and rules were measured, so the fix-list head and the fix panel always agree. `head` is
 * the fix-list card, `panel` the fix panel: null when the panel has nothing of its own to add, so why
 * is said once. Null for a graded, fully measured report (the plain "No change needed").
 */
export function noChangeView(
  reason: UngradedReason | null,
  complianceUnmeasured: boolean,
): { title: string; head: string; panel: string | null; testId: string } | null {
  if (reason === 'compliance')
    return {
      title: 'Not graded yet',
      head: 'Kuinn found no important text problem, but it could not check the marketplace status and rules, so it does not grade this listing yet. Scan again once marketplace data is in.',
      panel: null,
      testId: 'fix-not-graded',
    }
  if (reason === 'coverage')
    return {
      title: 'Nothing to fix yet',
      head: 'Kuinn could check too little of this listing to call it good. Scan again later or add the missing facts.',
      panel: 'Kuinn could check too little of this listing to propose a fix. Scan again once more data is in.',
      testId: 'fix-thin-data',
    }
  if (reason === 'unknown_band')
    return {
      title: 'Nothing to fix yet',
      head: 'Kuinn cannot read the grade of this scan yet, so this is not a pass. Refresh the page or scan again.',
      panel: 'Kuinn proposes nothing until it can read the grade of this scan. Refresh the page or scan again.',
      testId: 'fix-thin-data',
    }
  if (complianceUnmeasured)
    return {
      title: 'No text change needed',
      head: 'Kuinn found no important text problem. The marketplace status and rules are not checked yet, so this is not a full pass.',
      panel: null,
      testId: 'fix-compliance-unmeasured',
    }
  return null
}

/**
 * The page's first sentence, from the report itself and never from the band alone: a good band can
 * still have something to fix. `link` is the rest of a sentence about the fix list: the page links it there.
 * Null when Critical (the banner says it) and on a past report. Low issues are ideas, named apart from
 * what to fix. A fix that passed its checks waits for approval, and that comes before the rest.
 */
export function healthSentence(input: {
  past: boolean
  critical: boolean
  issues: readonly { severity: string }[]
  /** `noChangeView`: the report is not graded, or compliance was not measured. */
  quiet: { title: string } | null
  complianceState: string
  /** The newest fix passed its checks and nobody has approved it yet. */
  fixWaiting?: boolean
}): { text: string; link: string | null } | null {
  if (input.past || input.critical) return null
  if (input.fixWaiting) return { text: 'A fix is waiting for approval.', link: null }
  const n = input.issues.filter((i) => i.severity === 'critical' || i.severity === 'high' || i.severity === 'medium').length
  const ideas = input.issues.filter((i) => i.severity === 'low').length
  if (n) {
    const also = ideas ? `, ${ideas} optional ${ideas === 1 ? 'idea' : 'ideas'}` : ''
    return n === 1 ? { text: `1 thing to fix${also}.`, link: 'See it below.' } : { text: `${n} things to fix${also}.`, link: 'Start with the first.' }
  }
  if (input.quiet) return { text: `${input.quiet.title}.`, link: null }
  if (input.complianceState !== 'clear') return { text: 'No text change needed. Check the status and rule problems on this page.', link: null }
  if (ideas) return { text: 'Nothing important to fix.', link: `See ${ideas} ${ideas === 1 ? 'idea' : 'ideas'}.` }
  return { text: 'No change needed.', link: null }
}

/** The change-state stepper (2.7): proposed → validated → approved → published → verified live. */
export const FIX_STEPS: readonly { state: FixState; label: string }[] = [
  { state: 'proposed', label: 'Proposed' },
  { state: 'validated', label: 'Checked' },
  { state: 'approved', label: 'Approved' },
  { state: 'published', label: 'Sent' },
  { state: 'verified_live', label: 'Live' },
]

export interface FixStepView {
  /** 0-based index of the current step (ignored when `stoppedAt` is set). */
  current: number
  /** Real completion per step (the stepper's `done`). */
  done: boolean[]
  /** 0-based: the step where the fix stopped (rejected, not seen live), else null. */
  stoppedAt: number | null
  /** The fix ended off the happy path: its words. */
  stopped: string | null
  /** The fix waits for a person: the one next step. */
  next: string | null
}

type StepEvent = Pick<HealthFixEvent, 'kind' | 'to_state' | 'passed' | 'seq' | 'reason_code'> & Partial<Pick<HealthFixEvent, 'note' | 'checks'>>

const lastRound = (events: readonly StepEvent[]) =>
  events.filter((e) => e.kind === 'validation').reduce<StepEvent | null>((a, e) => (!a || e.seq > a.seq ? e : a), null)

/**
 * `feedback` codes Kuinn writes itself when it stops a fix: the listing changed under it, or its job
 * ended early. Any other code is a reviewer's reason.
 */
const KUINN_STOP: Record<string, string> = {
  superseded: 'The listing changed after Kuinn wrote this fix, so the fix was stopped.',
  job_failed: 'Kuinn could not finish this fix. You can ask for it again.',
}
const kuinnStop = (code: string | null | undefined) => lookup<string | null>(KUINN_STOP, code, null)

/**
 * Why a rejected fix stopped, from its events (backend listing_health/fixes.py): a reviewer's
 * reject with a reason, and Kuinn's own stop (`KUINN_STOP`), write a `feedback` event; a failed
 * safety round has `passed: false` and says more than the job that ended with it.
 * A reject without a reason, and any stop on an older backend, leave no mark of their own, so that
 * case names all three. Unknown (events not read yet) reads neutrally, never as a guess.
 */
function rejectedWhy(events: readonly StepEvent[] | null | undefined): string {
  if (!events) return 'This fix was stopped and will not go out.'
  const feedback = events.filter((e) => e.kind === 'feedback')
  if (feedback.some((e) => !kuinnStop(e.reason_code))) return 'A reviewer rejected this fix.'
  if (feedback.some((e) => e.reason_code === 'superseded')) return KUINN_STOP.superseded!
  if (lastRound(events)?.passed === false) return 'The fix did not pass its safety checks, so it never reached approval.'
  if (feedback.length) {
    // The job's own sentence (the AI allowance is used, the listing changed) says whether asking again helps.
    return feedback.reduce<string | null>((n, e) => e.note?.trim() || n, null) ?? KUINN_STOP.job_failed!
  }
  return 'This fix stopped before it went out: a reviewer turned it down, the listing changed, or Kuinn could not finish it.'
}

export function fixStepView(fix: Pick<HealthFix, 'state' | 'verify_failed_reason' | 'rollback_of'>, events?: readonly StepEvent[] | null): FixStepView {
  const order = FIX_STEPS.map((s) => s.state)
  // A rollback follows the same steps, but what it carries is the earlier text, not a fix Kuinn wrote.
  const what = fix.rollback_of ? 'the earlier text' : 'the fix'
  if (fix.state === 'rejected') {
    // The furthest step the fix really reached (the 0046 trigger logs every state move as a `state`
    // event), then it stopped at the next one. A passed round proves Checked even without its event.
    const passed = events && lastRound(events)?.passed === true ? 1 : 0
    const reached = Math.max(passed, ...(events ?? []).map((e) => (e.kind === 'state' && e.to_state ? order.indexOf(e.to_state) : -1)))
    const at = Math.min(reached + 1, FIX_STEPS.length - 1)
    return { current: at, done: order.map((_, i) => i <= reached), stoppedAt: at, stopped: rejectedWhy(events), next: null }
  }
  if (fix.state === 'verify_failed') {
    return {
      current: 4,
      done: [true, true, true, true, false],
      stoppedAt: 4,
      // Only `not_live` opens an Inbox warning (HealthFixOut.verify_failed_reason); a missing or
      // new reason claims none.
      stopped:
        fix.verify_failed_reason === 'superseded'
          ? 'A newer change replaced this fix before it could be checked live.'
          : fix.verify_failed_reason === 'not_live'
            ? `The marketplace did not show ${what} in time. An Inbox warning is open for it.`
            : `Kuinn could not confirm ${what} live on the marketplace.`,
      next: null,
    }
  }
  if (fix.state === 'verified_live') {
    // Past the last step, so the stepper ticks every step.
    return { current: FIX_STEPS.length, done: order.map(() => true), stoppedAt: null, stopped: null, next: `Live: the marketplace shows ${what}.` }
  }
  const at = order.indexOf(fix.state)
  // A state this build does not know yet: no step is claimed, and the line says so plainly.
  if (at < 0)
    return { current: 0, done: order.map(() => false), stoppedAt: null, stopped: null, next: 'This fix moved on. Refresh the page to see where it is.' }
  const done = order.map((_, i) => i < at)
  // A step the marketplace did not take part in is never called passed.
  const unchecked = !!events && !!lastRound(events)?.checks?.some((c) => c.outcome === 'not_validated')
  const named = fix.rollback_of ? 'The earlier text' : 'The fix'
  const next =
    fix.state === 'proposed'
      ? `Kuinn is checking ${what}…`
      : fix.state === 'validated'
        ? unchecked
          ? `${named} passed the checks that ran. The marketplace did not check it.`
          : `${named} passed its checks and waits for a reviewer on the Review screen.`
        : fix.state === 'approved'
          ? 'Approved. It goes out when the listing is sent.'
          : 'Sent. Kuinn checks that the marketplace shows it.'
  return { current: Math.max(0, at), done, stoppedAt: null, stopped: null, next }
}

/** A fix that was sent and whose live check has ended: only such a fix has replaced text the seller can ask back. */
const CHECKED_LIVE: readonly FixState[] = ['verified_live', 'verify_failed']

/**
 * The fix whose replaced text "Put the earlier text back" asks for, or null when there is none to ask:
 * the shown fix once it was sent and checked live; or, when the shown fix is a rollback that stopped before it was sent
 * (`stalled`: its job ended early), the fix it was undoing, so the seller can ask again. A rollback that
 * was sent offers nothing: "the earlier text" would then mean the text the seller just took back.
 * An older backend sends no `rollback_of` at all and has no such route: nothing is offered.
 */
export function rollbackTarget(fix: Pick<HealthFix, 'id' | 'state' | 'rollback_of'>, stalled = false): string | null {
  if (fix.rollback_of === undefined) return null
  if (CHECKED_LIVE.includes(fix.state)) return fix.rollback_of ? null : fix.id
  return fix.state === 'rejected' || stalled ? fix.rollback_of : null
}

/**
 * A sent fix that Kuinn still checks live: the server refuses its rollback until that ends
 * (`still_checking`), because a listing holds one open fix and a rollback never moves the fix it names.
 */
export const rollbackWaits = (fix: Pick<HealthFix, 'state' | 'rollback_of'>): boolean => fix.state === 'published' && fix.rollback_of === null

/**
 * The change "Put the earlier text back" means when the shown fix never went out: the newest sent fix
 * (`fixes` newest first) that is not a rollback itself and that no sent rollback undid. Null while that
 * one is still checked live, so an older change is never offered in its place.
 *
 * Null too when a newer fix wrote a draft (`after_version_id`) that was turned down. That draft is the
 * listing's current version, and the server (health_fix_rollback.py `find_scan`) may start the undo from
 * its scan and so bring the turned-down text along. A fix its safety checks dropped wrote no draft.
 */
export function lastSentFix<T extends Pick<HealthFix, 'id' | 'state' | 'rollback_of' | 'after_version_id'>>(fixes: readonly T[]): T | null {
  const isSent = (f: T) => f.state === 'published' || CHECKED_LIVE.includes(f.state)
  const undone = new Set(fixes.filter(isSent).map((f) => f.rollback_of))
  const last = fixes.find((f) => isSent(f) && f.rollback_of === null && !undone.has(f.id))
  if (!last || !CHECKED_LIVE.includes(last.state)) return null
  return fixes.slice(0, fixes.indexOf(last)).some((f) => !isSent(f) && f.after_version_id) ? null : last
}

/** What a rollback is, above its steps. Only its own state says whether the text went back. */
export const rollbackNote = (fix: Pick<HealthFix, 'state' | 'rollback_of'>): string | null =>
  !fix.rollback_of
    ? null
    : fix.state === 'rejected'
      ? 'You asked for the text from before an earlier change. It was not put back.'
      : 'This change puts back the text from before an earlier change.'

/**
 * The one sentence before the seller confirms: what changes, who approves, and that nothing is sent yet.
 * `askedAt` names the change it undoes, when that is not the one on screen.
 */
export function rollbackSentence(paths: readonly string[] | null | undefined, askedAt?: string): string {
  const names = [...new Set((paths ?? []).map(fieldLabel))].map((n) => n[0]!.toLowerCase() + n.slice(1))
  const what = !names.length
    ? 'the earlier text'
    : names.length > 3
      ? `the earlier text of the ${names.length} changed fields`
      : `the earlier ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ` : ''}${names.at(-1)}`
  return `Kuinn will bring back ${what}${askedAt ? `, from before ${changeAt(askedAt)}` : ''}; a person approves it first, and nothing is sent until then.`
}

/** Poll the fix while Kuinn is still working on it; after that a person moves it. */
export const fixIsWorking = (state: FixState | null | undefined) => state === 'proposed'

export const CHECK_NAME: Record<HealthFixCheck['check'], string> = {
  deterministic: 'Rules and facts',
  marketplace: 'Marketplace check',
  rescore: 'New health score',
  regression: 'No new problems',
}

export const checkName = (check: string) => lookup<string>(CHECK_NAME, check, check)

export const CHECK_ORDER: readonly HealthFixCheck['check'][] = ['deterministic', 'marketplace', 'rescore', 'regression']

export const OUTCOME_META: Record<HealthFixCheck['outcome'], { label: string; glyph: string; tone: 'success' | 'danger' | 'neutral' | 'attention' }> = {
  passed: { label: 'Passed', glyph: '●', tone: 'success' },
  failed: { label: 'Failed', glyph: '✕', tone: 'danger' },
  not_validated: { label: 'Not checked with the marketplace', glyph: '▲', tone: 'attention' },
  unavailable: { label: 'Could not run', glyph: '–', tone: 'neutral' },
  not_run: { label: 'Not run', glyph: '–', tone: 'neutral' },
}

export const outcomeMeta = (outcome: string | null | undefined) =>
  lookup<(typeof OUTCOME_META)[HealthFixCheck['outcome']]>(OUTCOME_META, outcome, { label: UNKNOWN_META.label, glyph: UNKNOWN_META.glyph, tone: 'neutral' })

/** One line per outcome that is not a plain pass, so "not validated" is never read as a pass. */
const OUTCOME_LINE: Partial<Record<HealthFixCheck['outcome'], string>> = {
  not_validated: 'This marketplace has no test check, so the fix is not checked with it.',
  unavailable: 'The check could not run now; the fix waits for it.',
  not_run: 'Not run, because an earlier check failed.',
}

/** How the API marks a problem this fix did not cause: its words now, and an older backend's. */
const FOUND_BEFORE = /^(?:Already there before this fix\.\s*|Already on the listing(?:, not changed by this fix)?:\s*)/
/** The API's general reason, which the line under the check already says. */
const NOT_TESTED = 'The marketplace did not test this fix.'

const ownReasons = (reasons: readonly string[] | null | undefined) => (reasons ?? []).filter((r) => r !== NOT_TESTED)
const allFoundBefore = (reasons: readonly string[]) => reasons.length > 0 && reasons.every((r) => FOUND_BEFORE.test(r))

/** The bullets under a check's line, without what that line already says. */
export function checkReasons(check: Pick<HealthFixCheck, 'outcome' | 'reasons'>): string[] {
  if (check.outcome !== 'not_validated') return [...(check.reasons ?? [])]
  const reasons = ownReasons(check.reasons)
  return allFoundBefore(reasons) ? reasons.map((r) => r.replace(FOUND_BEFORE, '')) : reasons
}

/**
 * The line under a check. "Not validated" has more than one cause (backend workers/fix_market.py), so
 * "no dry run" shows only when the backend gives no reason or that one; any other reason is printed
 * under a line that claims no cause.
 */
export function outcomeLine(check: Pick<HealthFixCheck, 'outcome' | 'reasons'>): string | undefined {
  const reasons = check.reasons ?? []
  if (check.outcome === 'not_validated' && reasons.length) {
    if (allFoundBefore(ownReasons(reasons))) return 'The marketplace check was skipped. These problems were there before this fix:'
    if (reasons.some((r) => FOUND_BEFORE.test(r))) return 'The marketplace check was skipped, because this listing had a problem before this fix.'
    if (!reasons.some((r) => r.startsWith('This marketplace has no'))) return 'The marketplace did not check this fix.'
  }
  return OUTCOME_LINE[check.outcome]
}

export interface ValidationRound {
  round: number | null
  passed: boolean | null
  /** Always the four checks, in order; a check the round does not name reads "Not run". */
  checks: HealthFixCheck[]
  at: string
}

/** The newest safety-check round in a fix's events (oldest first, by `seq`), or null. */
export function latestRound(events: readonly HealthFixEvent[] | null | undefined): ValidationRound | null {
  const rounds = (events ?? []).filter((e) => e.kind === 'validation')
  const last = rounds.reduce<HealthFixEvent | null>((a, e) => (!a || e.seq > a.seq ? e : a), null)
  if (!last) return null
  const by = new Map((last.checks ?? []).map((c) => [c.check, c]))
  return {
    round: last.round ?? null,
    passed: last.passed ?? null,
    checks: CHECK_ORDER.map((check) => by.get(check) ?? { check, outcome: 'not_run', reasons: [] }),
    at: last.created_at,
  }
}

export interface StoppedRound {
  round: number | null
  /** The check that stopped the round. */
  check: HealthFixCheck['check']
  reasons: string[]
}

/** Why each round before the newest one stopped, oldest first. The newest round can say only that the
 * same changes came back, so the real reasons are in these. A round with no reasons is left out. */
export function earlierStops(events: readonly HealthFixEvent[] | null | undefined): StoppedRound[] {
  const rounds = (events ?? []).filter((e) => e.kind === 'validation').sort((a, b) => a.seq - b.seq)
  return rounds.slice(0, -1).flatMap((e) => {
    const stop = (e.checks ?? []).find((c) => (c.outcome === 'failed' || c.outcome === 'unavailable') && c.reasons?.length)
    return e.passed === false && stop ? [{ round: e.round ?? null, check: stop.check, reasons: stop.reasons ?? [] }] : []
  })
}

const STATE_WORD: Record<FixState, string> = {
  proposed: 'Proposed',
  validated: 'Passed its checks',
  approved: 'Approved',
  rejected: 'Rejected',
  published: 'Sent',
  verified_live: 'Live on the marketplace',
  verify_failed: 'Not seen live',
}

/** The states of a rollback: what moved is the earlier text. */
const ROLLBACK_STATE_WORD: Partial<Record<FixState, string>> = {
  validated: 'The earlier text passed its checks',
  approved: 'The earlier text was approved',
  rejected: 'The earlier text was not put back',
  verified_live: 'The earlier text is live on the marketplace',
  verify_failed: 'The earlier text was not seen live',
}

/** "the change of 9 Dec, 10:00", by when it was asked for; "an earlier change" when that is not in the list. */
export function changeAt(at: string | undefined): string {
  const t = clock(at)
  return t ? `the change of ${t.includes(',') ? t : `today, ${t}`}` : 'an earlier change'
}

/**
 * A listing's fix events in plain words, in the order given, saying where one change undid another.
 * The link is `rollback_of` on a rollback's request. A change is called undone only once its rollback
 * was sent, on the rollback's own row: a rollback never moves the change it names.
 */
export function historyRows(events: readonly HealthFixEvent[]): { id: string; text: string; at: string }[] {
  const askedAt = new Map<string, string>()
  const undoes = new Map<string, string>()
  for (const e of events) {
    if (e.kind !== 'request') continue
    askedAt.set(e.fix_id, e.created_at)
    if (e.rollback_of) undoes.set(e.fix_id, e.rollback_of)
  }
  const text = (e: HealthFixEvent): string => {
    const target = undoes.get(e.fix_id)
    if (target && e.kind === 'request') return `Asked to put back the text from before ${changeAt(askedAt.get(target))}`
    if (target && e.kind === 'state') {
      if (e.to_state === 'published') return `Earlier text sent: this undid ${changeAt(askedAt.get(target))}`
      return lookup<string | null>(ROLLBACK_STATE_WORD, e.to_state, null) ?? eventText(e)
    }
    return eventText(e)
  }
  return events.map((e) => ({ id: e.id, text: text(e), at: e.created_at }))
}

/** A fix event in plain words, for the history list. */
export function eventText(e: Pick<HealthFixEvent, 'kind' | 'to_state' | 'passed' | 'round' | 'changed_paths' | 'reason_code' | 'note'>): string {
  switch (e.kind) {
    case 'state':
      return e.to_state ? lookup<string>(STATE_WORD, e.to_state, 'State changed') : 'State changed'
    case 'request':
      return 'Fix with Kuinn was asked for'
    case 'validation':
      return `Safety checks${e.round ? `, try ${e.round}` : ''}: ${e.passed === true ? 'passed' : e.passed === false ? 'did not pass' : 'ran'}`
    case 'seller_edit':
      return e.changed_paths?.length ? `Edited by a person (${e.changed_paths.length} ${e.changed_paths.length === 1 ? 'field' : 'fields'})` : 'Edited by a person'
    case 'feedback':
      // Kuinn's own stop is never shown as a person's feedback.
      if (kuinnStop(e.reason_code)) return e.note ? `Stopped: ${e.note}` : kuinnStop(e.reason_code)!
      return e.note ? `Feedback: ${e.note}` : 'Feedback recorded'
    default:
      // An event kind this build does not know yet.
      return 'Updated'
  }
}

/** The fix's skipped reasons, worded (HealthFixSkip.reason). */
export const SKIP_REASON: Record<Schema<'HealthFixSkip'>['reason'], string> = {
  locked: 'A person locked this field',
  not_fixable: 'Kuinn can’t write this one; it needs you',
  below_threshold: 'Too small to change',
  over_cap: 'Left for a later fix (one fix changes a few fields at a time)',
}

export const skipReason = (reason: string | null | undefined) => lookup<string>(SKIP_REASON, reason, 'Left out of this fix')

/** A value in the listing by its path ("content.title", "attributes.material", "content.bullets[1]"). */
export function valueAt(root: unknown, path: string): unknown {
  let cur: unknown = root
  for (const part of path.split('.')) {
    const m = /^([^[\]]+)(?:\[(\d+)\])?$/.exec(part)
    if (!m || cur === null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[m[1]!]
    if (m[2] !== undefined) cur = Array.isArray(cur) ? cur[Number(m[2])] : undefined
  }
  return cur
}

/** A listing value as text for the before/after ("—" for none). */
export function valueText(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—'
  if (Array.isArray(v)) return v.map((x) => valueText(x)).join('\n')
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    if ('value' in o) return valueText(o.value)
    return JSON.stringify(v)
  }
  return String(v)
}

/**
 * Fix with Kuinn is not available, keyed on the error type, never on the status alone (backend
 * health_fix_requests.py): `off` is the 501 NOT_IMPLEMENTED of Listing Health switched off (the
 * action hides, as for any switched-off read); `not-yet` is the 409 NOT_IMPLEMENTED "Fixes are not
 * available yet." of a pipeline with no fix step. Any other 409 (a stale scan, a busy listing, …)
 * is neither: `calmRefusal` names it.
 */
export function fixUnavailable(err: unknown): 'off' | 'not-yet' | null {
  if (!isApiError(err) || err.type !== 'NOT_IMPLEMENTED') return null
  if (err.status === 501) return 'off'
  if (err.status === 409) return 'not-yet'
  return null
}

/** The backend's refusal for a brought-in listing whose newest version is not published: an edit that waits, or one a reviewer sent back (health_fix_requests.py). */
const SEND_NEWEST = 'The newest version of this listing is not sent yet. Send it, or edit it again and send that.'
export const UNPUBLISHED_EDIT_LINE = `${SEND_NEWEST} Then scan and fix.`

/** The 422 "Nothing in this report can be fixed.": VALIDATION_FAILED at body.issue_keys. */
function nothingFixable(e: ApiError): boolean {
  if (e.status !== 422 || e.type !== 'VALIDATION_FAILED') return false
  return e.details.some((d) => d.loc.includes('issue_keys')) || e.message === 'Nothing in this report can be fixed.'
}

/**
 * A fix refusal that is a state, not a fault (backend health_fix_requests.py, surface `_FIX_CREATE`):
 * nothing in the report can be fixed (422 VALIDATION_FAILED at issue_keys), the report is older
 * than the listing (409 STALE_VERSION), a fix or draft is already running (409 LISTING_BUSY), the
 * listing is not one Kuinn manages, is paused or archived, or its status does not allow a rewrite
 * (409), today's AI allowance is used (429 BUDGET_EXCEEDED) or AI is paused (503).
 */
export function calmRefusal(err: unknown): { title: string; line: string; testId: string } | null {
  if (!isApiError(err)) return null
  const e: ApiError = err
  if (nothingFixable(e))
    return { title: 'Nothing to fix yet', line: 'No issue in this report is one Kuinn can rewrite or ask you about.', testId: 'fix-nothing' }
  if (e.type === 'STALE_VERSION')
    return { title: 'Scan again first', line: 'The listing or Kuinn’s checks changed after this scan. Scan it again, then ask for the fix.', testId: 'fix-stale' }
  if (e.type === 'LISTING_BUSY')
    return { title: 'Already working on this listing', line: 'Kuinn is fixing or writing it now. This page shows it once it is done.', testId: 'fix-busy' }
  if (e.type === 'LISTING_NOT_IN_KUINN')
    return {
      title: 'Not a Kuinn listing',
      line: 'This marketplace listing has no Kuinn listing on the same seller account, so Kuinn can’t write a fix for it.',
      testId: 'fix-not-kuinn',
    }
  if (e.type === 'LISTING_PAUSED' || e.type === 'LISTING_ARCHIVED')
    return {
      title: e.type === 'LISTING_PAUSED' ? 'The listing is paused' : 'The listing is archived',
      line: 'Kuinn doesn’t change a listing in this state. Nothing was changed.',
      testId: 'fix-listing-state',
    }
  if (e.type === 'INVALID_STATUS_TRANSITION') {
    // A brought-in listing whose newest version is not published: waiting or scanning again does not help.
    if (e.details.some((d) => d.loc.includes('unpublished_edit')))
      return { title: 'Send the newest version first', line: UNPUBLISHED_EDIT_LINE, testId: 'fix-unpublished-edit' }
    return { title: 'Not now', line: 'The listing’s current status doesn’t allow a rewrite. Try again once Kuinn has written it.', testId: 'fix-listing-state' }
  }
  if (e.type === 'BUDGET_EXCEEDED')
    return { title: 'No more fixes today', line: e.message || 'It resets at 5:30 am IST; ask for the fix then.', testId: 'fix-budget' }
  if (isAiPausedError(e)) return { title: 'AI is paused', line: AI_PAUSED_NEXT, testId: 'fix-ai-paused' }
  return null
}

/**
 * Why the earlier text can't be put back, by the cause the server names in `details.loc`
 * (`['fix', cause]`, backend listing_health/fix_rollback.py). `line` null: the server's own sentence is
 * shown, because it names the fields or what to wait for.
 */
const ROLLBACK_CAUSE: Record<string, { title: string; line: string | null }> = {
  still_checking: { title: 'Kuinn is still checking this change', line: null },
  not_sent: { title: 'This change was never sent', line: 'So there is no earlier text to put back.' },
  already_back: { title: 'The earlier text is already back', line: 'There is nothing to change.' },
  text_changed: { title: 'The text was changed again later', line: null },
  was_empty: { title: 'There is no earlier text', line: null },
  locked: { title: 'A field is locked', line: null },
  unreadable: { title: 'The earlier text can’t be read any more', line: 'Kuinn can’t put it back. You can change the text yourself on the Review screen.' },
}

/**
 * A refusal of "Put the earlier text back" that is a state, not a fault (backend
 * health_fix_rollback.py, surface `_FIX_ROLLBACK`). Null for anything else: that is an error with its
 * reference. Every refusal is before anything is written, so nothing was changed.
 */
export function rollbackRefusal(err: unknown): { title: string; line: string } | null {
  if (!isApiError(err)) return null
  switch (err.type) {
    case 'INVALID_STATUS_TRANSITION': {
      // A brought-in listing whose newest version is not published: scanning again does not help.
      if (err.details.some((d) => d.loc.includes('unpublished_edit')))
        return { title: 'Send the newest version first', line: `${SEND_NEWEST} Then scan and ask again.` }
      const cause = err.details.find((d) => d.loc[0] === 'fix')?.loc[1]
      if (cause === undefined) return { title: 'Not now', line: 'Kuinn can’t change this listing in its current status. Nothing was changed.' }
      const known = lookup<{ title: string; line: string | null }>(ROLLBACK_CAUSE, String(cause), { title: 'Kuinn can’t put this text back', line: null })
      return { title: known.title, line: known.line ?? (err.message || 'Nothing was changed.') }
    }
    case 'STALE_VERSION':
      return { title: 'Scan again first', line: 'Kuinn needs a new scan of this listing before it can put the text back. Scan it, then ask again.' }
    case 'LISTING_BUSY':
      return { title: 'Another change is not finished yet', line: 'Kuinn is working on this listing, or another change waits for approval. Ask again once that is done.' }
    case 'LISTING_PAUSED':
    case 'LISTING_ARCHIVED':
      return {
        title: err.type === 'LISTING_PAUSED' ? 'The listing is paused' : 'The listing is archived',
        line: 'Kuinn doesn’t change a listing in this state. Nothing was changed.',
      }
    case 'NOT_IMPLEMENTED':
      return { title: 'Not available yet', line: 'Kuinn can’t put earlier text back for this brand yet. You can change the text yourself on the Review screen.' }
    case 'NOT_FOUND':
      return { title: 'This change was not found', line: 'Refresh the page to see where the listing is now.' }
    case 'BUDGET_EXCEEDED':
      return { title: 'No more changes today', line: err.message || 'Today’s allowance is used. It resets at 5:30 am IST; ask again then.' }
    default:
      return isAiPausedError(err) ? { title: 'AI is paused', line: AI_PAUSED_NEXT } : null
  }
}
