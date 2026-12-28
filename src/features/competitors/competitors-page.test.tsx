/**
 * Competitors page (V2 Week 4) against the real client and a fake fetch: the switch (no read
 * while off), 501 and 404, no refresh yet, a non-Amazon listing, the contract example, the
 * server's numbers and order shown as sent, pricing gaps, the refresh and each refusal, the
 * role gate, and a 320px container.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import openapi from '@/api/openapi.json'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'
import type { ComparableSet, CompetitorsRead } from './model'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, 'data-testid': testId }: { children: ReactNode; to?: string; 'data-testid'?: string }) => (
    <a href={to} data-testid={testId}>
      {children}
    </a>
  ),
}))
vi.mock('@/components/app/page-header', () => ({
  Page: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  PageHeader: ({ title, actions }: { title: ReactNode; actions?: ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {actions}
    </header>
  ),
}))

const { CompetitorsPage } = await import('./competitors-page')

type Spec = { paths: Record<string, Record<string, { responses: Record<string, { content?: Record<string, { example?: unknown }> }> }>> }
const example = (openapi as unknown as Spec).paths['/api/v1/competitors/listings/{listing_id}']!.get!.responses['200']!.content!['application/json']!.example as CompetitorsRead

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const me = (role = 'owner') => ({ user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role, memberships, is_platform_admin: false })
const tenant = (on: boolean) => ({ id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { listing_health_enabled: true, competitors_enabled: on } })
const listing = {
  id: 'l1',
  product_id: 'p1',
  marketplace: 'amazon',
  status: 'live',
  current_version_id: 'v1',
  approved_version_id: 'v1',
  content: { content: { title: 'Acme cotton kurta', bullets: [], description: '' }, attributes: {} },
  created_at: '2026-12-09T09:00:00Z',
  updated_at: '2026-12-09T09:00:00Z',
  status_changed_at: '2026-12-09T09:00:00Z',
}
const withSet = (over: Partial<ComparableSet>): CompetitorsRead => ({ ...example, comparables: { ...example.comparables!, ...over } })
const job = (status: string) => ({ job_id: 'j1', status, attempt: 1, max_attempts: 3, progress_pct: 0, queued_at: '2026-12-18T09:00:00Z', request_id: 'req-j', schema_version: '3.0.0' })
const limited = (retryAfter: string) =>
  json(429, { error: { type: 'RATE_LIMITED', message: 'm', status: 429, correlation_id: 'r', details: null, error_report: null } }, { 'Retry-After': retryAfter })

function setup(routes: Record<string, Handler | Handler[]> = {}, opts: { on?: boolean; role?: string; width?: number } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, me(opts.role)),
    'GET /tenants/me': () => json(200, tenant(opts.on ?? true), { ETag: 'W/"1"' }),
    'GET /listings/l1': () => json(200, listing, { ETag: 'W/"1"' }),
    'GET /competitors/listings/l1': () => json(200, example),
    ...routes,
  })
  const user = userEvent.setup()
  const page = <CompetitorsPage listingId="l1" />
  render(<QueryClientProvider client={queryClient}>{opts.width ? <div style={{ width: opts.width }}>{page}</div> : page}</QueryClientProvider>)
  return { ...api, user }
}

const competitorCalls = (calls: { path: string }[]) => calls.filter((c) => c.path.startsWith('/competitors'))

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('CompetitorsPage', () => {
  it('while off it says so and makes no competitors request', async () => {
    const { calls } = setup({}, { on: false })
    expect(await screen.findByText('Competitors are not on for this brand')).toBeTruthy()
    expect(competitorCalls(calls)).toEqual([])
    expect(screen.queryByTestId('refresh-competitors')).toBeNull()
  })

  it('a 501 reads as not available yet, never as an error, with no refresh button', async () => {
    setup({ 'GET /competitors/listings/l1': () => envelope(501, 'NOT_IMPLEMENTED') })
    expect(await screen.findByText('Competitors are not available yet')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByTestId('refresh-competitors')).toBeNull()
  })

  it('a 404 reads as listing not found', async () => {
    setup({ 'GET /competitors/listings/l1': () => envelope(404, 'NOT_FOUND') })
    expect(await screen.findByText('Listing not found')).toBeTruthy()
    expect(screen.queryByTestId('refresh-competitors')).toBeNull()
  })

  it('before the first refresh it says so and offers the refresh', async () => {
    setup({ 'GET /competitors/listings/l1': () => json(200, { listing_id: 'l1', comparables: null, cannot_measure: [] }) })
    expect((await screen.findByTestId('competitors-empty')).textContent).toContain('No competitors read yet')
    expect(screen.getByTestId('refresh-competitors')).toBeTruthy()
  })

  describe('without a working Amazon connection the refresh can only fail', () => {
    const none = { 'GET /competitors/listings/l1': () => json(200, { listing_id: 'l1', comparables: null, cannot_measure: [] }) }
    const accounts = (...status: string[]) => ({
      'GET /marketplaces/accounts': () =>
        json(200, { data: status.map((s) => ({ id: 'a1', marketplace: 'amazon', marketplace_id: 'A21TJRUUN4KGV', region: 'India', seller_id: 'A1', status: s, created_at: '2026-12-09T09:00:00Z' })), page: { has_more: false, next_cursor: null, limit: 100 } }),
    })

    it.each([
      ['no account', [], 'owner', 'Connect Amazon to see similar products', 'Connect Amazon'],
      ['only a removed account', ['revoked'], 'owner', 'Connect Amazon to see similar products', 'Connect Amazon'],
      ['a connection to renew', ['needs_reconnect'], 'owner', 'Connect Amazon again to see similar products', 'Reconnect Amazon'],
      ['no account', [], 'operator', 'No Amazon account is connected', null],
      ['a connection to renew', ['needs_reconnect'], 'operator', 'Amazon has to be connected again', null],
      ['no account', [], 'reviewer', 'No Amazon account is connected', null],
    ] as const)('%s (%s) as %s', async (_, status, role, title, button) => {
      setup({ ...none, ...accounts(...status) }, { role })
      const empty = await screen.findByTestId('competitors-empty')
      await vi.waitFor(() => expect(empty.textContent).toContain(title))
      expect(screen.queryByTestId('refresh-competitors')).toBeNull()
      expect(within(empty).queryByRole('link')?.textContent ?? null).toBe(button)
      if (!button) expect(empty.textContent).toMatch(/An owner or admin can (re)?connect it\./)
    })

    it('with a set on the page it keeps the set and says why it cannot be read again', async () => {
      setup(accounts('needs_reconnect'))
      const note = await screen.findByTestId('competitors-connection')
      expect(note.textContent).toContain('Connect Amazon again')
      expect(note.textContent).toContain('These products are from the last read.')
      expect(screen.getAllByTestId('comparable').length).toBeGreaterThan(0)
      expect(screen.queryByTestId('refresh-competitors')).toBeNull()
    })

    it.each([
      ['a working account', accounts('active')],
      ['accounts that could not be read', { 'GET /marketplaces/accounts': () => envelope(403, 'PERMISSION_DENIED') }],
    ])('%s changes nothing', async (_, routes) => {
      setup({ ...none, ...routes })
      expect((await screen.findByTestId('competitors-empty')).textContent).toContain('No competitors read yet')
      await new Promise((r) => setTimeout(r, 50))
      expect(screen.getByTestId('refresh-competitors')).toBeTruthy()
    })
  })

  it('a listing not on Amazon says Amazon only and hides the refresh', async () => {
    setup({ 'GET /competitors/listings/l1': () => json(200, { listing_id: 'l1', comparables: null, cannot_measure: ['marketplace_unsupported'] }) })
    expect((await screen.findByTestId('competitors-unsupported')).textContent).toContain('Amazon listings only')
    expect(screen.queryByTestId('refresh-competitors')).toBeNull()
  })

  it('renders the contract example: items in the server order, prices as sent', async () => {
    setup()
    const rows = within(await screen.findByTestId('comparables')).getAllByTestId('comparable')
    expect(rows.map((r) => r.getAttribute('data-asin'))).toEqual(['B0KURTA001', 'B0KURTA002'])
    expect(within(rows[0]!).getByTestId('comparable-price').textContent).toBe('₹799')
    expect(rows[0]!.textContent).toContain('Other Brand')
    expect(rows[0]!.textContent).toContain('Sales rank 120')
    expect(screen.getByTestId('own-price').textContent).toBe('₹899')
    expect(screen.getByTestId('own-position').textContent).toBe('Within the others’ range')
    expect(screen.getByTestId('comparables').textContent).toContain('Searched for cotton kurta')
    expect(within(screen.getByTestId('own-item')).getByTestId('comparable').getAttribute('data-asin')).toBe('B0OWNKURTA')
    // Reviews and ratings are a note, not a gap.
    expect(screen.queryByTestId('set-gaps')).toBeNull()
    expect(screen.getByText(/Reviews and ratings are never read/)).toBeTruthy()
  })

  it('shows the server’s position and median as sent, even when the item prices would say otherwise', async () => {
    setup({
      'GET /competitors/listings/l1': () =>
        json(
          200,
          withSet({
            items: [
              { asin: 'B0ZZZZZZZ9', title: 'Dear kurta', price: { amount: '5000.00', currency: 'INR' }, cannot_measure: [] },
              { asin: 'B0AAAAAAA1', title: 'Cheap kurta', price: { amount: '100.00', currency: 'INR' }, cannot_measure: [] },
            ],
            price_position: { min: { amount: '1.00', currency: 'INR' }, median: { amount: '2.00', currency: 'INR' }, max: { amount: '3.00', currency: 'INR' }, own: 'above' },
          }),
        ),
    })
    const rows = within(await screen.findByTestId('comparables')).getAllByTestId('comparable')
    expect(rows.map((r) => r.getAttribute('data-asin'))).toEqual(['B0ZZZZZZZ9', 'B0AAAAAAA1'])
    expect(screen.getByTestId('position-min').textContent).toBe('₹1')
    expect(screen.getByTestId('position-median').textContent).toBe('₹2')
    expect(screen.getByTestId('position-max').textContent).toBe('₹3')
    expect(screen.getByTestId('own-position').getAttribute('data-position')).toBe('above')
  })

  it('no prices on the account: no position, the pricing note, and no price reads as "No price"', async () => {
    setup({
      'GET /competitors/listings/l1': () =>
        json(
          200,
          withSet({
            pricing: 'role_missing',
            price_position: null,
            own: null,
            cannot_measure: ['pricing_role_missing'],
            items: [{ asin: 'B0KURTA001', title: 'Printed cotton kurta', price: null, cannot_measure: ['price'] }],
          }),
        ),
    })
    expect((await screen.findByTestId('no-position')).textContent).toContain('could not place your price')
    expect(screen.getByTestId('pricing-note').textContent).toContain('can’t read prices')
    expect(screen.getByTestId('comparable-price').textContent).toBe('No price')
    expect(screen.queryByText(/(INR |₹)0/)).toBeNull()
    expect(screen.getByTestId('set-gaps').textContent).toContain('refused the price read')
    expect(screen.getByTestId('own-item').textContent).toContain('did not return your own item')
  })

  it('a place with no own item shows the place and range, and never "No price" beside it', async () => {
    setup({ 'GET /competitors/listings/l1': () => json(200, withSet({ anchor_asin: null, own: null })) })
    const card = await screen.findByTestId('price-position')
    expect(within(card).getByTestId('own-position').textContent).toBe('Within the others’ range')
    expect(within(card).getByTestId('position-min').textContent).toBe('₹799')
    expect(within(card).getByTestId('position-max').textContent).toBe('₹999')
    expect(within(card).queryByTestId('own-price')).toBeNull()
    expect(card.textContent).not.toContain('No price')
    expect(within(card).queryByText('Your price')).toBeNull()
  })

  it('no own item and no place, as an older server sends it: the card says so, with no price row', async () => {
    setup({ 'GET /competitors/listings/l1': () => json(200, withSet({ anchor_asin: null, own: null, price_position: null, cannot_measure: ['price'] })) })
    const card = await screen.findByTestId('price-position')
    expect(within(card).getByTestId('no-position').textContent).toContain('could not place your price')
    expect(card.textContent).not.toContain('No price')
    expect(within(card).queryByTestId('own-position')).toBeNull()
  })

  it('a partial set says some prices are missing; catalog access pending is worded', async () => {
    setup({ 'GET /competitors/listings/l1': () => json(200, withSet({ partial: true, pricing: 'partial', cannot_measure: ['marketplace_access_pending'], items: [] })) })
    expect((await screen.findByTestId('pricing-note')).textContent).toContain('without a price')
    expect(screen.getByTestId('set-gaps').textContent).toContain('has not given Kuinn access')
    expect(screen.getByTestId('no-comparables').textContent).toBe('No similar products found this time.')
  })

  it('refresh: one POST with an Idempotency-Key, polls the job, then reads the set again', async () => {
    const { user, calls, fetchMock } = setup({
      'POST /competitors/listings/l1/refresh': () => json(202, { job_id: 'j1', poll_url: '/api/v1/jobs/j1', status: 'queued' }),
      'GET /jobs/j1': [() => json(200, job('running')), () => json(200, job('succeeded'))],
    })
    await user.click(await screen.findByTestId('refresh-competitors'))
    expect((await screen.findByTestId('refresh-job')).textContent).toContain('Reading competitors')
    await waitFor(() => expect(screen.getByTestId('refresh-job').textContent).toContain('Refresh finished'), { timeout: 8000 })
    const posts = competitorCalls(calls).filter((c) => c.path.endsWith('/refresh'))
    expect(posts).toHaveLength(1)
    const req = fetchMock.mock.calls.map(([i, init]) => (i instanceof Request ? i : new Request(i, init))).find((r) => r.url.endsWith('/refresh'))!
    expect(req.headers.get('Idempotency-Key')).toBeTruthy()
    await waitFor(() => expect(competitorCalls(calls).filter((c) => c.path === '/competitors/listings/l1').length).toBeGreaterThan(1))
  }, 15_000)

  it('a refresh that ends with still no set says nothing was read, never "updated"', async () => {
    const { user } = setup({
      'GET /competitors/listings/l1': () => json(200, { listing_id: 'l1', comparables: null, cannot_measure: [] }),
      'POST /competitors/listings/l1/refresh': () => json(202, { job_id: 'j1', poll_url: '/api/v1/jobs/j1', status: 'queued' }),
      'GET /jobs/j1': () => json(200, job('succeeded')),
    })
    await user.click(await screen.findByTestId('refresh-competitors'))
    await waitFor(() => expect(screen.getByTestId('refresh-job').textContent).toContain('read nothing'), { timeout: 8000 })
    expect(screen.queryByText('Refresh finished')).toBeNull()
  }, 15_000)

  it('a first refresh never flashes "read nothing" while the slow read after the job is still coming', async () => {
    let release: (r: Response) => void = () => {}
    const slow = new Promise<Response>((r) => (release = r))
    const { user, calls } = setup({
      'GET /competitors/listings/l1': [() => json(200, { listing_id: 'l1', comparables: null, cannot_measure: [] }), () => slow],
      'POST /competitors/listings/l1/refresh': () => json(202, { job_id: 'j1', poll_url: '/api/v1/jobs/j1', status: 'queued' }),
      'GET /jobs/j1': () => json(200, job('succeeded')),
    })
    const seen: string[] = []
    const record = () => {
      const t = document.querySelector('[data-testid="refresh-job"]')?.textContent
      if (t) seen.push(t)
    }
    const observer = new MutationObserver(record)
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    try {
      await user.click(await screen.findByTestId('refresh-competitors'))
      await waitFor(() => expect(competitorCalls(calls).filter((c) => c.path === '/competitors/listings/l1').length).toBe(2), { timeout: 8000 })
      record()
      expect(seen.some((t) => t.includes('read nothing'))).toBe(false)
      expect(screen.getByTestId('refresh-job').textContent).toContain('loading the results')
      release(json(200, example))
      await waitFor(() => expect(screen.getByTestId('refresh-job').textContent).toContain('Refresh finished'))
      await screen.findAllByTestId('comparable')
      record()
      expect(seen.some((t) => t.includes('read nothing'))).toBe(false)
    } finally {
      observer.disconnect()
    }
  }, 15_000)

  it('a refresh whose read after the job fails does not say "read nothing"', async () => {
    const { user } = setup({
      'GET /competitors/listings/l1': [() => json(200, { listing_id: 'l1', comparables: null, cannot_measure: [] }), () => envelope(500, 'INTERNAL')],
      'POST /competitors/listings/l1/refresh': () => json(202, { job_id: 'j1', poll_url: '/api/v1/jobs/j1', status: 'queued' }),
      'GET /jobs/j1': () => json(200, job('succeeded')),
    })
    await user.click(await screen.findByTestId('refresh-competitors'))
    await waitFor(() => expect(screen.getByTestId('refresh-job').textContent).toBe('Refresh finished'), { timeout: 8000 })
    expect(screen.queryByText(/read nothing/)).toBeNull()
  }, 15_000)

  it('a 429 words the server’s Retry-After', async () => {
    const { user } = setup({ 'POST /competitors/listings/l1/refresh': () => limited('3600') })
    await user.click(await screen.findByTestId('refresh-competitors'))
    expect((await screen.findByTestId('refresh-wait')).textContent).toContain('about 60 minutes')
  })

  it('a 409 AUTH_EXPIRED asks to reconnect Amazon', async () => {
    const { user } = setup({ 'POST /competitors/listings/l1/refresh': () => envelope(409, 'AUTH_EXPIRED') })
    await user.click(await screen.findByTestId('refresh-competitors'))
    const b = await screen.findByTestId('refresh-reconnect')
    expect(within(b).getByText('Go to marketplaces').getAttribute('href')).toBe('/marketplaces')
  })

  it('a reused key gets a new key on the next press', async () => {
    const { user, fetchMock } = setup({
      'POST /competitors/listings/l1/refresh': [() => envelope(409, 'IDEMPOTENCY_KEY_REUSED'), () => json(202, { job_id: 'j1', poll_url: '/api/v1/jobs/j1', status: 'queued' })],
      'GET /jobs/j1': () => json(200, job('running')),
    })
    await user.click(await screen.findByTestId('refresh-competitors'))
    expect(await screen.findByRole('alert')).toBeTruthy()
    await user.click(screen.getByTestId('refresh-competitors'))
    await screen.findByTestId('refresh-job')
    const keys = fetchMock.mock.calls
      .map(([i, init]) => (i instanceof Request ? i : new Request(i, init)))
      .filter((r) => r.url.endsWith('/refresh'))
      .map((r) => r.headers.get('Idempotency-Key'))
    expect(keys).toHaveLength(2)
    expect(keys[0]).not.toBe(keys[1])
  })

  it('a reviewer reads the set but sees no refresh', async () => {
    setup({}, { role: 'reviewer' })
    await screen.findAllByTestId('comparable')
    expect(screen.queryByTestId('refresh-competitors')).toBeNull()
  })

  it('fits a 320px container: a 500-character title wraps', async () => {
    const long = 'K'.repeat(500)
    setup({ 'GET /competitors/listings/l1': () => json(200, withSet({ items: [{ asin: 'B0KURTA001', title: long, price: { amount: '799.00', currency: 'INR' }, cannot_measure: [] }] })) }, { width: 320 })
    const title = await screen.findByText(long)
    expect(title.className).toContain('break-words')
    expect(title.className).toContain('min-w-0')
  })
})
