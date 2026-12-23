import { describe, expect, it } from 'vitest'
import { cleanProductsSearch, productsSearchSchema } from './products-search'

describe('Products filters in the URL', () => {
  it('reads every filter Home links with', () => {
    expect(productsSearchSchema.parse({ status: 'needs-you', marketplace: 'amazon', category: 'tshirts', q: 'kurta' })).toEqual({
      status: 'needs-you',
      marketplace: 'amazon',
      category: 'tshirts',
      q: 'kurta',
    })
  })

  it('reads the listing bucket a Home tile opens', () => {
    expect(productsSearchSchema.parse({ listing: 'ready_to_approve' })).toEqual({ listing: 'ready_to_approve' })
    expect(productsSearchSchema.parse({ listing: 'draft' })).toEqual({})
    // the marketplace cards' own numbers
    for (const listing of ['fully_live', 'partly_live', 'approved'] as const) {
      expect(productsSearchSchema.parse({ listing, marketplace: 'amazon' })).toEqual({ listing, marketplace: 'amazon' })
    }
    expect(cleanProductsSearch({ listing: 'live', status: undefined })).toEqual({ listing: 'live' })
  })

  it('drops a bad value instead of failing the page', () => {
    expect(productsSearchSchema.parse({ status: 'nope', marketplace: 'myntra', category: 'Bad Slug!', q: 'x'.repeat(201) })).toEqual({})
  })

  it('keeps the URL short: empty values and "All" are left out', () => {
    expect(cleanProductsSearch({ status: undefined, marketplace: undefined, category: '', q: '  ' })).toEqual({})
    expect(cleanProductsSearch({ status: 'live', q: 'k' })).toEqual({ status: 'live', q: 'k' })
  })

  it('keeps the drafting run, and drops a value that is no run id', () => {
    const batch = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
    expect(cleanProductsSearch(productsSearchSchema.parse({ batch, q: 'k' }))).toEqual({ batch, q: 'k' })
    expect(productsSearchSchema.parse({ batch: 'nope' })).toEqual({})
  })

  it('reads the Archived view', () => {
    expect(productsSearchSchema.parse({ status: 'archived' })).toEqual({ status: 'archived' })
    expect(cleanProductsSearch({ status: 'archived', q: '' })).toEqual({ status: 'archived' })
  })
})
