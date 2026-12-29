/**
 * `/products/$productId?edit=category` (Similar products' "Choose a category"). The editor cannot change the
 * category of a product with a listing, so there the link leads to "Change" beside the category.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { SENT_REASON } from '@/features/products/recategorize'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'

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
const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 50, next_cursor: null } })
const draft = { id: 'l1', product_id: 'p1', marketplace: 'amazon', status: 'needs_review', status_reason: null, marketplace_state: 'not_submitted', live_url: null, needs_you_count: 0, status_changed_at: AT, created_at: AT, updated_at: AT }

function open(path: string, listings: Handler) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: {} }, { ETag: 'W/"1"' }),
    'GET /products/p1': () =>
      json(200, { id: 'p1', sku: 'KS-1', title: 'Ribbed tank top', status: 'active', category: 'other_clothing', product_type: 'tank_tops', photo_read: null, attributes: {}, created_at: AT, updated_at: AT }, { ETag: 'W/"1"' }),
    'GET /products': () => json(200, page([])),
    'GET /listings': listings,
    'GET /issues': () => json(200, page([])),
  })
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }), context: { queryClient } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return router
}
const editor = () => screen.queryByTestId('e-category')
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 50)))

beforeEach(() => {
  vi.stubGlobal('scrollTo', () => {})
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('a link to the category of a product', () => {
  it('with a draft: the editor stays closed and "Change" has the focus, once', async () => {
    const router = open('/products/p1?edit=category', () => json(200, page([draft])))
    const change = await screen.findByTestId('change-category', {}, { timeout: 10_000 })
    await waitFor(() => expect(document.activeElement).toBe(change))
    expect(change.getAttribute('aria-disabled')).toBeNull()
    expect(editor()).toBeNull()
    await waitFor(() => expect(router.state.location.search).toEqual({}))
  }, 20_000)

  it('the same from another page of the app, where the page itself takes the focus first', async () => {
    const router = open('/products/p1', () => json(200, page([draft])))
    await screen.findByTestId('change-category', {}, { timeout: 10_000 })
    await act(() => router.navigate({ to: '/products/$productId/similar', params: { productId: 'p1' } }))
    await waitFor(() => expect(screen.queryByTestId('change-category')).toBeNull())
    await act(() => router.navigate({ to: '/products/$productId', params: { productId: 'p1' }, search: { edit: 'category' } }))
    await screen.findByTestId('change-category', {}, { timeout: 10_000 })
    await settle()
    expect(document.activeElement).toBe(screen.getByTestId('change-category'))
    expect(editor()).toBeNull()
    expect(router.state.location.search).toEqual({})
  }, 20_000)

  it('with a listing that was sent: "Change" has the focus and says why it cannot', async () => {
    open('/products/p1?edit=category', () => json(200, page([{ ...draft, status: 'published', marketplace_state: 'live' }])))
    const change = await screen.findByTestId('change-category', {}, { timeout: 10_000 })
    await waitFor(() => expect(document.activeElement).toBe(change))
    expect(change.getAttribute('aria-disabled')).toBe('true')
    // The tooltip opens with the focus and adds its own id to the description.
    const said = change.getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)?.textContent)
    expect(said).toContain(SENT_REASON)
    expect((await screen.findByRole('tooltip')).textContent).toContain(SENT_REASON)
    expect(editor()).toBeNull()
  }, 20_000)

  it('with no listing: the editor opens on the category', async () => {
    const router = open('/products/p1?edit=category', () => json(200, page([])))
    await waitFor(() => expect(editor()).toBeTruthy(), { timeout: 10_000 })
    await waitFor(() => expect(document.activeElement).toBe(editor()))
    expect((editor() as HTMLButtonElement).disabled).toBe(false)
    expect(router.state.location.search).toEqual({})
  }, 20_000)

  it('when the listings cannot be read: the editor opens and offers to read them again', async () => {
    open('/products/p1?edit=category', () => envelope(403, 'PERMISSION_DENIED'))
    await waitFor(() => expect(editor()).toBeTruthy(), { timeout: 10_000 })
    expect(screen.queryByTestId('change-category')).toBeNull()
  }, 20_000)
})
