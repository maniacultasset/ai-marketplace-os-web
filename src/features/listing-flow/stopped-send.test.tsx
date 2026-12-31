/**
 * A send that stopped before anything went out: every place a person looks for it says so, with the
 * server's whole sentence. The real route tree over a fake API.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { rememberJob } from '@/features/listings/job-memory'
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
const EXISTS =
  'The SKU KS-1 is already on Amazon, so nothing was sent. To list this product from Kuinn, delete it in Kuinn and add it again with another SKU. Or remove that SKU in your Amazon seller account, then send again.'
const UNSURE =
  'Amazon did not answer an earlier send, and the SKU KS-1 is there now. Kuinn cannot tell whether it is this product, so nothing more was sent. Check it in your Amazon seller account.'
const OTHER = 'The marketplace does not know this listing; nothing was applied.'
const NOTE = 'Removing that SKU also deletes the listing it has on Amazon.'
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 50, next_cursor: null } })
const wait = { timeout: 10_000 }

function open(at: string, { message = EXISTS, code = 'SKU_CONFLICT', known = true, listing = {}, ended = AT, submissions = [] as unknown[], issues = [] as unknown[], role = 'owner' as 'owner' | 'reviewer', answer = undefined as object | undefined } = {}) {
  const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role }]
  const row = {
    id: 'l1', product_id: 'p1', marketplace: 'amazon', status: 'failed', status_reason: 'publish_failed', marketplace_state: 'not_submitted',
    current_version_id: 'v1', approved_version_id: 'v1', category: 'kurtas',
    validation: { passed: true, listing_version_id: 'v1', blocking_count: 0, warning_count: 0, stages: [] },
    content: { version: 1, category: 'kurtas', images: [], claims: [], attributes: {}, keywords: { search_terms: [], backend_keywords: [] }, content: { title: 'Cotton kurta set', bullets: ['Soft cotton'], description: 'A kurta set.' } },
    created_at: AT, updated_at: AT, status_changed_at: AT, ...listing,
  }
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  if (known) rememberJob('l1', 'j1')
  const product = { id: 'p1', sku: 'KS-1', title: 'Cotton kurta', status: 'active', category: 'kurtas', attributes: {}, images: [], image_details: [], mrp: null, selling_price: null, created_at: AT, updated_at: AT }
  const { calls } = installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role, memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: {} }, { ETag: 'W/"1"' }),
    'GET /jobs/j1': () =>
      json(200, { job_id: 'j1', kind: 'listing_publish', status: 'failed', stage: null, listing_id: 'l1', attempt: 1, max_attempts: 3, progress_pct: 100, queued_at: AT, started_at: AT, finished_at: ended, request_id: 'r1', error: { error_code: code, request_id: 'r1', errors: [{ error_code: code, field: 'listing', message, severity: 'error' }] } }),
    'GET /listings/l1': () => json(200, row, { ETag: 'W/"1"' }),
    'GET /listings': () => json(200, page([row])),
    'GET /listings/l1/status': () => json(200, { listing_id: 'l1', status: row.status, status_reason: row.status_reason, marketplace_state: row.marketplace_state, status_changed_at: AT, ...(answer ? { answer } : {}) }),
    'GET /listings/l1/submissions': () => json(200, page(submissions)),
    'GET /listings/l1/history': () => json(200, page([{ id: 'h1', action: 'listing.publish_requested', actor_type: 'user', actor_user_id: 'u1', occurred_at: AT }])),
    'GET /listings/l1/versions': () => json(200, page([])),
    'GET /listings/l1/preview': () => json(200, { items: [], report: { errors: [] }, product_type: 'KURTA' }),
    'GET /listings/l1/resolution': () => json(200, resolution({})),
    'GET /products/p1': () => json(200, product, { ETag: 'W/"1"' }),
    'GET /products': () => json(200, page([product])),
    'GET /marketplaces/accounts': () => json(200, page([{ id: 'a1', marketplace: 'amazon', status: 'active', created_at: AT }])),
    'GET /rules': () => json(200, page([])),
    'GET /issues': (c) => json(200, page(c.query.includes('status=open') ? issues : [])),
    'GET /tasks': () => json(200, page([])),
    'POST /listings/publish': () => json(202, { items: [{ id: 'l1', listing_id: 'l1', http_status: 202, job_id: 'j2' }] }),
  })
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [at] }), context: { queryClient } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { calls }
}

const text = (testId: string) => screen.findByTestId(testId, {}, wait).then((e) => e.textContent ?? '')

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

describe('a send that stopped before anything went out', () => {
  it('the run says that nothing was sent, what removing the SKU does, and offers to send again', async () => {
    open('/runs/j1')
    const said = await screen.findByRole('alert', {}, wait)
    expect(said.textContent).toContain(`Nothing was sent to Amazon.${EXISTS}${NOTE}`)
    expect((await screen.findAllByRole('button', { name: 'Send again' })).length).toBeGreaterThan(0)
    expect(screen.queryByText('Retry the refused fields')).toBeNull()
  }, 20_000)

  it('says "nothing more" where an earlier send is open, with no word on removing', async () => {
    open('/runs/j1', { message: UNSURE, code: 'SUBMISSION_NOT_APPLIED' })
    const said = await screen.findByRole('alert', {}, wait)
    expect(said.textContent).toContain(`Nothing more was sent to Amazon.${UNSURE}`)
    expect(said.textContent).not.toContain('Removing')
  }, 20_000)

  it('never says it of a send that reached the marketplace', async () => {
    open('/runs/j1', { message: OTHER, code: 'SUBMISSION_NOT_APPLIED' })
    const said = await screen.findByRole('alert', {}, wait)
    expect(said.textContent).toContain(`Sending failed.${OTHER}`)
    expect(document.body.textContent).not.toContain('Nothing was sent')
  }, 20_000)

  it('Review, where Send was pressed, keeps the whole reason and Send again', async () => {
    const { calls } = open('/listings/l1/review')
    expect(await text('stopped-send')).toBe(`Nothing was sent to Amazon.${EXISTS}${NOTE}`)
    const again = await screen.findByTestId('publish', {}, wait)
    expect(again.textContent).toBe('Send again')
    await waitFor(() => expect(document.body.textContent).toContain('Sending did not go through.'), wait)
    expect(document.body.textContent).not.toContain('refused part of what was sent')
    await userEvent.click(again)
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path.endsWith('/listings/publish'))).toBe(true))
  }, 20_000)

  it('Review without the run still offers Send again, and claims no reason', async () => {
    open('/listings/l1/review', { known: false })
    expect((await screen.findByTestId('publish', {}, wait)).textContent).toBe('Send again')
    expect(screen.queryByTestId('stopped-send')).toBeNull()
  }, 20_000)

  it('never shows the reason of an earlier run', async () => {
    const { calls } = open('/listings/l1/review', { ended: '2026-12-08T09:00:00Z' })
    await screen.findByTestId('publish', {}, wait)
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/jobs/j1'))).toBe(true))
    expect(screen.queryByTestId('stopped-send')).toBeNull()
  }, 20_000)

  it('the status page says it too, and leads back to the listing', async () => {
    open('/listings/l1/live')
    expect(await text('stopped-send')).toBe(`Nothing was sent to Amazon.${EXISTS}${NOTE}`)
    await waitFor(() => expect(screen.getByTestId('live-hero').textContent).toContain('Amazon has not received it.'), wait)
    expect(screen.getByRole('link', { name: 'Open Amazon listing' }).getAttribute('href')).toBe('/listings/l1/review')
    expect(document.body.textContent).not.toContain('Open the checks to see why')
  }, 20_000)

  it('without the run the status page says what is known: Amazon has not received it', async () => {
    open('/listings/l1/live', { known: false })
    await waitFor(() => expect(screen.getByTestId('live-hero').textContent).toContain('Sending did not go through, and Amazon has not received it. To see why, open the listing and send it again.'), wait)
    expect(screen.queryByTestId('stopped-send')).toBeNull()
  }, 20_000)

  it('a role that cannot send is not told to send again', async () => {
    open('/listings/l1/live', { known: false, role: 'reviewer' })
    await waitFor(() => expect(screen.getByTestId('live-hero').textContent).toContain('Amazon has not received it.'), wait)
    expect(document.body.textContent).not.toContain('send it again')
  }, 20_000)

  it('the product page gives the whole reason, on the card and in its activity', async () => {
    open('/products/p1?tab=activity')
    const row = await screen.findByTestId('history-stopped', {}, wait)
    expect(row.textContent).toContain('Nothing was sent to Amazon')
    expect(row.textContent).toContain(`${EXISTS} ${NOTE}`)
    expect(row.querySelector('.line-clamp-2, .truncate')).toBeNull()
  }, 20_000)

  it('Activity gives the whole reason', async () => {
    open('/activity')
    await userEvent.click(await screen.findByRole('button', { name: 'History' }, wait))
    const list = await screen.findByRole('list', { name: 'History, newest first' }, wait)
    await waitFor(() => expect(list.textContent).toContain(`Nothing was sent to Amazonby Kuinn${EXISTS} ${NOTE}`), wait)
  }, 20_000)
})

describe('an update that stopped, of a listing Amazon still sells', () => {
  const PRICE = 'The new price is above the MRP on Amazon (999). Change the MRP in Seller Central, then publish again. Or lower the price in Kuinn, change at least one word of the text, save it, get it approved and publish. Nothing was sent, and your listing on Amazon did not change.'
  const MRP = 'The new MRP is below the price on Amazon (500). Lower the price in Seller Central, then publish again. Or raise the MRP in Kuinn, change at least one word of the text, save it, get it approved and publish. Nothing was sent, and your listing on Amazon did not change.'
  const UNREAD = 'Kuinn could not read the price of this listing on Amazon, so nothing was sent. Change the price in Seller Central.'
  const GONE = 'Amazon does not show the SKU KS-1 any more, so the update was not sent. Check it in Seller Central.'
  const SAME = 'This version has nothing new for Amazon, so nothing was sent. Your listing on Amazon did not change. If you changed a barcode or removed something, do that in Seller Central too.'
  const STOPS = [
    ['4', 'PRICE_ABOVE_MRP', PRICE],
    ['4a', 'PRICE_ABOVE_MRP', MRP],
    ['4b', 'VALIDATION_FAILED', UNREAD],
    ['5', 'SUBMISSION_NOT_APPLIED', GONE],
    ['10', 'DUPLICATE_SUBMISSION_BLOCKED', SAME],
  ] as const
  const listing = { marketplace_state: 'live', external_id: 'B0C9X12345', live_url: 'https://www.amazon.in/dp/B0C9X12345' }
  const FIRST = '2026-12-01T04:00:00Z'
  const submissions = [{ id: 's1', attempt: 1, created_at: FIRST, sent_at: FIRST, resolved_at: FIRST, outcome: 'live', operation: 'create', listing_version_id: 'v0', requested_by_user_id: 'u1', items: [{ listing_item_id: 'i1', marketplace_state: 'live', seller_sku: 'KS-1' }] }]
  const on = { listing, submissions }
  const SECOND = '2026-12-05T04:00:00Z' // 5 Dec, 09:30 in the pinned zone
  const update = { ...submissions[0], id: 's2', attempt: 1, created_at: SECOND, sent_at: SECOND, resolved_at: null as string | null, outcome: 'accepted', operation: 'update', listing_version_id: 'v0b' }
  const busy = { listing: { ...listing, marketplace_state: 'processing' }, submissions: [update, ...submissions] }
  const EARLIER = 'Your newest version was not sent. The one before it was sent at 5 Dec, 09:30. Kuinn does not know if that one is live.'
  const FALSE = /not live on|has not received|not on Amazon|Retry the refused fields|refused part of what was sent|Kuinn could not fix/

  it.each(STOPS)('%s: the status page has the whole sentence', async (_no, code, message) => {
    open('/listings/l1/live', { ...on, code, message })
    expect(await text('stopped-send')).toBe(`Nothing was sent to Amazon.${message}`)
    await waitFor(() => expect(screen.getByTestId('live-hero').getAttribute('data-state')).toBe(code === 'SUBMISSION_NOT_APPLIED' ? 'gone' : 'live'), wait)
    expect(document.body.textContent).not.toMatch(FALSE)
  }, 20_000)

  it.each(STOPS)('%s: Review has the whole sentence', async (_no, code, message) => {
    open('/listings/l1/review', { ...on, code, message })
    expect(await text('stopped-send')).toBe(`Nothing was sent to Amazon.${message}`)
    await screen.findByText(/This version is approved/, {}, wait)
    expect(document.body.textContent).not.toMatch(FALSE)
    // The same version with nothing new would stop again, so sending it again is no way on.
    expect(screen.queryByTestId('publish')?.textContent ?? null).toBe(code === 'DUPLICATE_SUBMISSION_BLOCKED' ? null : 'Send again')
  }, 20_000)

  it.each(STOPS)('%s: the run has the whole sentence and no refused fields to retry', async (_no, code, message) => {
    open('/runs/j1', { ...on, code, message })
    const said = await screen.findByRole('alert', {}, wait)
    expect(said.textContent).toContain(`Nothing was sent to Amazon.${message}`)
    expect(document.body.textContent).not.toMatch(FALSE)
    expect(screen.queryAllByRole('button', { name: 'Send again' }).length > 0).toBe(code !== 'DUPLICATE_SUBMISSION_BLOCKED')
  }, 20_000)

  it('the product page has the whole sentence too', async () => {
    open('/products/p1?tab=activity', { ...on, code: 'PRICE_ABOVE_MRP', message: PRICE })
    expect(await text('history-stopped')).toContain(PRICE)
  }, 20_000)

  it('gone: the page does not say that it is live, until a later read shows it again', async () => {
    open('/listings/l1/live', { ...on, code: 'SUBMISSION_NOT_APPLIED', message: GONE })
    await waitFor(() => expect(screen.getByTestId('live-hero').textContent).toContain('Cotton kurta needs a check on Amazon'), wait)
    expect(document.body.textContent).not.toMatch(/is live on Amazon|Proof it is live/)
    cleanup()
    queryClient.clear()
    open('/listings/l1/live', { ...on, code: 'SUBMISSION_NOT_APPLIED', message: GONE, answer: { answer: 'good', last_read_at: '2026-12-09T10:00:00Z' } })
    await waitFor(() => expect(screen.getByTestId('live-hero').textContent).toContain('Cotton kurta is live on Amazon'), wait)
  }, 30_000)

  it('while Amazon still works on an earlier send, the page does not say that it is not live', async () => {
    open('/listings/l1/live', { code: 'PRICE_ABOVE_MRP', message: PRICE, ...busy })
    await waitFor(() => expect(screen.getByTestId('live-hero').textContent).toContain(EARLIER), wait)
    expect(screen.getByTestId('live-hero').textContent).toContain('Amazon took an earlier version of Cotton kurta')
    expect(document.body.textContent).not.toMatch(FALSE)
    expect(document.body.textContent).not.toMatch(/waiting for amazon to confirm/i)
    expect(screen.getByRole('link', { name: 'Open Amazon listing' }).getAttribute('href')).toBe('/listings/l1/review')
  }, 20_000)

  it('gone while an earlier send is still open: the page says only that it was not shown', async () => {
    open('/listings/l1/live', { code: 'SUBMISSION_NOT_APPLIED', message: GONE, ...busy })
    await waitFor(() => expect(screen.getByTestId('live-hero').textContent).toContain('Cotton kurta needs a check on Amazon'), wait)
    expect(await text('stopped-send')).toContain(GONE)
    expect(document.body.textContent).not.toContain('earlier version')
  }, 20_000)

  it('a later read that found it on sale is told, not that Kuinn does not know', async () => {
    open('/listings/l1/live', { code: 'PRICE_ABOVE_MRP', message: PRICE, ...busy, answer: { answer: 'good', last_read_at: '2026-12-09T10:00:00Z' } })
    await waitFor(() => expect(screen.getByTestId('live-hero').textContent).toContain('Cotton kurta could be bought on Amazon at the last read'), wait)
    expect(document.body.textContent).not.toContain('does not know if')
  }, 20_000)

  it('a refusal, while an earlier send is still open, is told with the way to the checks', async () => {
    open('/listings/l1/live', { ...busy, known: false, submissions: [{ ...update, id: 's3', outcome: 'rejected', listing_version_id: 'v1' }, ...busy.submissions] })
    await waitFor(() => expect(screen.getByTestId('live-hero').textContent).toContain('Open the checks to see why.'), wait)
    expect(screen.getByRole('link', { name: 'See the checks' }).getAttribute('href')).toBe('/listings/l1/mapping')
    expect(document.body.textContent).not.toMatch(/waiting for amazon to confirm|earlier version/i)
  }, 20_000)

  it.each([true, false])('after an update that is done, the page does not call it the last one (the run is known: %s)', async (known) => {
    open('/listings/l1/live', { code: 'PRICE_ABOVE_MRP', message: PRICE, known, listing, submissions: [{ ...update, outcome: 'live', resolved_at: SECOND }, ...submissions] })
    await waitFor(() => expect(screen.getByTestId('live-hero').textContent).toContain('Your newest version was not sent. The update before it was sent at 5 Dec, 09:30.'), wait)
    expect(document.body.textContent).not.toContain('Your last update was sent')
  }, 20_000)
})

describe('Review of a sent listing whose barcode change was not sent', () => {
  const SAID = 'The barcode or barcode exemption of KS-1 was changed after Amazon accepted the listing, so that change was not sent. Change it in Seller Central.'
  const barcode = { id: 'b1', listing_id: 'l1', product_id: 'p1', marketplace: 'amazon', source: 'amazon_adapter', field_path: 'facts.identifier', error_code: 'SUBMISSION_NOT_APPLIED', error_class: 'marketplace_technical', retry_class: 'user_action', severity: 'warning', message: SAID, status: 'open', occurrences: 1, first_seen_at: AT, last_seen_at: AT, created_at: AT, updated_at: AT }
  const published = { status: 'published', status_reason: null, marketplace_state: 'live' }

  it('never reads as a plain "live"', async () => {
    open('/listings/l1/review', { known: false, listing: published, issues: [barcode] })
    await waitFor(() => expect(screen.getByTestId('sent-banner').textContent).toContain(`Live, with an open problem.${SAID}`), wait)
  }, 20_000)

  it('says live with nothing open', async () => {
    open('/listings/l1/review', { known: false, listing: published })
    await waitFor(() => expect(screen.getByTestId('sent-banner').textContent).toContain('Live on Amazon.'), wait)
  }, 20_000)
})
