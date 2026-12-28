/**
 * Products shows its rows as soon as the products, the listings and the brand are read (the brand says
 * whether sending to Amazon is paused, and whether listings have a score). The open issues come page by
 * page and can take seconds: until the last page is in, the Issues cell says it is loading, never 0 and
 * never the count of the pages so far. Everything else in a row comes from the listing itself.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryClient } from '@/lib/query-client'
import { keysFor } from '@/lib/query-keys'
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
  PageHeader: ({ title, description }: { title: ReactNode; description?: ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {description}
    </header>
  ),
}))
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

const { ProductsPage } = await import('./products-page')

const AT = '2026-12-20T09:00:00Z'
const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const me = { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }
const page = (data: unknown[], next: string | null = null) => ({ data, page: { has_more: !!next, limit: 200, next_cursor: next } })
const product = (n: number) => ({
  id: `p${n}`,
  sku: `SKU-${n}`,
  title: `Kurta ${n}`,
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
const listing = (n: number, over: object) => ({
  id: `l${n}`,
  product_id: `p${n}`,
  marketplace: 'amazon',
  status: 'validated',
  display_state: 'ready_to_approve',
  needs_you_count: 0,
  marketplace_state: 'not_submitted',
  current_version_id: 'v1',
  approved_version_id: null,
  created_at: AT,
  updated_at: AT,
  status_changed_at: AT,
  latest_health: null,
  ...over,
})
const LISTINGS = [
  listing(1, { display_state: 'needs_you', needs_you_count: 2 }),
  listing(2, { status: 'published', display_state: 'published', marketplace_state: 'live' }),
]
const issue = (id: string, listingId: string) => ({ id, listing_id: listingId, status: 'open' })

/** The pages of open issues that wait for an answer, by cursor (`first` for the first one). */
let issuePages: Map<string, (r: Response) => void>
const answer = async (cursor: string, r: Response) => {
  await waitFor(() => expect(issuePages.has(cursor)).toBe(true))
  await act(async () => issuePages.get(cursor)!(r))
}

const brandRead = (capabilities: object = {}) => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities }, { ETag: 'W/"1"' })

