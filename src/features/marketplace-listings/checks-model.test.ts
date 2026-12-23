import { describe, expect, it } from 'vitest'
import { ApiError } from '@/api/errors'
import { scanCapLine, scanHeadline, scanItemView, scanStartRefusal, type ScanItem } from '@/features/bulk-review/scan-model'
import type { HealthScanSummary } from '@/features/listing-health/model'
import { checkView, scansBySnapshot, uncheckedView } from './checks-model'

const scan = (id: string, snapshot_id: string | null, over: Partial<HealthScanSummary> = {}): HealthScanSummary => ({
  id,
  snapshot_id,
  status: 'succeeded',
  reason: 'manual',
  created_at: '2026-12-20T08:00:00Z',
  band: 'needs_work',
  score: 72,
  coverage: 0.8,
  confidence: 'high',
  ...over,
})
const item = (id: string, status: string | null, over: Record<string, unknown> = {}, lost = false): ScanItem => ({
  targetId: 's1',
  scan: status ? ({ id, status, listing_id: null, ...over } as ScanItem['scan']) : null,
  lost,
})

describe('a row whose own read has no finished check', () => {
  const read = { in_kuinn: false, listing_id: null, fetched_at: '2026-12-20T09:00:00Z' }
  const inKuinn = { ...read, in_kuinn: true, listing_id: 'l1' }
  const scans = (rows: HealthScanSummary[], truncated = false) => ({ data: rows, failed: false, truncated })
  const pending = { data: null, failed: false, truncated: false }
  const failed = { data: null, failed: true, truncated: false }
  const health = { scan_id: 'K', band: 'needs_work' as const, score: '64.0', coverage: '0.9', confidence: 'high' as const, finished_at: '2026-12-12T08:00:00Z' }
  const kuinn = (h: typeof health | null, truncated = false) => ({ data: new Map([['l1', h]]), failed: false, truncated })
  const line = (...a: Parameters<typeof uncheckedView>) => {
    const v = uncheckedView(...a)
    return v.loading ? 'loading' : v.line
  }

  it('speaks of the last read, never of "no check"', () => {
    expect(line(read, scans([]), pending)).toBe('Not checked since the last read')
    expect(line(inKuinn, scans([]), kuinn(null))).toBe('Not checked since the last read')
  })

  it('shows a Kuinn listing’s own newest check, and whose it is', () => {
    const v = uncheckedView(inKuinn, scans([]), kuinn(health))
    expect(v).toMatchObject({ loading: false, score: { band: 'needs_work', score: '64.0' } })
    expect(line(inKuinn, scans([]), kuinn(health))).toMatch(/^Last check in Kuinn: 12 Dec/)
    // The scores of the reads failed: the listing's own is still known.
    expect(line(inKuinn, failed, kuinn(health))).toMatch(/^Last check in Kuinn/)
  })

  it('does not claim a check is missing when the reads stopped early', () => {
    const last = (finished_at: string) => scans([scan('A', 's9', { finished_at })], true)
    expect(line(read, last('2026-12-20T10:00:00Z'), pending)).toBe('There may be an older check')
    // The listing was read after the oldest check here ended, so every check of this read is here.
    expect(line(read, last('2026-12-20T08:00:00Z'), pending)).toBe('Not checked since the last read')
    expect(line({ ...inKuinn, listing_id: 'l2' }, scans([]), kuinn(health, true))).toBe('There may be an older check')
  })

  it('waits for the reads, and says when one failed', () => {
    expect(line(read, pending, pending)).toBe('loading')
    expect(line(inKuinn, scans([]), pending)).toBe('loading')
    expect(line(read, failed, pending)).toBe('Couldn’t load earlier checks')
    expect(line(inKuinn, scans([]), failed)).toBe('Couldn’t load earlier checks')
  })
})

