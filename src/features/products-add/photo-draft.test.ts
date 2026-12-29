import { describe, expect, it } from 'vitest'
import { emptyGuided, toProductCreate } from './guided-model'
import { draftClash, sameDetails, type DraftAnswer } from './photo-draft'

const asked = { storageKey: 'k', title: 'Denim jacket', category: 'jeans', colour: 'Magenta' }
const answer = (over: object = {}, status: 'checked' | 'failed' | 'unavailable' | 'queued' = 'checked'): DraftAnswer => ({
  asked,
  check: {
    check_id: 'c1',
    status,
    photo_match: status === 'checked' ? { status: 'mismatch', colour: 'Magenta', product_match: 0.95, colour_match: 0.04, seen_colour: 'blue', reason: 'The photo shows blue jeans.', question: null, checked_at: '2026-12-28T10:00:00Z', kept: false, kept_at: null, kept_by_user_id: null, ...over } : null,
  },
})

describe('the question of a check before the save', () => {
  it('is the one the saved product would ask, with the same one-press colour', () => {
    expect(draftClash(answer())).toMatchObject({ about: 'colour', typed: 'Magenta', seen: 'blue', changeTo: 'Blue', field: 'color', slot: 'main' })
  })
  it('asks about the product first: blue jeans typed as a magenta jacket', () => {
    expect(draftClash(answer({ product_match: 0.05 }))).toMatchObject({ about: 'product', reason: 'The photo shows blue jeans.', changeTo: null, field: 'title' })
  })
  it('says nothing for an agreeing, an unsure, a failed, a switched off or a missing answer', () => {
    for (const a of [answer({ status: 'match' }), answer({ status: 'unsure' }), answer({}, 'failed'), answer({}, 'unavailable'), answer({}, 'queued'), { asked, check: null }, undefined]) expect(draftClash(a)).toBeNull()
  })
})

describe('with no colour known', () => {
  it('asks about the product only', () => {
    const none = { ...answer({ colour: null, colour_match: null, product_match: 0.05 }), asked: { ...asked, colour: '' } }
    expect(draftClash(none)).toMatchObject({ about: 'product', typed: null, changeTo: null, field: 'title' })
  })
  it('a product kept then is not asked about in a colour chosen later; that colour still is', () => {
    expect(draftClash(answer({ product_match: 0.05, colour_match: 0.95 }), true)).toBeNull()
    expect(draftClash(answer({ product_match: 0.05, colour_match: null }), true)).toBeNull()
    expect(draftClash(answer({ product_match: 0.05 }), true)).toMatchObject({ about: 'colour', typed: 'Magenta', changeTo: 'Blue' })
  })
})

describe('a kept photo', () => {
  const values = { ...emptyGuided(), title: 'Denim jacket', sku: 'A-1', category: 'jeans', attrs: { ...emptyGuided().attrs, color: 'Magenta' } }
  const uploads = { id: 'p1', images: [{ storage_key: 'k', slot: 'main' as const }], kept: { checkId: 'c1', category: 'jeans', colour: ' magenta ' } }
  it('goes with the create for the same colour and type, whatever the name is now', () => {
    expect(toProductCreate({ ...values, title: 'Another name' }, uploads).kept_photo_check).toBe('c1')
  })
  it('is not sent for another colour or type, or without its photo', () => {
    expect(toProductCreate({ ...values, attrs: { ...values.attrs, color: 'Blue' } }, uploads)).not.toHaveProperty('kept_photo_check')
    expect(toProductCreate({ ...values, category: 'tshirts' }, uploads)).not.toHaveProperty('kept_photo_check')
    expect(toProductCreate(values)).not.toHaveProperty('kept_photo_check')
  })
  it('kept before a colour was known goes with any colour of the same type, and a later keep of a colour with that one', () => {
    const before = { ...uploads, kept: { checkId: 'c1', category: 'jeans', colour: '', anyColour: 'c1' } }
    expect(toProductCreate(values, before).kept_photo_check).toBe('c1')
    expect(toProductCreate({ ...values, category: 'tshirts' }, before)).not.toHaveProperty('kept_photo_check')
    const both = { ...uploads, kept: { checkId: 'c2', category: 'jeans', colour: 'Magenta', anyColour: 'c1' } }
    expect(toProductCreate(values, both).kept_photo_check).toBe('c2')
    expect(toProductCreate({ ...values, attrs: { ...values.attrs, color: 'Rust' } }, both).kept_photo_check).toBe('c1')
  })
  it('belongs to the seller’s own words too', () => {
    const own = { ...values, category: 'other_clothing', productType: 'Tank tops' }
    const kept = { ...uploads, kept: { ...uploads.kept, category: 'other_clothing', productType: 'tank-tops' } }
    expect(toProductCreate(own, kept).kept_photo_check).toBe('c1')
    expect(toProductCreate({ ...own, productType: 'jacket' }, kept)).not.toHaveProperty('kept_photo_check')
  })
})

it('a colour is the same in other letters and spaces', () => {
  expect(sameDetails({ colour: 'Sky  Blue', category: 'jeans' }, { colour: 'sky blue ', category: 'jeans' })).toBe(true)
  expect(sameDetails({ colour: 'Blue', category: 'jeans' }, { colour: 'Blue', category: 'shirts' })).toBe(false)
  // With none chosen, the one the name says counts, as on the server.
  expect(sameDetails({ colour: 'Blue', category: 'jeans' }, { colour: '', title: 'Slim blue jeans', category: 'jeans' })).toBe(true)
  expect(sameDetails({ colour: '', title: 'Slim jeans', category: 'jeans' }, { colour: '', title: 'Slim blue jeans', category: 'jeans' })).toBe(false)
})
