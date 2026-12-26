/** A draft that waits for the marketplace's format (`publish_state`): one line and one chip everywhere. */
import { describe, expect, it } from 'vitest'
import { listingBucket as homeBucket } from '@/features/home-inbox/model'
import { bulkApproveEligibility } from '@/features/bulk-review/model'
import { approveEligibility, listingActions, validationBlocking } from '@/features/listings/model'
import { approveAllTargets } from '@/features/listing-flow/review-model'
import { runSteps } from '@/features/listing-flow/run-steps'
import { listingBucket, overallStatus } from '@/features/products-add/catalog-model'
import type { Listing, ListingDetail } from '@/features/listings/model'
import { listingChip, onlyWaitsForFormat, waitingLine, waitsForFormat, withoutFormatGap } from './listing-chip'

const listing = (over: Partial<Listing> = {}): Listing =>
  ({
    id: 'l1',
    product_id: 'p1',
    marketplace: 'amazon',
    marketplace_state: 'not_submitted',
    status: 'needs_review',
    status_reason: null,
    current_version_id: 'v1',
    approved_version_id: null,
    display_state: 'draft',
    needs_you_count: 0,
    publish_state: 'waiting_for_format',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    status_changed_at: '2026-01-01T00:00:00Z',
    ...over,
  }) as Listing

const waiting = listing()
const gap = listing({ display_state: 'needs_you', needs_you_count: 1 })
/** The same listing from an older server: no `publish_state`. */
const older = listing({ display_state: 'needs_review' })
delete (older as Partial<Listing>).publish_state

describe('the waiting line', () => {
  it('names the marketplace', () => {
    expect(waitingLine('amazon')).toBe('Your draft is ready. Sending to Amazon is not open for this type yet.')
    expect(waitingLine('flipkart')).toBe('Your draft is ready. Sending to Flipkart is not open for this type yet.')
    expect(waitingLine('amazon', 'flipkart')).toBe('Your draft is ready. Sending to Amazon and Flipkart is not open for this type yet.')
  })

  it('shows for a written draft that waits, with or without another gap', () => {
    expect(waitsForFormat(waiting)).toBe(true)
    expect(waitsForFormat(gap)).toBe(true)
    expect(onlyWaitsForFormat(waiting)).toBe(true)
    expect(onlyWaitsForFormat(gap)).toBe(false)
  })

  it('says nothing for an open listing, an older server, no version, or a draft being written', () => {
    for (const l of [listing({ publish_state: 'open' }), listing({ publish_state: null }), older, listing({ status: 'generating' }), listing({ status: 'published' }), listing({ status: 'failed' })]) {
      expect(waitsForFormat(l)).toBe(false)
      expect(onlyWaitsForFormat(l)).toBe(false)
    }
  })

  it('a listing a reviewer sent back stays blocked, never just a draft', () => {
    const back = listing({ status: 'blocked', status_reason: 'rejected', display_state: 'blocked' })
    expect(onlyWaitsForFormat(back)).toBe(false)
    expect(listingChip(back).label).toBe('Blocked')
  })
})

describe('what a waiting draft reads as', () => {
  it('is a draft, and a real gap still needs the seller', () => {
    expect(listingChip(waiting)).toEqual({ status: 'draft', label: 'Draft' })
    expect(listingChip(gap)).toEqual({ status: 'needs-you', label: 'Needs you · 1 to fix' })
    // As today when the server does not say.
    expect(listingChip(older).label).toBe('Has warnings')
  })

  it('counts as a draft in Products and on Home, never as ready to approve', () => {
    expect(listingBucket(waiting)).toBe('draft')
    expect(listingBucket(gap)).toBe('problem')
    expect(listingBucket(older)).toBe('ready_to_approve')
    expect(homeBucket(waiting)).toBe('idle')
    expect(homeBucket(gap)).toBe('problem')
    expect(homeBucket(older)).toBe('approve')
    expect(overallStatus([waiting])).toBe('draft')
    expect(overallStatus([listing({ status: 'validated' })])).toBe('draft')
    expect(overallStatus([gap])).toBe('needs-you')
  })
})