describe('health checks of marketplace listings', () => {
  it('groups the finished scans by snapshot, newest first, and leaves out scans of drafts', () => {
    const m = scansBySnapshot([scan('C', 's1'), scan('B', null), scan('A', 's1')])
    expect([...m.keys()]).toEqual(['s1'])
    expect(m.get('s1')!.map((s) => s.id)).toEqual(['C', 'A'])
  })

  it('says nothing about a row with no check, and shows the newest score', () => {
    expect(checkView(undefined)).toEqual({ checking: false, runningId: null, score: null, note: null, askWhy: false })
    expect(checkView(undefined, [scan('B', 's1', { score: 80 }), scan('A', 's1')]).score?.score).toBe(80)
  })

  it('keeps the last score beside a newer check that gave no result, and says so', () => {
    const v = checkView(undefined, [scan('B', 's1', { status: 'unavailable', band: null, score: null }), scan('A', 's1')])
    expect(v.score?.score).toBe(72)
    expect(v.note).toBe('Kuinn could not check this listing now. Nothing is wrong with it.')
  })

  it('a running check offers no second one, whatever the older checks say', () => {
    for (const st of ['queued', 'running']) {
      expect(checkView(item('N', st), [scan('A', 's1')])).toMatchObject({ checking: true, runningId: 'N', note: null, score: { score: 72 } })
    }
  })

  it('a check that ended here wins until the list of finished checks has it', () => {
    const done = item('N', 'succeeded', { band: 'healthy', score: 91, coverage: 1, confidence: 'high' })
    expect(checkView(done, [scan('A', 's1')]).score?.score).toBe(91)
    // Someone else's newer check is in the list: the server's order counts.
    expect(checkView(done, [scan('Z', 's1', { score: 60 }), scan('N', 's1', { score: 91 })]).score?.score).toBe(60)
  })

  it('says why a check failed, in plain words, and never sends the seller to a product that is not there', () => {
    const words = (code: string | null) => checkView(item('N', 'failed', { error_code: code })).note!
    expect(words('CATEGORY_NOT_MAPPED')).toBe(
      'The check did not finish. Kuinn can’t match this kind of product to one of its categories yet, so it can’t score this listing.',
    )
    expect(words('CATEGORY_NOT_MAPPED')).not.toMatch(/on the product|[A-Z]+_[A-Z]+/)
    expect(words('INTERNAL_ERROR')).toBe('The check did not finish. Nothing changed on the listing.')
    // The reason is kept once the list has the scan (its rows carry no reason).
    expect(checkView(item('N', 'failed', { error_code: 'JOB_TIMEOUT' }), [scan('N', 's1', { status: 'failed', band: null })]).note).toContain('took too long')
  })

  it('asks for the reason only of a failed check whose reason was not read', () => {
    const failed = scan('N', 's1', { status: 'failed', band: null })
    expect(checkView(undefined, [failed]).askWhy).toBe(true)
    // Followed here: the read of the check said why, or said there is no reason.
    for (const error_code of ['CATEGORY_NOT_MAPPED', null]) expect(checkView(item('N', 'failed', { error_code }), [failed]).askWhy).toBe(false)
    expect(checkView(undefined, [scan('N', 's1', { status: 'unavailable', band: null })]).askWhy).toBe(false)
    expect(checkView(item('M', 'running'), [failed]).askWhy).toBe(false)
  })

  it('claims nothing about a check it stopped following, unless the finished checks have it', () => {
    expect(checkView(item('N', 'running', {}, true)).note).toContain('stopped waiting')
    expect(checkView(item('N', 'running', {}, true), [scan('N', 's1')])).toMatchObject({ note: null, score: { score: 72 } })
    expect(checkView(item('N', null, {}, true)).note).toContain('no answer')
  })

  it('uses "check" in every word a seller reads, never "scan"', () => {
    const err = (status: number, type: string, message = '', retryAfter: number | null = null) =>
      new ApiError({ status, type: type as ApiError['type'], message, correlationId: 'r', details: [], retryAfter })
    const all = [
      scanCapLine(240, 'snapshot'),
      scanHeadline([item('N', 'succeeded'), item('M', 'queued')], 'snapshot'),
      scanHeadline([], 'snapshot'),
      ...['succeeded', 'unavailable', 'failed', 'queued', 'running', 'brand_new'].map((s) => scanItemView(item('N', s), 'snapshot').word),
      ...[err(422, 'BATCH_TOO_LARGE'), err(429, 'BUDGET_EXCEEDED', '', 7200), err(404, 'NOT_FOUND'), err(409, 'IDEMPOTENCY_KEY_REUSED')].flatMap((e) => {
        const r = scanStartRefusal(e, 'snapshot')!
        return [r.title, r.line, r.wait ?? '']
      }),
    ]
    for (const text of all) expect(text).not.toMatch(/scan/i)
    expect(scanCapLine(240, 'snapshot')).toBe('Kuinn checks up to 200 listings at a time. Clear 40 to go on.')
    expect(scanCapLine(200, 'snapshot')).toBeNull()
    expect(scanStartRefusal(err(501, 'NOT_IMPLEMENTED'), 'snapshot')).toBeNull()
  })
})
