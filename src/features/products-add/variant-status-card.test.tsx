import { cleanup, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProductDetail } from '@/features/products/api'
import type { Product } from './catalog-model'

vi.mock('@tanstack/react-router', async (orig) => ({
  ...(await orig<typeof import('@tanstack/react-router')>()),
  Link: ({ to, params, children, ...rest }: { to: string; params?: Record<string, string>; children: ReactNode }) => (
    <a href={Object.entries(params ?? {}).reduce((h, [k, v]) => h.replace(`$${k}`, v), to)} {...rest}>
      {children}
    </a>
  ),
}))

const { VariantStatusCard } = await import('./product-detail-page')

afterEach(cleanup)

const T0 = '2026-11-16T00:00:00Z'
const base = {
  category: 'ethnic_wear_kurta_sets',
  status: 'draft',
  created_at: T0,
  updated_at: T0,
  identifier_exemption: false,
  brand_name_inherited: false,
  size_chart_read_enabled: false,
  category_suggest_enabled: false,
  photo_reading: false,
  photo_links_pending: false,
  attributes: {},
  images: [],
}
const style = { ...base, id: 'style-1', sku: 'KS-1', title: 'Kurta', parent_product_id: null, attribute_literals: {}, etag: '"v1"' } as unknown as ProductDetail
const variant = (size: string, color?: string): Product =>
  ({
    ...base,
    id: `v-${color ?? ''}-${size}`,
    sku: `KS-1-${color ? `${color.slice(0, 3).toUpperCase()}-` : ''}${size.toUpperCase()}`,
    title: 'Kurta',
    parent_product_id: 'style-1',
    variant_attributes: { size, ...(color ? { color } : {}) },
  }) as unknown as Product
const card = (variants: Product[]) =>
  render(<VariantStatusCard data={{ product: style, parent: null, variants, isVariant: false, variantsPending: false, variantsError: null, retryVariants: () => {} }} />)

describe('VariantStatusCard grid (prod 16 Nov: a size-only family read "Colour: L M S")', () => {
  it('labels a size-only family by size, with no Colour header and a SKU row', () => {
    card(['s', 'm', 'l'].map((s) => variant(s)))
    const grid = screen.getByRole('grid', { name: 'Variants by size' })
    expect(within(grid).queryByText('Colour')).toBeNull()
    expect(within(grid).getByRole('rowheader').textContent).toBe('SKU')
    expect(within(grid).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['', 'S', 'M', 'L'])
  })

  it('keeps the Colour header and a row per colour when the variants carry colours', () => {
    card([variant('s', 'Black'), variant('m', 'Black'), variant('s', 'White')])
    const grid = screen.getByRole('grid', { name: 'Variants by colour and size' })
    expect(within(grid).getByText('Colour')).toBeTruthy()
    expect(within(grid).getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['Black', 'White'])
  })
})
