/**
 * "Check health" on Listings on Amazon (V2 G2) against the real client and a fake fetch: one press
 * posts {snapshot_id} once, the row follows its check and shows the band and score as sent, checks of
 * two rows run side by side, a check is followed again after leaving the page, and every refusal,
 * failure and missing permission reads calmly.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { TooltipProvider } from '@/components/ui/tooltip'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, search, ...rest }: { children: ReactNode; to?: string; params?: Record<string, string>; search?: { scan?: string }; 'data-testid'?: string }) => (
    <a href={params ? Object.entries(params).reduce((p, [k, v]) => p!.replace(`$${k}`, v), to) : to} data-scan={search?.scan} data-testid={rest['data-testid']}>
      {children}
    </a>
  ),
}))
vi.mock('@/components/app/page-header', () => ({
  Page: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  PageHeader: ({ title }: { title: ReactNode }) => <h1>{title}</h1>,
}))

const { MarketplaceListingsPage } = await import('./marketplace-listings-page')
type Search = Parameters<typeof MarketplaceListingsPage>[0]['search']

const snap = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  marketplace_account_id: 'acc1',
  marketplace: 'amazon',
  seller_sku: `SKU-${id}`,
  asin: 'B0TEST',
  listing_id: null,
  in_kuinn: false,
  origin: 'catalog_import',
  statuses: ['BUYABLE', 'DISCOVERABLE'],
  suppressed: false,
  suppressed_signal: null,
  title: `Kurta ${id}`,
  content_digest: 'a'.repeat(64),
  fetched_at: '2026-12-10T08:00:00Z',
  ...over,
})
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 50, next_cursor: null } })
const scan = (id: string, snapshot_id: string, status = 'queued', over: Record<string, unknown> = {}) => ({
  id,
  snapshot_id,
  listing_id: null,
  listing_version_id: null,
  status,
  reason: 'manual',
  hard_gates: [],
  created_at: '2026-12-20T08:00:00Z',
  ...(status === 'succeeded' ? { band: 'needs_work', score: '72.0', coverage: '0.8', confidence: 'high' } : {}),
  ...over,
})

function Harness() {
  const [search, setSearch] = useState<Search>({})
  return <MarketplaceListingsPage search={search} onSearch={(p) => setSearch((s) => ({ ...s, ...p }))} />
}
const view = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Harness />
      </TooltipProvider>
    </QueryClientProvider>,
  )

function setup(routes: Record<string, Handler | Handler[]> = {}, role = 'owner') {
  const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: role as 'owner' }]
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role, memberships, is_platform_admin: false }),
    'GET /tenants/me': () =>
      json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { listing_health_enabled: true, catalog_import_enabled: true, listing_health_adopt_enabled: true } }, { ETag: 'W/"1"' }),
    'GET /marketplaces/accounts': () => json(200, page([])),
    'GET /listing-health/snapshots': () => json(200, page([snap('s1'), snap('s2')])),
    'GET /listing-health/scans': () => json(200, page([])),
    ...routes,
  })
  const user = userEvent.setup()
  view()
  return { ...api, user }
}
/** The table's health cells, in row order (the small-screen cards repeat them). */
const cells = async () => within(await screen.findByRole('table', { name: 'Listings on Amazon' })).findAllByTestId('health-cell')
const posts = (calls: { method: string; path: string; body: unknown }[]) => calls.filter((c) => c.method === 'POST' && c.path === '/listing-health/scans')
const keys = (fetchMock: ReturnType<typeof installFetch>['fetchMock']) =>
  fetchMock.mock.calls
    .map(([input, init]) => (input instanceof Request ? input : new Request(input as string, init as RequestInit)))
    .filter((r) => r.method === 'POST' && r.url.endsWith('/listing-health/scans'))
    .map((r) => r.headers.get('Idempotency-Key'))

