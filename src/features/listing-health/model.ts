/**
 * Listing Health (V2 Week 1) screen logic, pure. The server scores, bands, orders the fixes and
 * runs the four safety checks; this file picks which scan to show, words the fix states and
 * checks, and reads values out of the listing for the before/after.
 */
import { isApiError, type ApiError } from '@/api/errors'
import type { Schema } from '@/api/types'

export type HealthScan = Schema<'HealthScanOut'>
export type HealthScanSummary = Schema<'HealthScanSummaryOut'>
export type HealthFix = Schema<'HealthFixOut'>
export type HealthFixAccepted = Schema<'HealthFixAcceptedOut'>
export type HealthFixEvent = Schema<'HealthFixEventOut'>
export type HealthFixCheck = Schema<'HealthFixCheckOut'>
export type FixState = HealthFix['state']
export type ScanStatus = HealthScan['status']

/** A scan stops moving at these: poll until one of them. */
export const TERMINAL_SCAN: readonly ScanStatus[] = ['succeeded', 'unavailable', 'failed']
export const isScanDone = (s: ScanStatus | null | undefined) => !!s && TERMINAL_SCAN.includes(s)

/**
 * The scan to show for a listing version: the newest finished scan of that version, else the
 * newest finished scan (the list is newest first, the server's order).
 */
export function scanForVersion<T extends Pick<HealthScanSummary, 'status' | 'listing_version_id'>>(
  scans: readonly T[],
  versionId: string | null | undefined,
): T | null {
  const done = scans.filter((s) => s.status === 'succeeded')
  return (versionId ? done.find((s) => s.listing_version_id === versionId) : undefined) ?? done[0] ?? null
}

export const SCAN_REASON: Record<HealthScan['reason'], string> = {
  creation_gate: 'When the draft was written',
  manual: 'Scanned on request',
  bulk: 'Bulk scan',
  monitor: 'Monitoring',
  fix_verify: 'After a fix',
}

/** The change-state stepper (2.7): proposed → validated → approved → published → verified live. */
export const FIX_STEPS: readonly { state: FixState; label: string }[] = [
  { state: 'proposed', label: 'Proposed' },
  { state: 'validated', label: 'Checked' },
  { state: 'approved', label: 'Approved' },
  { state: 'published', label: 'Published' },
  { state: 'verified_live', label: 'Live' },
]

export interface FixStepView {
  /** 0-based index of the current step. */
  current: number
  /** Real completion per step (the stepper's `done`). */
  done: boolean[]
  /** The fix ended off the happy path: its words. */
  stopped: string | null
  /** The fix waits for a person: the one next step. */
  next: string | null
}

export function fixStepView(fix: Pick<HealthFix, 'state' | 'verify_failed_reason'>): FixStepView {
  const order = FIX_STEPS.map((s) => s.state)
  if (fix.state === 'rejected') {
    return { current: 1, done: [true, false, false, false, false], stopped: 'Not sent for approval: the fix did not pass its safety checks, or a reviewer rejected it.', next: null }
  }
  if (fix.state === 'verify_failed') {
    return {
      current: 4,
      done: [true, true, true, true, false],
      stopped:
        fix.verify_failed_reason === 'superseded'
          ? 'A newer change replaced this fix before it could be checked live.'
          : 'The marketplace did not show the fix in time. An Inbox warning is open for it.',
      next: null,
    }
  }
  if (fix.state === 'verified_live') {
    // Past the last step, so the stepper ticks every step.
    return { current: FIX_STEPS.length, done: order.map(() => true), stopped: null, next: 'Live: the marketplace shows the fix.' }
  }
  const at = order.indexOf(fix.state)
  const done = order.map((_, i) => i < at)
  const next =
    fix.state === 'proposed'
      ? 'Kuinn is checking the fix…'
      : fix.state === 'validated'
        ? 'The fix passed its checks and waits for a reviewer on the Review screen.'
        : fix.state === 'approved'
          ? 'Approved. It goes out when the listing is published.'
          : 'Sent. Kuinn checks that the marketplace shows it.'
  return { current: Math.max(0, at), done, stopped: null, next }
}

