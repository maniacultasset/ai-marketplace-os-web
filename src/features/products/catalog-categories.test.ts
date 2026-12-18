import { describe, expect, it } from 'vitest'
import { AVAILABILITY_NOTE, availabilityNote, catalogChoices, hiddenCategories, mappingText, pickerChoices, supportFor, typeText, unmappedOn, unmappedText, type CatalogCategory, type CatalogMapping } from './catalog-categories'

/** A mapping as an older backend sends it: with no `support_level` or `publishable` (W3C-16 defaults them). */
const m = (marketplace: 'amazon' | 'flipkart', product_type: string, product_type_name: string) =>
  ({
    marketplace,
    product_type,
    product_type_name,
    external_category_id: null,
    template_version: 1,
  }) as CatalogMapping
/** A category as an older backend sends it: with no `group` or `availability` (the contract now defaults them). */
const older = (c: Omit<CatalogCategory, 'group' | 'availability'> & Partial<Pick<CatalogCategory, 'group' | 'availability'>>) => c as CatalogCategory
const KURTA: CatalogCategory = older({
  category: 'ethnic_wear_kurta_sets',
  label: 'Kurta sets',
  enabled: true,
  marketplaces: [m('amazon', 'KURTA', 'Kurta'), m('flipkart', 'kurta', 'Kurta')],
})
const TEES: CatalogCategory = older({
  category: 'tshirts',
  label: 'T-shirts',
  enabled: true,
  marketplaces: [m('amazon', 'SHIRT', 'Shirt'), m('flipkart', 't_shirt', 'T-shirt')],
})
const LAMPS: CatalogCategory = older({ category: 'home_decor_lamps', label: 'Lamps', enabled: false, marketplaces: [m('amazon', 'LAMP', 'Lamp')] })

describe('category picker mapping (client feedback 11 Nov)', () => {
  it('reads the marketplace mapping in plain words', () => {
    expect(mappingText(KURTA, ['amazon', 'flipkart'])).toBe('On Amazon: Kurta (KURTA) · On Flipkart: Kurta')
    expect(mappingText(TEES, ['flipkart'])).toBe('On Flipkart: T-shirt')
    expect(mappingText(TEES, ['amazon'])).toBe('On Amazon: Shirt (SHIRT)')
  })

  it('shows every mapped marketplace while none is ticked, and nothing for an unknown category', () => {
    expect(mappingText(KURTA, [])).toBe('On Amazon: Kurta (KURTA) · On Flipkart: Kurta')
    expect(mappingText(LAMPS, ['flipkart'])).toBeNull()
    expect(mappingText(undefined, ['amazon'])).toBeNull()
    expect(unmappedOn(LAMPS, ['amazon', 'flipkart'])).toEqual(['flipkart'])
    expect(unmappedText(LAMPS, ['amazon', 'flipkart'])).toBe('Flipkart can’t list this category yet.')
    expect(unmappedText(KURTA, ['amazon', 'flipkart'])).toBeNull()
    expect(unmappedText(LAMPS, [])).toBeNull()
    expect(unmappedText(undefined, ['flipkart'])).toBeNull()
  })

  it('names a code only when it says more than the name', () => {
    expect(typeText(m('flipkart', 'table_lamp', 'Table lamp'))).toBe('Table lamp')
    expect(typeText(m('amazon', 'LAMP', 'Lamp'))).toBe('Lamp (LAMP)')
    expect(typeText(m('flipkart', 'saree', 'Ethnic saree'))).toBe('Ethnic saree (saree)')
  })

  it('offers the enabled categories and keeps an old value visible', () => {
    const items = [KURTA, LAMPS, TEES]
    expect(catalogChoices(items).map((c) => c.value)).toEqual(['ethnic_wear_kurta_sets', 'tshirts'])
    expect(catalogChoices(items, 'home_decor_lamps').at(-1)).toEqual({ value: 'home_decor_lamps', label: 'Lamps', mapped: true, group: 'home' })
    expect(catalogChoices(items, 'kurtas').at(-1)).toEqual({ value: 'kurtas', label: 'kurtas', mapped: false, group: 'other' })
  })

  it('client feedback 17 Nov: groups by the backend `group`, deriving it when an older backend leaves it out', () => {
    const jeans: CatalogCategory = older({ category: 'jeans', label: 'Jeans', enabled: true, marketplaces: [] })
    const saree: CatalogCategory = { category: 'sarees', label: 'Sarees', enabled: true, group: 'ethnic', availability: 'draft', marketplaces: [] }
    expect(catalogChoices([TEES, jeans, saree]).map((c) => [c.value, c.group])).toEqual([
      ['tshirts', 'topwear'],
      ['jeans', 'bottomwear'],
      ['sarees', 'ethnic'],
    ])
    // No catalog yet: the built-in list, with the five bottomwear categories.
    expect(pickerChoices(null, false).filter((c) => c.group === 'bottomwear').map((c) => c.label)).toEqual(['Jeans', 'Trousers', 'Track pants', 'Shorts', 'Skirts'])
    expect(pickerChoices([TEES], false).map((c) => c.value)).toEqual(['tshirts'])
  })
})

