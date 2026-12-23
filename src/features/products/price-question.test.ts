import { describe, expect, it } from 'vitest'
import { priceEditLink, priceGiven, priceQuestion } from './price-question'

const task = (over: Partial<Parameters<typeof priceQuestion>[0]> = {}) => ({
  kind: 'missing_fact' as const,
  product_id: 'p1',
  target_path: 'facts.mrp',
  question: 'Add the mrp on the product. Give the amount in rupees.',
  ...over,
})

describe('priceQuestion', () => {
  it('names the price and links to its field in the product editor', () => {
    const mrp = priceQuestion(task())!
    expect(mrp.label).toBe('Add the MRP')
    expect(priceEditLink(mrp)).toEqual({ to: '/products/$productId', params: { productId: 'p1' }, search: { edit: 'mrp' } })
    const selling = priceQuestion(task({ target_path: 'facts.selling_price', question: 'Add the selling price on the product.' }))!
    expect(selling.label).toBe('Add the selling price')
    expect(priceEditLink(selling).search).toEqual({ edit: 'selling_price' })
  })

  it('says Check, not Add, for a price that is there but refused', () => {
    expect(priceQuestion(task({ question: 'Check the mrp and the selling price on the product.' }))!.label).toBe('Check the MRP')
  })

  it.each([
    { target_path: 'facts.attributes.color' },
    { target_path: 'facts.identifier' },
    { target_path: 'variants[KS-1].facts.mrp' },
    { target_path: null },
    { product_id: null },
    { kind: 'image_replacement' as const },
  ])('leaves every other question alone: %o', (over) => {
    expect(priceQuestion(task(over))).toBeNull()
  })
})

describe('priceGiven', () => {
  it('a missing price is given once the product has it', () => {
    expect(priceGiven(task(), { mrp: null })).toBe(false)
    expect(priceGiven(task(), { mrp: '1999.00' })).toBe(true)
    expect(priceGiven(task({ target_path: 'facts.selling_price' }), { mrp: '1999.00', selling_price: null })).toBe(false)
  })

  it('a refused price still needs a look, and an unread product answers nothing', () => {
    expect(priceGiven(task({ question: 'Check the mrp and the selling price on the product.' }), { mrp: '1999.00' })).toBe(false)
    expect(priceGiven(task(), undefined)).toBe(false)
  })
})
