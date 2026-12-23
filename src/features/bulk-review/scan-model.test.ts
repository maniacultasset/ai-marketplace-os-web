import { describe, expect, it } from 'vitest'
import { ApiError } from '@/api/errors'
import { isScanPending, matchScans, scanCapLine, scanHeadline, scanItemView, SCAN_MAX, scanStartRefusal, scanSummary, scanWaitText, type ScanItem } from './scan-model'

const err = (status: number, type: string, message = '', retryAfter: number | null = null) =>
  new ApiError({ status, type: type as ApiError['type'], message, correlationId: 'req-1', details: [], retryAfter })
const item = (status: string | null, lost = false): ScanItem => ({
  listingId: 'L1',
  scan: status ? ({ id: 'S1', listing_id: 'L1', status } as ScanItem['scan']) : null,
  lost,
})

describe('scan selected model', () => {
  it('mirrors the server cap of 200 and says how many to clear, never trimming', () => {
    expect(SCAN_MAX).toBe(200)
    expect(scanCapLine(200)).toBeNull()
    expect(scanCapLine(1)).toBeNull()
    expect(scanCapLine(201)).toBe('Scan takes up to 200 listings at a time. Clear 1 to scan.')
    expect(scanCapLine(1400)).toContain('Clear 1,200 to scan.')
  })

  it('matches the answers to the targets by position, so two targets can share one scan', () => {
    const out = matchScans(['a', 'b', 'c'], [
      { id: 'S1', listing_id: 'a', status: 'queued' },
      { id: 'S1', listing_id: 'a', status: 'queued' },
    ] as never)
    expect(out.map((i) => [i.listingId, i.scan?.id ?? null, i.lost])).toEqual([
      ['a', 'S1', false],
      ['b', 'S1', false],
      ['c', null, true],
    ])
    expect(scanItemView(out[2]!).word).toContain('no answer')
  })

  it('reads again only what has not ended and is still followed', () => {
    expect(isScanPending(item('queued'))).toBe(true)
    expect(isScanPending(item('running'))).toBe(true)
    expect(isScanPending(item('running', true))).toBe(false)
    for (const s of ['succeeded', 'unavailable', 'failed']) expect(isScanPending(item(s))).toBe(false)
    expect(isScanPending(item(null))).toBe(false)
  })

  it('words every state, and a state this build does not know never claims a result', () => {
    expect(scanItemView(item('succeeded')).word).toBe('Scanned')
    expect(scanItemView(item('unavailable')).word).toContain('Nothing is wrong with it')
    expect(scanItemView(item('failed')).word).toContain('did not finish')
    expect(scanItemView(item('queued')).word).toBe('Queued')
    expect(scanItemView(item('running')).word).toBe('Scanning…')
    // A scan no longer read here claims nothing: it may be gone, or done.
    const lost = scanItemView(item('running', true)).word
    expect(lost).toBe('Not followed here any more. Open its health page to see it.')
    expect(lost).not.toMatch(/running|done|scanned/i)
    expect(scanItemView(item('brand_new')).word).not.toContain('Scanned')
  })

  it('says why a scan failed when the code is known, so a used-up allowance is not scanned again', () => {
    const failed = (error_code: string | null) => scanItemView({ ...item('failed'), scan: { id: 'S1', listing_id: 'L1', status: 'failed', error_code } as ScanItem['scan'] }).word
    expect(failed('BUDGET_EXCEEDED')).toBe('The scan did not finish. Today’s scan allowance is used. It resets at 5:30 am IST; scan again after that.')
    expect(failed('INTERNAL_ERROR')).toBe('The scan did not finish. Nothing changed on the listing.')
    expect(failed(null)).toBe('The scan did not finish. Nothing changed on the listing.')
  })

  it('counts only the parts that are not zero', () => {
    expect(scanHeadline([item('succeeded'), item('succeeded'), item('failed'), item('queued'), item('unavailable')])).toBe(
      '2 scanned · 1 could not read · 1 did not finish · 1 running',
    )
    expect(scanHeadline([item(null), item('running', true)])).toBe('2 not followed here')
    expect(scanHeadline([])).toBe('Nothing to scan')
  })

  it('words each refusal; 429 keeps the server words and its wait only, and 501 is not a refusal', () => {
    expect(scanStartRefusal(err(422, 'BATCH_TOO_LARGE'))?.testId).toBe('scan-too-many')
    const budget = scanStartRefusal(err(429, 'BUDGET_EXCEEDED', 'Today’s scan allowance is used.', 7200))
    expect(budget).toMatchObject({ title: 'No more scans right now', line: 'Today’s scan allowance is used.', wait: 'You can scan again in about 2 hours.' })
    const backlog = scanStartRefusal(err(429, 'RATE_LIMITED', '', null))
    expect(backlog?.line).toContain('Nothing was scanned')
    expect(backlog?.wait).toBeNull()
    expect(scanStartRefusal(err(404, 'NOT_FOUND'))).toMatchObject({ testId: 'scan-not-found', reread: true })
    expect(scanStartRefusal(err(409, 'IDEMPOTENCY_KEY_REUSED'))?.testId).toBe('scan-key-reused')
    expect(scanStartRefusal(err(501, 'NOT_IMPLEMENTED'))).toBeNull()
    expect(scanStartRefusal(err(500, 'INTERNAL_ERROR'))).toBeNull()
    expect(scanStartRefusal(new Error('x'))).toBeNull()
  })

  it('waits in minutes or hours, and says nothing without a wait', () => {
    expect(scanWaitText(30)).toBe('You can scan again in about 1 minute.')
    expect(scanWaitText(600)).toBe('You can scan again in about 10 minutes.')
    expect(scanWaitText(null)).toBeNull()
    expect(scanWaitText(0)).toBeNull()
  })

  it('keeps only the summary fields of a read, never the report', () => {
    const kept = scanSummary({ id: 'S1', status: 'succeeded', listing_id: 'L1', band: 'healthy', score: 90, coverage: 0.9, confidence: 'high', hard_gates: [], error_code: null, report: { big: true } } as never)
    expect(Object.keys(kept).sort()).toEqual(['band', 'confidence', 'coverage', 'error_code', 'hard_gates', 'id', 'listing_id', 'score', 'status'])
  })
})
