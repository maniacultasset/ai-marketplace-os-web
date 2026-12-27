/**
 * One headline number per listing: "Needs you · 4 to fix", the server's count, on every page that
 * sums the listing up. Any other number carries its noun and sits one level down. The real route
 * tree over a fake API: 8 open issues, 4 of them blocking, a question open in the Inbox.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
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
const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const needsYou = { status: 'blocked', status_reason: 'human_task_open', display_state: 'needs_you', needs_you_count: 4 }
const issue = (i: number, severity: 'error' | 'warning', over: Record<string, unknown> = {}) => ({
  id: `0b1c2d3e-0000-4000-8000-00000000000${i}`,
  listing_id: 'l1',
  listing_version_id: 'v1',
  marketplace: 'amazon',
  status: 'open',
  severity,
  source: 'rules_engine',
  error_code: 'MISSING_ATTRIBUTE',
  error_class: 'missing_data',
  retry_class: 'user_action',
  field_path: `attributes.key_${i}`,
  message: `Key ${i} is missing`,
  auto_fixable: false,
  occurrences: 1,
  first_seen_at: AT,
  last_seen_at: AT,
  ...over,
})
const EIGHT = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => issue(i, i <= 4 ? 'error' : 'warning'))

function open(path: string, over: Record<string, unknown> = needsYou, issues: unknown[] = EIGHT, validation: Record<string, unknown> = { passed: false, blocking_count: 6 }) {
  const row = {
    id: 'l1',
    product_id: 'p1',
    marketplace: 'amazon',
    marketplace_state: 'not_submitted',
    current_version_id: 'v1',
    approved_version_id: null,
    category: 'kurtas',
    validation: { listing_version_id: 'v1', warning_count: 0, stages: [], ...validation },
    content: {
      version: 1,
      category: 'kurtas',
      images: [],
      claims: [],
      attributes: {},
      keywords: { search_terms: [], hidden_terms: [] },
      content: { title: 'Cotton kurta set', bullets: ['Soft cotton'], description: 'A kurta set.' },
    },
    created_at: AT,
    updated_at: AT,
    status_changed_at: AT,
    ...over,
  }
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: {} }, { ETag: 'W/"1"' }),
    'GET /products/p1': () =>
      json(200, { id: 'p1', sku: 'KS-1', title: 'Cotton kurta', status: 'active', category: 'kurtas', attributes: {}, created_at: AT, updated_at: AT }, { ETag: 'W/"1"' }),
    'GET /products': () => json(200, page([])),
    'GET /listings': () => json(200, page([row])),
    'GET /listings/l1': () => json(200, row, { ETag: 'W/"1"' }),
    'GET /listings/l1/history': () => json(200, page([])),
    'GET /listings/l1/preview': () => json(200, { items: [], report: { errors: [] }, product_type: 'KURTA' }),
    'GET /listings/l1/resolution': () => json(200, resolution()),
    'GET /rules': () => json(200, page([])),
    'GET /tasks': () => json(200, page([])),
    'GET /issues': (c) => json(200, page(c.query.includes('auto_fixed') || c.query.includes('resolved') ? [] : issues)),
  })
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }), context: { queryClient } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

// The first page of the file loads the route's code: generous, so a busy machine never fails it.
const wait = { timeout: 30_000 }

beforeEach(() => {
  vi.stubGlobal('scrollTo', () => {})
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('one headline number per listing', () => {
  it('Overview: the number once, and under it the reason, not a second count', async () => {
    open('/products/p1')
    const card = await screen.findByTestId('marketplace-card-amazon', {}, wait)
    expect(within(card).getByText('Needs you · 4 to fix')).toBeTruthy()
    expect(within(card).getByTestId('blocked-why-amazon').textContent).toBe('Held by a question. The review shows the next step')
    expect(card.textContent).not.toContain('open issue')
  }, 60_000)

  it('Overview: a block with no open issue says why once, also after the last answer', async () => {
    open('/products/p1', { status: 'blocked', status_reason: 'human_task_open', display_state: 'blocked', needs_you_count: 0 }, [])
    const card = await screen.findByTestId('marketplace-card-amazon', {}, wait)
    await vi.waitFor(() => expect(within(card).getByTestId('blocked-why-amazon').textContent).toBe('Held by a question. The review shows the next step'), wait)
    expect(card.textContent!.split('Held by a question')).toHaveLength(2)
    expect(card.textContent).not.toContain('your answer')
  }, 60_000)

  it('Overview: a listing that does not wait for the seller keeps its issue count', async () => {
    open('/products/p1', { status: 'needs_review', status_reason: null, display_state: 'ready_to_approve', needs_you_count: 0 }, EIGHT.slice(4, 6))
    const card = await screen.findByTestId('marketplace-card-amazon', {}, wait)
    expect(within(card).getByText('Has warnings')).toBeTruthy()
    expect(card.textContent).toContain('2 open issues')
  }, 60_000)

  it('Marketplaces tab: every open issue, and how many of them block', async () => {
    open('/products/p1?tab=marketplaces')
    expect((await screen.findByTestId('marketplace-issues-amazon', {}, wait)).textContent).toBe('8 open, 4 block approval')
  }, 60_000)

  it('Marketplaces tab: the reason wraps, it is never cut', async () => {
    open('/products/p1?tab=marketplaces')
    const card = await screen.findByTestId('marketplace-card-amazon', {}, wait)
    const value = within(card).getByText('Reason').nextElementSibling!
    expect(value.querySelector('.whitespace-normal')?.textContent).toBeTruthy()
  }, 60_000)

  it('Checks tab: one line, with the three counts closed under it', async () => {
    open('/products/p1?tab=validation')
    expect((await screen.findByTestId('validation-to-fix', {}, wait)).textContent).toBe('4 to fix before approval')
    const counts = screen.getByTestId('validation-counts') as HTMLDetailsElement
    expect(counts.open).toBe(false)
    expect(within(counts).getByTestId('validation-blocking').textContent).toBe('6')
    expect(within(counts).getByTestId('validation-open-issues').textContent).toBe('8')
  }, 60_000)

  it('Checks tab: a clean draft says nothing blocks approval, not that nothing is left to fix', async () => {
    const passed = { passed: true, blocking_count: 0, warning_count: 0 }
    open('/products/p1?tab=validation', { status: 'validated', status_reason: null, display_state: 'ready_to_approve', needs_you_count: 0 }, [], passed)
    expect((await screen.findByTestId('validation-to-fix', {}, wait)).textContent).toBe('Nothing blocks approval')
  }, 60_000)

  it('Checks tab: never "0 to fix", and warnings alone open the counts', async () => {
    const passed = { passed: true, blocking_count: 0, warning_count: 2 }
    open('/products/p1?tab=validation', { status: 'blocked', status_reason: 'rejected', display_state: 'blocked', needs_you_count: 0 }, [], passed)
    expect((await screen.findByTestId('validation-held', {}, wait)).textContent).toContain('blocked')
    expect(screen.queryByTestId('validation-to-fix')).toBeNull()
    expect((screen.getByTestId('validation-counts') as HTMLDetailsElement).open).toBe(true)
  }, 60_000)

  it('Review: the tab counts checks, and the checks line says only what is left', async () => {
    open('/listings/l1/review')
    // The four blocking issues sit in one check, and no photo is a second one.
    await vi.waitFor(() => expect(screen.getByTestId('review-tab-count').textContent).toMatch(/2 checks$/), wait)
    expect(screen.getByTestId('gates-summary').textContent).toBe('2 must fix')
    expect(screen.getByTestId('gates-tally').textContent).toMatch(/^\d passed · \d not checked yet$/)
  }, 60_000)

  it('What Amazon receives: the server’s number in the chip, never its own', async () => {
    open('/listings/l1/mapping')
    expect((await screen.findByTestId('mapping-chip', {}, wait)).textContent).toContain('Needs you · 4 to fix')
  }, 60_000)

  it('What Amazon receives: the rules version is kept, behind a closed Details line', async () => {
    open('/listings/l1/mapping')
    await screen.findByTestId('mapping-chip', {}, wait)
    const details = (await screen.findByTestId('rules-details', {}, wait)) as HTMLDetailsElement
    expect(details.open).toBe(false)
    expect(details.textContent).toContain('0 rules apply')
  }, 60_000)
})
