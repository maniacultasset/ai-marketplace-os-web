import { describe, expect, it } from 'vitest'
import { emptySizeRow } from '@/features/products/intake-model'
import { missingNeeds, type Requirements } from '@/features/products/needs'
import { ATTRIBUTE_KEY_SUGGESTIONS, attributeKeyOf } from '@/features/products/schema'
import { ATTR_FIELDS, detailLabel, emptyGuided, errorOrder, formAttrFields, isEmptyGuided, manufacturerGiven, mapCreateErrors, sectionOfError, missingCritical, needsCard, reviveGuided, sectionStates, stillNeeded, stillNeededTitle, toProductCreate, validateGuided } from './guided-model'

const filled = () => ({ ...emptyGuided(), sku: 'FSH-TEE-001', title: 'Relaxed Cotton Tee', category: 'tshirts' })

describe('guided form', () => {
  it('validates identity and category like ProductCreate', () => {
    expect(validateGuided(emptyGuided())).toMatchObject({ sku: expect.any(String), title: expect.any(String), category: expect.any(String) })
    expect(validateGuided({ ...filled(), sku: 'has space' }).sku).toBeDefined()
    expect(validateGuided({ ...filled(), category: 'T-shirts' }).category).toBeDefined()
    expect(validateGuided(filled())).toEqual({})
  })

  it('sends only filled attributes, trimmed', () => {
    const v = {
      ...filled(),
      attrs: { fabric_type: ' Cotton ', fit: '' },
      composition: [{ fibre: 'cotton', percent: '95' }, { fibre: 'Elastane', percent: '5' }],
      extra: [{ key: 'occasion', value: 'Casual' }, { key: '', value: '' }],
    }
    expect(toProductCreate(v)).toEqual({
      sku: 'FSH-TEE-001',
      title: 'Relaxed Cotton Tee',
      category: 'tshirts',
      attributes: { fabric_type: 'Cotton', fiber_composition: '95% cotton, 5% Elastane', occasion: 'Casual' },
    })
  })

  it('sends the audience and an own brand only when set (SI8)', () => {
    expect(toProductCreate({ ...filled(), gender: 'women' }).gender).toBe('women')
    expect('brand_name' in toProductCreate({ ...filled(), brandName: 'Rang' })).toBe(false)
    expect(toProductCreate({ ...filled(), ownBrand: true, brandName: ' Rang ' }).brand_name).toBe('Rang')
    expect(validateGuided({ ...filled(), ownBrand: true, brandName: '' }).brand_name).toMatch(/Enter the brand name/)
  })

  it('rejects an extra attribute that repeats a form field', () => {
    expect(validateGuided({ ...filled(), extra: [{ key: 'fit', value: 'x' }] })['extra.0.key']).toBeDefined()
    expect(validateGuided({ ...filled(), extra: [{ key: ' Fit ', value: 'x' }] })['extra.0.key']).toMatch(/already on the form/)
    expect(validateGuided({ ...filled(), extra: [{ key: 'Print type', value: 'x' }, { key: 'print_type', value: 'y' }] })['extra.1.key']).toMatch(/already on the form/)
  })

  it('every suggested detail reads as words and turns back into its own key', () => {
    for (const key of ATTRIBUTE_KEY_SUGGESTIONS) {
      expect(detailLabel(key)).not.toMatch(/_|^[a-z]/)
      expect(attributeKeyOf(detailLabel(key))).toBe(key)
    }
    expect(detailLabel('gsm')).toBe('GSM')
  })

  it('spells colour as the form does, and stores it under the key the backend knows', () => {
    expect(detailLabel('secondary_color')).toBe('Secondary colour')
    for (const key of ['Secondary colour', 'secondary color', 'SECONDARY-COLOUR', 'secondary_colour']) {
      expect(toProductCreate({ ...filled(), extra: [{ key, value: 'Black' }] }).attributes).toEqual({ secondary_color: 'Black' })
    }
    // The form has its own Colour field, in either spelling.
    for (const key of ['Colour', 'color']) expect(validateGuided({ ...filled(), extra: [{ key, value: 'Black' }] })['extra.0.key']).toMatch(/already on the form/)
    // Only the whole word.
    expect(attributeKeyOf('Colourfast')).toBe('colourfast')
  })

  it('takes a detail in plain words or as its key, and stores the same key', () => {
    for (const key of ['Print type', 'print_type', ' print-type ']) {
      const v = { ...filled(), extra: [{ key, value: 'Block' }] }
      expect(validateGuided(v)).toEqual({})
      expect(toProductCreate(v).attributes).toEqual({ print_type: 'Block' })
      const refused = mapCreateErrors({ status: 422, type: 'UNKNOWN_FACT_KEY', details: [{ loc: ['body', 'attributes', 'print_type'], msg: 'x' }] }, v)
      expect(refused.fields['extra.0.key']).toBe('Kuinn does not know this detail. Choose one from the list or remove it.')
    }
    expect(validateGuided({ ...filled(), extra: [{ key: '3 pieces!', value: 'x' }] })['extra.0.key']).toBe('Start with a letter and use letters and numbers only, for example occasion.')
  })

  it('shows neckline and sleeve for tops, rise to waist style for bottomwear', () => {
    const keys = (c: string, attrs: Record<string, string> = {}) => formAttrFields(c, attrs).filter((f) => f.section === 'fabric').map((f) => f.key)
    expect(keys('tshirts')).toEqual(['fabric_type', 'color', 'style', 'fit', 'neckline', 'sleeve_length', 'pattern'])
    expect(keys('ethnic_wear_kurta_sets')).toEqual(keys('tshirts'))
    // Style is for apparel only (Amazon's template needs it there).
    expect(keys('')).toEqual(['fabric_type', 'color', 'fit', 'neckline', 'sleeve_length', 'pattern'])
    expect(keys('jeans')).toEqual(['fabric_type', 'color', 'style', 'fit', 'rise', 'leg_style', 'closure', 'waist_style', 'pattern'])
    // A value typed before the switch stays on the form.
    expect(keys('jeans', { neckline: 'Round' })).toContain('neckline')
    expect(formAttrFields('jeans', {}).find((f) => f.key === 'leg_style')?.label).toBe('Leg style')
  })

  it('sends bottomwear attributes, and an extra row may name rise only where the form does not', () => {
    const v = { ...filled(), category: 'jeans', attrs: { rise: 'Mid', leg_style: 'Straight' } }
    expect(toProductCreate(v).attributes).toEqual({ rise: 'Mid', leg_style: 'Straight' })
    expect(validateGuided({ ...v, extra: [{ key: 'rise', value: 'x' }] })['extra.0.key']).toBeDefined()
    expect(validateGuided({ ...filled(), extra: [{ key: 'rise', value: 'x' }] })['extra.0.key']).toBeUndefined()
  })

  it('a lamp’s own fields are checked, sent, counted and never added twice', () => {
    const v = { ...filled(), category: 'home_decor_lamps', attrs: { lamp_type: 'Table', shade_material: 'Paper' } }
    expect(toProductCreate(v).attributes).toEqual({ lamp_type: 'Table', shade_material: 'Paper' })
    expect(sectionStates(v).fabric).toEqual({ kind: 'done' })
    expect(validateGuided({ ...v, extra: [{ key: 'lamp_type', value: 'Floor' }] })['extra.0.key']).toBeDefined()
    expect(validateGuided({ ...v, attrs: { lamp_type: 'x'.repeat(5000) } })['attr.lamp_type']).toBeDefined()
    expect(sectionOfError('attr.lamp_type')).toBe('fabric')
    // A value typed before the category changed still shows, and is still sent.
    expect(formAttrFields('tshirts', v.attrs).map((f) => f.key)).toEqual(expect.arrayContaining(['lamp_type', 'shade_material']))
    expect(formAttrFields('tshirts', {}).map((f) => f.key)).not.toContain('lamp_type')
    // An older draft kept them as extra rows: they move to their own fields, nothing is lost.
    const old = reviveGuided({ extra: [{ key: 'lamp_type', value: 'Floor' }, { key: 'occasion', value: 'Gift' }] })
    expect(old.attrs.lamp_type).toBe('Floor')
    expect(old.extra).toEqual([{ key: 'occasion', value: 'Gift' }])
  })

  it('reports completeness per section', () => {
    const s = sectionStates({ ...filled(), attrs: { fabric_type: 'Jersey' } })
    expect(s.identity).toEqual({ kind: 'done' })
    expect(s.fabric).toEqual({ kind: 'done' })
    expect(s.price).toEqual({ kind: 'missing', count: 1 })
    // No marketplace asks for wash or iron care, so an empty one is not counted.
    expect(s.care).toEqual({ kind: 'todo' })
    expect(s.size).toEqual({ kind: 'todo' })
    // SI12: the Front photo is required too.
    expect(s.media).toEqual({ kind: 'missing', count: 1 })
    expect(missingCritical({ ...filled(), attrs: { fabric_type: 'Jersey' } })).toEqual(['Front photo', 'MRP'])
    expect(missingCritical({ ...filled(), attrs: { fabric_type: 'Jersey' } }, { brandManufacturer: null, hasMain: true, imageCount: 1 })).not.toContain('Front photo')
    // No brand default and no own manufacturer: the manufacturer is missing too.
    const ctx = { brandManufacturer: false, hasMain: true, imageCount: 1 }
    expect(missingCritical(filled(), ctx)).toContain('Manufacturer')
    const asha = { legal_name: 'Asha Textiles', address_line1: '12 MG Road', address_line2: '', city: 'Jaipur', state_code: 'RJ', postal_code: '302001', gstin: '' }
    expect(missingCritical({ ...filled(), ownManufacturer: true, manufacturer: asha }, ctx)).not.toContain('Manufacturer')
    expect(sectionStates(filled(), ctx).media).toEqual({ kind: 'done' })
  })

  it('counts "Enter for this product" as a manufacturer only once its required fields are typed (KTEST-E2E-01)', () => {
    const asha = { legal_name: 'Asha Textiles', address_line1: '12 MG Road', address_line2: '', city: 'Jaipur', state_code: 'RJ', postal_code: '302001', gstin: '' }
    for (const brandManufacturer of [false, true, null]) {
      const ctx = { brandManufacturer, hasMain: true, imageCount: 1 }
      // Opened and left empty: still missing.
      expect(missingCritical({ ...filled(), ownManufacturer: true }, ctx)).toContain('Manufacturer')
      // A required field still empty (the PIN): still missing. GSTIN and the second line are optional.
      expect(missingCritical({ ...filled(), ownManufacturer: true, manufacturer: { ...asha, postal_code: ' ' } }, ctx)).toContain('Manufacturer')
      expect(missingCritical({ ...filled(), ownManufacturer: true, manufacturer: asha }, ctx)).not.toContain('Manufacturer')
      // The same rule drops Manufacturer from "missing for Amazon" in the side panel.
      expect(manufacturerGiven({ ownManufacturer: true, manufacturer: emptyGuided().manufacturer }, brandManufacturer)).toBe(false)
      expect(manufacturerGiven({ ownManufacturer: true, manufacturer: asha }, brandManufacturer)).toBe(true)
    }
    expect(manufacturerGiven(emptyGuided(), false)).toBe(false)
    expect(manufacturerGiven(emptyGuided(), true)).toBe(true)
    expect(manufacturerGiven(emptyGuided(), null)).toBe(true)
  })

  it('lists what a listing still needs once, with who needs it, and counts the sections from the same list', () => {
    const ctx = { brandManufacturer: true, hasMain: true, imageCount: 1, amazon: true }
    const need = (id: string, label: string, by: ('amazon' | 'flipkart')[]) => ({ field: { id, label, keys: [] }, by, text: '' }) as never
    const list = stillNeeded(emptyGuided(), ctx, [need('hsn_code', 'HSN code', ['flipkart']), need('mrp', 'MRP', ['amazon']), need('package_size', 'Package size', ['flipkart'])], ['amazon', 'flipkart'])
    expect(list.map((m) => [m.label, m.by.join()])).toEqual([
      ['Barcode', 'amazon'],
      ['MRP', 'amazon,flipkart'],
      ['Package size', 'amazon,flipkart'],
      ['Package weight', 'amazon'],
      ['HSN code', 'flipkart'],
    ])
    const states = sectionStates(emptyGuided(), ctx, {}, list)
    expect(states.shipping).toEqual({ kind: 'missing', count: 3 })
    expect(states.identity).toEqual({ kind: 'missing', count: 1 })
    // An approved exemption answers the barcode; with Flipkart alone nobody asks for it here.
    expect(stillNeeded({ ...emptyGuided(), barcode: { ...emptyGuided().barcode, exempt: true } }, ctx, [], ['amazon'])[0]?.label).toBe('MRP')
    expect(stillNeeded(emptyGuided(), { ...ctx, amazon: false }, [], ['flipkart']).map((m) => m.key)).not.toContain('identifier')
  })

  it('asks for the fabric type only when the category does: a T-shirt, never a lamp', () => {
    const ctx = { brandManufacturer: true, hasMain: true, imageCount: 1, amazon: true }
    const req = (category: string, amazon: string[]) => ({ category, amazon, flipkart: [], levels: { amazon: {}, flipkart: {} }, photo_views: [] }) as unknown as Requirements
    const labels = (r: Requirements) =>
      stillNeeded(emptyGuided(), ctx, missingNeeds(r, ['amazon'], { fabric_type: false, color: false, product_size: false }), ['amazon']).map((m) => [m.label, m.by.join()])
    expect(labels(req('tshirts', ['color', 'fabric_type']))).toContainEqual(['Fabric type', 'amazon'])
    const lamp = labels(req('home_decor_lamps', ['color', 'product_dimensions']))
    expect(lamp).toContainEqual(['Product size', 'amazon'])
    expect(lamp.map(([l]) => l)).not.toContain('Fabric type')
  })

  it('says everything is filled only when nothing can be added to the list', () => {
    const open = { answered: true, photosNeeded: 0 }
    const card = (over: object, missing: unknown[] = [], on: ('amazon' | 'flipkart')[] = ['amazon'], ctx = open) => needsCard({ ...filled(), ...over }, missing, on, ctx)
    expect(card({})).toEqual({ kind: 'done', title: 'All the needed details are filled', text: 'You can change them any time.' })
    expect(card({}, [], ['amazon'], { answered: true, photosNeeded: 1 })).toMatchObject({ kind: 'photos', text: 'Some photos are still needed.' })
    // No answer for the category yet, no category, or no marketplace: the list can still grow.
    expect(card({}, [], ['amazon'], { answered: false, photosNeeded: 0 })).toMatchObject({ kind: 'so_far', text: 'Your category can add more.' })
    expect(card({ category: '', kuinnSuggests: true })).toMatchObject({ kind: 'so_far', text: 'Your category can add more.' })
    expect(card({}, [], [])).toMatchObject({ kind: 'so_far', text: 'Each marketplace can ask for more.' })
    expect(card({ sku: '' })).toMatchObject({ kind: 'so_far', text: 'Add the name, SKU and category to save.' })
    expect(card({}, [1])).toMatchObject({ kind: 'list', text: 'You can save without it and add it later.' })
    expect(card({ category: '' }, [1, 2]).text).toBe('You can save without them and add them later. Your category can add more.')
  })

  it('titles the list from the data', () => {
    expect(stillNeededTitle(8, ['amazon'])).toBe('To list on Amazon, Kuinn will also need 8 things')
    expect(stillNeededTitle(1, ['flipkart', 'amazon'])).toBe('To list on Amazon and Flipkart, Kuinn will also need 1 thing')
    expect(stillNeededTitle(2, [])).toBe('To list this product, Kuinn will also need 2 things')
  })

  it('makes the packed box critical when Amazon is ticked (item 15)', () => {
    const ctx = { brandManufacturer: true, hasMain: true, imageCount: 1 }
    expect(missingCritical(filled(), ctx)).not.toContain('Package size')
    const amazon = { ...ctx, amazon: true }
    expect(missingCritical(filled(), amazon)).toEqual(expect.arrayContaining(['Package size', 'Package weight']))
    expect(sectionStates(filled(), amazon).shipping).toEqual({ kind: 'missing', count: 2 })
    const boxed = { ...filled(), pkg: { length: '30', breadth: '25', height: '3', weight: '' } }
    expect(missingCritical(boxed, amazon)).not.toContain('Package size')
    expect(missingCritical(boxed, amazon)).toContain('Package weight')
    expect(missingCritical({ ...boxed, pkg: { ...boxed.pkg, weight: '250' } }, amazon)).not.toContain('Package weight')
    // Never a save error: the seller can save and add it later.
    expect(validateGuided(filled())).toEqual({})
  })

  it('maps server errors onto fields', () => {
    const v = { ...filled(), extra: [{ key: 'not_a_fact', value: 'x' }] }
    expect(mapCreateErrors({ status: 409, type: 'SKU_CONFLICT', details: [] }, v).fields.sku).toMatch(/already exists/)
    const unknown = mapCreateErrors({ status: 422, type: 'UNKNOWN_FACT_KEY', details: [{ loc: ['body', 'attributes', 'not_a_fact'], msg: 'x' }] }, v)
    expect(unknown).toEqual({ fields: { 'extra.0.key': 'Kuinn does not know this detail. Choose one from the list or remove it.' }, unmapped: false })
    expect(mapCreateErrors({ status: 422, type: 'VALIDATION_FAILED', details: [{ loc: ['query'], msg: 'x' }] }, v).unmapped).toBe(true)
  })

  it('says how to fix a SKU, product name or category', () => {
    expect(validateGuided({ ...filled(), sku: 'FSH TEE' }).sku).toMatch(/Remove the spaces/)
    expect(validateGuided({ ...filled(), sku: 'FSH]1' }).sku).toMatch(/Remove the "\]"/)
    expect(validateGuided({ ...filled(), sku: 'A'.repeat(65) }).sku).toMatch(/64 characters or fewer/)
    expect(validateGuided({ ...filled(), sku: 'FSH\u0007' }).sku).toMatch(/control character/)
    expect(validateGuided({ ...filled(), title: '12345' }).title).toMatch(/at least one letter/)
    expect(validateGuided({ ...filled(), title: '!!!' }).title).toBeDefined()
    expect(validateGuided({ ...filled(), category: '' }).category).toBe('Choose a category.')
    expect(validateGuided({ ...filled(), category: 'kurtas' }).category).toMatch(/Choose a category from the list/)
    expect(validateGuided({ ...filled(), category: 'ethnic_wear_kurta_sets' }).category).toBeUndefined()
    expect(validateGuided({ ...filled(), category: 'home_decor_lamps' }).category).toBeUndefined()
  })

  it('lets the seller skip the category only when Kuinn suggests it (SI14)', () => {
    expect(validateGuided({ ...filled(), category: '', kuinnSuggests: true }).category).toBeUndefined()
    expect(validateGuided({ ...filled(), category: '', kuinnSuggests: false }).category).toBe('Choose a category.')
    // Skipped: the create leaves the category out, so the backend classifies the product.
    expect('category' in toProductCreate({ ...filled(), category: '', kuinnSuggests: true })).toBe(false)
    // Switch off (the form clears kuinnSuggests): the body is exactly as before.
    expect(toProductCreate({ ...filled(), category: 'tshirts' }).category).toBe('tshirts')
    expect(isEmptyGuided({ ...emptyGuided(), kuinnSuggests: true })).toBe(false)
    expect(reviveGuided({ kuinnSuggests: true }).kuinnSuggests).toBe(true)
    expect(reviveGuided({}).kuinnSuggests).toBe(false)
  })

  it('saves with no category when the seller says theirs is not in the list (client feedback 17 Nov)', () => {
    expect(validateGuided({ ...filled(), category: '', notListed: true }).category).toBeUndefined()
    expect('category' in toProductCreate({ ...filled(), category: '', notListed: true })).toBe(false)
    // A category picked later wins.
    expect(toProductCreate({ ...filled(), category: 'jeans', notListed: true }).category).toBe('jeans')
    expect(validateGuided({ ...filled(), category: 'jeans' }).category).toBeUndefined()
    expect(isEmptyGuided({ ...emptyGuided(), notListed: true })).toBe(false)
    expect(reviveGuided({ notListed: true }).notListed).toBe(true)
    expect(reviveGuided({}).notListed).toBe(false)
  })

  it('accepts real product names with digits, symbols and any script', () => {
    for (const title of ['Levi’s 501 jeans', '100% cotton tee', 'boAt 2.0 earbuds', 'खादी कुर्ता', 'T-shirt (pack of 3)'])
      expect(validateGuided({ ...filled(), title }).title).toBeUndefined()
    expect(validateGuided({ ...filled(), title: 'क'.repeat(500) }).title).toBeUndefined()
    expect(validateGuided({ ...filled(), title: 'क'.repeat(501) }).title).toMatch(/500 characters or fewer/)
  })

  it('orders errors as the form shows them', () => {
    expect(
      errorOrder(['attr.wash_care', 'mrp', 'category', 'extra.0.key', 'size_chart.rows.1.chest', 'title', 'attr.fabric_type', 'sku', 'composition.rows.0.percent', 'manufacturer.city']),
    ).toEqual(['title', 'sku', 'category', 'attr.fabric_type', 'composition.rows.0.percent', 'extra.0.key', 'size_chart.rows.1.chest', 'mrp', 'attr.wash_care', 'manufacturer.city'])
  })

  it('checks the new intake fields', () => {
    const e = validateGuided({ ...filled(), mrp: '999', sellingPrice: '1299', composition: [{ fibre: 'Cotton', percent: '60' }] })
    expect(e.selling_price).toMatch(/at or below the MRP/)
    expect(e['attr.fiber_composition']).toMatch(/add up to 60%/)
    expect(validateGuided({ ...filled(), mrp: '0' }).mrp).toBeDefined()
    expect(validateGuided({ ...filled(), styleNumber: 'S'.repeat(65) }).style_number).toBeDefined()
    expect(validateGuided({ ...filled(), ownManufacturer: true })['manufacturer.legal_name']).toBeDefined()
    expect(validateGuided({ ...filled(), ownManufacturer: false })['manufacturer.legal_name']).toBeUndefined()
  })

  it('sends every V1 input in the create body', () => {
    const v = {
      ...filled(),
      styleNumber: ' KS-101 ',
      mrp: '₹1,299',
      sellingPrice: '999.5',
      sizeChart: { unit: 'cm' as const, basis: 'body' as const, rows: [emptySizeRow(), { ...emptySizeRow('M'), chest: '96' }] },
      ownManufacturer: true,
      manufacturer: { legal_name: 'Asha Textiles', address_line1: '12 MG Road', address_line2: '', city: 'Jaipur', state_code: 'RJ', postal_code: '302001', gstin: '' },
    }
    expect(toProductCreate(v, { id: 'p-1', images: [{ storage_key: 't/p-1/images/i-1', slot: 'main' }] })).toEqual({
      sku: 'FSH-TEE-001',
      title: 'Relaxed Cotton Tee',
      category: 'tshirts',
      attributes: {},
      style_number: 'KS-101',
      mrp: '1299',
      selling_price: '999.5',
      size_chart: { unit: 'cm', basis: 'body', rows: [{ size: 'M', chest: 96 }] },
      manufacturer: { legal_name: 'Asha Textiles', address_line1: '12 MG Road', city: 'Jaipur', state_code: 'RJ', postal_code: '302001', country_code: 'IN' },
      id: 'p-1',
      image_uploads: [{ storage_key: 't/p-1/images/i-1', slot: 'main' }],
    })
    expect(toProductCreate(filled(), { id: 'p-1', images: [] }).id).toBeUndefined()
  })

  it('maps new-field 422s back onto the draft rows', () => {
    const v = { ...filled(), mrp: '999', sellingPrice: '1299', sizeChart: { unit: 'in' as const, basis: 'garment' as const, rows: [emptySizeRow(), emptySizeRow('S'), emptySizeRow('M')] } }
    const r = mapCreateErrors(
      {
        status: 422,
        type: 'VALIDATION_FAILED',
        details: [
          { loc: ['body', 'size_chart', 'rows', 1, 'chest'], msg: 'too big' },
          { loc: ['body', 'selling_price'], msg: 'invalid' },
          { loc: ['body', 'attributes', 'fiber_composition'], msg: 'sum' },
          { loc: ['body', 'image_uploads', 0], msg: 'not found' },
        ],
      },
      v,
    )
    expect(r.unmapped).toBe(false)
    expect(r.fields['size_chart.rows.2.chest']).toBe('too big')
    expect(r.fields.selling_price).toMatch(/at or below/)
    expect(r.fields['attr.fiber_composition']).toBe('sum')
    expect(r.fields.images).toBeDefined()
    expect(mapCreateErrors({ status: 422, type: 'VALIDATION_FAILED', details: [{ loc: ['body', 'manufacturer', 'city'], msg: 'x' }] }, v).unmapped).toBe(true)
    // The backend refuses a chart as a whole at `size_chart`: say what to check, in the size section.
    const whole = mapCreateErrors({ status: 422, type: 'VALIDATION_FAILED', details: [{ loc: ['body', 'size_chart'], msg: 'Invalid value.' }] }, v)
    expect(whole.fields.size_chart).toMatch(/at least one measurement/)
  })

  it('revives an old draft', () => {
    const v = reviveGuided({ sku: 'A', title: 'B', category: 'c', attrs: { fiber_composition: '60% Cotton, 40% Silk', fit: 'Slim' }, extra: [] })
    expect(v.composition).toEqual([{ fibre: 'Cotton', percent: '60' }, { fibre: 'Silk', percent: '40' }])
    expect(v.attrs).toEqual({ fit: 'Slim' })
    expect(v.sizeChart.rows).toEqual([])
    expect(v.ownManufacturer).toBe(false)
  })
})

