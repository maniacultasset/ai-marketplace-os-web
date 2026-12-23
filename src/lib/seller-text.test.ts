import { describe, expect, it } from 'vitest'
import { withAcronyms } from './seller-text'

describe('withAcronyms', () => {
  it('puts MRP, SKU, HSN and GST in capitals as words, and leaves a seller’s own SKU or a path alone', () => {
    expect(withAcronyms('Add the mrp on the product.')).toBe('Add the MRP on the product.')
    expect(withAcronyms('Give the mrp. The Hsn code, sku and gst rate too')).toBe('Give the MRP. The HSN code, SKU and GST rate too')
    expect(withAcronyms('“sku-01” and my-sku-2 are taken')).toBe('“sku-01” and my-sku-2 are taken')
    expect(withAcronyms('facts.mrp')).toBe('facts.mrp')
  })
})
