/** `/products/$productId?check=fit` (a research's "Check fit"): the detail read from a photo, on its Confirm, with the editor closed. */
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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
const IMAGE = '33333333-3333-4333-8333-333333333331'
const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 50, next_cursor: null } })
const fact = (key: string, value: string, confirmed = false) => ({ key, value, confidence: 0.92, image_id: IMAGE, confirmed, confirmed_at: confirmed ? AT : null })
const product = (facts: ReturnType<typeof fact>[]) => ({ id: 'p1', sku: 'KS-1', title: 'Cotton kurta', status: 'active', category: 'kurtas', attributes: Object.fromEntries(facts.map((f) => [f.key, f.value])), photo_facts: facts, created_at: AT, updated_at: AT })

function open(path: string, facts: ReturnType<typeof fact>[]) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: {} }, { ETag: 'W/"1"' }),
    'GET /products/p1': () => json(200, product(facts), { ETag: 'W/"1"' }),
    'PATCH /products/p1': () => json(200, product(facts.map((f) => (f.key === 'fit' ? { ...f, confirmed: true, confirmed_at: AT } : f))), { ETag: 'W/"2"' }),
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
  return { router, ...api }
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

describe('a link to a detail that Kuinn read from a photo', () => {
  it('puts the focus on its Confirm, once, with the editor closed, and the press confirms it', async () => {
    const { router, calls } = open('/products/p1?check=fit', [fact('sleeve_length', '3/4 sleeve'), fact('fit', 'regular')])
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Confirm fit: Regular'), { timeout: 10_000 })
    expect(within(screen.getByTestId('photo-facts')).getAllByTestId('photo-fact-confirm')).toContain(document.activeElement)
    expect(screen.getByTestId('header-edit')).toBeTruthy()
    // The key leaves the address, so Back or a reload never moves the focus again.
    await waitFor(() => expect(router.state.location.search).toEqual({}))
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ confirm_attributes: ['fit'] }))
    await waitFor(() => expect(document.querySelector('[data-fact-key="fit"]')?.getAttribute('data-fact-status')).toBe('confirmed'))
  }, 20_000)

  it('one that was confirmed in between: the focus goes to its line', async () => {
    open('/products/p1?check=fit', [fact('sleeve_length', '3/4 sleeve'), fact('fit', 'regular', true)])
    await waitFor(() => expect(document.activeElement?.getAttribute('data-fact-key')).toBe('fit'), { timeout: 10_000 })
  }, 20_000)

  it('one that was rejected in between: the focus goes to the list', async () => {
    open('/products/p1?check=fit', [fact('sleeve_length', '3/4 sleeve')])
    await waitFor(() => expect(document.activeElement?.textContent).toBe('From photos'), { timeout: 10_000 })
  }, 20_000)
})
