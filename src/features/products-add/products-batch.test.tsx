/**
 * "Add marketplace" for a selection on Products (BULK-4), against the real client and a fake fetch:
 * more than one product is one POST /listings/generate/batch whose run shows above the list and
 * survives a reload; one product, or a brand without bulk drafting, keeps one call per marketplace.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'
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
const { cleanProductsSearch } = await import('./products-search')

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
const listing = (i: number, status: string) => ({
  id: `l${i}`,
  product_id: `p${i}`,
  marketplace: 'amazon',
  status,
  display_state: 'draft',
  needs_you_count: 0,
  marketplace_state: 'not_submitted',
  current_version_id: 'v1',
  approved_version_id: null,
  created_at: AT,
  updated_at: AT,
  status_changed_at: AT,
  latest_health: null,
})
const RUN = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const run = (outcome = 'running', counts: Record<string, number> = { drafted: 1, queued: 1 }) => ({
  batch_id: RUN,
  kind: 'generate',
  item_count: 2,
  counts_by_state: {},
  created_at: AT,
  driver: null,
  items: { outcome, counts, drafted_blocked: 0 },
})
const accepted = () => json(202, { batch_id: RUN, job_id: 'j1', item_count: 2, poll_url: '/api/v1/jobs/j1', batch_url: `/api/v1/batches/${RUN}` })
const accounts = page([{ id: 'acc1', marketplace: 'amazon', status: 'active', seller_id: 'S1', created_at: AT }])

/** The URL's part: what the page asks to change is what it gets back. */
const urlSearch = () => JSON.parse(screen.getByTestId('url').textContent!) as ProductsSearch
function Routed({ initial }: { initial: ProductsSearch }) {
  const [search, setSearch] = useState(initial)
  return (
    <>
      <ProductsPage search={search} onSearch={(p) => setSearch((s) => cleanProductsSearch({ ...s, ...p }))} />
      <output data-testid="url">{JSON.stringify(search)}</output>
    </>
  )
}

function setup({ on = true, search = {}, products = [product(1, 'A'), product(2, 'B'), product(3, 'C')], routes = {} }: { on?: boolean; search?: ProductsSearch; products?: unknown[]; routes?: Record<string, Handler | Handler[]> } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, me),
    'GET /tenants/me': () => json(200, tenant(on), { ETag: 'W/"1"' }),
    'GET /products': (c) => json(200, page(c.query.includes('archived=true') ? [] : products)),
    'GET /listings': () => json(200, page([listing(3, 'failed')])),
    'GET /issues': () => json(200, page([])),
    'GET /marketplaces/accounts': () => json(200, accounts),
    [`GET /batches/${RUN}`]: () => json(200, run()),
    ...routes,
  })
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Routed initial={search} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return { ...api, user: userEvent.setup() }
}
const sent = (calls: { method: string; path: string; body: unknown }[], path: string) => calls.filter((c) => c.method === 'POST' && c.path === path)
const keysOf = (fetchMock: ReturnType<typeof installFetch>['fetchMock']) =>
  fetchMock.mock.calls
    .map(([input, init]) => (input instanceof Request ? input : new Request(input as string, init as RequestInit)))
    .filter((r) => r.method === 'POST' && r.url.endsWith('/listings/generate/batch'))
    .map((r) => r.headers.get('Idempotency-Key'))

