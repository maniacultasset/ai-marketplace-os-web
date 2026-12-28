import { describe, expect, it } from 'vitest'
import { emptySizeRow } from '@/features/products/intake-model'
import { emptyGuided, foldedForHome, formAttrFields, mapCreateErrors, validateGuided, type GuidedValues } from './guided-model'
import { allAnswered, canSkip, layoutOf, movesOnByItself, openStep, stepOf, stepsFor, type StepFacts, type StepId } from './guided-steps'

const facts = (over: Partial<StepFacts> & { category?: string; attrs?: Record<string, string> } = {}): StepFacts => {
  const { category = 'jeans', attrs = {}, ...rest } = over
  const home = category === 'home_decor_lamps'
  return {
    photosFirst: true,
    home,
    fields: formAttrFields(category, attrs),
    folded: foldedForHome(home, null),
    attrs,
    audience: !home,
    taxCode: false,
    tiles: ['front', 'back', 'close_up', 'size_chart'],
    ...rest,
  }
}
const asha = { legal_name: 'Asha Textiles', address_line1: '12 MG Road', address_line2: '', city: 'Jaipur', state_code: 'RJ', postal_code: '302001', gstin: '' }
const full = (over: Partial<GuidedValues> = {}): GuidedValues => ({
  ...emptyGuided(),
  title: 'Baggy cargo jeans',
  sku: 'BAG-JEA-0001',
  category: 'jeans',
  gender: 'men',
  attrs: { color: 'Blue', style: 'Cargo', fit: 'Relaxed', fabric_type: 'Denim', wash_care: 'Machine wash cold', iron_care: 'Warm iron' },
  composition: [{ fibre: 'Cotton', percent: '100' }],
  mrp: '2499',
  sellingPrice: '1799',
  pkg: { length: '32', breadth: '26', height: '5', weight: '650' },
  country: 'IN',
  ...over,
})
const NONE = { filled: new Set<string>(), openGroups: new Set<string>(), brandManufacturer: true, errors: {} }

describe('the screens of each way', () => {
  it('photos first: photos, what, price, label, sizes, pack, check', () => {
    expect(stepsFor({ photosFirst: true, home: false })).toEqual(['photos', 'what', 'price', 'label', 'sizes', 'pack', 'check'])
  })
  it('by hand: the photos come last and the look has a screen of its own', () => {
    expect(stepsFor({ photosFirst: false, home: false })).toEqual(['what', 'look', 'price', 'label', 'sizes', 'pack', 'photos', 'check'])
  })
  it('a home product has no label screen (A13)', () => {
    for (const photosFirst of [true, false]) expect(stepsFor({ photosFirst, home: true })).not.toContain('label')
  })
  it('every screen but the name and the last check can be skipped', () => {
    expect(stepsFor({ photosFirst: false, home: false }).filter((s) => !canSkip(s))).toEqual(['what', 'check'])
  })
})

describe('where each answer lives', () => {
  const KEYS = ['title', 'sku', 'category', 'gender', 'style_number', 'brand_name', 'extra.0.key', 'mrp', 'selling_price', 'barcode', 'size_chart.rows.0.chest', 'size_chart', 'images', 'hsn_code', 'country_of_origin', 'package', 'package.length', 'package.weight', 'item', 'item.weight', 'manufacturer.city', 'composition.rows.0.fibre', 'attr.fiber_composition']

  it('every answer the form can hold has a screen, for both ways, for clothes and for a lamp', () => {
    const attrs = Object.fromEntries(['fabric_type', 'color', 'style', 'fit', 'neckline', 'sleeve_length', 'rise', 'leg_style', 'closure', 'waist_style', 'pattern', 'wash_care', 'iron_care', 'lamp_type', 'lamp_material', 'shade_material', 'light_source_type'].map((k) => [k, 'x']))
    for (const photosFirst of [true, false])
      for (const category of ['jeans', 'tshirts', 'home_decor_lamps', '']) {
        const f = facts({ photosFirst, category, attrs })
        const steps = stepsFor(f)
        const shown = steps.flatMap((s) => [...layoutOf(s, f).plain, ...layoutOf(s, f).groups.flatMap((g) => g.keys)])
        for (const k of [...KEYS, ...Object.keys(attrs).map((a) => `attr.${a}`)]) {
          expect(steps, `${k} for ${category || 'no type'}`).toContain(stepOf(k, f))
          expect(stepOf(k, f)).not.toBe('check')
        }
        for (const a of Object.keys(attrs)) expect(shown.filter((x) => x === `attr.${a}`), `${a} for ${category || 'no type'}`).toHaveLength(1)
        for (const q of ['title', 'sku', 'category', 'style_number', 'brand_name', 'extra', 'composition', 'mrp', 'selling_price', 'barcode', 'size_chart', 'package', 'package.weight', 'country_of_origin', 'hsn_code', 'manufacturer', 'item'])
          expect(shown.filter((x) => x === q), `${q} for ${category || 'no type'}`).toHaveLength(1)
      }
  })

  it('a refused value opens its own screen (B11)', () => {
    const f = facts()
    const v = full()
    const at = (path: (string | number)[]) => Object.keys(mapCreateErrors({ status: 422, type: 'VALIDATION_FAILED', details: [{ loc: ['body', ...path], msg: 'm' }] }, v).fields).map((k) => stepOf(k, f))
    expect(at(['attributes', 'rise'])).toEqual(['what'])
    expect(at(['selling_price'])).toEqual(['price'])
    expect(at(['package', 'weight_g'])).toEqual(['pack'])
    expect(at(['item', 'weight_g'])).toEqual(['pack'])
    expect(at(['style_number'])).toEqual(['what'])
    expect(at(['product_identifier', 'value'])).toEqual(['sizes'])
    expect(stepOf('attr.rise', facts({ photosFirst: false }))).toBe('look')
  })

  it('a lamp keeps its fabric and care boxes under More details', () => {
    const f = facts({ category: 'home_decor_lamps' })
    const more = layoutOf('what', f).groups.find((g) => g.id === 'more-details')!.keys
    expect(more).toEqual(expect.arrayContaining(['attr.fabric_type', 'composition', 'attr.wash_care', 'attr.iron_care']))
    expect(layoutOf('what', f).plain).toEqual(['title', 'category', 'attr.color', 'attr.lamp_type', 'attr.lamp_material', 'attr.shade_material', 'attr.light_source_type'])
    // A fit typed before the type was changed is still shown, and one nobody typed is not.
    expect(stepOf('attr.fit', facts({ category: 'home_decor_lamps', attrs: { fit: 'Slim' } }))).toBe('what')
    expect(layoutOf('what', f).groups.map((g) => g.id)).not.toContain('more-look')
  })

  it('the tax code is in plain view only when it is asked for', () => {
    expect(layoutOf('pack', facts()).plain).not.toContain('hsn_code')
    expect(layoutOf('pack', facts({ taxCode: true })).plain).toContain('hsn_code')
  })
})

