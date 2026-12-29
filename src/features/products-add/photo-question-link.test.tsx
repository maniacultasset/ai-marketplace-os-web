/** `/products/$productId?tab=media&ask=photo`: where a refused listing leads. The question is on its photo, with the way to the details. */
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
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
const PHOTO = {
  image_id: IMAGE,
  slot: 'main',
  position: 0,
  status: 'ready',
  origin: 'seller',
  compliance_status: 'passed',
  photo_match: { status: 'mismatch', kept: false, colour: 'Magenta', seen_colour: 'grey', product_match: 0.1, colour_match: 0.9, reason: 'The photo shows trousers, not a kurta.', question: null, checked_at: AT },
}
const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 50, next_cursor: null } })

function open(path: string) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: {} }, { ETag: 'W/"1"' }),
    'GET /products/p1': () =>
      json(200, { id: 'p1', sku: 'KS-1', title: 'Cotton kurta', status: 'active', category: 'kurtas', attributes: { color: 'Magenta' }, images: [`11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/images/${IMAGE}`], image_details: [PHOTO], created_at: AT, updated_at: AT }, { ETag: 'W/"1"' }),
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

describe('the way from a refused listing to the question', () => {
  it('puts the focus on the question, and "Change the details" opens the editor on the name', async () => {
    const router = open('/products/p1?tab=media&ask=photo')
    const card = await screen.findByTestId('photo-clash', {}, { timeout: 10_000 })
    await waitFor(() => expect(document.activeElement).toBe(card))
    expect(card.textContent).toContain('This photo may not show your product.')
    expect(card.textContent).toContain('The photo shows trousers, not a kurta.')
    await userEvent.click(screen.getByTestId('photo-clash-details'))
    await waitFor(() => expect((document.activeElement as HTMLInputElement).value).toBe('Cotton kurta'), { timeout: 10_000 })
    expect(router.state.location.search).toEqual({})
  }, 30_000)
})
