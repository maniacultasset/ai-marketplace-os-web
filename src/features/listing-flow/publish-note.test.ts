/**
 * W3C-42: the backend's `publishable` as a calm label only. Amazon T-shirts and kurta read
 * publishable=false (api_validated) and still publish while the backend's guard is off, so nothing
 * here may hide, block or contradict their Publish.
 */
import { describe, expect, it } from 'vitest'
import { BUILT } from '@/api/capabilities'
import type { CatalogCategory } from '@/features/products/catalog-categories'
import { DRAFT_SCORE_ONLY, labelPublishOpen, publishNote, publishNotes } from './publish-note'
import { publishGate } from './publishing'

const mp = (marketplace: 'amazon' | 'flipkart', support_level: 'unsupported' | 'api_validated' | 'live_tested', publishable: boolean) => ({
  marketplace,
  product_type: 'X',
  product_type_name: 'X',
  template_version: 3,
  support_level,
  publishable,
})
const CATALOG: CatalogCategory[] = [
  { category: 'tshirts', label: 'T-shirts', enabled: true, group: 'topwear', availability: 'draft', marketplaces: [mp('amazon', 'api_validated', false), mp('flipkart', 'unsupported', false)] },
  { category: 'ethnic_wear_kurta_sets', label: 'Kurta sets', enabled: true, group: 'ethnic', availability: 'draft', marketplaces: [mp('amazon', 'api_validated', false)] },
  { category: 'home_decor_lamps', label: 'Lamps', enabled: true, group: 'home', availability: 'not_available', marketplaces: [mp('amazon', 'unsupported', false)] },
  { category: 'jeans', label: 'Jeans', enabled: true, group: 'bottomwear', availability: 'available', marketplaces: [mp('amazon', 'live_tested', true)] },
  { category: 'trousers', label: 'Trousers', enabled: true, group: 'bottomwear', availability: 'draft', marketplaces: [mp('amazon', 'unsupported', false), mp('flipkart', 'unsupported', false)] },
]
const open = () => true
const closed = () => false

describe('W3C-42 publish note', () => {
  it('says nothing for Amazon T-shirts, kurta or lamps while V1 publishing to Amazon is on', () => {
    for (const c of ['tshirts', 'ethnic_wear_kurta_sets', 'home_decor_lamps', 'jeans']) expect(publishNotes(CATALOG, c, ['amazon'], open)).toEqual({})
  })

  it('warns up front where Amazon refuses a category that can be drafted, and only for Amazon', () => {
    expect(publishNotes(CATALOG, 'trousers', ['amazon', 'flipkart'], open)).toEqual({ amazon: 'Draft and score only on Amazon for now' })
    expect(publishNotes(CATALOG, 'tshirts', ['flipkart'], open)).toEqual({})
  })

  it('says "Draft and score only" where publishing to the marketplace is not built and the backend says not publishable', () => {
    expect(DRAFT_SCORE_ONLY).toBe('Draft and score only')
    expect(publishNotes(CATALOG, 'tshirts', ['amazon', 'flipkart'], closed)).toEqual({
      amazon: 'Draft and score only on Amazon for now',
      flipkart: 'Draft and score only on Flipkart for now',
    })
    expect(publishNotes(CATALOG, 'jeans', ['amazon'], closed)).toEqual({})
  })

  it('says nothing for any category while Amazon publishing is paused: the pause is the brand\'s, not the category\'s', () => {
    // The brand read says paused; the label reads only whether publishing is built.
    const paused = () => labelPublishOpen(true)
    const notes = ['tshirts', 'ethnic_wear_kurta_sets', 'home_decor_lamps', 'jeans'].map((c) => publishNotes(CATALOG, c, ['amazon'], paused))
    expect(notes).toEqual([{}, {}, {}, {}])
  })

  it('shows nothing rather than a guess when the backend has no answer', () => {
    expect(publishNote(null, false, 'amazon')).toBeNull()
    expect(publishNotes(null, 'tshirts', ['amazon'], closed)).toEqual({})
    expect(publishNotes(CATALOG, 'sarees', ['amazon'], closed)).toEqual({})
    expect(publishNotes(CATALOG, '', ['amazon'], closed)).toEqual({})
    // An older backend sends no support_level or publishable.
    const older = [{ category: 'tshirts', label: 'T-shirts', enabled: true, marketplaces: [{ marketplace: 'amazon', product_type: 'SHIRT', product_type_name: 'Shirt', template_version: 1 }] }] as unknown as CatalogCategory[]
    expect(publishNotes(older, 'tshirts', ['amazon'], closed)).toEqual({})
  })

  it('leaves the publish gate as it was: it reads no category and no publishable', () => {
    const on = { paused: false, known: true }
    expect(publishGate('amazon', on, BUILT['listings.publish'])).toEqual({ paused: false, publishBuilt: BUILT['listings.publish'] })
    expect(publishGate.length).toBe(3)
  })

  it('closes the label only where publishing is not built; a pause or a pending brand read never does', () => {
    expect(labelPublishOpen(true)).toBe(true)
    expect(labelPublishOpen(false)).toBe(false)
  })
})
