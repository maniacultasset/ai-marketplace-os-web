import { describe, expect, it } from 'vitest'
import { ACCEPTED_COLOURS, refusedBy } from '@/test/accepted-colours'
import { APPAREL_CATEGORIES } from './categories'
import { brandCategoryChoices } from './category-options'
import { coloursFor, otherColour } from './colours'
import { OTHER_CLOTHING } from './own-words'

const LAMPS = 'home_decor_lamps'
/** Every category the forms can hold; the fixture has no more than these. */
const CATEGORIES = [...brandCategoryChoices(true).map((c) => c.value), OTHER_CLOTHING]
const refused = (colours: readonly string[], category: string) => colours.flatMap((c) => refusedBy(c, category).map((m) => `${c} on ${m}`))

describe('the colours Kuinn offers', () => {
  it('the accepted colours cover every category the forms offer, and no other', () => {
    for (const byCategory of Object.values(ACCEPTED_COLOURS)) expect(Object.keys(byCategory).sort()).toEqual([...CATEGORIES].sort())
  })

  it.each(CATEGORIES)('%s: every colour in the list and the example under Other is accepted on every marketplace', (category) => {
    const { example } = otherColour(category)
    expect(coloursFor(category).length).toBeGreaterThan(10)
    expect(refused([...coloursFor(category), ...(example ? [example] : [])], category)).toEqual([])
  })

  it.each(['', 'a_category_this_build_does_not_know'])('with no known category (%s) it offers only what every category takes', (category) => {
    for (const c of CATEGORIES) expect(refused(coloursFor(category), c)).toEqual([])
    expect(otherColour(category)).toEqual({})
  })

  it('says a marketplace has its own list only where it has one', () => {
    for (const c of [...APPAREL_CATEGORIES.map((x) => x.value), LAMPS]) expect(otherColour(c).hint).toMatch(/^Marketplaces take one main colour from their own list\./)
    expect(otherColour(OTHER_CLOTHING).hint).toBeUndefined()
  })
})
