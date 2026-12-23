/**
 * What a Marketplace listings row says about its health (V2 G2). Pure: the server scores; this only
 * picks which finished check to show and words the rest.
 */
import type { Band, Confidence } from '@/components/la/health-model'
import { isScanPending, scanItemView, type ScanItem, type ScanRead } from '@/features/bulk-review/scan-model'
import { isScanDone, type HealthScanSummary } from '@/features/listing-health/model'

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

export interface CheckView {
  /** A check runs now: no second one is offered. */
  checking: boolean
  /** The scan that runs, for the link that follows it. */
  runningId: string | null
  /** The newest check with a result, as the server scored it. */
  score: { band: Band; score?: number | string | null; coverage?: number | string | null; confidence?: Confidence | null } | null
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