/** Selects rows (0: the header, so all of them), opens the dialog and ticks Amazon. */
async function openFor(user: ReturnType<typeof userEvent.setup>, rows: number[], health = true) {
  const table = screen.getByRole('table', { name: 'Products' })
  await waitFor(() => expect(within(table).getAllByRole('checkbox').length).toBeGreaterThan(1))
  // The brand's switches decide which way the drafts go.
  if (health) await within(table).findByRole('columnheader', { name: 'Health score' })
  for (const i of rows) await user.click(within(table).getAllByRole('checkbox')[i]!)
  await user.click(await screen.findByTestId('bulk-add-marketplace'))
  const dialog = await screen.findByRole('dialog', { name: 'Add marketplace' })
  await user.click(await within(dialog).findByRole('checkbox', { name: /Amazon/ }))
  return within(dialog).getByTestId('start-generate') as HTMLButtonElement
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

describe('Add marketplace for a selection', () => {
  it('starts one server run for two quick presses and shows its progress on the page', async () => {
    const { calls, user } = setup({ routes: { 'POST /listings/generate/batch': accepted } })
    // The third product's listing failed: the server writes it again, so it counts.
    const start = await openFor(user, [0])
    expect(start.textContent).toBe('Write 3 listings')
    fireEvent.click(start)
    fireEvent.click(start)
    const progress = await screen.findByTestId('batch-progress')
    expect(progress.textContent).toContain('Writing 1 of 2')
    expect(sent(calls, '/listings/generate/batch').map((c) => c.body)).toEqual([{ product_ids: ['p1', 'p2', 'p3'], marketplaces: ['amazon'] }])
    expect(sent(calls, '/listings/generate')).toEqual([])
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByTestId('bulk-add-marketplace')).toBeNull()
    expect(urlSearch()).toEqual({ batch: RUN })
    expect(document.activeElement).toBe(screen.getByTestId('products-batch'))
  })

  it('shows the run again after a reload, and Close takes it off the page only', async () => {
    const { calls, user } = setup({ search: { batch: RUN, q: 'A' }, routes: { [`GET /batches/${RUN}`]: () => json(200, run('succeeded', { drafted: 2 })) } })
    expect((await screen.findByTestId('batch-progress')).textContent).toContain('2 listings ready for review')
    await user.click(screen.getByTestId('products-batch-close'))
    expect(screen.queryByTestId('products-batch')).toBeNull()
    expect(urlSearch()).toEqual({ q: 'A' })
    expect(calls.filter((c) => c.method === 'POST')).toEqual([])
  })

  it('says calmly that another run is going, keeps the selection and can be pressed again', async () => {
    const { user, fetchMock } = setup({ routes: { 'POST /listings/generate/batch': [() => envelope(429, 'RATE_LIMITED', 'm'), accepted] } })
    const start = await openFor(user, [1, 2])
    await user.click(start)
    expect((await screen.findByTestId('run-refusal-calm')).textContent).toContain('Another bulk run is going for this brand')
    expect(screen.queryByRole('alert')).toBeNull()
    await user.click(screen.getByTestId('start-generate'))
    await screen.findByTestId('batch-progress')
    // The same request, so the same key: the server never starts it twice.
    const keys = keysOf(fetchMock)
    expect(keys).toHaveLength(2)
    expect(keys[0]).toBe(keys[1])
  })

  it.each([
    ['nothing left', () => envelope(409, 'INVALID_STATUS_TRANSITION', 'm'), 'Nothing is left to write'],
    ['a deleted product', () => envelope(404, 'NOT_FOUND', 'm'), 'no longer exists'],
  ])('words %s plainly', async (_name, answer, words) => {
    const { user } = setup({ routes: { 'POST /listings/generate/batch': answer } })
    await user.click(await openFor(user, [1, 2]))
    await waitFor(() => expect(screen.getByRole('dialog').textContent).toContain(words))
  })

  it('goes product by product when the server says bulk drafting is off', async () => {
    const { calls, user } = setup({
      routes: {
        'POST /listings/generate/batch': () => envelope(501, 'NOT_IMPLEMENTED', 'm'),
        'POST /listings/generate': () => json(202, { job_id: 'j', listing_id: 'l', poll_url: '/x', status: 'queued', estimated_duration_seconds: 30 }),
      },
    })
    await user.click(await openFor(user, [1, 2]))
    expect((await screen.findByTestId('generate-results')).textContent).toContain('2 listings queued')
    expect(sent(calls, '/listings/generate')).toHaveLength(2)
  })

  it('keeps today’s path for one product, and for a brand without bulk drafting', async () => {
    const one = () => json(202, { job_id: 'j', listing_id: 'l', poll_url: '/x', status: 'queued', estimated_duration_seconds: 30 })
    const first = setup({ routes: { 'POST /listings/generate': one } })
    await first.user.click(await openFor(first.user, [1]))
    await screen.findByTestId('generate-results')
    expect(first.calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual(['/listings/generate'])
    cleanup()
    queryClient.clear()
    const off = setup({ on: false, search: { batch: RUN }, routes: { 'POST /listings/generate': one } })
    await off.user.click(await openFor(off.user, [1, 2], false))
    await screen.findByTestId('generate-results')
    expect(off.calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual(['/listings/generate', '/listings/generate'])
    // A run in the URL is not read while the switch is off.
    expect(screen.queryByTestId('products-batch')).toBeNull()
    expect(off.calls.some((c) => c.path.startsWith('/batches'))).toBe(false)
  })

  it('starts nothing over 200 products and says so', async () => {
    const { calls, user } = setup({ products: Array.from({ length: 201 }, (_, i) => product(i + 10, `S${i}`)) })
    const start = await openFor(user, [0])
    expect(start.disabled).toBe(true)
    expect(screen.getByTestId('too-many-products').textContent).toContain('One run takes up to 200 products. You chose 201')
    expect(calls.filter((c) => c.method === 'POST')).toEqual([])
    // 201 rows in jsdom take seconds on a slow runner.
  }, 20_000)
})