function open(search: ProductsSearch = {}, { listings = LISTINGS, brand = () => brandRead() }: { listings?: unknown[]; brand?: Handler } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  installFetch({
    'GET /auth/me': () => json(200, me),
    'GET /tenants/me': brand,
    'GET /products': (c) => json(200, page(c.query.includes('archived=true') ? [] : [product(1), product(2)])),
    'GET /listings': () => json(200, page(listings)),
    'GET /issues': (c) => new Promise<Response>((resolve) => issuePages.set(new URLSearchParams(c.query).get('cursor') ?? 'first', resolve)),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ProductsPage search={search} onSearch={() => {}} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

const table = () => screen.getByRole('table')
const row = (sku: string) => within(table()).getAllByRole('row').find((r) => r.textContent?.includes(sku))!
/** The text of the row's Issues cell. */
const issuesCell = (sku: string) => {
  const at = within(table()).getAllByRole('columnheader').findIndex((h) => h.textContent?.trim() === 'Issues')
  return within(row(sku)).getAllByRole('cell')[at]!
}
const cards = () => screen.getByRole('list', { name: 'Products' }).textContent ?? ''
const rowsShown = () => waitFor(() => expect(row('SKU-1')).toBeTruthy())

beforeEach(() => {
  issuePages = new Map()
  vi.stubGlobal('scrollTo', vi.fn())
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

it('shows the rows, their status and the tab counts while the open issues are still read', async () => {
  open()
  await rowsShown()
  expect(row('SKU-1').textContent).toContain('Needs you')
  expect(row('SKU-1').textContent).toContain('2 to fix')
  expect(row('SKU-2').textContent).toContain('Live')
  expect(screen.getByTestId('products-count').textContent).toBe('2 products · 0 variants')
  const tabs = screen.getByRole('radiogroup', { name: 'Overall status' }).textContent
  expect(tabs).toMatch(/All\s*2/)
  expect(tabs).toMatch(/Needs you\s*1/)
  expect(tabs).toMatch(/Live\s*1/)
})

it('says the issue count is loading until the last page is in, then shows it', async () => {
  open()
  await rowsShown()
  const loading = () => {
    for (const sku of ['SKU-1', 'SKU-2']) {
      expect(issuesCell(sku).textContent).toBe('Open issues are loading')
      expect(issuesCell(sku).querySelector('[data-slot=skeleton]')).toBeTruthy()
    }
    expect(cards()).not.toMatch(/\d+ issues?/)
    expect(cards()).toContain('Open issues are loading')
  }
  loading()
  // One page of two: still not the count.
  await answer('first', json(200, page([issue('i1', 'l1'), issue('i2', 'l1')], 'c2')))
  await waitFor(() => expect(issuePages.has('c2')).toBe(true))
  loading()
  await answer('c2', json(200, page([issue('i3', 'l1')])))
  await waitFor(() => expect(issuesCell('SKU-1').textContent).toBe('3'))
  expect(issuesCell('SKU-2').textContent).toBe('0')
  expect(cards()).toContain('3 issues')
  expect(cards()).not.toContain('loading')
})

it('a filter works on the rows meanwhile, by the status of the listing', async () => {
  open({ status: 'needs-you' })
  await rowsShown()
  expect(within(table()).getAllByRole('row')).toHaveLength(2)
  expect(issuesCell('SKU-1').textContent).toBe('Open issues are loading')
})

it('issues that cannot be read show as unknown, and the rows stay', async () => {
  open()
  await rowsShown()
  await answer('first', envelope(403, 'FORBIDDEN'))
  await waitFor(() => expect(issuesCell('SKU-1').textContent).toContain('could not be loaded'))
  expect(row('SKU-1').textContent).toContain('Needs you')
  expect(screen.getByText('Open issues could not be loaded.')).toBeTruthy()
})

/** The brand's read, not answered until `answerBrand`. */
function brandWaits() {
  let go!: (r: Response) => void
  const brand: Handler = () => new Promise<Response>((resolve) => (go = resolve))
  return { brand, answerBrand: (r: Response) => act(async () => go(r)) }
}
/** Everything the page says until `run` is done, change by change. */
async function said(run: () => Promise<void>) {
  const seen = [document.body.textContent ?? '']
  const watch = new MutationObserver(() => seen.push(document.body.textContent ?? ''))
  watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
  await run()
  watch.disconnect()
  return seen
}
const settle = () => act(() => new Promise((r) => setTimeout(r, 60)))
const tab = (name: string) => screen.getByRole('radiogroup', { name: 'Overall status' }).textContent?.match(new RegExp(`${name}\\s*(\\d*)`))?.[1]

it('the brand answers last, and sending to Amazon is paused: the listing never shows as one to send', async () => {
  const { brand, answerBrand } = brandWaits()
  const approved = listing(1, { status: 'approved', display_state: 'approved', approved_version_id: 'v1' })
  open({}, { listings: [approved], brand })
  let before: unknown
  const seen = await said(async () => {
    await settle()
    before = [screen.queryByText('SKU-1'), screen.getByTestId('products-count').textContent, tab('All'), tab('Needs you'), tab('In progress')]
    await answerBrand(brandRead({ amazon_publishing_enabled: false }))
    await rowsShown()
  })
  expect(row('SKU-1').textContent?.toLowerCase()).toContain('sending paused')
  expect([tab('Needs you'), tab('In progress')]).toEqual(['0', '1'])
  expect(seen.filter((t) => t.includes('Approved, not sent'))).toEqual([])
  // Not known yet is not 0 either.
  expect(before).toEqual([null, 'Loading products…', '', '', ''])
})

it('the brand answers last, on a link to the healthy listings: no other row shows meanwhile', async () => {
  const { brand, answerBrand } = brandWaits()
  const health = (band: string, score: number) => ({ latest_health: { band, score, confidence: 'high', scanned_at: AT, top_reasons: [] } })
  open({ health: 'healthy' }, { listings: [listing(1, health('critical', 20)), listing(2, health('healthy', 92))], brand })
  const seen = await said(async () => {
    await settle()
    await answerBrand(brandRead({ listing_health_enabled: true }))
    await waitFor(() => expect(row('SKU-2')).toBeTruthy())
  })
  expect(within(table()).getAllByRole('row')).toHaveLength(2)
  expect(seen.filter((t) => t.includes('SKU-1'))).toEqual([])
})

it('the brand cannot be read: the rows show, and stay while it is read again', async () => {
  let reads = 0
  open({}, { brand: () => (reads++ ? new Promise<Response>(() => {}) : envelope(403, 'FORBIDDEN')) })
  await rowsShown()
  await act(async () => void queryClient.refetchQueries({ queryKey: keysFor('t1').brand.profile() }))
  await settle()
  expect(reads).toBe(2)
  expect(row('SKU-1').textContent).toContain('Needs you')
})
