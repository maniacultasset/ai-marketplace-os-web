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

  const PRICE = 'The new price is above the MRP on Amazon (999). Change the MRP in Seller Central, then publish again. Or lower the price in Kuinn, change at least one word of the text, save it, get it approved and publish. Nothing was sent, and your listing on Amazon did not change.'
  const MRP = 'The new MRP is below the price on Amazon (500). Lower the price in Seller Central, then publish again. Or raise the MRP in Kuinn, change at least one word of the text, save it, get it approved and publish. Nothing was sent, and your listing on Amazon did not change.'
  const UNREAD = 'Kuinn could not read the price of this listing on Amazon, so nothing was sent. Change the price in Seller Central.'
  const GONE = 'Amazon does not show the SKU K1 any more, so the update was not sent. Check it in Seller Central.'
  const SAME = 'This version has nothing new for Amazon, so nothing was sent. Your listing on Amazon did not change. If you changed a barcode or removed something, do that in Seller Central too.'
  it.each([
    ['PRICE_ABOVE_MRP', PRICE, false, false],
    ['PRICE_ABOVE_MRP', MRP, false, false],
    ['VALIDATION_FAILED', UNREAD, false, false],
    ['SUBMISSION_NOT_APPLIED', GONE, true, false],
    ['DUPLICATE_SUBMISSION_BLOCKED', SAME, false, true],
  ])('an update that stopped (%s): the whole sentence, if the listing is gone, and if the same version would stop again', (code, message, gone, nothingNew) => {
    expect(stoppedSend(job(code, message), 'amazon')).toMatchObject({ title: 'Nothing was sent to Amazon', message, note: null, gone, nothingNew })
  })

  it('the same codes without such a sentence stay with their own words', () => {
    for (const code of ['PRICE_ABOVE_MRP', 'VALIDATION_FAILED', 'DUPLICATE_SUBMISSION_BLOCKED', 'SUBMISSION_NOT_APPLIED'])
      expect(stoppedSend(job(code, 'The approved version changes nothing on the marketplace.'), 'amazon')).toBeNull()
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
