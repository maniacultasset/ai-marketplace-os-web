/** `/products/$productId?edit=mrp` (the Inbox's "Add the MRP"): the editor opens with that field in focus. */
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { installFetch, json, jwt } from '@/test/fake-api'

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

function open(path: string) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: {} }, { ETag: 'W/"1"' }),
    'GET /products/p1': () =>
      json(200, { id: 'p1', sku: 'KS-1', title: 'Cotton kurta', status: 'active', category: 'kurtas', attributes: {}, created_at: AT, updated_at: AT }, { ETag: 'W/"1"' }),
    'GET /products': () => json(200, page([])),
    'GET /listings': () => json(200, page([])),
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

beforeEach(() => {
  vi.stubGlobal('scrollTo', () => {})
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('a link to a price on the product', () => {
  it.each([
    ['mrp', 'MRP'],
    ['selling_price', 'Selling price'],
  ])('?edit=%s opens the editor with that field in focus, once', async (field, label) => {
    const router = open(`/products/p1?edit=${field}`)
    await waitFor(() => expect(document.activeElement?.id).toBe(`e-${field}`), { timeout: 10_000 })
    expect(document.activeElement?.tagName).toBe('INPUT')
    expect(screen.getByLabelText(new RegExp(`^${label}`))).toBe(document.activeElement)
    // The key leaves the address, so Back or a reload never opens the editor again.
    await waitFor(() => expect(router.state.location.search).toEqual({}))
  }, 20_000)
})
