/**
 * Bulk "Scan selected" on /listings/bulk (W4-U-CARRY-3, the Week 1 gap in decision 23), and
 * "Check health" on /marketplace-listings (G2). Pure.
 *
 * A target is a Kuinn listing, or a `snapshot`: the latest read of a listing on the marketplace, which
 * may not be in Kuinn at all. Both use the same request and the same states; only the words differ,
 * because a snapshot has no product and may have no health page of its own.
 *
 * One POST /listing-health/scans with every selected listing as a target. The 202 names one scan
 * per target in request order, so answers are matched by position, never by scan id (two targets
 * may share one scan). Each scan is then read until it ends; its summary is the server's band,
 * score, coverage and confidence, shown as they are. Nothing is computed here.
 */
import { isApiError, isNotImplemented, type ApiError } from '@/api/errors'
import { AI_PAUSED_REASON, isAiPausedError } from '@/features/ai-credit/model'
import { isScanDone, scanFailure, snapshotScanFailure, type HealthScan, type HealthScanSummary } from '@/features/listing-health/model'

/** The server's cap (backend listing_health/scans.py MAX_SCAN_TARGETS). The schema has no maxItems. */
export const SCAN_MAX = 200

export type ScanKind = 'listing' | 'snapshot'

/** A scan as this screen knows it: the 202 summary first, then the read of the scan. */
export type ScanRead = Pick<HealthScanSummary, 'id' | 'status' | 'listing_id'> &
  Partial<Pick<HealthScan, 'band' | 'score' | 'coverage' | 'confidence' | 'hard_gates' | 'error_code'>>

export interface ScanItem {
  /** What was asked for: the listing's id, or the snapshot's (`ScanKind`). */
  targetId: string
  /** Null: the server sent no answer for this target. */
  scan: ScanRead | null
  /** The read of the scan stopped before it ended (gone, refused, or too many failed reads). */
  lost: boolean
}

/** Why the Scan button is off for this many rows, or null. Over the cap nothing is cut silently. */
export function scanCapLine(count: number, kind: ScanKind = 'listing'): string | null {
  if (count <= SCAN_MAX) return null
  const clear = (count - SCAN_MAX).toLocaleString('en-IN')
  return kind === 'snapshot'
    ? `Kuinn checks up to ${SCAN_MAX} listings at a time. Clear ${clear} to go on.`
    : `Scan takes up to ${SCAN_MAX} listings at a time. Clear ${clear} to scan.`
}

/** The 202 matched to the targets by position. A target with no answer is marked, never guessed. */
export function matchScans(targetIds: readonly string[], data: readonly ScanRead[]): ScanItem[] {
  return targetIds.map((targetId, i) => {
    const scan = data[i] ?? null
    return { targetId, scan, lost: scan === null }
  })
}

/** Only the summary fields are kept (never the full report), so 200 scans stay small. */
export function scanSummary(s: ScanRead): ScanRead {
  return {
    id: s.id,
    status: s.status,
    listing_id: s.listing_id,
    band: s.band,
    score: s.score,
    coverage: s.coverage,
    confidence: s.confidence,
    hard_gates: s.hard_gates,
    error_code: s.error_code,
  }
}

/** Still worth reading again: a scan that has not ended and whose read has not stopped. */
export const isScanPending = (item: ScanItem) => !!item.scan && !item.lost && !isScanDone(item.scan.status)

export interface ScanItemView {
  word: string
  tone: 'success' | 'neutral' | 'attention' | 'working'
}

/** One target's state in words. A finished scan shows its own band and score beside this. */
export function scanItemView(item: ScanItem, kind: ScanKind = 'listing'): ScanItemView {
  const s = item.scan
  if (kind === 'snapshot') return snapshotItemView(item)
  if (!s) return { word: 'Kuinn got no answer for this one. Scan it again from its health page.', tone: 'attention' }
  if (s.status === 'succeeded') return { word: 'Scanned', tone: 'success' }
  if (s.status === 'unavailable') return { word: 'Kuinn could not read this listing now. Nothing is wrong with it.', tone: 'neutral' }
  if (s.status === 'failed') return { word: `The scan did not finish. ${scanFailure(s.error_code) ?? 'Nothing changed on the listing.'}`, tone: 'attention' }
  // Kuinn stopped reading it here (gone, refused, or the time ran out): claim nothing about it.
  if (item.lost) return { word: 'Not followed here any more. Open its health page to see it.', tone: 'neutral' }
  if (s.status === 'queued') return { word: 'Queued', tone: 'working' }
  if (s.status === 'running') return { word: 'Scanning…', tone: 'working' }
  return { word: 'Updated. Open its health page to see where it is.', tone: 'neutral' }
}

/** The same states for a health check of a marketplace listing. */
function snapshotItemView(item: ScanItem): ScanItemView {
  const s = item.scan
  if (!s) return { word: 'Kuinn got no answer for this one. Check it again.', tone: 'attention' }
  if (s.status === 'succeeded') return { word: 'Checked', tone: 'success' }
  if (s.status === 'unavailable') return { word: 'Kuinn could not check this listing now. Nothing is wrong with it.', tone: 'neutral' }
  if (s.status === 'failed') return { word: `The check did not finish. ${snapshotScanFailure(s.error_code) ?? 'Nothing changed on the listing.'}`, tone: 'attention' }
  if (item.lost) return { word: 'Kuinn stopped waiting for this check here. Reload the page later to see it.', tone: 'neutral' }
  if (s.status === 'queued' || s.status === 'running') return { word: 'Checking…', tone: 'working' }
  return { word: 'Updated. Reload the page to see where it is.', tone: 'neutral' }
}

