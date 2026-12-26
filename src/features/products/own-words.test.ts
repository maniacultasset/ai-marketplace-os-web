import { describe, expect, it } from 'vitest'
import type { Schema } from '@/api/types'
import { emptyGuided, mapCreateErrors, reviveGuided, toProductCreate, validateGuided, type GuidedValues } from '@/features/products-add/guided-model'
import { CATALOG_OFF, CATALOG_OLD, CATALOG_ON, NEVER_SHOWN } from '@/test/other-clothing'
import { catalogChoices, hiddenCategories, mappingText, pickerChoices, supportFor, unmappedText } from './catalog-categories'
import { buildPatch, mapPatchErrors, rebaseDraft, toEditDraft, validateEdit } from './edit-model'
import { categoryText, isExactCategory, offersOwnWords, OTHER_CLOTHING, OWN_WORDS_MSG, ownWordsProblem, ownWordsText, shortForm } from './own-words'

describe('the seller’s own words', () => {
  it.each([
    ['Tank tops', 'tank_tops'],
    ['  tank-tops ', 'tank_tops'],
    ['tank_tops', 'tank_tops'],
    ["women's  innerwear", 'womens_innerwear'],
    ['men’s vests', 'mens_vests'],
    ['Ｔank tops', 'tank_tops'],
    ['T-shirt dress / long', 't_shirt_dress_long'],
  ])('%j is stored as %s', (typed, stored) => {
    expect(shortForm(typed)).toBe(stored)
    expect(ownWordsProblem(typed)).toBeNull()
  })

  it.each([
    ['t', OWN_WORDS_MSG.short],
    ['', OWN_WORDS_MSG.short],
    [' - ', OWN_WORDS_MSG.short],
    ['टैंक टॉप', OWN_WORDS_MSG.english],
    ['café tops', OWN_WORDS_MSG.english],
    ['a'.repeat(65), OWN_WORDS_MSG.long],
  ])('says how to write %j', (typed, message) => {
    expect(ownWordsProblem(typed)).toBe(message)
  })

  it('takes 64 letters', () => expect(ownWordsProblem('a'.repeat(64))).toBeNull())

  it('reads the stored form as words again, and keeps what was typed', () => {
    expect(ownWordsText('tank_tops')).toBe('Tank tops')
    expect(ownWordsText('T-shirt dress')).toBe('T-shirt dress')
    expect(ownWordsText(null)).toBe('')
  })

  it('shows the words in place of the category, and only for that category', () => {
    expect(categoryText(OTHER_CLOTHING, 'tank_tops')).toBe('Tank tops')
    expect(categoryText(OTHER_CLOTHING, null)).toBe('Other clothing')
    // Another category can carry a product type too: it keeps its own name.
    expect(categoryText('jeans', 'denim')).toBe('Jeans')
    expect(categoryText('tshirts')).toBe('T-shirts')
  })

  it('is offered only while the catalog lists the row as offered', () => {
    expect(offersOwnWords(CATALOG_ON)).toBe(true)
    expect(offersOwnWords(CATALOG_OFF)).toBe(false)
    expect(offersOwnWords(CATALOG_OLD)).toBe(false)
    expect(offersOwnWords(null)).toBe(false)
  })

  it('knows an exact category name however it is typed', () => {
    const choices = pickerChoices(CATALOG_ON, false)
    for (const typed of ['T-shirts', 't shirts', 'tshirts', ' TSHIRTS ', 'jeans']) expect(isExactCategory(typed, choices)).toBe(true)
    for (const typed of ['tank tops', 'shirt', 'top', 'jean']) expect(isExactCategory(typed, choices)).toBe(false)
  })
})

describe('the row is never an ordinary category', () => {
  it('is in no list of choices, on or off, even as the current value', () => {
    for (const items of [CATALOG_ON, CATALOG_OFF, CATALOG_OLD, null])
      for (const current of ['', OTHER_CLOTHING])
        expect(pickerChoices(items, false, current).map((c) => c.value)).not.toContain(OTHER_CLOTHING)
    expect(catalogChoices(CATALOG_ON).map((c) => c.value)).toEqual(['jeans', 'tshirts'])
  })

  it('is never offered as a suggestion', () => {
    expect(hiddenCategories(CATALOG_ON).has(OTHER_CLOTHING)).toBe(true)
    expect(hiddenCategories(CATALOG_OLD).size).toBe(0)
  })

  it('says nothing about its placeholder marketplace types', () => {
    const item = CATALOG_ON.find((c) => c.category === OTHER_CLOTHING)
    expect(mappingText(item, ['amazon', 'flipkart'])).toBeNull()
    expect(unmappedText(item, ['amazon', 'flipkart'])).toBeNull()
    expect(supportFor(CATALOG_ON, OTHER_CLOTHING, 'amazon')).toBeNull()
    expect(NEVER_SHOWN.test(categoryText(OTHER_CLOTHING, null))).toBe(false)
  })
})