describe('the example words under a field with a marketplace list', () => {
  /**
   * What both marketplaces take in tops, lower-cased (backend at e5b28d19, seed_templates.py: the values
   * and `value_map` keys Amazon and Flipkart have in common).
   */
  const TAKEN: Record<string, readonly string[]> = {
    fit: ['regular', 'relaxed', 'slim'],
    neckline: ['crew', 'mandarin collar', 'round', 'round neck', 'v neck', 'v-neck', 'v_neck'],
    sleeve_length: ['full', 'half', 'long', 'short', 'sleeveless', 'three_quarter'],
  }
  it.each(Object.keys(TAKEN))('%s: a seller who types an example is not refused later', (key) => {
    const words = ATTR_FIELDS.find((f) => f.key === key)!.hint!.replace('…', '').split(',').map((w) => w.trim().toLowerCase())
    expect(words.length).toBeGreaterThan(1)
    expect(words.filter((w) => !TAKEN[key]!.includes(w))).toEqual([])
  })
})

describe('section marks (browser findings)', () => {
  const ctx = { brandManufacturer: true, hasMain: false, imageCount: 0 }
  it('size chart: done with valid rows, error mark when its errors show, dash when empty', () => {
    const valid = { ...filled(), sizeChart: { unit: 'in' as const, basis: 'garment' as const, rows: [{ ...emptySizeRow('M'), chest: '40' }] } }
    expect(sectionStates(valid, ctx).size).toEqual({ kind: 'done' })
    const bad = { ...filled(), sizeChart: { unit: 'in' as const, basis: 'garment' as const, rows: [{ ...emptySizeRow('M'), chest: '0' }] } }
    expect(sectionStates(bad, ctx, validateGuided(bad)).size).toEqual({ kind: 'error', count: 1 })
    // Errors not shown yet (not touched): no error mark, and not done.
    expect(sectionStates(bad, ctx, {}).size).toEqual({ kind: 'todo' })
    expect(sectionStates(filled(), ctx).size).toEqual({ kind: 'todo' })
  })
  it('price: error mark while its error shows, done when valid', () => {
    const bad = { ...filled(), mrp: '999', sellingPrice: '1299' }
    expect(sectionStates(bad, ctx, validateGuided(bad)).price).toEqual({ kind: 'error', count: 1 })
    expect(sectionStates({ ...filled(), mrp: '1299' }, ctx).price).toEqual({ kind: 'done' })
  })
  it('a composition row with a percent and no fibre is incomplete', () => {
    const v = { ...filled(), attrs: { fabric_type: 'Cotton' }, composition: [{ fibre: 'Cotton', percent: '95' }, { fibre: '', percent: '5' }] }
    expect(sectionStates(v, ctx).fabric).not.toEqual({ kind: 'done' })
    expect(validateGuided(v)['composition.rows.1.fibre']).toBeDefined()
    expect(toProductCreate({ ...v, composition: [{ fibre: 'Cotton', percent: '100' }] }).attributes?.fiber_composition).toBe('100% Cotton')
  })
})

