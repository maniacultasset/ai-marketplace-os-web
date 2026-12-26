/**
 * FE-06: the Products page's Health column, band filter and health sort, against the real client
 * and a fake fetch. Only while `capabilities.listing_health_enabled` is on; off, the page is
 * today's page even when the listings carry `latest_health` and the URL asks for a filter or sort.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryClient } from '@/lib/query-client'
import { installFetch, json, jwt, type Handler } from '@/test/fake-api'
import type { ProductsSearch } from './products-search'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, 'data-testid': testId, className }: { children: ReactNode; to?: string; 'data-testid'?: string; className?: string }) => (
    <a href={to} data-testid={testId} className={className}>
      {children}
    </a>
  ),
}))
vi.mock('@/components/app/page-header', () => ({
  Page: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  PageHeader: ({ title, actions, description }: { title: ReactNode; actions?: ReactNode; description?: ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {description}
      {actions}
    </header>
  ),
}))

// Radix Select measures and scrolls its list; jsdom has none of these.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver
Element.prototype.scrollIntoView ??= () => {}
Element.prototype.hasPointerCapture ??= () => false
Element.prototype.releasePointerCapture ??= () => {}

const { ProductsPage } = await import('./products-page')
const { MARKETPLACES } = await import('@/components/la')
const MARKET_HEADERS = MARKETPLACES.filter((m) => m.supported).map((m) => m.short)

const AT = '2026-12-20T09:00:00Z'
const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const me = { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }
const tenant = (on: boolean) => ({ id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { listing_health_enabled: on } })
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 200, next_cursor: null } })

const product = (i: number, sku: string) => ({
  id: `p${i}`,
  sku,
  title: `Kurta set ${sku}`,
  category: 'ethnic_wear_kurta_sets',
  status: 'draft',
  created_at: AT,
  updated_at: AT,
  attributes: {},
  images: [],
  parent_product_id: null,
  identifier_exemption: false,
  brand_name_inherited: false,
})
const health = (score: string, band: string, confidence = 'high', coverage?: string) => ({ scan_id: `s-${score}`, score, band, confidence, coverage, finished_at: AT })
const listing = (i: number, latest: unknown, marketplace = 'amazon') => ({
  id: `l${i}-${marketplace}`,
  product_id: `p${i}`,
  marketplace,
  status: 'validated',
  display_state: 'ready_to_approve',
  needs_you_count: 0,
  marketplace_state: 'not_submitted',
  current_version_id: 'v1',
  approved_version_id: null,
  created_at: AT,
  updated_at: AT,
  status_changed_at: AT,
  latest_health: latest,
})

// API order (newest first): RISK, NONE, HEALTHY, THIN, WORK.
const PRODUCTS = [product(1, 'RISK-55'), product(2, 'NONE'), product(3, 'HEALTHY-91'), product(4, 'THIN'), product(5, 'WORK-72')]
const LISTINGS = [
  listing(1, health('55.40', 'at_risk', 'low', '0.6400')),
  listing(2, null),
  listing(3, health('91.00', 'healthy')),
  listing(4, health('30.00', 'insufficient_data')),
  listing(5, health('72.00', 'needs_work')),
]

function setup(opts: { on?: boolean; search?: ProductsSearch; width?: number; routes?: Record<string, Handler> } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, me),
    'GET /tenants/me': () => json(200, tenant(opts.on ?? true), { ETag: 'W/"1"' }),
    'GET /products': (c) => json(200, page(c.query.includes('archived=true') ? [] : PRODUCTS)),
    'GET /listings': () => json(200, page(LISTINGS)),
    'GET /issues': () => json(200, page([])),
    ...opts.routes,
  })
  const user = userEvent.setup()
  const view = (search?: ProductsSearch) => <ProductsPage search={search} onSearch={search ? () => {} : undefined} />
  const ui = (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>{opts.width ? <div style={{ width: opts.width }}>{view(opts.search)}</div> : view(opts.search)}</TooltipProvider>
    </QueryClientProvider>
  )
  render(ui)
  return { user, calls: api.calls }
}

const table = () => screen.getByRole('table')
const headers = () => within(table()).getAllByRole('columnheader').map((h) => h.textContent?.trim() ?? '')
const skus = () =>
  within(table())
    .getAllByRole('row')
    .slice(1)
    .map((r) => PRODUCTS.find((p) => r.textContent?.includes(p.sku))?.sku)

/** The table has its rows and the brand's switches have landed. */
async function loaded(on: boolean) {
  await waitFor(() => expect(within(table()).getAllByRole('row').length).toBe(PRODUCTS.length + 1))
  if (on) await waitFor(() => expect(headers()).toContain('Health score'))
  // Off: the tenant read has answered (nothing on the page changes when it does).
  else await waitFor(() => expect(queryClient.getQueryCache().getAll().some((q) => q.state.data && JSON.stringify(q.state.data).includes('"listing_health_enabled":false'))).toBe(true))
}

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn())
})

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('Products Health column (listing health on)', () => {
  it('adds a Health score column after Overall', async () => {
    setup()
    await loaded(true)
    expect(headers().slice(-4)).toEqual(['Overall', 'Health score', 'Issues', 'Activity'])
  })

  it('shows the score with its band, Rough score on low confidence, as a whole number', async () => {
    setup()
    await loaded(true)
    const risk = within(table()).getAllByRole('row').find((r) => r.textContent?.includes('RISK-55'))!
    const cell = within(risk).getByTestId('health-cell')
    expect(within(cell).getByTestId('health-score').textContent).toBe('55')
    expect(within(cell).getByTestId('band-chip').textContent).toContain('At risk')
    expect(cell.textContent).toContain('Rough score')
  })

  it('shows how much was checked and the confidence under the score, on the table and the card', async () => {
    setup()
    await loaded(true)
    const basisOf = (sku: string) =>
      within(within(table()).getAllByRole('row').find((r) => r.textContent?.includes(sku))!).queryByTestId('health-basis')?.textContent ?? null
    expect(basisOf('RISK-55')).toBe('64% of checks, Low confidence')
    // A server without `coverage`: the confidence alone.
    expect(basisOf('WORK-72')).toBe('High confidence')
    expect(basisOf('THIN')).toBeNull()
    expect(basisOf('NONE')).toBeNull()
    expect(screen.getAllByTestId('card-health')[0]!.textContent).toContain('64% of checks, Low confidence')
  })

  it('says what blocks a listing on the card only, and one listing’s status once', async () => {
    const blocked = { ...listing(1, health('20.00', 'critical')), status: 'needs_human', display_state: 'needs_you', needs_you_count: 2 }
    const both = [listing(3, health('91.00', 'healthy')), listing(3, null, 'flipkart')]
    setup({ routes: { 'GET /listings': () => json(200, page([blocked, ...both])) } })
    await loaded(true)
    const cards = screen.getAllByTestId('card-health').map((h) => h.parentElement!)
    const cardOf = (sku: string) => cards.find((c) => c.textContent?.includes(sku))!
    expect(within(table()).queryByTestId('health-blocks')).toBeNull()
    expect(within(cardOf('RISK-55')).getByTestId('health-blocks').textContent).toBe('2 problems block this listing')
    // One listing: Amazon's chip and Flipkart's. Two: the overall chip as well. None: it says Draft.
    const chips = (sku: string) => cardOf(sku).querySelectorAll('[data-status]').length
    expect(chips('HEALTHY-91')).toBe(chips('RISK-55') + 1)
    expect(chips('NONE')).toBe(chips('RISK-55') + 1)
  })

  it('reads "Not scanned" with no scan, never 0, and no number under Not enough data', async () => {
    setup()
    await loaded(true)
    const rowOf = (sku: string) => within(table()).getAllByRole('row').find((r) => r.textContent?.includes(sku))!
    const none = rowOf('NONE')
    expect(within(none).getByTestId('health-not-scanned').textContent).toBe('Not scanned')
    expect(within(none).queryByTestId('health-score')).toBeNull()
    const thin = within(rowOf('THIN')).getByTestId('health-cell')
    expect(within(thin).queryByTestId('health-score')).toBeNull()
    expect(within(thin).getByTestId('band-chip').textContent).toContain('Not enough data')
  })

  it('shows "?" when the listings could not be loaded, and no health filter or sort', async () => {
    setup({ routes: { 'GET /listings': () => json(500, { error: { type: 'INTERNAL_ERROR', message: 'm', status: 500, correlation_id: 'r', details: null, error_report: null } }) } })
    await waitFor(() => expect(headers()).toContain('Health score'), { timeout: 5000 })
    await waitFor(() => expect(screen.getAllByTitle('Health score could not be loaded').length).toBeGreaterThan(0), { timeout: 5000 })
    expect(screen.queryByTestId('products-health-filter')).toBeNull()
    expect(screen.queryByTestId('products-health-sort')).toBeNull()
  })

  it('filters by band', async () => {
    const { user } = setup()
    await loaded(true)
    await user.click(screen.getByTestId('products-health-filter'))
    await user.click(await screen.findByRole('option', { name: 'At risk' }))
    await waitFor(() => expect(skus()).toEqual(['RISK-55']))
    await user.click(screen.getByTestId('products-health-filter'))
    await user.click(await screen.findByRole('option', { name: 'Not scanned' }))
    await waitFor(() => expect(skus()).toEqual(['NONE']))
    await user.click(screen.getByTestId('products-health-filter'))
    await user.click(await screen.findByRole('option', { name: 'Any health score' }))
    await waitFor(() => expect(skus()).toHaveLength(PRODUCTS.length))
  })

  it('a band with no match offers Clear filters', async () => {
    const { user } = setup()
    await loaded(true)
    await user.click(screen.getByTestId('products-health-filter'))
    await user.click(await screen.findByRole('option', { name: 'Critical' }))
    expect((await screen.findAllByText('No products match')).length).toBeGreaterThan(0)
    await user.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]!)
    await waitFor(() => expect(skus()).toHaveLength(PRODUCTS.length))
  })

  it('sorts by health, not scanned last both ways, and back to newest first', async () => {
    const { user } = setup()
    await loaded(true)
    expect(skus()).toEqual(['RISK-55', 'NONE', 'HEALTHY-91', 'THIN', 'WORK-72'])
    await user.click(screen.getByTestId('products-health-sort'))
    await user.click(await screen.findByRole('option', { name: 'Health score: lowest first' }))
    await waitFor(() => expect(skus()).toEqual(['RISK-55', 'WORK-72', 'HEALTHY-91', 'THIN', 'NONE']))
    await user.click(screen.getByTestId('products-health-sort'))
    await user.click(await screen.findByRole('option', { name: 'Health score: highest first' }))
    await waitFor(() => expect(skus()).toEqual(['HEALTHY-91', 'WORK-72', 'RISK-55', 'THIN', 'NONE']))
    await user.click(screen.getByTestId('products-health-sort'))
    await user.click(await screen.findByRole('option', { name: 'Newest first' }))
    await waitFor(() => expect(skus()).toEqual(['RISK-55', 'NONE', 'HEALTHY-91', 'THIN', 'WORK-72']))
  })

  it('reads the band and sort from the URL', async () => {
    setup({ search: { sort: 'health_desc' } })
    await loaded(true)
    expect(skus()).toEqual(['HEALTHY-91', 'WORK-72', 'RISK-55', 'THIN', 'NONE'])
  })

  it('fits a 320px container: the phone card gives health its own wrapping line', async () => {
    setup({ width: 320 })
    await loaded(true)
    const cards = screen.getAllByTestId('card-health')
    expect(cards).toHaveLength(PRODUCTS.length)
    for (const c of cards) {
      expect(c.className).toContain('flex-wrap')
      expect(c.className).toContain('min-w-0')
    }
    const cell = within(cards[0]!).getByTestId('health-cell')
    expect(cell.className).toContain('flex-wrap')
    expect(cell.className).toContain('min-w-0')
  })
})

describe('Products page with listing health off', () => {
  it('is today\'s page: no Health column, card line, filter or sort, even with latest_health and a URL filter', async () => {
    setup({ on: false, search: { health: 'at_risk', sort: 'health_asc' } })
    await loaded(false)
    expect(headers().slice(1)).toEqual(['Product', 'SKU', 'Var.', ...MARKET_HEADERS, 'Overall', 'Issues', 'Activity'])
    expect(screen.queryByTestId('health-cell')).toBeNull()
    expect(screen.queryByTestId('health-not-scanned')).toBeNull()
    expect(screen.queryByTestId('card-health')).toBeNull()
    expect(screen.queryByTestId('products-health-filter')).toBeNull()
    expect(screen.queryByTestId('products-health-sort')).toBeNull()
    // The URL's band and sort are ignored: every row, in the list order.
    expect(skus()).toEqual(['RISK-55', 'NONE', 'HEALTHY-91', 'THIN', 'WORK-72'])
  })
})
