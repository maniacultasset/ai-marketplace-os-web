import { describe, expect, it } from 'vitest'
import { emptyGuided, stillNeeded, toProductCreate, validateGuided, isEmptyGuided, reviveGuided, type GuidedValues } from './guided-model'
import { emptySizeRow } from '@/features/products/intake-model'
import { DEFAULT_SIZE_PROFILE, sizeProfileFor } from '@/features/products/size-profile'
import { addSize, afterTypeChange, buildSizesCsv, chartLacks, giveBarcodeTo, sizeRows, takenSizes, toggleSize } from './sizes-model'

/** The sizes a person ticks on the add form: what is kept, what is refused before the save, and the file that adds them. */

const with_ = (over: Partial<GuidedValues>, picked: string[] = [], barcodes: Record<string, string> = {}): GuidedValues => ({
  ...emptyGuided(),
  title: 'Blue jeans',
  sku: 'KS-1',
  category: 'jeans',
  ...over,
  sizes: { picked, barcodes, again: [] },
})
const jeans = sizeProfileFor('jeans')
const EAN = '4006381333931'

describe('ticking', () => {
  it('keeps the order of the type’s own list, whatever the order of the taps; own sizes come after', () => {
    let s = emptyGuided().sizes
    for (const z of ['34', '30', '46.5', '32']) s = toggleSize(s, z, jeans)
    expect(s.picked).toEqual(['30', '32', '34', '46.5'])
    expect(toggleSize(s, '30', jeans).picked).toEqual(['32', '34', '46.5'])
  })

  it('a barcode typed for a size is still there when the size is ticked again', () => {
    const s = { picked: ['30'], barcodes: { '30': EAN }, again: [] }
    expect(toggleSize(toggleSize(s, '30', jeans), '30', jeans).barcodes).toEqual({ '30': EAN })
  })

  it('never adds the same size twice, in any spelling', () => {
    expect(addSize({ picked: ['Free size'], barcodes: {}, again: [] }, ' free  SIZE ', DEFAULT_SIZE_PROFILE).picked).toEqual(['Free size'])
  })
})

describe('the draft', () => {
  it('with only ticks is not empty (B10)', () => {
    expect(isEmptyGuided({ ...emptyGuided(), sizes: { picked: ['M'], barcodes: {}, again: [] } })).toBe(false)
  })

  it('from today’s form gets the sizes of its own chart ticked, and nothing else', () => {
    const { sizes: _, ...old } = { ...emptyGuided(), category: 'jeans', sizeChart: { ...emptyGuided().sizeChart, rows: [{ ...emptySizeRow('32'), waist: '32' }, emptySizeRow('३२'), emptySizeRow('')] } }
    expect(reviveGuided(old).sizes).toEqual({ picked: ['32'], barcodes: {}, again: [] })
    const { sizes: _none, ...bare } = emptyGuided()
    expect(reviveGuided(bare).sizes.picked).toEqual([])
  })

  it('a broken record of ticks is no ticks, and no crash', () => {
    for (const sizes of [null, 'x', ['30'], { picked: 'x' }, { picked: [1, 'M'], barcodes: { M: 2 } }]) {
      const out = reviveGuided({ ...emptyGuided(), sizes } as never).sizes
      expect(out.picked.every((z) => typeof z === 'string')).toBe(true)
      expect(out.barcodes).toEqual({})
    }
  })
})

describe('what is wrong, before anything is saved', () => {
  const wrong = (v: GuidedValues) => Object.entries(validateGuided(v)).filter(([k]) => k.startsWith('sizes'))

  it('nothing with good sizes, and no measurements are asked for (F01)', () => {
    expect(wrong(with_({}, ['30', '32']))).toEqual([])
  })

  it('a size in Hindi, and two sizes that make one SKU, each in a plain line (F03)', () => {
    expect(wrong(with_({}, ['३२']))[0]![1]).toContain('“३२” can’t be used as a size.')
    expect(wrong(with_({}, ['32.5', '325']))[0]![1]).toBe('32.5 and 325 make the same SKU, KS-1-325. Leave one out or write it another way.')
    expect(wrong(with_({ sku: 'K'.repeat(62) }, ['3XL']))[0]![1]).toContain('The SKU is too long to add 3XL to it.')
  })

  it('a barcode typed for one product asks which size it is for (F05); answered, it is that size’s own', () => {
    const v = with_({ barcode: { ...emptyGuided().barcode, value: EAN } }, ['30', '32'])
    expect(wrong(v)).toEqual([['sizes.barcode', `Choose the size that has the barcode ${EAN}.`]])
    const after = { ...v, ...giveBarcodeTo(v, '32') }
    expect(after.sizes.barcodes).toEqual({ '32': EAN })
    expect(after.barcode.value).toBe('')
    expect(wrong(after)).toEqual([])
    // Not asked when the person said there is none, or with one size.
    expect(wrong({ ...v, barcode: { ...v.barcode, none: true } })).toEqual([])
    expect(wrong({ ...v, sizes: emptyGuided().sizes })).toEqual([])
  })

  it('an extra detail called size has to go (F13)', () => {
    expect(wrong(with_({ extra: [{ key: 'Size', value: '32' }] }, ['30', '32']))).toEqual([['sizes.extra', 'Remove the extra detail “Size”. Each size is its own now.']])
    expect(wrong(with_({ extra: [{ key: 'Size', value: '32' }] }))).toEqual([])
  })

  it('a wrong barcode, or one used for two sizes', () => {
    const e = Object.fromEntries(wrong(with_({}, ['30', '32', '34'], { '30': '123', '32': EAN, '34': `${EAN.slice(0, 4)} ${EAN.slice(4)}` })))
    expect(e['sizes.barcodes.30']).toContain('8, 12, 13 or 14 digits')
    expect(e['sizes.barcodes.32']).toBeUndefined()
    expect(e['sizes.barcodes.34']).toBe('This barcode is already on size 32.')
    expect(wrong(with_({ barcode: { ...emptyGuided().barcode, none: true } }, ['30'], { '30': '123' }))).toEqual([])
  })

  it('names the size whose SKU another product has (F06)', () => {
    const taken = new Map([['KS-1-32', { sku: 'KS-1-32', available: false, is_variant: false, deleted: false, title: 'Old jeans', product_id: 'p9' }]])
    expect(takenSizes('KS-1', ['30', '32'], taken)).toEqual({ '32': 'The SKU KS-1-32 is already used by “Old jeans”.' })
    expect(takenSizes('KS-1', ['30', '32'], taken, new Set(['p9']))).toEqual({})
    const gone = new Map([['KS-1-30', { sku: 'KS-1-30', available: false, is_variant: false, deleted: true, title: null, product_id: null }]])
    expect(takenSizes('KS-1', ['30'], gone)).toEqual({ '30': 'The SKU KS-1-30 belonged to a deleted product.' })
  })
})