describe('guided barcode', () => {
  const EAN = '4006381333931'

  it('sends the barcode or the exemption, never both', () => {
    expect(toProductCreate({ ...filled(), barcode: { type: 'ean', value: ' 4006381 333931 ', none: false, exempt: false } }).product_identifier).toEqual({ type: 'ean', value: EAN })
    const exempt = toProductCreate({ ...filled(), barcode: { type: 'ean', value: EAN, none: true, exempt: true } })
    expect(exempt.identifier_exemption).toBe(true)
    expect(exempt.product_identifier).toBeUndefined()
    const blank = toProductCreate(filled())
    expect('product_identifier' in blank || 'identifier_exemption' in blank).toBe(false)
  })

  it('checks the barcode in the identity section', () => {
    const e = validateGuided({ ...filled(), barcode: { type: 'upc', value: EAN, none: false, exempt: false } })
    expect(e.barcode).toMatch(/A UPC has 12 digits/)
    expect(errorOrder(['category', 'barcode', 'sku'])).toEqual(['sku', 'barcode', 'category'])
  })

  it('keeps a draft saved before barcodes existed', () => {
    expect(reviveGuided({ sku: 'A' }).barcode).toEqual({ type: 'ean', value: '', none: false, exempt: false })
  })

  it('maps a refused barcode onto the field', () => {
    const v = { ...filled(), barcode: { type: 'ean' as const, value: EAN, none: false, exempt: false } }
    const r = mapCreateErrors({ status: 422, type: 'VALIDATION_FAILED', details: [{ loc: ['body', 'product_identifier', 'value'], msg: 'x' }] }, v)
    expect(r.fields.barcode).toMatch(/already has this barcode/)
    expect(r.unmapped).toBe(false)
  })
})

