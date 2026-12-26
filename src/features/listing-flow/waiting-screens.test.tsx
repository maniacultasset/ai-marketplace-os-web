/**
 * A written draft whose marketplace format is missing (`publish_state: waiting_for_format`), on the
 * review, mapping and product screens. The real route tree over a fake API.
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
const LINE = 'Your draft is ready. Sending to Amazon is not open for this type yet.'
const MISSING = { field: 'listing', error_code: 'CATEGORY_NOT_MAPPED', severity: 'error', message: 'Amazon is not available for Not confirmed yet.', error_class: 'missing_data', retry_class: 'user_action', source: 'marketplace' }
const HIDDEN = /not.confirmed|not available|other_clothing|category_not_mapped/i
const draft = { status: 'needs_review', display_state: 'draft', needs_you_count: 0, publish_state: 'waiting_for_format' }

function open(path: string, listing: Record<string, unknown> = draft, errors: unknown[] = [MISSING], role: 'owner' | 'operator' = 'owner', issues: unknown[] = []) {
  const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role }]
  const row: Record<string, unknown> = {
    id: 'l1',
    product_id: 'p1',
    marketplace: 'amazon',
    marketplace_state: 'not_submitted',
    status_reason: null,
    current_version_id: 'v1',
    approved_version_id: null,
    category: 'other_clothing',
    can_approve: true,
    validation: { passed: true, listing_version_id: 'v1', blocking_count: 0, warning_count: 0, stages: [] },
    content: { version: 1, category: 'other_clothing', images: [{ url: 'https://img.example/1.jpg', role: 'main', position: 0 }], claims: [], attributes: {}, keywords: { search_terms: [], backend_keywords: [] }, content: { title: 'Ribbed tank top', bullets: ['Soft cotton'], description: 'A tank top.' } },
    created_at: AT,
    updated_at: AT,
    status_changed_at: AT,
    ...listing,
  }
  const product = { id: 'p1', sku: 'TT-1', title: 'Ribbed tank top', status: 'active', category: 'other_clothing', product_type: 'tank_tops', attributes: {}, mrp: null, selling_price: null, created_at: AT, updated_at: AT }
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role, memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: {} }, { ETag: 'W/"1"' }),
    'GET /listings/l1': () => json(200, row, { ETag: 'W/"1"' }),
    'GET /listings': () => json(200, page([row])),
    'GET /listings/l1/history': () => json(200, page([])),
    'GET /listings/l1/versions': () => json(200, page([])),
    'GET /listings/l1/preview': () => json(200, { items: [], report: { errors }, product_type: 'NOT_CONFIRMED' }),
    'GET /listings/l1/resolution': () => json(200, resolution({ attempts: [] })),
    'GET /products/p1': () => json(200, product, { ETag: 'W/"1"' }),
    'GET /products': () => json(200, page([product])),
    'GET /rules': () => json(200, page([])),
    'GET /issues': () => json(200, page(issues)),
    'GET /tasks': () => json(200, page([])),
    'GET /jobs/j1': () => json(200, { job_id: 'j1', kind: 'listing_generate', status: 'succeeded', stage: null, attempt: 1, max_attempts: 3, listing_id: 'l1', product_id: 'p1', queued_at: AT, started_at: AT, finished_at: AT, error: null }),
  })
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }), context: { queryClient } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

const wait = { timeout: 4_000 }
const approveOff = () => {
  const b = screen.getByTestId('approve') as HTMLButtonElement
  return b.disabled || b.getAttribute('aria-disabled') === 'true'
}
const text = () => document.body.textContent ?? ''

beforeEach(() => {
  vi.stubGlobal('scrollTo', () => {})
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('a draft that waits for the marketplace’s format', () => {
  it('Review: Approve is off with the line as its reason, and nothing asks for a fix', async () => {
    open('/listings/l1/review')
    const off = await screen.findByTestId('approve-off', {}, wait)
    expect(off.textContent).toContain(LINE)
    await waitFor(() => expect(text()).toContain('Nothing to fix in the checks that ran.'), wait)
    expect(approveOff()).toBe(true)
    expect(screen.queryByTestId('preview-product-type')).toBeNull()
    expect(text()).not.toMatch(HIDDEN)
  })

  it('Review: someone who cannot approve reads the line, never "waiting for a reviewer"', async () => {
    open('/listings/l1/review', draft, [MISSING], 'operator')
    expect((await screen.findByTestId('waiting-for-format', {}, wait)).textContent).toBe(LINE)
    expect(screen.queryByTestId('waiting-for-reviewer')).toBeNull()
  })

  it('Review: a real gap still counts, with the line beside it', async () => {
    open('/listings/l1/review', { ...draft, status: 'blocked', status_reason: 'validation_errors', display_state: 'needs_you', needs_you_count: 1 })
    expect((await screen.findByTestId('approve-off', {}, wait)).textContent).toContain(LINE)
    await waitFor(() => expect(text()).toMatch(/1 (must fix|open issue blocks)/), wait)
  })

  it('Review: an older server without publish_state keeps the finding and Approve as they were', async () => {
    const { publish_state: _, ...older } = draft
    open('/listings/l1/review', { ...older, display_state: 'needs_review' }, [{ ...MISSING, message: 'The category has no format.' }])
    await waitFor(() => expect(approveOff()).toBe(false), wait)
    expect(text()).not.toContain(LINE)
  })

  it('What the marketplace receives: the words, the line and no finding', async () => {
    open('/listings/l1/mapping')
    expect((await screen.findByTestId('waiting-line', {}, wait)).textContent).toBe(LINE)
    await waitFor(() => expect(text()).toContain('Category: Tank tops'), wait)
    expect(text()).not.toContain('Needs you')
    expect(text()).not.toMatch(HIDDEN)
  })

  it('Product page and Products: the words and the line', async () => {
    open('/products/p1')
    expect((await screen.findByTestId('product-category', {}, wait)).textContent).toBe('Tank tops')
    await waitFor(() => expect(screen.getAllByTestId('waiting-line')[0]!.textContent).toBe(LINE), wait)
    expect(text()).not.toMatch(HIDDEN)
    cleanup()
    queryClient.clear()
    open('/products')
    await waitFor(() => expect(screen.getAllByTestId('waiting-line').length).toBeGreaterThan(0), wait)
    expect(text()).toContain('Tank tops')
    expect(text()).not.toMatch(HIDDEN)
  })

  const OPEN = ['a', 'b'].map((id) => ({ id, listing_id: 'l1', product_id: 'p1', marketplace: 'amazon', listing_version_id: 'v1', severity: 'warning', status: 'open', error_code: 'TITLE_SHORT', message: 'The title is short.', created_at: AT }))
  const chip = async () => (await screen.findByTestId('validation-chip', {}, wait)).textContent

  it('Product page, Checks: other open issues that block nothing do not turn the draft into Needs you', async () => {
    for (const over of [{}, { status: 'blocked', status_reason: 'validation_errors' }]) {
      open('/products/p1?tab=validation', { ...draft, ...over }, [MISSING], 'owner', OPEN)
      expect(await chip()).toContain('Checks passed')
      expect(screen.getByTestId('validation-open-issues').textContent).toBe('2')
      expect(screen.queryByTestId('validation-held')).toBeNull()
      expect(screen.getByTestId('validation-chip').closest('[aria-busy]')).toBeNull()
      expect(text()).not.toContain('Needs you')
      expect(text()).not.toMatch(/still needs? you/)
      cleanup()
      queryClient.clear()
    }
  })

  it('Product page, Checks: a real gap, a refused field or an open listing still needs the seller', async () => {
    open('/products/p1?tab=validation', { ...draft, status: 'blocked', status_reason: 'validation_errors', display_state: 'needs_you', needs_you_count: 1 }, [MISSING], 'owner', OPEN)
    expect(await chip()).toContain('Needs you · 1 to fix')
    cleanup()
    queryClient.clear()
    open('/products/p1?tab=validation', draft, [MISSING, { ...MISSING, field: 'color', error_code: 'MISSING_REQUIRED', message: 'Add the colour.' }], 'owner', OPEN)
    expect(await chip()).toMatch(/Needs you$/)
    cleanup()
    queryClient.clear()
    open('/products/p1?tab=validation', { ...draft, publish_state: 'open' }, [], 'owner', OPEN)
    expect(await chip()).toContain('Needs you')
    expect(screen.getByTestId('validation-held').textContent).toContain('2 open issues still need you.')
  })

  it('The run page: the line once, and no word of approving', async () => {
    open('/runs/j1')
    expect((await screen.findByTestId('run-review', {}, wait)).textContent).toContain('Review the draft')
    expect(text().split(LINE)).toHaveLength(2)
    expect(text()).not.toContain('Review and approve')
    expect(text()).not.toMatch(HIDDEN)
  })
})