beforeEach(() => {
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('Check health on a row', () => {
  it('shows the newest band and score of each row from one read, and says so when this read has none', async () => {
    const { calls } = setup({
      'GET /listing-health/scans': () => json(200, page([scan('B', 's1', 'succeeded'), scan('A', 's1', 'succeeded', { score: '10.0' })])),
    })
    const [a, b] = await cells()
    await waitFor(() => expect(a!.textContent).toContain('Health score 72'))
    expect(a!.textContent).toContain('Needs work')
    expect(within(a!).getByTestId('check-health').textContent).toBe('Check again Kurta s1')
    expect(b!.textContent).toContain('Not checked since the last read')
    expect(within(b!).getByTestId('check-health').textContent).toBe('Check health Kurta s2')
    // One read for every row, not one per row: the brand's 120 requests a minute are shared.
    expect(calls.filter((c) => c.path === '/listing-health/scans' && c.method === 'GET')).toHaveLength(1)
    // No row is in Kuinn, so the Kuinn listings are not read.
    expect(calls.some((c) => c.path === '/listings')).toBe(false)
  })

  it('a Kuinn row whose read was replaced keeps the score of the listing, and links to its health page', async () => {
    const { calls } = setup({
      // The check was of an earlier read (s0): the list has only the newest one.
      'GET /listing-health/snapshots': () => json(200, page([snap('s1', { in_kuinn: true, listing_id: 'l1' }), snap('s2', { in_kuinn: true, listing_id: 'l2' }), snap('s3')])),
      'GET /listing-health/scans': () => json(200, page([scan('A', 's0', 'succeeded', { score: '64.0' })])),
      'GET /listings': () =>
        json(200, page([{ id: 'l1', status: 'published', latest_health: { scan_id: 'A', band: 'needs_work', score: '64.0', coverage: '0.8', confidence: 'high', finished_at: '2026-12-12T08:00:00Z' } }, { id: 'l2', status: 'published', latest_health: null }])),
    })
    const [a, b, c] = await cells()
    await waitFor(() => expect(a!.textContent).toContain('Health score 64'))
    expect(a!.textContent).toContain('Last check in Kuinn: 12 Dec')
    expect(within(a!).getByTestId('see-report').getAttribute('href')).toBe('/listings/l1/health')
    expect(within(a!).getByTestId('check-health').textContent).toContain('Check again')
    for (const cell of [b, c]) expect(cell!.textContent).toContain('Not checked since the last read')
    // One read of the listings for every row.
    expect(calls.filter((x) => x.path === '/listings')).toHaveLength(1)
  })

  it('a Kuinn row whose finished check has no band still ends its loading', async () => {
    setup({
      'GET /listing-health/snapshots': () => json(200, page([snap('s1', { in_kuinn: true, listing_id: 'l1' })])),
      'GET /listing-health/scans': () => json(200, page([scan('A', 's1', 'succeeded', { band: null, score: null })])),
      'GET /listings': () => json(200, page([{ id: 'l1', status: 'published', latest_health: null }])),
    })
    const [a] = await cells()
    await waitFor(() => expect(a!.textContent).toContain('Not checked since the last read'))
  })

  it('two quick presses start one check, which the row follows to its score', async () => {
    let done = false
    const { calls } = setup({
      'POST /listing-health/scans': () => json(202, { data: [scan('N', 's1')] }),
      'GET /listing-health/scans/N': () => {
        done = true
        return json(200, scan('N', 's1', 'succeeded', { band: 'healthy', score: '91.0' }))
      },
      'GET /listing-health/scans': () => json(200, page(done ? [scan('N', 's1', 'succeeded', { band: 'healthy', score: '91.0' })] : [])),
    })
    const [a] = await cells()
    const button = within(a!).getByTestId('check-health')
    // Both presses before React renders again: a disabled button alone would not stop the second.
    act(() => {
      button.click()
      button.click()
    })
    const running = await within(a!).findByTestId('checking')
    // The same button, still focusable, and a press while the check runs does nothing.
    expect(running).toBe(button)
    expect(running.getAttribute('aria-disabled')).toBe('true')
    running.click()
    await waitFor(() => expect(a!.textContent).toContain('Health score 91'), { timeout: 4000 })
    expect(posts(calls)).toHaveLength(1)
    expect(posts(calls)[0]!.body).toEqual({ targets: [{ snapshot_id: 's1' }] })
    expect(within(a!).getByTestId('check-health').textContent).toContain('Check again')
  })

  it('a check of a second row does not drop the first one', async () => {
    const { user } = setup({
      'POST /listing-health/scans': (c) => {
        const id = (c.body as { targets: { snapshot_id: string }[] }).targets[0]!.snapshot_id
        return json(202, { data: [scan(`N-${id}`, id)] })
      },
      'GET /listing-health/scans/N-s1': () => json(200, scan('N-s1', 's1', 'succeeded', { score: '61.0' })),
      'GET /listing-health/scans/N-s2': () => json(200, scan('N-s2', 's2', 'succeeded', { score: '62.0' })),
    })
    const [a, b] = await cells()
    await user.click(within(a!).getByTestId('check-health'))
    await user.click(within(b!).getByTestId('check-health'))
    await waitFor(
      () => {
        expect(a!.textContent).toContain('Health score 61')
        expect(b!.textContent).toContain('Health score 62')
      },
      { timeout: 6000 },
    )
  })

  it('follows a running check again after the seller leaves and comes back, with no second request', async () => {
    let ready = false
    const { calls, user } = setup({
      'POST /listing-health/scans': () => json(202, { data: [scan('N', 's1')] }),
      'GET /listing-health/scans/N': () => json(200, scan('N', 's1', ready ? 'succeeded' : 'running')),
    })
    await user.click(within((await cells())[0]!).getByTestId('check-health'))
    await within((await cells())[0]!).findByTestId('checking')
    cleanup()
    view()
    const [again] = await cells()
    expect(within(again!).getByTestId('checking')).toBeTruthy()
    expect(within(again!).queryByTestId('check-health')).toBeNull()
    ready = true
    await waitFor(() => expect(again!.textContent).toContain('Health score 72'), { timeout: 5000 })
    expect(posts(calls)).toHaveLength(1)
  })

  it('a request that got no answer goes again with the same key; an answered one gets a new key', async () => {
    const { user, fetchMock } = setup({
      'POST /listing-health/scans': [() => envelope(500, 'INTERNAL_ERROR'), () => envelope(429, 'BUDGET_EXCEEDED', 'Today’s allowance is used.'), () => envelope(429, 'BUDGET_EXCEEDED', 'Today’s allowance is used.')],
    })
    const [a] = await cells()
    for (const title of ['The health check could not start', 'No more health checks right now', 'No more health checks right now']) {
      await user.click(await within(a!).findByTestId('check-health'))
      expect((await screen.findAllByText(title)).length).toBeGreaterThan(0)
      await user.click(screen.getByRole('button', { name: 'Close' }))
    }
    const [first, second, third] = keys(fetchMock)
    expect(second).toBe(first)
    expect(third).not.toBe(first)
  })

  it('says a category Kuinn cannot match in plain words, with no code', async () => {
    const { user } = setup({
      'POST /listing-health/scans': () => json(202, { data: [scan('N', 's1')] }),
      'GET /listing-health/scans/N': () => json(200, scan('N', 's1', 'failed', { error_code: 'CATEGORY_NOT_MAPPED' })),
    })
    const [a] = await cells()
    await user.click(within(a!).getByTestId('check-health'))
    const note = await within(a!).findByTestId('check-note', {}, { timeout: 4000 })
    expect(note.textContent).toContain('Kuinn can’t match this kind of product to one of its categories yet')
    expect(a!.textContent).not.toContain('CATEGORY_NOT_MAPPED')
  })

  it('a used-up allowance reads calm, gets the focus and leaves the button', async () => {
    const { user } = setup({
      'POST /listing-health/scans': () =>
        json(429, { error: { type: 'BUDGET_EXCEEDED', message: 'Today’s allowance is used.', status: 429, correlation_id: 'r', details: null, error_report: null } }, { 'Retry-After': '7200' }),
    })
    const [a] = await cells()
    await user.click(within(a!).getByTestId('check-health'))
    const calm = await screen.findByTestId('scan-limit')
    expect(calm.textContent).toContain('You can check again in about 2 hours.')
    expect(calm.parentElement).toBe(document.activeElement)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(within(a!).getByTestId('check-health')).toBeTruthy()
  })

  it('a 501 hides the button on every row and keeps the scores', async () => {
    const { user } = setup({
      'POST /listing-health/scans': () => envelope(501, 'NOT_IMPLEMENTED'),
      'GET /listing-health/scans': () => json(200, page([scan('B', 's2', 'succeeded')])),
    })
    const [a, b] = await cells()
    await user.click(within(a!).getByTestId('check-health'))
    expect((await screen.findByTestId('scan-unavailable')).textContent).toContain('Health checks are not available yet')
    expect(screen.queryByTestId('check-health')).toBeNull()
    expect(b!.textContent).toContain('Health score 72')
  })

  it('a reviewer reads the score and has no button', async () => {
    const { calls } = setup({ 'GET /listing-health/scans': () => json(200, page([scan('B', 's1', 'succeeded')])) }, 'reviewer')
    const [a] = await cells()
    await waitFor(() => expect(a!.textContent).toContain('Health score 72'))
    expect(screen.queryByTestId('check-health')).toBeNull()
    expect(posts(calls)).toHaveLength(0)
  })

  it('a failed read of the earlier checks never says there is none', async () => {
    setup({ 'GET /listing-health/scans': () => envelope(403, 'PERMISSION_DENIED') })
    const [a] = await cells()
    await waitFor(() => expect(a!.textContent).toContain('Couldn’t load earlier checks'))
    expect(a!.textContent).not.toContain('Not checked')
  })

  it('the phone card has the same score and button', async () => {
    const { calls } = setup({ 'POST /listing-health/scans': () => json(202, { data: [scan('N', 's1')] }), 'GET /listing-health/scans/N': () => json(200, scan('N', 's1', 'running')) })
    await cells()
    const card = within(screen.getByRole('list', { name: 'Listings on Amazon' })).getAllByTestId('health-cell')[0]!
    fireEvent.click(within(card).getByTestId('check-health'))
    await within(card).findByTestId('checking')
    expect(posts(calls)).toHaveLength(1)
  })
})
