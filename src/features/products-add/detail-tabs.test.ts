import { describe, expect, it } from 'vitest'
import { DETAIL_TABS, detailSearch } from './detail-tabs'

describe('product page deep links (prod QA 9 Nov, item 13)', () => {
  it('opens every tab by ?tab=, Validation included; an unknown tab falls back to Overview', () => {
    expect(detailSearch.parse({ tab: 'validation' })).toEqual({ tab: 'validation' })
    expect(detailSearch.parse({ tab: 'activity' })).toEqual({ tab: 'activity' })
    expect(detailSearch.parse({ tab: 'nope' })).toEqual({ tab: undefined })
  })

  it('puts Content and Checks after Marketplaces; the ids in the URL never change', () => {
    expect(DETAIL_TABS).toEqual(['overview', 'variants', 'media', 'marketplaces', 'content', 'validation', 'activity'])
  })

  it('?ask=photo opens the question about a photo; any other value is dropped', () => {
    expect(detailSearch.parse({ tab: 'media', ask: 'photo' })).toEqual({ tab: 'media', ask: 'photo' })
    expect(detailSearch.parse({ ask: 'x' })).toEqual({ ask: undefined })
  })

  it('opens the editor at the barcode or an attribute by ?edit=; a malformed value is dropped', () => {
    expect(detailSearch.parse({ edit: 'barcode' })).toEqual({ edit: 'barcode' })
    expect(detailSearch.parse({ edit: 'sleeve_length' })).toEqual({ edit: 'sleeve_length' })
    expect(detailSearch.parse({ edit: 'mrp' })).toEqual({ edit: 'mrp' })
    expect(detailSearch.parse({ edit: 'selling_price' })).toEqual({ edit: 'selling_price' })
    expect(detailSearch.parse({ edit: 'Price!' })).toEqual({ edit: undefined })
    expect(detailSearch.parse({ edit: '../x' })).toEqual({ edit: undefined })
  })
})