/** "3 scanned · 1 could not read · 2 running": only the parts that are not zero. */
export function scanHeadline(items: readonly ScanItem[], kind: ScanKind = 'listing'): string {
  let done = 0
  let unread = 0
  let failed = 0
  let running = 0
  let lost = 0
  for (const i of items) {
    const st = i.scan?.status
    if (st === 'succeeded') done++
    else if (st === 'unavailable') unread++
    else if (st === 'failed') failed++
    else if (!i.scan || i.lost) lost++
    else running++
  }
  const parts = [
    done ? `${done.toLocaleString('en-IN')} ${kind === 'snapshot' ? 'checked' : 'scanned'}` : '',
    unread ? `${unread.toLocaleString('en-IN')} could not read` : '',
    failed ? `${failed.toLocaleString('en-IN')} did not finish` : '',
    running ? `${running.toLocaleString('en-IN')} running` : '',
    lost ? `${lost.toLocaleString('en-IN')} not followed here` : '',
  ].filter(Boolean)
  return parts.join(' · ') || (kind === 'snapshot' ? 'Nothing to check' : 'Nothing to scan')
}

/** "You can scan again in about 3 hours." from a Retry-After in seconds. */
export function scanWaitText(seconds: number | null | undefined, kind: ScanKind = 'listing'): string | null {
  if (!seconds || seconds <= 0) return null
  const verb = kind === 'snapshot' ? 'check' : 'scan'
  if (seconds < 90 * 60) {
    const m = Math.max(1, Math.round(seconds / 60))
    return `You can ${verb} again in about ${m} ${m === 1 ? 'minute' : 'minutes'}.`
  }
  return `You can ${verb} again in about ${Math.round(seconds / 3600)} hours.`
}

export interface ScanRefusal {
  title: string
  line: string
  wait: string | null
  testId: string
  /** A listing in the selection is gone: read the list again. */
  reread?: boolean
}

/** A refused POST /listing-health/scans in plain words. Null: show the plain error. 501 is "off". */
export function scanStartRefusal(err: unknown, kind: ScanKind = 'listing'): ScanRefusal | null {
  if (!isApiError(err) || isNotImplemented(err)) return null
  if (kind === 'snapshot') return snapshotStartRefusal(err)
  if (err.type === 'BATCH_TOO_LARGE')
    return { title: 'Too many at once', line: `Scan takes up to ${SCAN_MAX} listings at a time. Nothing was scanned.`, wait: null, testId: 'scan-too-many' }
  // 429 is today's scan allowance or too many scans already waiting: the server's words and wait.
  if (err.status === 429)
    return {
      title: 'No more scans right now',
      line: err.message || 'Kuinn can’t take more scans for this brand now. Nothing was scanned.',
      wait: scanWaitText(err.retryAfter),
      testId: 'scan-limit',
    }
  if (err.status === 404)
    return {
      title: 'A listing was not found',
      line: 'One of the selected listings is gone, so nothing was scanned. The list is read again; select and scan once more.',
      wait: null,
      testId: 'scan-not-found',
      reread: true,
    }
  if (err.type === 'IDEMPOTENCY_KEY_REUSED')
    return { title: 'Try again', line: 'This scan request was already used for another selection. Nothing new was scanned.', wait: null, testId: 'scan-key-reused' }
  if (isAiPausedError(err)) return { title: 'AI is paused', line: AI_PAUSED_REASON, wait: null, testId: 'scan-ai-paused' }
  return null
}

function snapshotStartRefusal(err: ApiError): ScanRefusal | null {
  if (err.type === 'BATCH_TOO_LARGE')
    return { title: 'Too many at once', line: `Kuinn checks up to ${SCAN_MAX} listings at a time. Nothing was checked.`, wait: null, testId: 'scan-too-many' }
  if (err.status === 429)
    return {
      title: 'No more health checks right now',
      line: err.message || 'Kuinn can’t take more health checks for this brand now. Nothing was checked.',
      wait: scanWaitText(err.retryAfter, 'snapshot'),
      testId: 'scan-limit',
    }
  if (err.status === 404)
    return {
      title: 'A listing was not found',
      line: 'Kuinn no longer has this version of the listing, so nothing was checked. The list is read again; try once more.',
      wait: null,
      testId: 'scan-not-found',
      reread: true,
    }
  if (err.type === 'IDEMPOTENCY_KEY_REUSED')
    return { title: 'Try again', line: 'This request was already used for other listings. Nothing new was checked.', wait: null, testId: 'scan-key-reused' }
  if (isAiPausedError(err)) return { title: 'AI is paused', line: AI_PAUSED_REASON, wait: null, testId: 'scan-ai-paused' }
  return null
}

/** Scan selected is off for this brand after all (501): hide the action, nothing was written. */
export const scanOff = (err: unknown) => isNotImplemented(err)
