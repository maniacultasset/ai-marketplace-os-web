import { describe, expect, it } from 'vitest'
import { isNotBuyable, listingChip, needsYourInfoLabel, waitingFor } from './listing-chip'

describe('listingChip', () => {
  it('says Needs you with the number to fix when the server marks open blocking issues (prod QA 9 Nov)', () => {
    // the defect: a validated listing with 6 blocking issues read "Ready to approve"
    const stale = { status: 'validated', marketplace_state: 'not_submitted', display_state: 'needs_you', needs_you_count: 6 } as const
    expect(listingChip(stale)).toEqual({ status: 'needs-you', label: 'Needs you · 6 to fix' })
    expect(listingChip({ ...stale, status: 'needs_review' }).label).toBe('Needs you · 6 to fix')
    expect(listingChip({ ...stale, display_state: 'ready_to_approve', needs_you_count: 0 })).toEqual({ status: 'ready', label: 'Ready to approve' })
    // an older API build without the field keeps the status words
    expect(listingChip({ status: 'validated', marketplace_state: 'not_submitted' }).label).toBe('Ready to approve')
    expect(needsYourInfoLabel({ display_state: 'needs_you' })).toBe('Needs you')
    // a listing that passed with warnings is not "to fix"
    expect(listingChip({ status: 'needs_review', marketplace_state: 'not_submitted' }).label).toBe('Has warnings')
  })

  it('only says Live when the marketplace itself reports live', () => {
    expect(listingChip({ status: 'published', marketplace_state: 'live' }).status).toBe('live')
    expect(listingChip({ status: 'published', marketplace_state: 'processing' }).status).toBe('working')
    expect(listingChip({ status: 'approved', marketplace_state: 'live' }).status).toBe('ready')
  })
  it('maps failure and attention states to glyph statuses', () => {
    expect(listingChip({ status: 'failed', marketplace_state: 'not_submitted' }).status).toBe('error')
    expect(listingChip({ status: 'blocked', marketplace_state: 'not_submitted' }).status).toBe('blocked')
    expect(listingChip({ status: 'needs_review', marketplace_state: 'not_submitted' }).status).toBe('needs-you')
    expect(listingChip({ status: 'published', marketplace_state: 'rejected' }).status).toBe('error')
    expect(listingChip({ status: 'published', marketplace_state: 'partially_live' }).status).toBe('partly-live')
  })
  it('names each step Kuinn or the marketplace is on, with the marketplace by name', () => {
    const at = (status: 'generating' | 'approved' | 'publishing' | 'failed') => listingChip({ status, marketplace_state: 'not_submitted', marketplace: 'amazon' }).label
    expect(['generating', 'approved', 'publishing', 'failed'].map((s) => at(s as 'failed'))).toEqual(['Writing', 'Approved, not sent', 'Sending', 'Failed'])
    expect(listingChip({ status: 'published', marketplace_state: 'processing', marketplace: 'amazon' })).toEqual({ status: 'working', label: 'Waiting for Amazon' })
    expect(listingChip({ status: 'published', marketplace_state: 'not_submitted', marketplace: 'flipkart' }).label).toBe('Waiting for Flipkart')
    expect(waitingFor()).toBe('Waiting for the marketplace')
  })
  it('treats generating and publishing as working', () => {
    expect(listingChip({ status: 'generating', marketplace_state: 'not_submitted' }).status).toBe('working')
    expect(listingChip({ status: 'publishing', marketplace_state: 'processing' }).status).toBe('working')
  })
  it('says a published, inactive listing is live but cannot be bought (SI9)', () => {
    const l = { status: 'published', marketplace_state: 'inactive' } as const
    expect(listingChip(l)).toEqual({ status: 'working', label: 'Live but cannot be bought' })
    expect(isNotBuyable(l)).toBe(true)
    expect(isNotBuyable({ status: 'blocked', marketplace_state: 'inactive' })).toBe(false)
  })
  it('asks the seller when an open problem is why it is not sold, never "this often clears"', () => {
    const l = { status: 'published', marketplace_state: 'inactive', display_state: 'needs_you', needs_you_count: 1 } as const
    expect(listingChip(l)).toEqual({ status: 'needs-you', label: 'Needs you · 1 to fix' })
    expect(isNotBuyable(l)).toBe(false)
    // Sent again and waiting: the old problem is not asked for a second time.
    expect(listingChip({ ...l, marketplace_state: 'processing', marketplace: 'amazon' }).label).toBe('Waiting for Amazon')
  })
})
