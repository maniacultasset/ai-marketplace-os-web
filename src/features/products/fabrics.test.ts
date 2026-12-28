import { describe, expect, it } from 'vitest'
import { ACCEPTED_FABRICS, fabricRefusedBy } from '@/test/accepted-fabrics'
import { APPAREL_CATEGORIES } from './categories'
import { brandCategoryChoices } from './category-options'
import { FABRIC_TYPES, otherFabric } from './fabrics'
import { OTHER_CLOTHING } from './own-words'

/** Every category the forms can hold; the fixture has no more than these. */
const CATEGORIES = [...brandCategoryChoices(true).map((c) => c.value), OTHER_CLOTHING]

describe('the fabrics Kuinn offers', () => {
  it('the accepted fabrics cover every category the forms offer, and no other', () => {
    for (const byCategory of Object.values(ACCEPTED_FABRICS)) expect(Object.keys(byCategory).sort()).toEqual([...CATEGORIES].sort())
  })

  it.each(CATEGORIES)('%s: every fabric in the list and the example under Other is accepted on every marketplace', (category) => {
    const { example } = otherFabric(category)
    expect(FABRIC_TYPES.length).toBeGreaterThan(10)
    expect([...FABRIC_TYPES, ...(example ? [example] : [])].flatMap((f) => fabricRefusedBy(f, category).map((m) => `${f} on ${m}`))).toEqual([])
  })

  it('says a marketplace has its own list only where it has one', () => {
    for (const c of APPAREL_CATEGORIES) expect(otherFabric(c.value).hint).toMatch(/^Marketplaces take one main fabric from their own list\./)
    for (const c of ['home_decor_lamps', OTHER_CLOTHING]) expect(otherFabric(c).hint).toBeUndefined()
    for (const c of ['', 'a_category_this_build_does_not_know']) expect(otherFabric(c)).toEqual({})
  })
})
