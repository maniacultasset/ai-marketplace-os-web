import { describe, expect, it } from 'vitest'
import { batchPollDelay, batchView, costText, isXlsx, type Batch } from './model'

const items = (counts: Record<string, number>, outcome: NonNullable<Batch['items']>['outcome'], needs = counts.failed ?? 0, drafted_blocked = 0) => ({
  counts,
  drafted_blocked,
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

  it('a stopped run never says it goes on by itself: a person starts it again', () => {
    const stop = (stopped_reason: 'budget' | 'ai_paused' | null) =>
      batchView(batch({ items: items({ drafted: 90, queued: 110 }, 'stopped'), driver: { job_id: 'j', status: 'succeeded', sent: 90, skipped: {}, not_sent: 110, stopped_reason } })).line
    for (const reason of ['budget', 'ai_paused', null] as const) expect(stop(reason)).toContain('The rest waits until someone starts it again')
    // Only the day's allowance has a time to wait for.
    expect(stop('budget')).toContain('Do that after 5:30 am IST')
    for (const reason of ['ai_paused', null] as const) expect(stop(reason)).not.toContain('5:30')
  })

  it('splits the drafts that are blocked from the ones ready for review', () => {
    const ok = batchView(batch({ items: items({ drafted: 200 }, 'succeeded', 0, 33) }))
    expect(ok.headline).toBe('167 ready for review, 33 need attention')
    expect(ok.line).toBe('33 drafts are blocked. Open each one to see what to do.')
    expect([ok.ready, ok.blocked, ok.needsAttention, ok.drafted]).toEqual([167, 33, 33, 200])

    const partial = batchView(batch({ items: items({ drafted: 180, failed: 20 }, 'partial', 20, 1) }))
    expect(partial.headline).toBe('179 ready for review, 21 need attention')
    expect(partial.line).toBe('1 draft is blocked. Open it to see what to do. 20 rows were not drafted: see why below, fix, then retry.')

    expect(batchView(batch({ items: items({ drafted: 90, queued: 110 }, 'stopped', 0, 10) })).headline).toBe('Stopped: 80 ready for review, 10 need attention')
    expect(batchView(batch({ item_count: 2, items: items({ drafted: 2 }, 'succeeded', 0, 2) })).headline).toBe('0 ready for review, 2 need attention')
  })

  it('reads a backend that does not count blocked drafts as before', () => {
    const { drafted_blocked: _, ...old } = items({ drafted: 200 }, 'succeeded')
    const v = batchView(batch({ items: old as Batch['items'] }))
    expect(v.headline).toBe('200 drafts ready for review')
    expect([v.ready, v.blocked, v.needsAttention]).toEqual([200, 0, 0])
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
