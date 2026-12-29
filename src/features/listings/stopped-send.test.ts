import { describe, expect, it } from 'vitest'
import { stoppedSend } from './stopped-send'

const job = (error_code: string, message: string, over: object = {}) =>
  ({ job_id: 'j1', kind: 'listing_publish', status: 'failed', finished_at: '2026-12-09T09:00:00Z', error: { error_code, errors: [{ error_code, message }] }, ...over }) as never

describe('stoppedSend', () => {
  it.each([
    ['SKU_CONFLICT', 'The SKU K1 is already on Amazon, and Kuinn cannot tell whether it is this product, so nothing was sent. Change it in your Amazon seller account, or ask Kuinn support.'],
    ['SUBMISSION_NOT_APPLIED', 'The SKU K1 is no longer on Amazon, so nothing was sent. Check it in your Amazon seller account.'],
    ['SUBMISSION_NOT_APPLIED', 'Amazon never took the SKU K1, and an update cannot add it, so nothing was sent. Ask Kuinn support.'],
  ])('%s: the whole sentence, with no word on removing', (code, message) => {
    expect(stoppedSend(job(code, message), 'amazon')).toMatchObject({ title: 'Nothing was sent to Amazon', message, note: null })
  })

  it('leaves a stop that asks for an edit first to its own words', () => {
    expect(stoppedSend(job('INVALID_STATUS_TRANSITION', 'Kuinn can no longer send only the fields that were chosen, so nothing was sent. Edit the listing, then approve and publish it.'), 'amazon')).toBeNull()
  })

  it('says nothing of another job, or of one that is not over', () => {
    const said = 'The SKU K1 is no longer on Amazon, so nothing was sent.'
    expect(stoppedSend(job('SUBMISSION_NOT_APPLIED', said, { kind: 'listing_status_sync' }), 'amazon')).toBeNull()
    expect(stoppedSend(job('SUBMISSION_NOT_APPLIED', said, { status: 'running' }), 'amazon')).toBeNull()
  })
})