describe('SI12 tax and shipping', () => {
  it('sends HSN, country and package on create, and leaves them out when empty', () => {
    expect(toProductCreate(filled())).not.toHaveProperty('hsn_code')
    const v = { ...filled(), hsn: '6109', hsnSuggested: true, country: 'in', pkg: { length: '30', breadth: '25', height: '3', weight: '250' } }
    expect(validateGuided(v)).toEqual({})
    expect(toProductCreate(v)).toMatchObject({ hsn_code: '6109', country_of_origin: 'IN', package: { length_cm: 30, breadth_cm: 25, height_cm: 3, weight_g: 250 } })
  })

  it('files their errors under Tax and shipping', () => {
    const e = validateGuided({ ...filled(), hsn: '12', pkg: { length: '30', breadth: '', height: '', weight: '' } })
    expect(Object.keys(e).sort()).toEqual(['hsn_code', 'package'])
    expect(sectionStates({ ...filled(), hsn: '12' }, undefined, e).shipping).toEqual({ kind: 'error', count: 2 })
    const { fields } = mapCreateErrors({ status: 422, type: 'VALIDATION_FAILED', details: [{ loc: ['body', 'package', 'length_cm'], msg: 'm' }] }, filled())
    expect(fields).toEqual({ 'package.length': 'm' })
  })

  it('reads an older draft without them', () => {
    const v = reviveGuided({ sku: 'A', title: 'B' })
    expect(v).toMatchObject({ hsn: '', hsnSuggested: false, country: '', pkg: { length: '', breadth: '', height: '', weight: '' } })
  })
})

