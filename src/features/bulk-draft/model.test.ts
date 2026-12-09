import { describe, expect, it } from 'vitest'
import { batchPollDelay, batchView, costText, isXlsx, type Batch } from './model'

const items = (counts: Record<string, number>, outcome: NonNullable<Batch['items']>['outcome'], needs = counts.failed ?? 0) => ({
  counts,
  outcome,
  needs_attention: needs,
  cost_usd: '0.42',
  failed_items_url: '/api/v1/batches/b1/failed-items',
  failed_items_csv_url: '/api/v1/batches/b1/failed-items.csv',
  retry_url: '/api/v1/batches/b1/retry-failed',
})
const batch = (over: Partial<Batch>): Batch => ({
  batch_id: 'b1',
  kind: 'generate',
  item_count: 200,
  counts_by_state: {},
  created_at: '2026-12-09T10:00:00Z',
  ...over,
})

describe('batchView', () => {
  it('reads a running run from its rows', () => {
    const v = batchView(batch({ items: items({ queued: 60, drafting: 20, drafted: 110, failed: 6, skipped: 4 }, 'running') }))
    expect(v.headline).toBe('Drafting 120 of 200…')
    expect(v.waiting).toBe(80)
    expect(v.progress).toBeCloseTo(0.6)
    expect(v.done).toBe(false)
    expect(v.line).toContain('close this tab')
  })

  it('a partial run says how many drafted and how many need attention', () => {
    const v = batchView(batch({ items: items({ drafted: 180, failed: 20 }, 'partial') }))
    expect(v.headline).toBe('180 drafted, 20 need attention')
    expect(v.done).toBe(true)
    expect(v.progress).toBe(1)
  })

  it('words the other outcomes', () => {
    expect(batchView(batch({ items: items({ drafted: 200 }, 'succeeded') })).headline).toBe('200 drafts ready for review')
    expect(batchView(batch({ items: items({ failed: 200 }, 'failed') })).headline).toBe('No drafts were made')
    const stopped = batchView(batch({ items: items({ drafted: 90, queued: 110 }, 'stopped'), driver: { job_id: 'j', status: 'succeeded', sent: 90, skipped: {}, not_sent: 110, stopped_reason: 'budget' } }))
    expect(stopped.headline).toBe('Stopped after 90 drafts')
    expect(stopped.line).toContain('AI allowance')
  })

  it('falls back to the jobs’ counts for a batch made before per-row state', () => {
    const running = batchView(batch({ item_count: 3, counts_by_state: { succeeded: 1, running: 2 }, driver: { job_id: 'j', status: 'running', sent: 3, skipped: {}, not_sent: 0 } }))
    expect(running.outcome).toBe('running')
    const partial = batchView(batch({ item_count: 3, counts_by_state: { succeeded: 2, failed: 1 }, driver: { job_id: 'j', status: 'succeeded', sent: 3, skipped: {}, not_sent: 0 } }))
    expect(partial.outcome).toBe('partial')
    expect(partial.needsAttention).toBe(1)
  })
})

describe('batchPollDelay', () => {
  it('never reads faster than every 3 s, and stops once the run ends', () => {
    expect(batchPollDelay(undefined, 1_000)).toBe(3_000)
    expect(batchPollDelay(batch({ items: items({ drafting: 1 }, 'running') }), 5_000)).toBe(5_000)
    expect(batchPollDelay(batch({ items: items({ drafted: 200 }, 'succeeded') }), 1_000)).toBe(false)
  })
})

describe('isXlsx / costText', () => {
  it('knows an Excel file by its name or type', () => {
    expect(isXlsx({ name: 'Catalog.XLSX', type: '' })).toBe(true)
    expect(isXlsx({ name: 'x', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })).toBe(true)
    expect(isXlsx({ name: 'x.csv', type: 'text/csv' })).toBe(false)
  })
  it('formats the AI cost', () => {
    expect(costText('0.4213')).toBe('US$0.42')
    expect(costText(null)).toBeNull()
  })
})
