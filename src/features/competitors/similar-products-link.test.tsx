/** "See similar products" on the page of a product: only for one that is not on Amazon, and only when the server can answer. */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, search: _search, ...rest }: { children: ReactNode; to: string; params?: { productId?: string }; search?: unknown }) => (
    <a href={to.replace('$productId', params?.productId ?? '')} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
  useBlocker: () => ({ status: 'idle' }),
}))
// The page's own parts read a lot more; here only its header counts.
vi.mock('@/features/products-add/product-details', () => ({ ProductDetailsCard: () => null, ProductDetailsEditor: () => null }))

const { ProductDetailPage } = await import('@/features/products-add/product-detail-page')

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const product = (over: object = {}) => ({ id: 'p1', sku: 'S-1', title: 'Black T-shirt', category: 'tshirts', product_type: null, status: 'draft', parent_product_id: null, archived_at: null, images: [], image_details: [], attributes: {}, field_sources: {}, created_at: '2026-12-18T09:00:00Z', updated_at: '2026-12-18T09:00:00Z', ...over })
const listing = (over: object = {}) => ({ id: 'l1', product_id: 'p1', marketplace: 'amazon', status: 'needs_review', marketplace_state: 'not_submitted', display_state: 'needs_review', external_id: null, needs_you_count: 0, created_at: '2026-12-18T09:00:00Z', updated_at: '2026-12-18T09:00:00Z', status_changed_at: '2026-12-18T09:00:00Z', ...over })
const page = (data: unknown[]) => json(200, { data, page: { has_more: false, next_cursor: null, limit: 100 } })
const RESEARCH = 'GET /competitors/products/p1'

function setup(routes: Record<string, Handler>, over: { product?: object; on?: boolean } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const p = product(over.product)
  const api = installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { competitors_enabled: over.on ?? true } }, { ETag: 'W/"1"' }),
    'GET /products/p1': () => json(200, p, { ETag: 'W/"1"' }),
    'GET /products': () => page([p]),
    'GET /listings': () => page([]),
    'GET /issues': () => page([]),
    'GET /marketplaces/accounts': () => page([]),
    [RESEARCH]: () => json(200, { product_id: 'p1', comparables: null, cannot_measure: [], last_refresh: null }),
    ...routes,
  })
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ProductDetailPage productId="p1" tab="activity" />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return api
}
const asked = (calls: { path: string }[]) => calls.filter((c) => c.path === '/competitors/products/p1').length
const settled = async () => {
  await screen.findByTestId('product-title')
  await waitFor(() => expect(queryClient.isFetching()).toBe(0))
}

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('the button on the product page', () => {
  it('a product with no listing: it opens the page of its similar products', async () => {
    setup({})
    expect((await screen.findByRole('link', { name: 'See similar products' })).getAttribute('href')).toBe('/products/p1/similar')
  })

  it('a draft that was never on Amazon keeps it', async () => {
    setup({ 'GET /listings': () => page([listing()]) })
    expect(await screen.findByTestId('see-similar')).toBeTruthy()
  })

  it.each<[string, Record<string, Handler>, { product?: object; on?: boolean }]>([
    ['on Amazon already', { 'GET /listings': () => page([listing({ status: 'published', marketplace_state: 'live', external_id: 'B0OWNSHIRT' })]) }, {}],
    ['listings that could not be read', { 'GET /listings': () => envelope(403, 'PERMISSION_DENIED') }, {}],
    ['a size', {}, { product: { parent_product_id: 'p0' } }],
    ['archived', {}, { product: { archived_at: '2026-12-18T09:00:00Z' } }],
    ['competitors off for the brand', {}, { on: false }],
  ])('%s: no button, and nothing is asked', async (_, routes, over) => {
    const { calls } = setup(routes, over)
    await settled()
    expect(screen.queryByTestId('see-similar')).toBeNull()
    expect(asked(calls)).toBe(0)
  })

  it.each([
    ['a server that does not know the read', () => envelope(404, 'NOT_FOUND', 'Not found.')],
    ['a server that has it off', () => envelope(501, 'NOT_IMPLEMENTED')],
  ])('%s: no button, no message, and it is asked once', async (_, answer) => {
    const { calls } = setup({ [RESEARCH]: answer })
    await waitFor(() => expect(asked(calls)).toBe(1))
    await settled()
    expect(screen.queryByTestId('see-similar')).toBeNull()
    expect(screen.queryByText(/not available/i)).toBeNull()
    expect(asked(calls)).toBe(1)
  })
})