describe('what is sent', () => {
  const guided = (over: Partial<GuidedValues> = {}): GuidedValues => ({ ...emptyGuided(), sku: 'TT-1', title: 'Ribbed tank top', category: OTHER_CLOTHING, productType: 'Tank tops', ...over })
  const saved = (over: Partial<Schema<'ProductOut'>> = {}) =>
    toEditDraft({ id: 'p1', sku: 'TT-1', title: 'Ribbed tank top', status: 'active', category: OTHER_CLOTHING, product_type: 'tank_tops', attributes: {}, ...over } as Schema<'ProductOut'>)

  it('a new product saves the words in short form, and no other product sends the field', () => {
    expect(validateGuided(guided(), ['tshirts', OTHER_CLOTHING])).toEqual({})
    expect(toProductCreate(guided())).toMatchObject({ category: OTHER_CLOTHING, product_type: 'tank_tops' })
    expect('product_type' in toProductCreate(guided({ category: 'tshirts' }))).toBe(false)
    expect('product_type' in toProductCreate(guided({ category: '', productType: '', kuinnSuggests: true }))).toBe(false)
  })

  it('bad words are named on the category field before anything is sent', () => {
    expect(validateGuided(guided({ productType: 't' })).category).toBe(OWN_WORDS_MSG.short)
    expect(validateGuided(guided({ productType: 'टैंक टॉप' })).category).toBe(OWN_WORDS_MSG.english)
    expect(validateGuided(guided({ productType: '' })).category).toBe(OWN_WORDS_MSG.short)
  })

  it('a draft kept from before this field opens without it', () => {
    const { productType: _, ...old } = guided({ category: 'tshirts' })
    expect(reviveGuided(old)?.productType).toBe('')
  })

  it('an edit sends the words only when they changed, and clears them with the category', () => {
    const base = saved()
    expect(buildPatch(base, { ...base, productType: 'Tank tops' }, false)).toEqual({})
    expect(buildPatch(base, { ...base, productType: 'Crop tops' }, false)).toEqual({ product_type: 'crop_tops' })
    expect(buildPatch(base, { ...base, category: 'tshirts', productType: '' }, false)).toEqual({ category: 'tshirts', product_type: null })
    const plain = saved({ category: 'tshirts', product_type: undefined })
    expect(buildPatch(plain, { ...plain, category: 'jeans' }, false)).toEqual({ category: 'jeans' })
    expect(buildPatch(plain, { ...plain, category: OTHER_CLOTHING, productType: 'Vests' }, false)).toEqual({ category: OTHER_CLOTHING, product_type: 'vests' })
  })

  it('an old product without a category takes words; one saved without words still saves', () => {
    const none = saved({ category: null, product_type: null })
    expect(validateEdit(none, false).category).toBe('Choose a category.')
    expect(validateEdit({ ...none, category: OTHER_CLOTHING, productType: 'x' }, false).category).toBe(OWN_WORDS_MSG.short)
    expect(validateEdit({ ...none, category: OTHER_CLOTHING, productType: 'vests' }, false).category).toBeUndefined()
    expect(validateEdit(saved({ product_type: null }), false).category).toBeUndefined()
  })

  it('the server’s own sentence about the words lands on the category field', () => {
    const err = { status: 422, type: 'VALIDATION_FAILED', details: [{ loc: ['body', 'product_type'], msg: 'From the server.' }] }
    expect(mapCreateErrors(err, guided())).toEqual({ fields: { category: 'From the server.' }, unmapped: false })
    expect(mapPatchErrors(err, saved())).toEqual({ fields: { category: 'From the server.' }, unmapped: false })
  })

  it('keeps the words with the category when someone else saved first', () => {
    const base = saved({ category: 'tshirts', product_type: null })
    const mine = { ...base, category: OTHER_CLOTHING, productType: 'Vests' }
    expect(rebaseDraft(base, mine, saved({ category: 'jeans', product_type: null }))).toMatchObject({ category: OTHER_CLOTHING, productType: 'Vests' })
    expect(rebaseDraft(base, base, saved())).toMatchObject({ category: OTHER_CLOTHING, productType: 'tank_tops' })
  })
})