/** A mapping as the W3C-22 backend sends it. */
const w3 = (marketplace: 'amazon' | 'flipkart', product_type: string, support_level: CatalogMapping['support_level'], publishable: boolean): CatalogMapping => ({
  marketplace,
  product_type,
  product_type_name: product_type,
  external_category_id: null,
  template_version: 3,
  support_level,
  publishable,
})
// As the backend reads them today (W3-STATUS): T-shirts and kurta at api_validated on Amazon, so
// publishable is false while they still publish; lamps not in the launch matrix (not_available).
const TEES_W3: CatalogCategory = { category: 'tshirts', label: 'T-shirts', enabled: true, group: 'topwear', availability: 'draft', marketplaces: [w3('amazon', 'SHIRT', 'api_validated', false), w3('flipkart', 't_shirt', 'unsupported', false)] }
const KURTA_W3: CatalogCategory = { category: 'ethnic_wear_kurta_sets', label: 'Kurta sets', enabled: true, group: 'ethnic', availability: 'draft', marketplaces: [w3('amazon', 'KURTA', 'api_validated', false)] }
const LAMPS_ON: CatalogCategory = { category: 'home_decor_lamps', label: 'Lamps', enabled: true, group: 'home', availability: 'not_available', marketplaces: [w3('amazon', 'LAMP', 'unsupported', false)] }
// A category behind NEW_CATEGORIES_ENABLED, for a tenant without the switch.
const SHIRTS_GATED: CatalogCategory = { category: 'shirts', label: 'Shirts', enabled: false, group: 'topwear', availability: 'not_available', marketplaces: [w3('amazon', 'SHIRT', 'unsupported', false)] }
const PACKED: CatalogCategory = { category: 'jeans', label: 'Jeans', enabled: true, group: 'bottomwear', availability: 'available', marketplaces: [w3('amazon', 'PANTS', 'live_tested', true)] }

describe('W3C-41: availability in the picker', () => {
  it('hides a switch-gated category and never hides one for its availability or publishable', () => {
    const values = catalogChoices([TEES_W3, KURTA_W3, LAMPS_ON, SHIRTS_GATED]).map((c) => c.value)
    expect(values).toEqual(['tshirts', 'ethnic_wear_kurta_sets', 'home_decor_lamps'])
    expect(values).not.toContain('shirts')
    expect(hiddenCategories([TEES_W3, SHIRTS_GATED, LAMPS])).toEqual(new Set(['shirts', 'home_decor_lamps']))
    expect(hiddenCategories(null).size).toBe(0)
  })

  it('shows availability as a quiet word only where it says something true', () => {
    expect(AVAILABILITY_NOTE).toEqual({ available: 'Detailed checks', draft: null, not_available: null })
    const notes = Object.fromEntries(catalogChoices([TEES_W3, LAMPS_ON, PACKED]).map((c) => [c.value, c.note ?? null]))
    expect(notes).toEqual({ tshirts: null, home_decor_lamps: null, jeans: 'Detailed checks' })
    // An older backend sends no availability: no word, and the choice is unchanged.
    expect(availabilityNote(KURTA)).toBeNull()
    expect(catalogChoices([KURTA])[0]).toEqual({ value: 'ethnic_wear_kurta_sets', label: 'Kurta sets', mapped: true, group: 'ethnic' })
  })

  it('reads support per marketplace as the backend sends it, and nothing from an older backend', () => {
    const items = [TEES_W3, KURTA_W3, LAMPS_ON, PACKED]
    expect(supportFor(items, 'tshirts', 'amazon')).toEqual({ availability: 'draft', supportLevel: 'api_validated', publishable: false })
    expect(supportFor(items, ' ethnic_wear_kurta_sets ', 'amazon')).toEqual({ availability: 'draft', supportLevel: 'api_validated', publishable: false })
    expect(supportFor(items, 'home_decor_lamps', 'amazon')).toEqual({ availability: 'not_available', supportLevel: 'unsupported', publishable: false })
    expect(supportFor(items, 'jeans', 'amazon')).toEqual({ availability: 'available', supportLevel: 'live_tested', publishable: true })
    expect(supportFor(items, 'ethnic_wear_kurta_sets', 'flipkart')).toBeNull()
    expect(supportFor(items, 'sarees', 'amazon')).toBeNull()
    expect(supportFor(items, null, 'amazon')).toBeNull()
    expect(supportFor(null, 'tshirts', 'amazon')).toBeNull()
    expect(supportFor([KURTA], 'ethnic_wear_kurta_sets', 'amazon')).toBeNull()
  })
})
