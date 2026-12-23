/**
 * What a Marketplace listings row says about its health (V2 G2). Pure: the server scores; this only
 * picks which finished check to show and words the rest.
 */
import type { Schema } from '@/api/types'
import type { Band, Confidence } from '@/components/la/health-model'
import { isScanPending, scanItemView, type ScanItem, type ScanRead } from '@/features/bulk-review/scan-model'
import { clock } from '@/features/listing-flow/format'
import { isScanDone, type HealthScanSummary } from '@/features/listing-health/model'
import type { ListingSnapshot } from './model'

/** Each snapshot's finished scans, in the server's order (newest first). */
export function scansBySnapshot(scans: readonly HealthScanSummary[]): ReadonlyMap<string, HealthScanSummary[]> {
  const out = new Map<string, HealthScanSummary[]>()
  for (const s of scans) {
    if (!s.snapshot_id) continue
    const own = out.get(s.snapshot_id)
    if (own) own.push(s)
    else out.set(s.snapshot_id, [s])
  }
  return out
}

export type RowScore = { band: Band; score?: number | string | null; coverage?: number | string | null; confidence?: Confidence | null }

export interface CheckView {
  /** A check runs now: no second one is offered. */
  checking: boolean
  /** The scan that runs, for the link that follows it. */
  runningId: string | null
  /** The newest check with a result, as the server scored it. */
  score: RowScore | null
  /** The newest check when it has no result, in words. */
  note: string | null
  /** The newest check failed and nothing read so far says why: the list of checks has no reason, its report page does. */
  askWhy: boolean
}

const lineFor = (scan: ScanRead) => scanItemView({ targetId: '', scan, lost: false }, 'snapshot').word

/** `item`: the check started here, if any; `known`: the finished scans of the row's snapshot. */
export function checkView(item: ScanItem | undefined, known: readonly ScanRead[] = []): CheckView {
  // A check that ended here counts as the newest until the read of the finished scans has it.
  const own = item?.scan && isScanDone(item.scan.status) && !known.some((s) => s.id === item.scan!.id) ? item.scan : null
  const all: ScanRead[] = own ? [own, ...known] : [...known]
  const scored = all.find((s) => s.status === 'succeeded' && s.band)
  const score = scored?.band ? { band: scored.band, score: scored.score, coverage: scored.coverage, confidence: scored.confidence } : null
  if (item && isScanPending(item)) return { checking: true, runningId: item.scan!.id, score, note: null, askWhy: false }
  // Lost, or no answer: the item says it, unless the finished scans have it by now.
  if (item && (!item.scan || (item.lost && !known.some((s) => s.id === item.scan!.id)))) return { checking: false, runningId: null, score, note: scanItemView(item, 'snapshot').word, askWhy: false }
  const newest = all[0]
  if (!newest || newest.status === 'succeeded') return { checking: false, runningId: null, score, note: null, askWhy: false }
  // The list of scans carries no reason; the check started here does.
  const said = item?.scan?.id === newest.id ? item.scan : newest
  return { checking: false, runningId: null, score, note: lineFor(said), askWhy: said.status === 'failed' && said.error_code === undefined }
}

/** A read the rows lean on: null data while it is on its way or after it failed. */
export interface Walk<T> {
  data: T | null
  failed: boolean
  /** The walk stopped before the last page. */
  truncated: boolean
}

export type Unchecked = { loading: true } | { loading: false; score: RowScore | null; line: string }

export const NOT_SINCE_READ = 'Not checked since the last read'
export const MAYBE_OLDER = 'There may be an older check'
export const NOT_LOADED = 'Couldn’t load earlier checks'

/**
 * What a row says when no finished check carries its snapshot id. The server gives a listing a new
 * snapshot when it changed or its last read is over a day old, so that is not "never checked": a Kuinn
 * listing shows the newest check of the listing itself (`latest_health`), any other row says only what
 * is known of this read.
 */
export function uncheckedView(
  s: Pick<ListingSnapshot, 'in_kuinn' | 'listing_id' | 'fetched_at'>,
  scans: Walk<readonly HealthScanSummary[]>,
  kuinn: Walk<ReadonlyMap<string, Schema<'ListingHealthOut'> | null>>,
): Unchecked {
  if (!scans.data && !scans.failed) return { loading: true }
  if (s.in_kuinn && s.listing_id) {
    if (!kuinn.data && !kuinn.failed) return { loading: true }
    const h = kuinn.data?.get(s.listing_id)
    // It may be a check of the text in Kuinn, so the line says whose check it is.
    if (h?.band) return { loading: false, score: { band: h.band, score: h.score, coverage: h.coverage, confidence: h.confidence }, line: `Last check in Kuinn: ${clock(h.finished_at)}` }
    if (!kuinn.data) return { loading: false, score: null, line: NOT_LOADED }
    if (kuinn.truncated && !kuinn.data.has(s.listing_id)) return { loading: false, score: null, line: MAYBE_OLDER }
  }
  if (!scans.data) return { loading: false, score: null, line: NOT_LOADED }
  // Newest first, and a check ends after the read it is of: a read newer than the oldest check here has all of its checks here.
  const whole = !scans.truncated || Date.parse(s.fetched_at) > Date.parse(scans.data.at(-1)?.finished_at ?? '')
  return { loading: false, score: null, line: whole ? NOT_SINCE_READ : MAYBE_OLDER }
}
