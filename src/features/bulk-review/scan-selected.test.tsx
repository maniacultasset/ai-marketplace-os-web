/**
 * Bulk "Scan selected" (W4-U-CARRY-3) on the bulk review screen, against the real client and a
 * fake fetch: shown only while Listing Health is on and the role may ask for scans; one request
 * for the selection (cap 200), answers matched by position, each scan read until it ends and its
 * summary shown as sent; refusals in words; 501 hides the action.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { TooltipProvider } from '@/components/ui/tooltip'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})

const s = vi.hoisted(() => ({
  on: true,
  fixes: true,
  actions: new Set<string>(['listing:approve', 'product:import', 'tenant:read']),
  rows: [] as unknown[],
  pages: 0,
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, search }: { children: ReactNode; search?: { scan?: string } }) => <a data-scan={search?.scan}>{children}</a>,
  useNavigate: () => vi.fn(),
}))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), useSession: () => ({ tenantId: 't1', userId: 'u1' }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => (a: string) => s.actions.has(a) }))
vi.mock('@/features/brand/api', async (orig) => ({
  ...(await orig<object>()),
  useAmazonPublishing: () => ({ paused: false, known: true }),
}))
vi.mock('@/features/products-add/catalog', () => ({
  useAllProducts: () => ({ data: { rows: [{ id: 'p1', title: 'Kurta set', sku: 'KS-1' }, { id: 'p2', title: 'K'.repeat(500), sku: 'LONG-1' }] } }),
}))
vi.mock('@/features/listings/api', () => ({
  fetchListingsPage: () => {
    s.pages++
    return Promise.resolve({ data: s.rows, page: { has_more: false, next_cursor: null, limit: 200 } })
  },
  useReviewListings: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePublishListings: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

const { BulkReviewPage } = await import('./bulk-review-page')
const { ScanResult } = await import('./scan-selected')

const listing = (id: string, product = 'p1') => ({
  id,
  product_id: product,
  marketplace: 'amazon',
  marketplace_state: 'live',
  status: 'validated',
  status_reason: null,
  current_version_id: `v-${id}`,
  approved_version_id: null,
  created_at: '2026-12-09T09:00:00Z',
  updated_at: '2026-12-09T09:00:00Z',
  status_changed_at: '2026-12-09T09:00:00Z',
})
const queued = (id: string, listingId: string) => ({ id, listing_id: listingId, status: 'queued', reason: 'bulk', created_at: '2026-12-18T08:00:00Z', hard_gates: [] })
const done = (id: string, listingId: string, extra: Record<string, unknown> = {}) => ({
  ...queued(id, listingId),
  status: 'succeeded',
  band: 'needs_work',
  score: 72,
  coverage: 0.8,
  confidence: 'high',
  checks_version: '1',
  engine_version: '0.11.0',
  ...extra,
})
const tenant = () => ({
  id: 't1',
  name: 'Acme',
  slug: 'acme',
  status: 'active',
  capabilities: { listing_health_enabled: s.on, listing_health_fixes_enabled: s.on && s.fixes, amazon_publishing_enabled: true },
})

function setup(routes: Record<string, Handler | Handler[]> = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships: [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' }] })
  const api = installFetch({
    'GET /tenants/me': () => json(200, tenant(), { ETag: 'W/"1"' }),
    ...routes,
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <BulkReviewPage filter="all" marketplace={null} onFilter={() => undefined} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return { ...api, user: userEvent.setup() }
}

const table = () => screen.getByRole('table', { name: 'Listings to review' })
async function selectAll(user: ReturnType<typeof userEvent.setup>) {
  await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
  await user.click(within(table()).getByRole('checkbox', { name: 'Select all loaded rows' }))
}

beforeEach(() => {
  s.on = true
  s.fixes = true
  s.actions = new Set(['listing:approve', 'product:import', 'tenant:read'])
  s.rows = [listing('a'), listing('b'), listing('c'), listing('d')]
  s.pages = 0
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  vi.unstubAllGlobals()
})


const keyOf = (fetchMock: ReturnType<typeof installFetch>['fetchMock'], path: string) =>
  fetchMock.mock.calls
    .map(([input, init]) => (input instanceof Request ? input : new Request(input as string, init as RequestInit)))
    .filter((r) => r.method === 'POST' && new URL(r.url).pathname.endsWith(path))
    .map((r) => r.headers.get('Idempotency-Key'))

describe('Scan selected', () => {
  it('is hidden, and sends nothing, for a role that can’t ask for scans', async () => {
    s.actions = new Set(['listing:approve', 'tenant:read'])
    const { user, calls } = setup()
    await selectAll(user)
    expect(screen.getByTestId('bulk-approve')).toBeTruthy()
    expect(screen.queryByTestId('bulk-scan')).toBeNull()
    expect(calls.some((c) => c.path.startsWith('/listing-health'))).toBe(false)
  })

  it('is not there while Listing Health is off, and reads no listing-health route', async () => {
    s.on = false
    const { calls } = setup()
    await waitFor(() => expect(calls.some((c) => c.path === '/tenants/me')).toBe(true))
    expect(screen.queryByTestId('bulk-scan')).toBeNull()
    expect(calls.some((c) => c.path.startsWith('/listing-health'))).toBe(false)
  })

  it('scans the selection in one request, follows each scan and shows its summary as sent', async () => {
    const { user, calls } = setup({
      'POST /listing-health/scans': () => json(202, { data: [queued('S1', 'a'), queued('S2', 'b'), queued('S3', 'c'), queued('S4', 'd')] }),
      'GET /listing-health/scans/S1': () => json(200, done('S1', 'a')),
      'GET /listing-health/scans/S2': () => json(200, done('S2', 'b', { band: 'insufficient_data', score: null, coverage: 0.2, confidence: 'low' })),
      'GET /listing-health/scans/S3': () => json(200, { ...queued('S3', 'c'), status: 'failed', error_code: 'INTERNAL_ERROR' }),
      'GET /listing-health/scans/S4': () => json(200, { ...queued('S4', 'd'), status: 'unavailable' }),
    })
    await selectAll(user)
    const button = await screen.findByTestId('bulk-scan')
    expect(button.textContent).toBe('Scan 4')
    await user.click(button)
    const post = calls.filter((c) => c.method === 'POST' && c.path === '/listing-health/scans')
    expect(post).toHaveLength(1)
    expect(post[0]!.body).toEqual({ targets: [{ listing_id: 'a' }, { listing_id: 'b' }, { listing_id: 'c' }, { listing_id: 'd' }] })
    const result = await screen.findByTestId('scan-result')
    await waitFor(() => expect(result.textContent).toContain('2 scanned · 1 could not read · 1 did not finish'), { timeout: 6000 })
    // Polish: only the headline is a live region, so each pass does not read the whole list out again.
    expect(screen.getByTestId('scan-headline').getAttribute('role')).toBe('status')
    expect(result.getAttribute('role')).toBeNull()
    expect(within(result).getByTestId('scan-items').closest('[role="status"]')).toBeNull()
    const items = within(result).getAllByTestId('scan-item')
    expect(items[0]!.textContent).toContain('Content score 72')
    expect(items[0]!.textContent).toContain('80% of checks')
    // Not enough data: no number at all, never a 0.
    expect(items[1]!.textContent).not.toMatch(/Content score|\b0\b/)
    expect(items[2]!.textContent).toContain('did not finish')
    expect(items[3]!.textContent).toContain('Nothing is wrong with it')
    expect(result.textContent).toContain('Nothing on the listings changed')
    // A scan that ended is not read again.
    const reads = (id: string) => calls.filter((c) => c.path === `/listing-health/scans/${id}`).length
    await new Promise((r) => setTimeout(r, 1500))
    for (const id of ['S1', 'S2', 'S3', 'S4']) expect(reads(id)).toBe(1)
    expect(calls.some((c) => c.method === 'POST' && c.path !== '/listing-health/scans')).toBe(false)
  }, 10000)

  it('a link to a scan still running carries its id, so the health page follows it; a finished one does not', async () => {
    s.rows = [listing('a'), listing('b')]
    const { user } = setup({
      'POST /listing-health/scans': () => json(202, { data: [queued('S1', 'a'), queued('S2', 'b')] }),
      'GET /listing-health/scans/S1': () => json(200, done('S1', 'a')),
      'GET /listing-health/scans/S2': () => json(200, { ...queued('S2', 'b'), status: 'running' }),
    })
    await selectAll(user)
    await user.click(await screen.findByTestId('bulk-scan'))
    const result = await screen.findByTestId('scan-result')
    await waitFor(() => expect(result.textContent).toContain('1 scanned · 1 running'), { timeout: 4000 })
    const links = within(result).getAllByTestId('scan-item').map((i) => i.querySelector('a')!.getAttribute('data-scan'))
    expect(links).toEqual([null, 'S2'])
  })

  it('a row no longer followed here still links to its scan, unless it ended or never had one', () => {
    const scan = (id: string, listing_id: string, status: 'queued' | 'running' | 'succeeded') => ({ id, listing_id, status })
    render(
      <ScanResult
        items={[
          { listingId: 'a', scan: scan('S1', 'a', 'running'), lost: true },
          { listingId: 'b', scan: scan('S2', 'b', 'queued'), lost: true },
          { listingId: 'c', scan: scan('S3', 'c', 'succeeded'), lost: false },
          { listingId: 'd', scan: null, lost: true },
        ]}
        names={new Map()}
        onClose={() => undefined}
        focusRef={{ current: null }}
      />,
    )
    const rows = screen.getAllByTestId('scan-item')
    expect(rows[0]!.textContent).toContain('Not followed here any more')
    expect(rows.map((r) => r.querySelector('a')!.getAttribute('data-scan'))).toEqual(['S1', 'S2', null, null])
  })

  it('matches answers by position: two targets that share one scan both show it', async () => {
    const { user } = setup({
      'POST /listing-health/scans': () => json(202, { data: [queued('S1', 'a'), queued('S1', 'a'), queued('S3', 'c')] }),
      'GET /listing-health/scans/S1': () => json(200, done('S1', 'a')),
      'GET /listing-health/scans/S3': () => json(200, done('S3', 'c', { hard_gates: ['C05'], band: 'critical' })),
    })
    await selectAll(user)
    await user.click(await screen.findByTestId('bulk-scan'))
    const result = await screen.findByTestId('scan-result')
    // Four targets, three answers: the last one is marked, never guessed.
    await waitFor(() => expect(result.textContent).toContain('3 scanned · 1 not followed here'), { timeout: 4000 })
    const items = within(result).getAllByTestId('scan-item')
    expect(items).toHaveLength(4)
    expect(items[2]!.textContent).toContain('1 serious problem found.')
    expect(items[3]!.textContent).toContain('no answer')
  })

  it('over 200 selected, Scan is off with a line that says how many to clear; nothing is sent', async () => {
    s.rows = Array.from({ length: 201 }, (_, i) => listing(`r${i}`))
    const { user, calls } = setup()
    await selectAll(user)
    const button = await screen.findByTestId('bulk-scan')
    expect(button.textContent).toBe('Scan 201')
    expect((button as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId('bulk-scan-cap').textContent).toBe('Scan takes up to 200 listings at a time. Clear 1 to scan.')
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('429 reads calm with the server’s words and wait, not as an error', async () => {
    const { user } = setup({
      'POST /listing-health/scans': () =>
        json(429, { error: { type: 'BUDGET_EXCEEDED', message: 'Today’s scan allowance is used.', status: 429, correlation_id: 'req-test', details: null, error_report: null } }, { 'Retry-After': '7200' }),
    })
    await selectAll(user)
    await user.click(await screen.findByTestId('bulk-scan'))
    const calm = await screen.findByTestId('scan-limit')
    expect(calm.textContent).toContain('No more scans right now')
    expect(calm.textContent).toContain('Today’s scan allowance is used.')
    expect(calm.textContent).toContain('about 2 hours')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('422 BATCH_TOO_LARGE says the cap; a 404 reads the list again', async () => {
    const first = setup({ 'POST /listing-health/scans': () => envelope(422, 'BATCH_TOO_LARGE') })
    await selectAll(first.user)
    await first.user.click(await screen.findByTestId('bulk-scan'))
    expect((await screen.findByTestId('scan-too-many')).textContent).toContain('up to 200')
    cleanup()
    const second = setup({ 'POST /listing-health/scans': () => envelope(404, 'NOT_FOUND') })
    await selectAll(second.user)
    const before = s.pages
    await second.user.click(await screen.findByTestId('bulk-scan'))
    expect((await screen.findByTestId('scan-not-found')).textContent).toContain('nothing was scanned')
    await waitFor(() => expect(s.pages).toBeGreaterThan(before))
  })

  it('501 hides the action, with no alert', async () => {
    const { user } = setup({ 'POST /listing-health/scans': () => envelope(501, 'NOT_IMPLEMENTED') })
    await selectAll(user)
    await user.click(await screen.findByTestId('bulk-scan'))
    expect((await screen.findByTestId('scan-unavailable')).textContent).toContain('Nothing was scanned')
    await selectAll(user)
    await waitFor(() => expect(screen.queryByTestId('bulk-scan')).toBeNull())
    expect(screen.getByTestId('bulk-approve')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('every run sends a new Idempotency-Key', async () => {
    const { user, fetchMock } = setup({
      'POST /listing-health/scans': () => json(202, { data: [queued('S1', 'a'), queued('S2', 'b'), queued('S3', 'c'), queued('S4', 'd')] }),
      'GET /listing-health/scans/S1': () => json(200, done('S1', 'a')),
      'GET /listing-health/scans/S2': () => json(200, done('S2', 'b')),
      'GET /listing-health/scans/S3': () => json(200, done('S3', 'c')),
      'GET /listing-health/scans/S4': () => json(200, done('S4', 'd')),
    })
    await selectAll(user)
    await user.click(await screen.findByTestId('bulk-scan'))
    await screen.findByTestId('scan-result')
    await selectAll(user)
    await user.click(await screen.findByTestId('bulk-scan'))
    await waitFor(() => expect(keyOf(fetchMock, '/listing-health/scans')).toHaveLength(2))
    const [k1, k2] = keyOf(fetchMock, '/listing-health/scans')
    expect(k1).toBeTruthy()
    expect(k1).not.toBe(k2)
  })

  it('a 500-character name wraps in the result instead of pushing it wide', async () => {
    s.rows = [listing('a', 'p2')]
    const { user } = setup({
      'POST /listing-health/scans': () => json(202, { data: [queued('S1', 'a')] }),
      'GET /listing-health/scans/S1': () => json(200, done('S1', 'a')),
    })
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('K'.repeat(500))
    await user.click(within(table()).getByRole('checkbox', { name: 'Select all loaded rows' }))
    await user.click(await screen.findByTestId('bulk-scan'))
    const link = await within(await screen.findByTestId('scan-result')).findByText('K'.repeat(500))
    // The Link mock drops its class: the wrap sits on the name's own column.
    expect(link.closest('span')?.className).toContain('min-w-0')
    expect(link.closest('span')?.className).toContain('break-words')
  })

  it('a 429 on a scan read waits Retry-After before reading again, then shows the result', async () => {
    s.rows = [listing('a')]
    const { user, calls } = setup({
      'POST /listing-health/scans': () => json(202, { data: [queued('S1', 'a')] }),
      'GET /listing-health/scans/S1': [
        () => json(429, { error: { type: 'RATE_LIMITED', message: 'Slow down.', status: 429, correlation_id: 'req-test', details: null, error_report: null } }, { 'Retry-After': '2' }),
        () => json(200, done('S1', 'a')),
      ],
    })
    await selectAll(user)
    await user.click(await screen.findByTestId('bulk-scan'))
    const reads = () => calls.filter((c) => c.path === '/listing-health/scans/S1')
    await waitFor(() => expect(reads()).toHaveLength(1), { timeout: 3000 })
    const refusedAt = Date.now()
    await waitFor(() => expect(screen.getByTestId('scan-result').textContent).toContain('1 scanned'), { timeout: 6000 })
    expect(reads()).toHaveLength(2)
    // The second read came after the 2 s wait (plus the pass gap), never at once.
    expect(Date.now() - refusedAt).toBeGreaterThanOrEqual(1900)
  }, 10000)

  it('Close stops the reads', async () => {
    s.rows = [listing('a')]
    const { user, calls } = setup({
      'POST /listing-health/scans': () => json(202, { data: [queued('S1', 'a')] }),
      'GET /listing-health/scans/S1': () => json(200, { ...queued('S1', 'a'), status: 'running' }),
    })
    await selectAll(user)
    await user.click(await screen.findByTestId('bulk-scan'))
    const result = await screen.findByTestId('scan-result')
    const reads = () => calls.filter((c) => c.path === '/listing-health/scans/S1').length
    await waitFor(() => expect(reads()).toBeGreaterThanOrEqual(1), { timeout: 3000 })
    await user.click(within(result).getByRole('button', { name: 'Close' }))
    const after = reads()
    await new Promise((r) => setTimeout(r, 2500))
    expect(reads()).toBe(after)
    expect(screen.queryByTestId('scan-result')).toBeNull()
  }, 10000)

  it('leaving the page stops the reads', async () => {
    s.rows = [listing('a')]
    const { user, calls } = setup({
      'POST /listing-health/scans': () => json(202, { data: [queued('S1', 'a')] }),
      'GET /listing-health/scans/S1': () => json(200, { ...queued('S1', 'a'), status: 'running' }),
    })
    await selectAll(user)
    await user.click(await screen.findByTestId('bulk-scan'))
    const reads = () => calls.filter((c) => c.path === '/listing-health/scans/S1').length
    await waitFor(() => expect(reads()).toBeGreaterThanOrEqual(1), { timeout: 3000 })
    cleanup()
    const after = reads()
    await new Promise((r) => setTimeout(r, 2500))
    expect(reads()).toBe(after)
  }, 10000)

  it('reads at most 4 scans a pass, so 200 selected never floods the brand’s request limit', async () => {
    s.rows = Array.from({ length: 10 }, (_, i) => listing(`r${i}`))
    const routes: Record<string, () => Response> = {
      'POST /listing-health/scans': () => json(202, { data: s.rows.map((r) => queued(`S-${(r as { id: string }).id}`, (r as { id: string }).id)) }),
    }
    for (const r of s.rows as { id: string }[]) routes[`GET /listing-health/scans/S-${r.id}`] = () => json(200, { ...queued(`S-${r.id}`, r.id), status: 'running' })
    const { user, calls } = setup(routes)
    await selectAll(user)
    await user.click(await screen.findByTestId('bulk-scan'))
    const reads = () => calls.filter((c) => c.method === 'GET' && c.path.startsWith('/listing-health/scans/')).length
    await waitFor(() => expect(reads()).toBe(4), { timeout: 3000 })
    // The next pass waits 2 s per read of this one (8 s), not the 1 s job backoff.
    await new Promise((r) => setTimeout(r, 2500))
    expect(reads()).toBe(4)
  }, 10000)
})