/** Poll the fix while Kuinn is still working on it; after that a person moves it. */
export const fixIsWorking = (state: FixState | null | undefined) => state === 'proposed'

export const CHECK_NAME: Record<HealthFixCheck['check'], string> = {
  deterministic: 'Rules and facts',
  marketplace: 'Marketplace check',
  rescore: 'Re-score',
  regression: 'No new problems',
}

export const CHECK_ORDER: readonly HealthFixCheck['check'][] = ['deterministic', 'marketplace', 'rescore', 'regression']

export const OUTCOME_META: Record<HealthFixCheck['outcome'], { label: string; glyph: string; tone: 'success' | 'danger' | 'neutral' | 'attention' }> = {
  passed: { label: 'Passed', glyph: '●', tone: 'success' },
  failed: { label: 'Failed', glyph: '✕', tone: 'danger' },
  not_validated: { label: 'Not marketplace-validated', glyph: '◌', tone: 'attention' },
  unavailable: { label: 'Could not run', glyph: '○', tone: 'neutral' },
  not_run: { label: 'Not run', glyph: '–', tone: 'neutral' },
}

/** One line per outcome that is not a plain pass, so "not validated" is never read as a pass. */
export const OUTCOME_LINE: Partial<Record<HealthFixCheck['outcome'], string>> = {
  not_validated: 'This marketplace has no dry run, so the fix is not marketplace-validated.',
  unavailable: 'The check could not run now; the fix waits for it.',
  not_run: 'Not run, because an earlier check failed.',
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

const STATE_WORD: Record<FixState, string> = {
  proposed: 'Proposed',
  validated: 'Passed its checks',
  approved: 'Approved',
  rejected: 'Rejected',
  published: 'Published',
  verified_live: 'Live on the marketplace',
  verify_failed: 'Not seen live',
}

/** A fix event in plain words, for the history list. */
export function eventText(e: Pick<HealthFixEvent, 'kind' | 'to_state' | 'passed' | 'round' | 'changed_paths' | 'reason_code' | 'note'>): string {
  switch (e.kind) {
    case 'state':
      return e.to_state ? STATE_WORD[e.to_state] : 'State changed'
    case 'request':
      return 'Fix with Kuinn was asked for'
    case 'validation':
      return `Safety checks${e.round ? `, round ${e.round}` : ''}: ${e.passed === true ? 'passed' : e.passed === false ? 'did not pass' : 'ran'}`
    case 'seller_edit':
      return e.changed_paths?.length ? `Edited by a person (${e.changed_paths.length} ${e.changed_paths.length === 1 ? 'field' : 'fields'})` : 'Edited by a person'
    case 'feedback':
      return e.note ? `Feedback: ${e.note}` : 'Feedback recorded'
  }
}

/** The fix's skipped reasons, worded (HealthFixSkip.reason). */
export const SKIP_REASON: Record<Schema<'HealthFixSkip'>['reason'], string> = {
  locked: 'A person locked this field',
  not_fixable: 'Kuinn can’t write this one; it needs you',
  below_threshold: 'Too small to change',
  over_cap: 'Left for a later fix (one fix changes a few fields at a time)',
}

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
 * A fix refusal that is a state, not a fault (backend health_fix_requests.py): nothing in the
 * report can be fixed (422 VALIDATION_FAILED at issue_keys), the report is older than the listing
 * (409 STALE_VERSION), or a fix or draft is already running (409 LISTING_BUSY).
 */
export function calmRefusal(err: unknown): { title: string; line: string; testId: string } | null {
  if (!isApiError(err)) return null
  const e: ApiError = err
  if (e.status === 422 && e.type === 'VALIDATION_FAILED')
    return { title: 'Nothing to fix yet', line: 'No issue in this report is one Kuinn can rewrite or ask you about.', testId: 'fix-nothing' }
  if (e.type === 'STALE_VERSION')
    return { title: 'Scan again first', line: 'The listing changed after this scan. Scan it again, then ask for the fix.', testId: 'fix-stale' }
  if (e.type === 'LISTING_BUSY')
    return { title: 'Already working on this listing', line: 'A fix or a draft is running for it. This page shows it once it is done.', testId: 'fix-busy' }
  return null
}
