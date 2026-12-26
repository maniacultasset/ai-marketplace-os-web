import { describe, expect, it } from 'vitest'
import { missingNeeds, missingSummary, needText, neededText, NO_CATEGORY, productFilled, requirementsCategory, type Requirements } from './needs'
import type { Product } from './api'

const req: Requirements = {
  category: 'tshirts',
  amazon: ['brand_name', 'color', 'country_of_origin', 'gender', 'identifier', 'manufacturer', 'mrp', 'selling_price'],
  flipkart: ['color', 'country_of_origin', 'hsn_code', 'manufacturer', 'mrp', 'package_dimensions', 'package_weight', 'product_dimensions', 'selling_price'],
}

describe('Needed chips', () => {
  it('names the marketplaces in plain words', () => {
    expect(neededText([])).toBeNull()
    expect(neededText(['flipkart'])).toBe('Needed for Flipkart')
    expect(neededText(['amazon', 'flipkart'])).toBe('Needed for Amazon and Flipkart')
  })

  it('shows only empty fields, and only for the marketplaces ticked in Sell on', () => {
    const filled = { hsn_code: false, package_size: false, country_of_origin: false, identifier: false, mrp: true }
    const both = missingNeeds(req, ['amazon', 'flipkart'], filled)
    expect(both.map((n) => [n.field.id, n.text])).toEqual([
      ['identifier', 'Needed for Amazon'],
      ['hsn_code', 'Needed for Flipkart'],
      ['package_size', 'Needed for Flipkart'],
      ['country_of_origin', 'Needed for Amazon and Flipkart'],
    ])
    expect(missingSummary(both)).toBe('4 missing for Amazon and Flipkart')
    const amazonOnly = missingNeeds(req, ['amazon'], filled)
    expect(amazonOnly.map((n) => n.field.id)).toEqual(['identifier', 'country_of_origin'])
    expect(needText(amazonOnly, 'country_of_origin')).toBe('Needed for Amazon')
    expect(needText(amazonOnly, 'hsn_code')).toBeUndefined()
    expect(missingNeeds(req, [], filled)).toEqual([])
    expect(missingNeeds(undefined, ['amazon'], filled)).toEqual([])
    expect(missingSummary([])).toBeNull()
  })

  it('reads a saved product: a style holds no barcode and a variant takes colour from its style', () => {
    const p = {
      id: 'p',
      sku: 's',
      title: 't',
      category: 'tshirts',
      status: 'active',
      created_at: 'x',
      updated_at: 'x',
      brand_name_inherited: false, size_chart_read_enabled: false, category_suggest_enabled: false, photo_reading: false, photo_links_pending: false,
      identifier_exemption: false,
      attributes: { fabric_type: 'Cotton' },
      mrp: '999.00',
      package: { weight_g: 200 },
    } as Product
    const f = productFilled(p, { isVariant: false, isStyle: true })
    expect(f).toMatchObject({ identifier: true, fabric_type: true, color: false, mrp: true, selling_price: false, package_size: false, package_weight: true, hsn_code: false })
    expect(productFilled(p, { isVariant: true, isStyle: false }).color).toBe(true)
  })

  it('feedback 8: the size chart is Needed where the category needs one, never on a variant', () => {
    const apparel: Requirements = { category: 'tshirts', amazon: ['size_measurements'], flipkart: ['size_measurements'] }
    expect(missingNeeds(apparel, ['flipkart'], { size_chart: false }).map((n) => [n.field.id, n.text])).toEqual([['size_chart', 'Needed for Flipkart']])
    expect(missingNeeds(apparel, ['amazon'], { size_chart: true })).toEqual([])
    expect(missingNeeds(req, ['amazon'], { size_chart: false })).toEqual([])
    const p = { id: 'p', attributes: {}, size_chart: null } as unknown as Product
    expect(productFilled(p, { isVariant: false, isStyle: false }).size_chart).toBe(false)
    expect(productFilled(p, { isVariant: true, isStyle: false }).size_chart).toBe(true)
    const withChart = { ...p, size_chart: { unit: 'cm', basis: 'garment', rows: [{ size: 'M' }] } } as unknown as Product
    expect(productFilled(withChart, { isVariant: false, isStyle: false }).size_chart).toBe(true)
  })
})

describe('client item 4: needs before a category', () => {
  it('asks for the uncategorized needs only while Kuinn suggests and nothing is chosen', () => {
    expect(NO_CATEGORY).toBe('uncategorized')
    expect(requirementsCategory('', true)).toBe('uncategorized')
    expect(requirementsCategory('  ', true)).toBe('uncategorized')
    expect(requirementsCategory(null, true)).toBe('uncategorized')
    expect(requirementsCategory('', false)).toBe('')
    expect(requirementsCategory(undefined, false)).toBe('')
    // an accepted suggestion sets the category: its own needs are asked for
    expect(requirementsCategory('tshirts', true)).toBe('tshirts')
    expect(requirementsCategory(' tshirts ', false)).toBe('tshirts')
  })
})
