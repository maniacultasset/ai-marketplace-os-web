/** A price saved on a product whose listing Amazon has: which listings make the page say that Amazon keeps the old one. */
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt } from '@/test/fake-api'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
const toast = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }))
vi.mock('@/lib/toast', async (orig) => ({ ...(await orig<typeof import('@/lib/toast')>()), toast }))
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver
Element.prototype.scrollIntoView ??= () => {}

const { routeTree } = await import('@/routeTree.gen')

const AT = '2026-12-09T09:00:00Z'
const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 50, next_cursor: null } })
const product = { id: 'p1', sku: 'KS-1', title: 'Cotton kurta', status: 'active', category: 'kurtas', attributes: {}, mrp: '1299.00', selling_price: '999.00', created_at: AT, updated_at: AT }
const listing = { id: 'l1', product_id: 'p1', marketplace: 'amazon', status: 'published', marketplace_state: 'live', current_version_id: 'v1', approved_version_id: 'v1', created_at: AT, updated_at: AT, status_changed_at: AT }
const sent = { id: 's1', attempt: 1, listing_version_id: 'v1', operation: 'create', outcome: 'live', items: [], created_at: AT, requested_by_user_id: 'u1' }
const size = (id: string, own: object) => ({ ...product, id, sku: `KS-1-${id}`, parent_product_id: 'p1', mrp: null, selling_price: null, ...own })
const OWN = { mrp: '999.00', selling_price: '799.00' }
const priceError = { id: 'i1', listing_id: 'l1', marketplace: 'amazon', status: 'open', severity: 'error', field_path: 'facts.selling_price', error_code: 'X', first_seen_at: AT, last_seen_at: AT }

beforeEach(() => {
  vi.stubGlobal('scrollTo', () => {})
  toast.success.mockReset()
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

async function saveNewPrice(over: { listing?: object | null; sent?: object[] | null; issues?: object[] | null; sizes?: object[] | null; more?: boolean }) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: {} }, { ETag: 'W/"1"' }),
    'GET /products/p1': () => json(200, product, { ETag: 'W/"1"' }),
    'PATCH /products/p1': () => json(200, { ...product, selling_price: '899.00', updated_at: '2026-12-10T09:00:00Z' }, { ETag: 'W/"2"' }),
    'GET /products': () =>
      over.sizes === null
        ? envelope(422, 'VALIDATION_FAILED')
        : json(200, over.more ? { data: over.sizes ?? [], page: { has_more: true, limit: 50, next_cursor: 'c2' } } : page(over.sizes ?? [])),
    'GET /listings': () => json(200, page(over.listing === null ? [] : [{ ...listing, ...over.listing }])),
    'GET /listings/l1/submissions': () => (over.sent === null ? envelope(422, 'VALIDATION_FAILED') : json(200, page(over.sent ?? [sent]))),
    'GET /issues': () => (over.issues === null ? envelope(422, 'VALIDATION_FAILED') : json(200, page(over.issues ?? []))),
  })
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ['/products/p1?edit=selling_price'] }), context: { queryClient } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  const user = userEvent.setup()
  const field = await waitFor(() => {
    const el = document.getElementById('e-selling_price') as HTMLInputElement | null
    if (!el) throw new Error('the editor is not open')
    return el
  }, { timeout: 10_000 })
  await waitFor(() => expect(queryClient.isFetching()).toBe(0), { timeout: 10_000 })
  await user.clear(field)
  await user.type(field, '899')
  await user.click(screen.getAllByRole('button', { name: /^Save/ })[0]!)
  await waitFor(() => expect(toast.success).toHaveBeenCalled())
  return { title: toast.success.mock.calls[0]![0] as string, ...api }
}

it.each([
  ['for sale', {}],
  ['on Amazon, not for sale', { listing: { marketplace_state: 'inactive' } }],
  ['for sale, with a newer text not sent yet', { listing: { status: 'needs_review' } }],
  ['for sale in sizes, one of them at the style’s price', { sizes: [size('s', OWN), size('m', { mrp: '999.00' })] }],
])('a sent listing that is %s: Amazon keeps the old price', async (_, over) => {
  expect((await saveNewPrice(over)).title).toBe('Saved in Kuinn')
}, 20_000)

it.each([
  ['no listing', { listing: null }],
  ['a listing never sent', { listing: { status: 'approved', marketplace_state: 'not_submitted' }, sent: [] }],
  ['a listing Amazon refused', { listing: { status: 'failed', marketplace_state: 'rejected' }, sent: [{ ...sent, outcome: 'rejected' }] }],
  ['a listing Amazon has not confirmed', { listing: { marketplace_state: 'processing' } }],
  ['a listing brought in from Amazon, whose sends carry no price', { sent: [{ ...sent, operation: 'patch', outcome: 'accepted' }] }],
  ['a price Amazon refused', { issues: [priceError] }],
  ['sends that could not be read', { sent: null }],
  ['problems that could not be read', { issues: null }],
  ['a send of a kind this page does not know', { sent: [{ ...sent, operation: 'new_word' }] }],
  ['a style whose sizes all have their own price', { sizes: [size('s', OWN), size('m', OWN)] }],
  ['a style whose sizes only take its MRP', { sizes: [size('s', { selling_price: '799.00' })] }],
  ['sizes that could not be read', { sizes: null }],
  ['sizes that could not be read to the end', { sizes: [], more: true }],
])('%s: today’s words', async (_, over) => {
  expect((await saveNewPrice(over)).title).toBe('Product saved')
}, 20_000)
