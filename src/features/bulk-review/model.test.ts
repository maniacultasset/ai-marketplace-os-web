import { describe, expect, it } from 'vitest'
import { bulkApproveEligibility, chunks, foldResult, publishable, resultHeadline } from './model'

import type { Listing } from '@/features/listings/model'

type Row = Pick<Listing, 'id' | 'status' | 'status_reason' | 'current_version_id' | 'approved_version_id' | 'marketplace'>
const row = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  status: 'approved',
  status_reason: null,
  current_version_id: `v-${id}`,
  approved_version_id: `v-${id}`,
  marketplace: 'amazon',
  ...over,
})

describe('chunks', () => {
  it('sends at most 200 items per call', () => {
    const ids = Array.from({ length: 450 }, (_, i) => i)
    expect(chunks(ids).map((c) => c.length)).toEqual([200, 200, 50])
    expect(chunks([])).toEqual([])
  })
})

describe('publishable', () => {
  it('W3C-42: sends Amazon T-shirts and kurta whatever the catalog’s publishable says (it reads no catalog)', () => {
    // The backend reads publishable=false for both (api_validated) while its guard is off.
    const rows = [
      { ...row('tee'), category: 'tshirts', publishable: false },
      { ...row('kurta'), category: 'ethnic_wear_kurta_sets', publishable: false },
    ]
    const out = publishable(rows, () => ({ ok: true, reason: '' }))
    expect(out.eligible.map((r) => r.id)).toEqual(['tee', 'kurta'])
    expect(out.skipped).toEqual([])
  })

  it('keeps V1’s rule and skips a marketplace whose publishing is not open', () => {
    const rows = [row('a'), row('b', { marketplace: 'flipkart' }), row('c', { status: 'validated', approved_version_id: null })]
    const out = publishable(rows, (m) => (m === 'amazon' ? { ok: false, reason: 'Publishing to Amazon is paused' } : { ok: true, reason: '' }))
    expect(out.eligible.map((r) => r.id)).toEqual(['b'])
    expect(out.skipped.map((s) => [s.listing.id, s.reason])).toEqual([
      ['c', 'Not approved'],
      ['a', 'Publishing to Amazon is paused'],
    ])
  })
})

describe('bulkApproveEligibility', () => {
  it('applies the bulk rule even to one selected row: a listing with warnings is approved on its own page', () => {
    const one = bulkApproveEligibility([row('n', { status: 'needs_review', approved_version_id: null })])
    expect(one.eligible).toEqual([])
    expect(one.skipped[0]?.reason).toBe('With warnings: approve it on its own')
    expect(bulkApproveEligibility([row('v', { status: 'validated', approved_version_id: null })]).eligible).toHaveLength(1)
  })
})

describe('foldResult', () => {
  it('keeps every refusal, failed call and skip, in order', () => {
    const r = foldResult('approve', [{ listing: row('s'), reason: 'Already approved' }], [
      {
        ok: true,
        outcome: {
          ok: [{ listing_id: 'a', http_status: 200 }],
          failed: [{ item: { listing_id: 'b', http_status: 409 }, code: 'MAKER_CHECKER_VIOLATION', message: 'Someone else must approve it.', requestId: 'r1' }],
        },
      },
      { ok: false, ids: ['c', 'd'], message: 'Can’t reach the server.' },
    ] as never)
    expect(r.done).toEqual(['a'])
    expect(r.refused).toEqual([{ listingId: 'b', message: 'Someone else must approve it.', requestId: 'r1' }])
    expect(r.notSent.map((x) => x.listingId)).toEqual(['c', 'd'])
    expect(resultHeadline(r)).toBe('1 approved · 1 refused · 2 not sent · 1 skipped')
  })
})
