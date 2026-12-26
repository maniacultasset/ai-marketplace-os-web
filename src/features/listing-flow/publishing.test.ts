import { describe, expect, it } from 'vitest'
import { listingActions, type ListingStatus } from '@/features/listings/model'
import { jobWord, runWord } from './agent-run'
import { publishGate } from './publishing'

describe('publishGate (tenant capabilities)', () => {
  it('while Amazon publishing is off: the paused line, and no Publish or resend', () => {
    expect(publishGate('amazon', { paused: true, known: true }, true)).toEqual({ paused: true, publishBuilt: false })
  })

  it('Publish waits for the tenant read, so it is never offered and then taken back', () => {
    expect(publishGate('amazon', { paused: false, known: false }, true)).toEqual({ paused: false, publishBuilt: false })
  })

  it('Amazon publishing on: Publish as before', () => {
    expect(publishGate('amazon', { paused: false, known: true }, true)).toEqual({ paused: false, publishBuilt: true })
    expect(publishGate('amazon', { paused: false, known: true }, false)).toEqual({ paused: false, publishBuilt: false })
  })

  it('the Amazon switch never touches another marketplace', () => {
    expect(publishGate('flipkart', { paused: true, known: false }, true)).toEqual({ paused: false, publishBuilt: true })
  })
})

describe('the send button', () => {
  it('says Send, with the marketplace, and what a retry does', () => {
    const label = (status: ListingStatus, status_reason: string | null = null) =>
      listingActions({ listing: { status, status_reason, marketplace: 'amazon', current_version_id: 'v1', approved_version_id: 'v1' }, validation: null, can: () => true, publishBuilt: true }).publish.label
    expect(label('approved')).toBe('Send to Amazon')
    expect(label('failed', 'publish_failed')).toBe('Send again')
    expect(label('blocked', 'marketplace_action_required')).toBe('Resume sending')
  })
})

describe('runWord', () => {
  it('says what the run is doing: writing, or sending once the listing is on its way', () => {
    expect(runWord({ status: 'generating' }, { kind: 'listing_generate' })).toBe('Writing')
    expect(runWord({ status: 'publishing' }, { kind: 'listing_publish' })).toBe('Sending')
    // The page of a finished writing run, while its listing is being sent.
    expect(runWord({ status: 'publishing' }, { kind: 'listing_generate' })).toBe('Sending')
  })
})

describe('jobWord', () => {
  it('says what an ended run did, and what one at work is doing', () => {
    const w = (kind: string, status: string) => jobWord({ kind, status } as never)
    expect(w('listing_publish', 'running')).toBe('Sending')
    expect(w('listing_publish', 'succeeded')).toBe('Sent')
    expect(w('listing_publish', 'failed')).toBe('Sending failed')
    expect(w('listing_generate', 'running')).toBe('Writing')
    expect(w('listing_generate', 'succeeded')).toBe('Written')
    expect(w('listing_generate', 'dead_letter')).toBe('Writing failed')
    expect(w('listing_generate', 'cancelled')).toBe('Writing cancelled')
    expect(w('listing_publish', 'partial')).toBe('Sending finished with problems')
    expect(w('listing_status_sync', 'succeeded')).toBe('Marketplace status check')
  })
})
