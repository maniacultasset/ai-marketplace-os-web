/**
 * Profit page (V2 Week 4, tier A) against the real client and a fake fetch: the switch (no read
 * while off), profit on with Listing Health off, the body in integer paise and bps, nothing sent
 * for a blank or bad field, "Fees not set" with no money figure, the notes, 501, 404, the calm
 * refusals, a server field error, a stale answer cleared, and a 320px container.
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
import type { ProfitOut } from './model'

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
  PageHeader: ({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) => (
    <header>
      <h1>{title}</h1>
      <p data-testid="page-description">{description}</p>
      {actions}
    </header>
  ),
}))

const { ProfitPage } = await import('./profit-page')

type Spec = { paths: Record<string, Record<string, { responses: Record<string, { content?: Record<string, { example?: unknown }> }> }>> }
const example = (openapi as unknown as Spec).paths['/api/v1/profit/calculate']!.post!.responses['200']!.content!['application/json']!.example as ProfitOut

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const me = { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }
// Profit alone (Q46): Listing Health is off in these tests.
const tenant = (on: boolean) => ({ id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { listing_health_enabled: false, profit_enabled: on } })
const listing = (title = 'Acme cotton kurta') => ({
  id: 'l1',
  product_id: 'p1',
  marketplace: 'amazon',
  status: 'live',
  current_version_id: 'v1',
  approved_version_id: 'v1',
  content: { content: { title, bullets: [], description: '' }, attributes: {} },
  created_at: '2026-12-09T09:00:00Z',
  updated_at: '2026-12-09T09:00:00Z',
  status_changed_at: '2026-12-09T09:00:00Z',
})
const err = (status: number, type: string, details: unknown[] | null = null, headers: Record<string, string> = {}) =>
  json(status, { error: { type, message: 'm', status, correlation_id: 'r-1', details, error_report: null } }, headers)

function setup(routes: Record<string, Handler | Handler[]> = {}, opts: { on?: boolean; width?: number; title?: string } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, me),
    'GET /tenants/me': () => json(200, tenant(opts.on ?? true), { ETag: 'W/"1"' }),
    'GET /listings/l1': () => json(200, listing(opts.title), { ETag: 'W/"1"' }),
    'POST /profit/calculate': () => json(200, example),
    ...routes,
  })
  const user = userEvent.setup()
  const page = <ProfitPage listingId="l1" />
  render(<QueryClientProvider client={queryClient}>{opts.width ? <div style={{ width: opts.width }}>{page}</div> : page}</QueryClientProvider>)
  return { ...api, user }
}

const FILLED: Record<string, string> = { price: '499.50', cost: '200', gst: '5', shipping: '0', packaging: '12.25', returns: '10', ads: '0' }

async function fill(user: ReturnType<typeof userEvent.setup>, values: Record<string, string> = FILLED) {
  for (const [f, v] of Object.entries(values)) {
    const input = await screen.findByTestId(`profit-${f}`)
    await user.clear(input)
    if (v) await user.type(input, v)
  }
}

const profitCalls = (calls: { path: string }[]) => calls.filter((c) => c.path.startsWith('/profit'))
const healthCalls = (calls: { path: string }[]) => calls.filter((c) => c.path.startsWith('/listing-health'))

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('ProfitPage', () => {
  it('while off it says so and makes no profit request', async () => {
    const { calls } = setup({}, { on: false })
    expect(await screen.findByText('Profit is not on for this brand')).toBeTruthy()
    expect(screen.queryByTestId('profit-form')).toBeNull()
    expect(profitCalls(calls)).toEqual([])
  })

  it('with profit on and Listing Health off it works and reads no health or score', async () => {
    const { calls, user } = setup()
    await fill(user)
    await user.click(screen.getByTestId('check-profit'))
    expect(await screen.findByTestId('fees-not-set')).toBeTruthy()
    expect(healthCalls(calls)).toEqual([])
    expect(screen.queryByText(/score/i)).toBeNull()
  })

  it('sends the listing and integer paise and bps; fees not set shows no money figure', async () => {
    const { calls, user } = setup()
    await fill(user)
    await user.click(screen.getByTestId('check-profit'))
    const result = await screen.findByTestId('profit-result')
    const post = calls.filter((c) => c.method === 'POST' && c.path === '/profit/calculate')
    expect(post).toHaveLength(1)
    expect(post[0]!.body).toEqual({
      listing_id: 'l1',
      price_paise: 49950,
      mrp_paise: null,
      cost_paise: 20000,
      gst_bps: 500,
      shipping_paise: 0,
      packaging_paise: 1225,
      return_bps: 1000,
      ad_bps: 0,
      target_margin_bps: null,
    })
    expect(result.getAttribute('data-kind')).toBe('fees_not_set')
    expect(within(result).getByText('Fees not set')).toBeTruthy()
    // No rupee figure at all, and never ₹0.
    expect(result.textContent).not.toMatch(/₹\s*\d/)
    expect(screen.queryByTestId('profit-notes')).toBeNull()
  })

  it('a blank form sends nothing and marks every required field; nothing is filled in', async () => {
    const { calls, user } = setup()
    await user.click(await screen.findByTestId('check-profit'))
    expect(profitCalls(calls)).toEqual([])
    for (const f of ['price', 'cost', 'gst', 'shipping', 'packaging', 'returns', 'ads'])
      expect(screen.getByTestId(`profit-${f}`).getAttribute('aria-invalid')).toBe('true')
    for (const f of ['mrp', 'margin']) expect(screen.getByTestId(`profit-${f}`).getAttribute('aria-invalid')).toBe('false')
    expect((screen.getByTestId('profit-gst') as HTMLInputElement).value).toBe('')
    // Polish: focus goes to the first marked field on screen (on a phone it is above the button).
    expect(document.activeElement).toBe(screen.getByTestId('profit-price'))
  })

  it('focus goes to the first marked field in screen order, not form order', async () => {
    const { user } = setup()
    // GST comes before shipping in the request, but after packaging on screen.
    await fill(user, { ...FILLED, gst: '', packaging: '' })
    await user.click(screen.getByTestId('check-profit'))
    expect(document.activeElement).toBe(screen.getByTestId('profit-packaging'))
  })

  it('a failed listing read says the name is missing and the check still works', async () => {
    // A 403 is not retried, so the test does not wait out the 5xx retries.
    const { calls, user } = setup({ 'GET /listings/l1': () => envelope(403, 'FORBIDDEN') })
    expect((await screen.findByTestId('profit-listing-unread')).textContent).toContain('The check still works')
    await fill(user)
    await user.click(screen.getByTestId('check-profit'))
    await screen.findByTestId('fees-not-set')
    expect(profitCalls(calls)).toHaveLength(1)
  })

  it("'1.005' is refused before any request", async () => {
    const { calls, user } = setup()
    await fill(user, { ...FILLED, price: '1.005' })
    await user.click(screen.getByTestId('check-profit'))
    expect(await screen.findByText('Use at most 2 decimals, like 499 or 499.50.')).toBeTruthy()
    expect(profitCalls(calls)).toEqual([])
  })

  it('price above the MRP comes as a note beside fees not set', async () => {
    const { user } = setup({ 'POST /profit/calculate': () => json(200, { ...example, warnings: ['fees_not_set', 'price_above_mrp'] }) })
    await fill(user, { ...FILLED, mrp: '450' })
    await user.click(screen.getByTestId('check-profit'))
    expect((await screen.findByTestId('profit-notes')).textContent).toContain('Your selling price is above the MRP.')
  })

  it('a 501 reads as not available yet, never as an error', async () => {
    const { user } = setup({ 'POST /profit/calculate': () => envelope(501, 'NOT_IMPLEMENTED') })
    await fill(user)
    await user.click(screen.getByTestId('check-profit'))
    expect(await screen.findByText('Profit is not available yet')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a 404 reads as listing not found', async () => {
    setup({ 'GET /listings/l1': () => envelope(404, 'NOT_FOUND') })
    expect(await screen.findByText('Listing not found')).toBeTruthy()
  })

  it('a 422 at category says there is no fee table for the listing, calmly', async () => {
    const { user } = setup({ 'POST /profit/calculate': () => err(422, 'VALIDATION_FAILED', [{ loc: ['body', 'category'], msg: 'unknown' }]) })
    await fill(user)
    await user.click(screen.getByTestId('check-profit'))
    expect((await screen.findByTestId('profit-unknown-pair')).textContent).toContain('no fee table')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a server 422 on a field marks that field', async () => {
    const { user } = setup({ 'POST /profit/calculate': () => err(422, 'VALIDATION_FAILED', [{ loc: ['body', 'gst_bps'], msg: 'bad' }]) })
    await fill(user)
    await user.click(screen.getByTestId('check-profit'))
    await waitFor(() => expect(screen.getByTestId('profit-gst').getAttribute('aria-invalid')).toBe('true'))
    expect(document.activeElement).toBe(screen.getByTestId('profit-gst'))
    expect(screen.getByText('Kuinn could not use this value. Check it and try again.')).toBeTruthy()
    expect(screen.queryByText('The check could not run')).toBeNull()
  })

  it('a 429 waits as the server says', async () => {
    const { user } = setup({ 'POST /profit/calculate': () => err(429, 'RATE_LIMITED', null, { 'Retry-After': '120' }) })
    await fill(user)
    await user.click(screen.getByTestId('check-profit'))
    expect((await screen.findByTestId('profit-rate-limited')).textContent).toContain('Try again in 2 minutes.')
  })

  it('another failure is an error with its reference', async () => {
    const { user } = setup({ 'POST /profit/calculate': () => err(500, 'INTERNAL') })
    await fill(user)
    await user.click(screen.getByTestId('check-profit'))
    expect((await screen.findByRole('alert')).textContent).toContain('The check could not run')
  })

  it('changing a number clears the answer for the old numbers', async () => {
    const { user } = setup()
    await fill(user)
    await user.click(screen.getByTestId('check-profit'))
    await screen.findByTestId('profit-result')
    await user.type(screen.getByTestId('profit-cost'), '5')
    expect(screen.queryByTestId('profit-result')).toBeNull()
    expect(screen.getByTestId('profit-empty')).toBeTruthy()
  })

  it('fits a 320px container with a 500-character title', async () => {
    setup({}, { width: 320, title: 'K'.repeat(500) })
    expect(await screen.findByTestId('profit-form')).toBeTruthy()
    await waitFor(() => expect(screen.getByTestId('page-description').textContent).toContain('K'.repeat(500)))
  })
})
