/**
 * W4-U12 gating sweep: the real app shell and route tree, with the Week 3-4 switches false, make
 * no request to a Week 3-4 path and show no Week 3-4 link.
 *
 * Switches held false in every case: new_categories_enabled, category_requests_enabled,
 * ai_spend_view_enabled, competitors_enabled, profit_enabled (Week 3-4), and keywords_enabled
 * (Week 2, off in prod). Two cases:
 * - every switch false (all 20 capability fields, so the brand sees V1);
 * - prod shape: the Week 1-2 switches that are on in prod true (listing_health, catalog_import,
 *   monitoring, listing_health_adopt, listing_health_fixes), so the health page mounts and the
 *   Competitors link has a place to show.
 * Week 3-4 paths are the ones added to the contract since Week 2 web (5e98d61). Pages: Home (AI
 * spend link), Settings (Fee tables), the Live page (Profit check), the health page (Competitors),
 * the guided form after "My category isn’t here" (category request input), and the four Week 3-4
 * pages opened directly.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import openapi from '@/api/openapi.json'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { installFetch, json, jwt, type Call } from '@/test/fake-api'
import report from '@/test/fixtures/health-report.json'
import { summary as homeSummary } from '@/test/home-summary'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})

// cmdk (the category search on the guided form) measures its list; jsdom has none of these.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver
Element.prototype.scrollIntoView ??= () => {}

const { routeTree } = await import('@/routeTree.gen')

/** Paths the Week 3-4 screens call. Kept in step with the contract by the first test. */
const W34 = [/^\/analytics\/ai-spend$/, /^\/catalog\/category-requests$/, /^\/competitors\//, /^\/profit\//]
const isW34 = (c: Call) => W34.some((re) => re.test(c.path))

const W34_SWITCHES = ['new_categories_enabled', 'category_requests_enabled', 'ai_spend_view_enabled', 'competitors_enabled', 'profit_enabled'] as const
const PROD_ON = ['listing_health_enabled', 'catalog_import_enabled', 'monitoring_enabled', 'listing_health_adopt_enabled', 'listing_health_fixes_enabled'] as const

type Spec = { paths: Record<string, unknown>; components: { schemas: Record<string, { properties?: Record<string, unknown> }> } }
const spec = openapi as unknown as Spec
const CAPABILITY_KEYS = Object.keys(spec.components.schemas.TenantCapabilitiesOut!.properties!)

function capabilities(on: readonly string[] = []): Record<string, boolean> {
  return Object.fromEntries(CAPABILITY_KEYS.map((k) => [k, on.includes(k)]))
}

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const me = { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }
const AT = '2026-12-09T09:00:00Z'
const listing = {
  id: 'l1',
  product_id: 'p1',
  marketplace: 'amazon',
  status: 'live',
  status_reason: null,
  marketplace_state: 'live',
  current_version_id: 'v1',
  approved_version_id: 'v1',
  live_url: null,
  validation: null,
  content: { content: { title: 'Organic cotton kurta set', bullets: [], description: '' }, attributes: {} },
  created_at: AT,
  updated_at: AT,
  status_changed_at: AT,
}
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 20, next_cursor: null } })
const scan = {
  id: 's1',
  status: 'succeeded',
  reason: 'manual',
  created_at: AT,
  finished_at: AT,
  listing_id: 'l1',
  listing_version_id: 'v1',
  score: '72.5',
  band: 'needs_work',
  coverage: '1.0',
  confidence: 'high',
  hard_gates: [],
}

function setup(path: string, on: readonly string[]) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, me),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: capabilities(on) }, { ETag: 'W/"1"' }),
    'GET /home/summary': () => json(200, homeSummary()),
    'GET /listings/l1': () => json(200, listing, { ETag: 'W/"1"' }),
    'GET /listings/l1/status': () => json(200, { status: 'live', marketplace_state: 'live' }),
    'GET /listings/l1/history': () => json(200, page([])),
    'GET /listings/l1/submissions': () => json(200, page([])),
    'GET /listing-health/scans': () => json(200, page([scan])),
    'GET /listing-health/scans/s1': () => json(200, { ...scan, report }),
    'GET /listing-health/fixes': () => json(200, page([])),
    'GET /listing-health/listings/l1/fix-history': () => json(200, { listing_id: 'l1', events: [] }),
  })
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }), context: { queryClient } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return api
}

async function pickNotListed() {
  const user = userEvent.setup()
  // The form opens on Identity; the next section is Category.
  await user.click(await screen.findByTestId('guided-step', {}, { timeout: 5000 }))
  await user.click(await screen.findByTestId('g-category-trigger'))
  await user.click(await screen.findByTestId('category-not-listed'))
}

