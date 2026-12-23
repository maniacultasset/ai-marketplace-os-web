import { describe, expect, it } from 'vitest'
import { fixHeadline, fixItemLine, foldFixes, scanSkipReason } from './fix-model'

describe('bulk fix model', () => {
  it('skips a listing with no finished health check, or one that did not succeed', () => {
    expect(scanSkipReason(null)).toBe('No health check yet')
    expect(scanSkipReason({ status: 'failed' })).toBe('Its last health check failed. Check the listing again.')
    expect(scanSkipReason({ status: 'unavailable' })).toBe('Its last health check could not read the listing. Check it again.')
    expect(scanSkipReason({ status: 'succeeded' })).toBeNull()
  })

  it('folds each item into fixing, questions only or refused, in the order sent', () => {
    const r = foldFixes(
      [{ listing: { id: 'L4' }, reason: 'No health check yet' }],
      [
        {
          ok: true,
          scanToListing: new Map([
            ['S1', 'L1'],
            ['S2', 'L2'],
            ['S3', 'L3'],
          ]),
          data: [
            { scan_id: 'S1', fix_id: 'F1', job_id: 'J1', error_code: null },
            { scan_id: 'S2', fix_id: null, job_id: null, error_code: null },
            { scan_id: 'S3', fix_id: null, job_id: null, error_code: 'LISTING_BUSY' },
          ],
        },
        { ok: false, ids: ['L5'], message: 'Today’s AI allowance is used.' },
      ],
    )
    expect(r.fixing).toEqual([{ listingId: 'L1', fixId: 'F1' }])
    expect(r.questions).toEqual(['L2'])
    expect(r.refused).toEqual([{ listingId: 'L3', line: 'A fix or a draft is already running for it.' }])
    expect(r.notSent).toEqual([{ listingId: 'L5', message: 'Today’s AI allowance is used.' }])
    expect(fixHeadline(r)).toBe('1 being fixed · 1 with questions for you · 1 refused · 1 not sent · 1 skipped')
  })

  it('names each refusal code in plain words, with a calm fallback', () => {
    for (const code of ['NOT_FOUND', 'LISTING_NOT_IN_KUINN', 'STALE_VERSION', 'VALIDATION_FAILED', 'LISTING_PAUSED', 'LISTING_ARCHIVED', 'INVALID_STATUS_TRANSITION'] as const)
      expect(fixItemLine(code)).not.toBe(fixItemLine(null))
    expect(fixItemLine('INTERNAL_ERROR')).toBe('Kuinn couldn’t ask for this fix.')
  })

  it('uses the API message for a refused rewrite when it sends one (an edit that is not published)', () => {
    const said = 'The newest version of this listing is not published yet. Publish it, or edit it again and publish that. Then scan and fix.'
    expect(fixItemLine('INVALID_STATUS_TRANSITION', said)).toBe(said)
    expect(fixItemLine('INVALID_STATUS_TRANSITION', null)).toContain('Try again once its draft is ready')
    expect(fixItemLine('STALE_VERSION', said)).toContain('Check it again')
  })
})
