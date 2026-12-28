import { describe, expect, it } from 'vitest'
import { emptySizeRow } from '@/features/products/intake-model'
import { answerRows, neededRows } from './check-rows'
import { emptyGuided, foldedForHome, formAttrFields, type GuidedValues } from './guided-model'
import type { StepFacts } from './guided-steps'

const facts = (v: GuidedValues, home = false): StepFacts => ({ photosFirst: true, home, fields: formAttrFields(v.category, v.attrs), attrs: v.attrs, folded: foldedForHome(home, null), audience: !home, taxCode: false, tiles: [] })
const rows = (v: GuidedValues, over = {}) => answerRows(v, { facts: facts(v), photos: 1, brandMaker: 'Asha Textiles', typeLabel: 'Jeans', ...over })
const full: GuidedValues = {
  ...emptyGuided(),
  title: 'Baggy cargo jeans',
  sku: 'BAG-JEA-0001',
  category: 'jeans',
  gender: 'men',
  styleNumber: 'KS-1',
  attrs: { color: 'Blue', style: 'Cargo', rise: 'Mid', fabric_type: 'Denim', wash_care: 'Machine wash cold', iron_care: 'Warm iron' },
  composition: [{ fibre: 'Cotton', percent: '100' }],
  extra: [{ key: 'occasion', value: 'Casual' }],
  mrp: '2499',
  sellingPrice: '1799',
  pkg: { length: '32', breadth: '26', height: '5', weight: '650' },
  item: { length: '30', breadth: '', height: '', weight: '' },
  country: 'IN',
  hsn: '6203',
  sizeChart: { unit: 'in', basis: 'garment', rows: [{ ...emptySizeRow('M'), chest: '40' }, { ...emptySizeRow('L'), chest: '42' }] },
  barcode: { type: 'ean', value: '4006381333931', none: false, exempt: false },
}

describe('the answers on the last screen', () => {
  it('lists every answer once, in few lines, each with its screen', () => {
    expect(rows(full).map((r) => [r.label, r.value, r.step])).toEqual([
      ['Photos', '1 photo', 'photos'],
      ['Name', 'Baggy cargo jeans', 'what'],
      ['Type', 'Jeans, Men', 'what'],
      ['Look', 'Blue, Cargo, Mid', 'what'],
      ['SKU', 'BAG-JEA-0001', 'what'],
      ['Price', '₹1,799 (MRP\u00a0₹2,499)', 'price'],
      ['Label', 'Denim, 100% Cotton, Machine wash cold, Warm iron', 'label'],
      ['Sizes', 'One size', 'sizes'],
      ['Size chart', '2 sizes: M and L', 'sizes'],
      ['Barcode', '4006381333931', 'sizes'],
      ['Packing', '32 x 26 x 5 cm, 650 g', 'pack'],
      ['Made in', 'India', 'pack'],
      ['Maker', 'Asha Textiles', 'pack'],
      ['Tax code', '6203', 'pack'],
      ['Product size', '30 x ? x ? cm', 'pack'],
      ['More details', 'Style number KS-1, Occasion Casual', 'what'],
    ])
  })

  it('leaves out what was not answered, and never says a maker while the brand is not read', () => {
    const v = { ...emptyGuided(), title: 'Tee', sku: 'A', category: '', notListed: true }
    expect(rows(v, { photos: 0, brandMaker: null, typeLabel: null }).map((r) => [r.label, r.value])).toEqual([
      ['Name', 'Tee'],
      ['Type', 'Not chosen yet'],
      ['SKU', 'A'],
      ['Sizes', 'One size'],
    ])
    // A half filled maker is still named, so nothing typed goes unseen.
    expect(rows({ ...v, ownManufacturer: true, manufacturer: { ...v.manufacturer, city: 'Jaipur' } }).find((r) => r.label === 'Maker')?.value).toBe('Jaipur')
  })

  it('a home product has no sizes line, and its fabric sits with its details', () => {
    const v = { ...full, category: 'home_decor_lamps', attrs: { lamp_type: 'Table', fabric_type: 'Cotton' } }
    const out = answerRows(v, { facts: facts(v, true), photos: 0, brandMaker: null, typeLabel: 'Lamps' })
    expect(out.map((r) => r.label)).not.toContain('Sizes')
    expect(out.find((r) => r.label === 'Label')?.step).toBe('what')
  })
})

describe('what is still needed', () => {
  const missing = [
    { key: 'front_photo' as const, label: 'Front photo', section: 'media' as const, by: ['amazon' as const] },
    { key: 'mrp' as const, label: 'MRP', section: 'price' as const, by: ['amazon' as const] },
    { key: 'size_chart' as const, label: 'Size chart', section: 'size' as const, by: ['amazon' as const] },
    { key: 'gender' as const, label: 'Audience', section: 'category' as const, by: ['amazon' as const] },
    { key: 'manufacturer' as const, label: 'Manufacturer', section: 'care' as const, by: ['amazon' as const] },
  ]
  it('splits it: before you approve, and before it is sent, nothing twice, in the order of the screens', () => {
    const gaps = [
      { view: 'front', label: 'Front', requirement: 'required' as const, why: 'missing' as const },
      { view: 'back', label: 'Back', requirement: 'recommended' as const, why: 'missing' as const },
      { view: 'size_chart', label: 'Size chart', requirement: 'required' as const, why: 'unsaved' as const },
    ]
    const out = neededRows(missing, gaps, facts(emptyGuided()))
    expect(out.approve.map((r) => [r.label, r.step])).toEqual([
      ['Front photo', 'photos'],
      ['Size chart (save the sizes)', 'sizes'],
    ])
    expect(out.send.map((r) => [r.label, r.step])).toEqual([
      ['Who is it for', 'what'],
      ['MRP', 'price'],
      ['Maker', 'pack'],
    ])
    expect(out.send.at(-1)?.group).toBe('maker')
  })
  it('names the sizes, how many of them have a barcode, and the ones the needed size chart lacks (F12)', () => {
    const v: GuidedValues = { ...full, sizes: { picked: ['M', 'L', 'XL', 'XXL'], barcodes: { M: '4006381333931' }, again: [] } }
    const out = rows(v)
    expect(out.find((r) => r.label === 'Sizes')).toMatchObject({ value: 'M, L, XL, XXL', step: 'sizes' })
    expect(out.find((r) => r.label === 'Barcode')?.value).toBe('1 of 4 sizes')
    expect(neededRows([], [], facts(v), ['XL', 'XXL']).approve).toEqual([{ label: 'Size chart for XL and XXL', value: '', step: 'sizes', group: 'size-chart' }])
  })

  it('a front photo and a size chart are named even when the photo list is not read', () => {
    expect(neededRows(missing, [], facts(emptyGuided())).approve.map((r) => r.label)).toEqual(['Front photo', 'Size chart'])
  })
})