describe('the screen a link opens (B13)', () => {
  const steps = stepsFor({ photosFirst: false, home: false })
  const at = (asked: string | undefined, v: GuidedValues, over = {}) => openStep(asked, { steps, values: v, facts: facts({ photosFirst: false }), saved: false, ...NONE, ...over })
  it('no step in the link: the first screen, or the last one for a saved product', () => {
    expect(at(undefined, emptyGuided())).toBe('what')
    expect(at(undefined, full(), { saved: true })).toBe('check')
  })
  it('a screen past the name needs a name, a type and a SKU', () => {
    expect(at('pack', emptyGuided())).toBe('what')
    expect(at('check', full({ sku: '' }))).toBe('what')
    expect(at('pack', full())).toBe('pack')
    expect(at('pack', full({ category: '', notListed: true }))).toBe('pack')
  })
  it('a screen that does not exist opens the first one that needs an answer', () => {
    expect(at('nonsense', full({ mrp: '' }))).toBe('price')
    const lamp = stepsFor({ photosFirst: false, home: true })
    expect(openStep('label', { steps: lamp, values: full({ category: 'home_decor_lamps', attrs: {} }), facts: facts({ photosFirst: false, category: 'home_decor_lamps' }), saved: false, ...NONE })).toBe('look')
  })
})

describe('moving on by itself', () => {
  const f = facts({ attrs: full().attrs })
  const ok = (step: StepId, v = full(), over: Partial<typeof NONE> = {}, ff = f) => allAnswered(step, { values: v, facts: ff, ...NONE, ...over })

  it('needs every question on the screen, the optional ones too', () => {
    expect(ok('price')).toBe(true)
    expect(ok('price', full({ sellingPrice: '' }))).toBe(false)
    expect(ok('what')).toBe(true)
    expect(ok('what', full({ gender: '' }))).toBe(false)
    expect(ok('what', full({ attrs: { ...full().attrs, style: '' } }))).toBe(false)
    expect(ok('label')).toBe(true)
    expect(ok('label', full({ composition: [] }))).toBe(false)
    expect(ok('pack')).toBe(true)
    expect(ok('pack', full({ country: '' }))).toBe(false)
    expect(ok('pack', full(), {}, facts({ taxCode: true }))).toBe(false)
  })

  it('the SKU Kuinn makes is not a question, until its line is opened', () => {
    expect(ok('what', full({ sku: '' }))).toBe(true)
    expect(ok('what', full({ sku: '' }), { openGroups: new Set(['sku']) })).toBe(false)
  })

  it('an opened group counts as shown', () => {
    expect(ok('what', full(), { openGroups: new Set(['more-details']) })).toBe(false)
    expect(ok('pack', full({ ownManufacturer: true }), { openGroups: new Set(['maker']) })).toBe(false)
    expect(ok('pack', full({ ownManufacturer: true, manufacturer: asha }), { openGroups: new Set(['maker']) })).toBe(true)
  })

  it('a wrong value on the screen stops it; one on another screen does not', () => {
    const bad = full({ sellingPrice: '9999' })
    expect(ok('price', bad, { errors: validateGuided(bad) })).toBe(false)
    expect(ok('label', bad, { errors: validateGuided(bad) })).toBe(true)
    const half = full({ composition: [{ fibre: 'Cotton', percent: '60' }] })
    expect(ok('label', half, { errors: validateGuided(half) })).toBe(false)
  })

  it('the photos count when every tile is filled', () => {
    expect(ok('photos', full(), { filled: new Set(['front']) })).toBe(false)
    expect(ok('photos', full(), { filled: new Set(['front', 'back', 'close_up', 'size_chart']) })).toBe(true)
  })

  it('sizes and the last check never move on by themselves', () => {
    expect(stepsFor({ photosFirst: true, home: false }).filter((s) => !movesOnByItself(s))).toEqual(['sizes', 'check'])
    const v = full({ barcode: { type: 'ean', value: '4006381333931', none: false, exempt: false }, sizeChart: { unit: 'in', basis: 'garment', rows: [{ ...emptySizeRow('M'), chest: '40' }] } })
    expect(ok('sizes', v)).toBe(true)
    expect(movesOnByItself('sizes')).toBe(false)
  })
})