describe('another type (C11)', () => {
  it('asks again for the sizes that do not fit, keeps the ones that do, and an own size', () => {
    const s = { picked: ['26', '30', '42', '27 long'], barcodes: { '42': EAN }, again: [] }
    const after = afterTypeChange(s, jeans, sizeProfileFor('shorts'))
    expect(after.picked).toEqual(['26', '30', '27 long'])
    expect(after.again).toEqual(['42'])
    expect(after.barcodes).toEqual({ '42': EAN })
    expect(validateGuided(with_({ category: 'shorts' }, [])).sizes).toBeUndefined()
    expect(validateGuided({ ...with_({ category: 'shorts' }), sizes: after }).sizes).toBe('42 is not a usual size for this type. Tap the sizes you sell again.')
    // A tap is the answer; so is going back to the first type.
    expect(toggleSize(after, '32', sizeProfileFor('shorts')).again).toEqual([])
    expect(afterTypeChange(after, sizeProfileFor('shorts'), jeans)).toEqual({ picked: ['26', '30', '42', '27 long'], barcodes: { '42': EAN }, again: [] })
  })
})

describe('what is sent', () => {
  it('one size sends the product as today, its barcode too', () => {
    const v = with_({ barcode: { ...emptyGuided().barcode, value: EAN } })
    expect(toProductCreate(v).product_identifier).toEqual({ type: 'ean', value: EAN })
    expect(JSON.stringify(toProductCreate(v))).not.toContain('sizes')
  })

  it('with sizes the product has no barcode of its own; Amazon’s "not needed" stays on it', () => {
    expect(toProductCreate(with_({}, ['30'], { '30': EAN })).product_identifier).toBeUndefined()
    expect(toProductCreate(with_({ barcode: { ...emptyGuided().barcode, none: true, exempt: true } }, ['30'])).identifier_exemption).toBe(true)
  })

  it('the file has the product and exactly the ticked sizes, with no colour or price of their own', () => {
    const v = with_({ attrs: { color: 'Blue', style: 'Cargo' }, mrp: '999' }, ['30', '32'], { '32': EAN, '40': '123' })
    expect(sizeRows('KS-1', ['30', '32'])).toEqual([
      { size: '30', sku: 'KS-1-30' },
      { size: '32', sku: 'KS-1-32' },
    ])
    const [head, ...rows] = buildSizesCsv({ sku: 'KS-1', title: 'Blue jeans', category: 'jeans' }, ['30', '32'], v).trimEnd().split('\r\n')
    expect(head).toBe('seller_sku,parent_style_id,product_name,category,color_name,size_name,size_system,mrp,selling_price,product_identifier_type,product_identifier,identifier_exemption')
    expect(rows).toEqual(['KS-1,,Blue jeans,jeans,,,numeric,,,,,', 'KS-1-30,KS-1,Blue jeans,jeans,,30,,,,,,', `KS-1-32,KS-1,Blue jeans,jeans,,32,,,,gtin,${EAN},`])
  })

  it('a barcode is needed for Amazon until every size has one', () => {
    const needs = (v: GuidedValues) => stillNeeded(v, { brandManufacturer: true, hasMain: true, imageCount: 1 }, [], ['amazon']).some((n) => n.key === 'identifier')
    expect(needs(with_({}, ['30', '32'], { '30': EAN }))).toBe(true)
    expect(needs(with_({}, ['30'], { '30': EAN }))).toBe(false)
    expect(needs(with_({ barcode: { ...emptyGuided().barcode, none: true, exempt: true } }, ['30']))).toBe(false)
  })
})

it('names the ticked sizes the chart has no row for (F12)', () => {
  const chart = { ...emptyGuided().sizeChart, rows: [{ ...emptySizeRow('30'), waist: '30' }, { ...emptySizeRow('32'), waist: '32' }] }
  expect(chartLacks(with_({ sizeChart: chart }, ['30', '32', '34', '36']))).toEqual(['34', '36'])
  expect(chartLacks(with_({}, ['30']))).toEqual([])
})