/** Lets every read the page starts land, so a late read cannot slip past the check. */
async function settle(calls: Call[]) {
  let seen = -1
  for (let i = 0; i < 20 && seen !== calls.length; i++) {
    seen = calls.length
    await new Promise((r) => setTimeout(r, 50))
  }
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

const CASES = [
  { name: 'every switch false', on: [] as readonly string[] },
  { name: 'prod shape (Week 1-2 on, Week 3-4 and keywords off)', on: PROD_ON },
]

describe('W4-U12: Week 3-4 screens are silent with their switches false', () => {
  it('covers every path added to the contract since Week 2 web', () => {
    const added = ['/analytics/ai-spend', '/catalog/category-requests', '/competitors/listings/{listing_id}', '/competitors/listings/{listing_id}/refresh', '/profit/calculate', '/profit/fee-tables', '/profit/fee-tables/{fee_table_id}']
    for (const p of added) expect(Object.keys(spec.paths)).toContain(`/api/v1${p}`)
    for (const p of added) expect(W34.some((re) => re.test(p))).toBe(true)
    // The switches held false are real capability fields.
    for (const k of [...W34_SWITCHES, 'keywords_enabled', ...PROD_ON]) expect(CAPABILITY_KEYS).toContain(k)
    for (const k of PROD_ON) expect(W34_SWITCHES as readonly string[]).not.toContain(k)
  })

  describe.each(CASES)('$name', ({ on }) => {
    it('Home loads with no AI spend link and no Week 3-4 read', async () => {
      const { calls } = setup('/home', on)
      await screen.findByTestId('home-tiles', {}, { timeout: 5000 })
      await settle(calls)
      expect(screen.queryByTestId('home-ai-spend')).toBeNull()
      expect(screen.getByTestId('home-reports')).toBeTruthy()
      expect(calls.filter(isW34)).toEqual([])
    })

    it('Settings loads with no Fee tables item and no Week 3-4 read', async () => {
      const { calls } = setup('/settings', on)
      await screen.findByTestId('settings-nav', {}, { timeout: 5000 })
      await settle(calls)
      expect(screen.getByTestId('settings-nav').textContent).not.toMatch(/fee/i)
      expect(calls.filter(isW34)).toEqual([])
    })

    it('the Live page loads with no Profit check link and no Week 3-4 read', async () => {
      const { calls } = setup('/listings/l1/live', on)
      await screen.findByTestId('live-hero', {}, { timeout: 5000 })
      await settle(calls)
      expect(screen.queryByTestId('open-profit')).toBeNull()
      expect(calls.filter(isW34)).toEqual([])
    })

    it('the direct Week 3-4 pages make no Week 3-4 read', async () => {
      const pages = [
        ['/ai-spend', 'AI spend is not on for this brand'],
        ['/listings/l1/competitors', 'Competitors are not on for this brand'],
        ['/listings/l1/profit', 'Profit is not on for this brand'],
        ['/settings/fees', 'Fee tables are not on for this brand'],
      ] as const
      for (const [path, off] of pages) {
        const { calls } = setup(path, on)
        // Each page says it is off, so the check below is not run against a page that never loaded.
        await screen.findByText(off, {}, { timeout: 5000 })
        await settle(calls)
        expect({ path, w34: calls.filter(isW34) }).toEqual({ path, w34: [] })
        cleanup()
        clearSession('logout')
        queryClient.clear()
      }
    })

    it('the guided form offers no category request input after "My category isn’t here"', async () => {
      const { calls } = setup('/add/guided', on)
      await pickNotListed()
      expect(screen.getByTestId('g-category-not-listed-note')).toBeTruthy()
      await settle(calls)
      expect(screen.queryByTestId('g-category-request')).toBeNull()
      expect(calls.filter(isW34)).toEqual([])
    })

    it('the sidebar names no Week 3-4 screen', async () => {
      const { calls } = setup('/home', on)
      await screen.findByTestId('home-tiles', {}, { timeout: 5000 })
      await settle(calls)
      const nav = screen.getByRole('navigation', { name: /main|primary|app/i })
      expect(nav.textContent).not.toMatch(/AI spend|Competitors|Profit|Fee tables/i)
    })
  })

  it('prod shape: the health page loads with no Competitors link and no Week 3-4 read', async () => {
    const { calls } = setup('/listings/l1/health', PROD_ON)
    await screen.findByTestId('scan-now', {}, { timeout: 5000 })
    await settle(calls)
    expect(screen.queryByTestId('open-competitors')).toBeNull()
    expect(calls.filter(isW34)).toEqual([])
  })

  it('the check can fail: with the Week 3-4 switches on, the same pages read and link', async () => {
    const all = [...PROD_ON, ...W34_SWITCHES]
    {
      const { calls } = setup('/ai-spend', all)
      await waitFor(() => expect(calls.some((c) => c.path === '/analytics/ai-spend')).toBe(true), { timeout: 5000 })
      cleanup()
      clearSession('logout')
      queryClient.clear()
    }
    {
      setup('/listings/l1/health', all)
      await screen.findByTestId('open-competitors', {}, { timeout: 5000 })
      cleanup()
      clearSession('logout')
      queryClient.clear()
    }
    {
      setup('/listings/l1/live', all)
      await screen.findByTestId('open-profit', {}, { timeout: 5000 })
      cleanup()
      clearSession('logout')
      queryClient.clear()
    }
    {
      setup('/add/guided', all)
      await pickNotListed()
      await screen.findByTestId('g-category-request', {}, { timeout: 5000 })
      cleanup()
      clearSession('logout')
      queryClient.clear()
    }
    {
      setup('/settings', all)
      await waitFor(() => expect(screen.getByTestId('settings-nav').textContent).toMatch(/fee/i), { timeout: 5000 })
      cleanup()
      clearSession('logout')
      queryClient.clear()
    }
    {
      setup('/home', all)
      await screen.findByTestId('home-ai-spend', {}, { timeout: 5000 })
    }
  })
})