describe('approve while it waits', () => {
  const detail = (l: Listing) => ({ ...l, can_approve: true, approve_hint: null }) as unknown as ListingDetail
  const passed = { listing_version_id: 'v1', passed: true, blocking_count: 0, warning_count: 0 } as never
  const act = (l: Listing) => listingActions({ listing: detail(l), validation: passed, can: () => true, canApprove: true, publishBuilt: true } as never)

  it('is off with the waiting line as its reason, and on as today otherwise', () => {
    expect(act(waiting).approve).toEqual({ show: true, enabled: false, reason: waitingLine('amazon') })
    expect(act(gap).approve).toEqual({ show: true, enabled: false, reason: waitingLine('amazon') })
    expect(act(older).approve).toEqual({ show: true, enabled: true })
    // Its text can still be changed and written again.
    expect(act(waiting).edit.enabled).toBe(true)
    expect(act(waiting).regenerate.enabled).toBe(true)
  })

  it('is skipped in bulk with a reason, alone or with others', () => {
    const ready = listing({ id: 'l2', status: 'validated', display_state: 'ready_to_approve', publish_state: 'open' })
    const why = 'Waiting: sending is not open for this type yet'
    expect(approveEligibility([waiting]).skipped[0]!.reason).toBe(why)
    const e = bulkApproveEligibility([listing({ status: 'validated' }), ready])
    expect(e.eligible.map((l) => l.id)).toEqual(['l2'])
    expect(e.skipped[0]!.reason).toBe(why)
    expect(approveAllTargets([listing({ status: 'validated' }), ready]).map((l) => l.id)).toEqual(['l2'])
  })
})

describe('the missing format is nobody’s fix', () => {
  const missing = { field: 'listing', error_code: 'CATEGORY_NOT_MAPPED', severity: 'error' }
  const barcode = { field: 'facts.identifier', error_code: 'IDENTIFIER_MISSING', severity: 'error' }

  it('leaves the findings of a waiting draft, and only of one', () => {
    expect(withoutFormatGap(waiting, [missing, barcode])).toEqual([barcode])
    expect(withoutFormatGap(gap, [missing, barcode])).toEqual([barcode])
    const list = [missing, barcode]
    expect(withoutFormatGap(older, list)).toBe(list)
    expect(withoutFormatGap(null, list)).toBe(list)
  })

  it('does not count it in the checks of the product page', () => {
    expect(validationBlocking({ passed: false, blocking_count: 1 }, waiting)).toEqual({ blocking: 1, marketplace: false })
    expect(validationBlocking({ passed: true, blocking_count: 0 }, waiting)).toEqual({ blocking: 0, marketplace: false })
  })

  it('the run ends on the draft, not on an approval', () => {
    const job = { kind: 'listing_generate', status: 'succeeded' } as never
    const step = runSteps({ job, listing: waiting, validation: { blocking: 0, warnings: 0 } }).find((x) => x.id === 'approve')!
    // The page's banner says why; the step does not repeat it.
    expect(step).toMatchObject({ state: 'todo', sub: undefined })
    // A real gap keeps the steps of today, so the seller still reads what stopped it.
    const stopped = { ...gap, status: 'blocked', status_reason: 'human_task_open' } as Listing
    const { publish_state: _, ...before } = stopped
    const input = { job, validation: { blocking: 1, warnings: 0 } }
    expect(runSteps({ ...input, listing: stopped })).toEqual(runSteps({ ...input, listing: before }))
    const today = runSteps({ job, listing: older, validation: { blocking: 0, warnings: 0 } }).find((x) => x.id === 'approve')!
    expect(today.sub).toBe('Read the warnings, then approve')
  })
})
