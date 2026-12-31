/**
 * What an update carries, said where a person sends it. Only for a listing that is on Amazon and that
 * Kuinn sent whole before. The real route tree over a fake API.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { rememberJob } from '@/features/listings/job-memory'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt } from '@/test/fake-api'
import { attempt, resolution } from '@/test/resolution-fixtures'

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

const FIRST = '2026-12-01T04:00:00Z'
const AT = '2026-12-09T09:00:00Z'
const NOTE =
  'This update sends what you changed in Kuinn. What you changed only in Seller Central stays as it is. If you changed the same thing in both places, Amazon gets the value from Kuinn. What you removed in Kuinn stays on Amazon until you remove it in Seller Central.'
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 50, next_cursor: null } })
const wait = { timeout: 10_000 }
const first = { id: 's1', attempt: 1, created_at: FIRST, sent_at: FIRST, resolved_at: FIRST, outcome: 'live', operation: 'create', listing_version_id: 'v1', requested_by_user_id: 'u1', items: [] }
const version = { id: 'v2', version: 2, created_at: AT, origin: 'edit', written_by: 'person', self_approved: false, generated_by: { user_id: 'u1', name: 'Owner' } }
const approved = { status: 'approved', status_reason: null, current_version_id: 'v2', approved_version_id: 'v2' }
const ready = { status: 'validated', status_reason: null, current_version_id: 'v2', approved_version_id: null, can_approve: true, display_state: 'ready_to_approve' }

interface Case {
  listing?: object
  /** null: the sends could not be read. */
  sends?: object[] | null
  history?: object[]
  paused?: boolean
  /** The open issues; null: they could not be read. */
  issues?: object[] | null
  /** Why the run this tab started stopped. */
  stop?: { code: string; message: string }
}
function open({ listing = {}, sends = [first], history = [], paused = false, issues = [], stop }: Case = {}) {
  if (stop) rememberJob('l1', 'j1')
  const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
  const row = {
    id: 'l1', product_id: 'p1', marketplace: 'amazon', marketplace_state: 'live', external_id: 'B0C9X12345', live_url: 'https://www.amazon.in/dp/B0C9X12345', category: 'kurtas', ...approved,
    validation: { passed: true, listing_version_id: 'v2', blocking_count: 0, warning_count: 0, stages: [] },
    content: { version: 2, category: 'kurtas', images: [], claims: [], attributes: {}, keywords: { search_terms: [], backend_keywords: [] }, content: { title: 'Cotton kurta set', bullets: ['Soft cotton'], description: 'A kurta set.' } },
    created_at: FIRST, updated_at: AT, status_changed_at: AT, ...listing,
  }
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { amazon_publishing_enabled: !paused } }, { ETag: 'W/"1"' }),
    'GET /listings/l1': () => json(200, row, { ETag: 'W/"1"' }),
    'GET /listings': () => json(200, page([row])),
    'GET /listings/l1/submissions': () => (sends ? json(200, page(sends)) : envelope(422, 'VALIDATION_FAILED')),
    'GET /listings/l1/history': () => json(200, page(history)),
    'GET /listings/l1/versions': () => json(200, page([version])),
    'GET /listings/l1/preview': () => json(200, { items: [], report: { errors: [] }, product_type: 'KURTA' }),
    'GET /listings/l1/resolution': () => json(200, resolution({ attempts: [attempt({ outcome: 'live' })] })),
    'GET /products/p1': () => json(200, { id: 'p1', sku: 'KS-1', title: 'Cotton kurta', status: 'active', category: 'kurtas', attributes: {}, mrp: null, selling_price: null, created_at: FIRST, updated_at: AT }, { ETag: 'W/"1"' }),
    'GET /marketplaces/accounts': () => json(200, page([{ id: 'a1', marketplace: 'amazon', status: 'active', created_at: FIRST }])),
    'GET /rules': () => json(200, page([])),
    'GET /issues': (c) => (!issues && c.query.includes('status=open') ? envelope(422, 'VALIDATION_FAILED') : json(200, page(c.query.includes('status=open') ? issues! : []))),
    'GET /jobs/j1': () =>
      json(200, { job_id: 'j1', kind: 'listing_publish', status: 'failed', stage: null, listing_id: 'l1', attempt: 1, max_attempts: 3, progress_pct: 100, queued_at: AT, started_at: AT, finished_at: AT, request_id: 'r1', error: { error_code: stop?.code, request_id: 'r1', errors: [{ error_code: stop?.code, field: 'listing', message: stop?.message, severity: 'error' }] } }),
    'GET /tasks': () => json(200, page([])),
  })
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ['/listings/l1/review'] }), context: { queryClient } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.stubGlobal('scrollTo', () => {})
  sessionStorage.clear()
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('what an update carries', () => {
  it.each<[string, Case, string]>([
    ['an approved change of a listing on sale', {}, 'publish'],
    ['on Amazon, not for sale', { listing: { marketplace_state: 'inactive' } }, 'publish'],
    ['approve and send in one press', { listing: ready }, 'approve-resend'],
    ['a send that did not go through, to send again', { listing: { status: 'failed', status_reason: 'publish_failed' } }, 'publish'],
  ])('%s: says it once, where it is sent', async (_name, over, button) => {
    open(over)
    await screen.findByTestId(button, {}, wait)
    expect((await screen.findByTestId('update-note', {}, wait)).textContent).toBe(NOTE)
  }, 20_000)

  const gone = { id: 'g1', listing_id: 'l1', product_id: 'p1', marketplace: 'amazon', source: 'status_sync', kind: 'gone', field_path: 'listing', error_code: 'LISTING_NOT_BUYABLE', error_class: 'marketplace_technical', retry_class: 'user_action', severity: 'error', message: 'Amazon does not show this listing any more.', status: 'open', occurrences: 1, first_seen_at: AT, last_seen_at: AT, created_at: AT, updated_at: AT }
  const failed = { status: 'failed', status_reason: 'publish_failed' }
  it.each<[string, Case, boolean]>([
    ['Amazon did not show it', { listing: failed, stop: { code: 'SUBMISSION_NOT_APPLIED', message: 'Amazon does not show the SKU KS-1 any more, so the update was not sent. Check it in Seller Central.' } }, false],
    ['the price did not fit', { listing: failed, stop: { code: 'PRICE_ABOVE_MRP', message: 'The new price is above the MRP on Amazon (999). Change the MRP in Seller Central, then publish again. Or lower the price in Kuinn, change at least one word of the text, save it, get it approved and publish. Nothing was sent, and your listing on Amazon did not change.' } }, true],
  ])('after a stop because %s: said only of a listing that is there', async (_name, over, there) => {
    open(over)
    await screen.findByTestId('stopped-send', {}, wait)
    await waitFor(() => expect(queryClient.isFetching()).toBe(0), wait)
    expect(!!screen.queryByTestId('update-note')).toBe(there)
  }, 20_000)

  it('a problem that is closed, or of another kind, does not hide it', async () => {
    open({ issues: [{ ...gone, id: 'g2', kind: 'not_for_sale' }] })
    expect(await screen.findByTestId('update-note', {}, wait)).toBeTruthy()
  }, 20_000)

  const asked = { id: 'h1', action: 'listing.resend_requested', actor_type: 'user', actor_user_id: 'u1', occurred_at: AT, reason: 'content.title of KS-1' }
  it.each<[string, Case]>([
    ['Flipkart', { listing: { marketplace: 'flipkart' } }],
    ['a first send', { listing: { marketplace_state: 'not_submitted', external_id: null, live_url: null }, sends: [] }],
    ['a listing that is not on Amazon', { listing: { marketplace_state: 'removed' } }],
    ['a first send Amazon refused', { listing: { marketplace_state: 'rejected' }, sends: [{ ...first, outcome: 'rejected' }] }],
    ['a brought in listing, which sends its changed text only', { sends: [{ ...first, operation: 'patch' }] }],
    ['a copy that sends only chosen fields again', { history: [asked] }],
    ['a version Amazon took in part, which sends only the rest', { sends: [{ ...first, id: 's2', operation: 'update', outcome: 'partially_accepted', listing_version_id: 'v2' }, first] }],
    ['sends that could not be read', { sends: null }],
    ['sending to Amazon paused', { paused: true }],
    ['a listing with an open problem that Amazon does not show it', { issues: [gone] }],
    ['open problems that could not be read', { issues: null }],
  ])('%s: not said', async (_name, over) => {
    open(over)
    await screen.findByText(/Approved for (Amazon|Flipkart)\./, {}, wait)
    await waitFor(() => expect(queryClient.isFetching()).toBe(0), wait)
    expect(screen.queryByTestId('update-note')).toBeNull()
    expect(document.body.textContent).not.toContain('This update sends')
  }, 20_000)
})
