/** Profit model (tier A): the request body is integer paise and bps, nothing is filled in, and an answer with no fees shows no money. */
import { describe, expect, it } from 'vitest'
import openapi from '@/api/openapi.json'
import { ApiError } from '@/api/errors'
import { buildProfitBody, calculateRefusal, EMPTY_FORM, feeTableRows, profitView, readField, serverFieldErrors, type FeeTableList, type ProfitForm, type ProfitOut } from './model'

type Spec = { paths: Record<string, Record<string, { responses: Record<string, { content?: Record<string, { example?: unknown }> }> }>> }
const paths = (openapi as unknown as Spec).paths
const calcExample = paths['/api/v1/profit/calculate']!.post!.responses['200']!.content!['application/json']!.example as ProfitOut
const tablesExample = paths['/api/v1/profit/fee-tables']!.get!.responses['200']!.content!['application/json']!.example as FeeTableList

const filled: ProfitForm = { price: '499.50', mrp: '', cost: '200', gst: '5', shipping: '0', packaging: '12.25', returns: '10', ads: '0', margin: '' }
const err422 = (field: string) =>
  new ApiError({ type: 'VALIDATION_FAILED', status: 422, message: 'm', details: [{ loc: ['body', field], msg: 'bad' }] })

describe('buildProfitBody', () => {
  it('sends the listing and integer paise and bps only', () => {
    const out = buildProfitBody('l1', filled)
    expect(out).toEqual({
      ok: true,
      body: {
        listing_id: 'l1',
        price_paise: 49950,
        mrp_paise: null,
        cost_paise: 20000,
        gst_bps: 500,
        shipping_paise: 0,
        packaging_paise: 1225,
        return_bps: 1000,
        ad_bps: 0,
        target_margin_bps: null,
      },
    })
    if (out.ok) for (const v of Object.values(out.body)) if (typeof v === 'number') expect(Number.isInteger(v)).toBe(true)
    // Never the pair form: listing_id XOR marketplace + category.
    if (out.ok) expect('marketplace' in out.body || 'category' in out.body).toBe(false)
  })

  it('a blank form sends nothing and names each required field; no field is filled in as 0', () => {
    const out = buildProfitBody('l1', EMPTY_FORM)
    expect(out.ok).toBe(false)
    if (!out.ok) expect(Object.keys(out.errors).sort()).toEqual(['ads', 'cost', 'gst', 'packaging', 'price', 'returns', 'shipping'])
  })

  it.each(['gst', 'cost', 'shipping', 'packaging', 'returns', 'ads'] as const)('a blank %s blocks the request', (field) => {
    const out = buildProfitBody('l1', { ...filled, [field]: '' })
    expect(out.ok).toBe(false)
    if (!out.ok) expect(Object.keys(out.errors)).toEqual([field])
  })

  it('an error keeps MRP and GST in capitals, and other names in small letters', () => {
    expect(readField('gst', '')).toEqual({ ok: false, error: 'Enter GST rate in percent.' })
    expect(readField('mrp', '0')).toEqual({ ok: false, error: 'Enter MRP above ₹0.' })
    expect(readField('cost', '')).toEqual({ ok: false, error: 'Enter your cost.' })
  })

  it("'1.005' is refused, never rounded", () => {
    const out = buildProfitBody('l1', { ...filled, price: '1.005' })
    expect(out).toEqual({ ok: false, errors: { price: 'Use at most 2 decimals, like 499 or 499.50.' } })
  })

  it('a percent example is not a GST rate, so it never reads as a default', () => {
    expect(readField('gst', '5.125')).toEqual({ ok: false, error: 'Use at most 2 decimals, like 7 or 7.5.' })
  })

  it('a price of 0, a margin of 100% and a rate over 100% are refused', () => {
    expect(readField('price', '0')).toEqual({ ok: false, error: 'Enter selling price above ₹0.' })
    expect(readField('margin', '100')).toEqual({ ok: false, error: 'Enter less than 100%.' })
    expect(readField('gst', '101')).toEqual({ ok: false, error: 'Enter at most 100%.' })
    expect(readField('margin', '99.99')).toEqual({ ok: true, value: 9999 })
  })

  it('optional MRP and margin are sent when typed', () => {
    const out = buildProfitBody('l1', { ...filled, mrp: '₹599', margin: '20' })
    expect(out.ok && out.body.mrp_paise).toBe(59900)
    expect(out.ok && out.body.target_margin_bps).toBe(2000)
  })
})

describe('profitView', () => {
  it('the contract example (fees not set) shows no money and no extra note', () => {
    expect(profitView(calcExample)).toEqual({ kind: 'fees_not_set', notes: [] })
  })

  it('price above MRP comes as a note beside fees not set', () => {
    expect(profitView({ ...calcExample, warnings: ['fees_not_set', 'price_above_mrp'] })).toEqual({
      kind: 'fees_not_set',
      notes: ['Your selling price is above the MRP.'],
    })
  })

  it('a fee source this build has no screen for still shows no figure', () => {
    expect(profitView({ fee_source: 'fee_table', fee_table_version: 1, payout_paise: 30000, warnings: [] }).kind).toBe('not_shown')
  })
})

describe('refusals and field errors', () => {
  it('a 422 at category is the unknown pair, in calm words', () => {
    expect(calculateRefusal(err422('category'))?.testId).toBe('profit-unknown-pair')
    expect(calculateRefusal(err422('price_paise'))).toBeNull()
  })

  it('a 429 waits as the server says', () => {
    const e = new ApiError({ type: 'RATE_LIMITED', status: 429, message: 'm', retryAfter: 600 })
    expect(calculateRefusal(e)).toEqual({ title: 'Too many checks', line: 'Try again in 10 minutes.', testId: 'profit-rate-limited' })
  })

  it('a server 422 lands on the form field it names', () => {
    expect(serverFieldErrors(err422('gst_bps'))).toEqual({ gst: 'Kuinn could not use this value. Check it and try again.' })
    expect(serverFieldErrors(err422('listing_id'))).toEqual({})
  })
})

describe('feeTableRows', () => {
  it('the contract example reads Not set, with the marketplace and category named', () => {
    expect(feeTableRows(tablesExample)).toEqual([
      { id: '0b1c2d3e-0000-4000-8000-000000000a01', marketplace: 'Amazon', category: expect.any(String), state: 'Not set', set: false },
    ])
    expect(feeTableRows(tablesExample)[0]!.category).not.toBe('')
  })

  it('a table the brand entered says so, without its numbers', () => {
    const row = feeTableRows({ data: [{ ...tablesExample.data![0]!, source: 'seller', version: 2 }] })[0]!
    expect(row).toMatchObject({ state: 'Set by you, version 2', set: true })
  })

  it('nothing read gives no rows', () => {
    expect(feeTableRows(undefined)).toEqual([])
  })
})
