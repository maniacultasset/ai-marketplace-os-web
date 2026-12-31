/** A photo removed from a product: whose listing makes the page say that Amazon keeps its copy. */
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
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver
Element.prototype.scrollIntoView ??= () => {}

const { routeTree } = await import('@/routeTree.gen')

const AT = '2026-12-09T09:00:00Z'
const NOTE =
  'Removed in Kuinn. Amazon keeps a photo until you remove it there. After your next update, open the photos in Seller Central and remove the one that is too many. The last photo can show twice.'
const I1 = '33333333-3333-4333-8333-333333333331'
const I2 = '33333333-3333-4333-8333-333333333332'
const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 50, next_cursor: null } })
const photo = (image_id: string, over: object) => ({ image_id, slot: 'secondary', position: 1, status: 'ready', origin: 'seller', compliance_status: 'passed', ...over })
const product = { id: 'p1', sku: 'KS-1', title: 'Cotton kurta', status: 'active', category: 'kurtas', attributes: {}, mrp: '1299.00', selling_price: '999.00', created_at: AT, updated_at: AT }
const listing = { id: 'l1', product_id: 'p1', marketplace: 'amazon', status: 'published', marketplace_state: 'live', current_version_id: 'v1', approved_version_id: 'v1', created_at: AT, updated_at: AT, status_changed_at: AT }
const sent = { id: 's1', attempt: 1, listing_version_id: 'v1', operation: 'create', outcome: 'live', items: [], created_at: AT, requested_by_user_id: 'u1' }

beforeEach(() => {
  vi.stubGlobal('scrollTo', () => {})
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

async function removeOne(over: { listing?: object | null; sent?: object[] | null; refused?: boolean } = {}) {
  let ids = [I1, I2]
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: {} }, { ETag: 'W/"1"' }),
    'GET /products/p1': () => json(200, { ...product, images: ids.map((i) => `11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/images/${i}`), image_details: ids.map((i, n) => photo(i, n ? {} : { slot: 'main', position: 0 })) }, { ETag: 'W/"1"' }),
    [`DELETE /images/${I2}`]: () => {
      if (over.refused) return envelope(409, 'INVALID_STATUS_TRANSITION', 'This photo is in use.')
      ids = [I1]
      return new Response(null, { status: 204 })
    },
    'GET /products': () => json(200, page([])),
    'GET /listings': () => json(200, page(over.listing === null ? [] : [{ ...listing, ...over.listing }])),
    'GET /listings/l1/submissions': () => (over.sent === null ? envelope(422, 'VALIDATION_FAILED') : json(200, page(over.sent ?? [sent]))),
    'GET /issues': () => json(200, page([])),
  })
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ['/products/p1?tab=media'] }), context: { queryClient } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  const user = userEvent.setup()
  await waitFor(() => expect(screen.getAllByTestId('image-row')).toHaveLength(2), { timeout: 10_000 })
  await waitFor(() => expect(queryClient.isFetching()).toBe(0), { timeout: 10_000 })
  // Nothing is removed yet.
  expect(screen.queryByTestId('photo-removed-note')).toBeNull()
  await user.click(screen.getAllByTestId('image-delete').at(-1)!)
  await user.click(await screen.findByTestId('image-delete-confirm'))
  if (!over.refused) await waitFor(() => expect(screen.getAllByTestId('image-row')).toHaveLength(1), { timeout: 10_000 })
  await waitFor(() => expect(queryClient.isFetching()).toBe(0), { timeout: 10_000 })
}

it.each([
  ['for sale', {}],
  ['on Amazon, not for sale', { listing: { marketplace_state: 'inactive' } }],
  ['for sale, with a newer text not sent yet', { listing: { status: 'needs_review' } }],
])('a sent listing that is %s: says what to do about the photo Amazon keeps', async (_, over) => {
  await removeOne(over)
  expect((await screen.findByTestId('photo-removed-note')).textContent).toBe(NOTE)
}, 20_000)

it.each([
  ['no listing', { listing: null }],
  ['a listing never sent', { listing: { status: 'approved', marketplace_state: 'not_submitted' }, sent: [] }],
  ['a listing Amazon refused', { listing: { status: 'failed', marketplace_state: 'rejected' }, sent: [{ ...sent, outcome: 'rejected' }] }],
  ['a listing removed from Amazon', { listing: { marketplace_state: 'removed' } }],
  ['a listing on Flipkart', { listing: { marketplace: 'flipkart' } }],
  ['a brought in listing, whose photos Kuinn never sends', { sent: [{ ...sent, operation: 'patch' }] }],
  ['sends that could not be read', { sent: null }],
  ['a photo that could not be removed', { refused: true }],
])('%s: not said', async (_, over) => {
  await removeOne(over)
  expect(screen.queryByTestId('photo-removed-note')).toBeNull()
  expect(document.body.textContent).not.toContain('Removed in Kuinn')
}, 20_000)
