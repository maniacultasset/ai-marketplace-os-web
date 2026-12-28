/**
 * Kuinn sends no stock to Amazon or Flipkart. The send step and "Live but cannot be bought" say so,
 * and name the seller's next step: the quantity in the marketplace's own seller site. The real
 * route tree over a fake API.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { installFetch, json, jwt } from '@/test/fake-api'
import { resolution } from '@/test/resolution-fixtures'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver
Element.prototype.scrollIntoView ??= () => {}

const { routeTree } = await import('@/routeTree.gen')

const AT = '2026-12-09T09:00:00Z'
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 50, next_cursor: null } })
const NO_STOCK = 'Kuinn does not send stock.'
const wait = { timeout: 4_000 }
const text = () => document.body.textContent ?? ''

const approved = { status: 'approved', display_state: 'ready_to_list', approved_version_id: 'v1' }
const notSold = { status: 'published', display_state: 'published', marketplace_state: 'inactive', approved_version_id: 'v1', external_id: 'B0C9X12345', live_url: 'https://www.amazon.in/dp/B0C9X12345' }

function open(path: string, listing: Record<string, unknown>, paused = false) {
  const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
  const row: Record<string, unknown> = {
    id: 'l1',
    product_id: 'p1',
    marketplace: 'amazon',
    marketplace_state: 'not_submitted',
    status_reason: null,
    needs_you_count: 0,
    external_id: null,
    live_url: null,
    current_version_id: 'v1',
    approved_version_id: null,
    category: 'kurta_sets',
    can_approve: true,
    validation: { passed: true, listing_version_id: 'v1', blocking_count: 0, warning_count: 0, stages: [] },
    content: { version: 1, category: 'kurta_sets', images: [{ url: 'https://img.example/1.jpg', role: 'main', position: 0 }], claims: [], attributes: {}, keywords: { search_terms: [], backend_keywords: [] }, content: { title: 'Kurta set', bullets: ['Soft cotton'], description: 'A kurta set.' } },
    created_at: AT,
    updated_at: AT,
    status_changed_at: AT,
    ...listing,
  }
  const product = { id: 'p1', sku: 'K-1', title: 'Kurta set', status: 'active', category: 'kurta_sets', product_type: 'kurta_sets', attributes: {}, mrp: null, selling_price: null, created_at: AT, updated_at: AT }
  const sent = { id: 's1', attempt: 1, created_at: AT, sent_at: AT, resolved_at: null, outcome: 'accepted', operation: 'create', listing_version_id: 'v1', requested_by_user_id: 'u1', items: [{ listing_item_id: 'i1', marketplace_state: row.marketplace_state, seller_sku: 'K-1' }] }
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { amazon_publishing_enabled: !paused } }, { ETag: 'W/"1"' }),
    'GET /listings/l1': () => json(200, row, { ETag: 'W/"1"' }),
    'GET /listings': () => json(200, page([row])),
    'GET /listings/l1/status': () => json(200, { status: row.status, status_reason: null, marketplace_state: row.marketplace_state, status_changed_at: AT }),
    'GET /listings/l1/submissions': () => json(200, page(row.status === 'published' ? [sent] : [])),
    'GET /listings/l1/history': () => json(200, page([])),
    'GET /listings/l1/versions': () => json(200, page([])),
    'GET /listings/l1/preview': () => json(200, { items: [], report: { errors: [] }, product_type: 'KURTA' }),
    'GET /listings/l1/resolution': () => json(200, resolution(row.status === 'published' ? { state: 'live' } : { attempts: [] })),
    'GET /products/p1': () => json(200, product, { ETag: 'W/"1"' }),
    'GET /products': () => json(200, page([product])),
    'GET /rules': () => json(200, page([])),
    'GET /issues': () => json(200, page([])),
    'GET /tasks': () => json(200, page([])),
  })
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }), context: { queryClient } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

/** Says it, then the quantity in this seller site, then the price; and promises no time. */
function stockFirst(words: string, site: string) {
  expect(words).toContain(NO_STOCK)
  expect(words).toContain(`add the quantity for each SKU in ${site}`)
  expect(words.indexOf('quantity')).toBeLessThan(words.indexOf('price'))
  expect(words).not.toMatch(/within a day|often clears/)
}

beforeEach(() => {
  vi.stubGlobal('scrollTo', () => {})
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('the send step', () => {
  it('says Kuinn does not send stock, and where to add it once the listing is on Amazon', async () => {
    open('/listings/l1/review', approved)
    await waitFor(() => expect(screen.getByTestId('publish').textContent).toBe('Send to Amazon'), wait)
    expect(text()).toContain('Kuinn does not send stock. Once a new listing is on Amazon, add the quantity for each SKU in Seller Central.')
  })

  it('names Flipkart’s own seller site for a Flipkart listing', async () => {
    open('/listings/l1/review', { ...approved, marketplace: 'flipkart' })
    await waitFor(() => expect(screen.getByTestId('publish').textContent).toBe('Send to Flipkart'), wait)
    expect(text()).toContain('Kuinn does not send stock. Once a new listing is on Flipkart, add the quantity for each SKU in Flipkart Seller Hub.')
    expect(text()).not.toContain('Seller Central')
  })

  it('does not ask for stock again when a listing that is on Amazon already is sent again', async () => {
    open('/listings/l1/review', { ...approved, external_id: 'B0C9X12345' })
    await waitFor(() => expect(screen.getByTestId('publish')).toBeTruthy(), wait)
    expect(text()).not.toContain(NO_STOCK)
  })

  it('says nothing about sending while sending is paused', async () => {
    open('/listings/l1/review', approved, true)
    await screen.findByText('Approved for Amazon.', {}, wait)
    await waitFor(() => expect(screen.queryByTestId('publish')).toBeNull(), wait)
    expect(text()).not.toContain(NO_STOCK)
  })
})

describe('Live but cannot be bought', () => {
  const hero = () => screen.getByTestId('live-hero')

  it('Live page: stock in Seller Central comes first, then the price and listing problems', async () => {
    open('/listings/l1/live', notSold)
    await waitFor(() => expect(hero().dataset.state).toBe('not-buyable'), wait)
    await waitFor(() => expect(hero().textContent).toContain('cannot be bought yet'), wait)
    stockFirst(hero().textContent ?? '', 'Seller Central')
    // The button it points to is on this page.
    expect(hero().textContent).toContain('Then check status here.')
    expect(screen.getByTestId('refresh-status')).toBeTruthy()
  })

  it('Live page: "What Kuinn did" names the same next step', async () => {
    open('/listings/l1/live', notSold)
    await screen.findByText('On Amazon, but cannot be bought yet', {}, wait)
    expect(text()).toContain('Kuinn’s part is done, but Kuinn does not send stock. Check the quantity in Seller Central first.')
  })

  it('Live page: a Flipkart listing names Flipkart Seller Hub', async () => {
    open('/listings/l1/live', { ...notSold, marketplace: 'flipkart', external_id: 'F1', live_url: null })
    await waitFor(() => expect(hero().dataset.state).toBe('not-buyable'), wait)
    await waitFor(() => expect(hero().textContent).toContain('cannot be bought yet'), wait)
    stockFirst(hero().textContent ?? '', 'Flipkart Seller Hub')
    expect(hero().textContent).not.toContain('Seller Central')
  })

  it('product page: the marketplace card says the same, and points to no button it does not have', async () => {
    open('/products/p1', notSold)
    const line = await screen.findByTestId('not-buyable-amazon', {}, wait)
    stockFirst(line.textContent ?? '', 'Seller Central')
    expect(line.textContent).not.toContain('check status here')
  })
})