describe('product itself and the packed box limits (item 15)', () => {
  it('takes a wrong product size to Tax and shipping, where its field is', () => {
    expect(['item', 'item.length', 'item.weight'].map(sectionOfError)).toEqual(['shipping', 'shipping', 'shipping'])
    const { fields } = mapCreateErrors({ status: 422, type: 'VALIDATION_FAILED', details: [{ loc: ['body', 'item', 'weight_g'], msg: 'm' }] }, filled())
    expect(fields).toEqual({ 'item.weight': 'm' })
  })

  it('sends the product size as item, apart from the package', () => {
    const v = { ...filled(), pkg: { length: '35', breadth: '25', height: '5', weight: '600' }, item: { length: '30', breadth: '15', height: '12.5', weight: '420' } }
    expect(validateGuided(v)).toEqual({})
    const body = toProductCreate(v)
    expect(body.package).toEqual({ length_cm: 35, breadth_cm: 25, height_cm: 5, weight_g: 600 })
    expect(body.item).toEqual({ length_cm: 30, breadth_cm: 15, height_cm: 12.5, weight_g: 420 })
    expect(toProductCreate(filled()).item).toBeUndefined()
  })

  it('refuses a clothing box over 30 kg and an incomplete product size', () => {
    const e = validateGuided({ ...filled(), pkg: { length: '', breadth: '', height: '', weight: '31000' }, item: { length: '30', breadth: '15', height: '', weight: '' } })
    expect(e['package.weight']).toMatch(/between 20 g and 30 kg/)
    expect(e.item).toMatch(/all three sizes/)
  })

  it('never takes the product size as a free-text extra too', () => {
    const e = validateGuided({ ...filled(), extra: [{ key: 'product_dimensions', value: '30 x 15 x 12 cm' }] })
    expect(e['extra.0.key']).toMatch(/already on the form/)
  })
})
