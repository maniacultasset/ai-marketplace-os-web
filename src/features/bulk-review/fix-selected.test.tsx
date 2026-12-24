/**
 * Bulk "Fix selected" (V2 Week 2) on the bulk review screen, against the real client and a fake
 * fetch for GET /tenants/me and the Listing Health routes: shown only while
 * `capabilities.listing_health_fixes_enabled` is true and the role may fix; each item's answer;
 * a NOT_IMPLEMENTED answer hides it again.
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
  actions: new Set<string>(['listing:approve', 'listing:regenerate', 'tenant:read']),
  rows: [] as unknown[],
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useNavigate: () => vi.fn(),
}))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), useSession: () => ({ tenantId: 't1', userId: 'u1' }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => (a: string) => s.actions.has(a) }))
vi.mock('@/features/brand/api', async (orig) => ({
  ...(await orig<object>()),
  useAmazonPublishing: () => ({ paused: false, known: true }),
}))
vi.mock('@/features/products-add/catalog', () => ({
  useAllProducts: () => ({ data: { rows: [{ id: 'p1', title: 'Kurta set', sku: 'KS-1' }] } }),
}))
vi.mock('@/features/listings/api', () => ({
  fetchListingsPage: () => Promise.resolve({ data: s.rows, page: { has_more: false, next_cursor: null, limit: 200 } }),
  useReviewListings: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePublishListings: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

const { BulkReviewPage } = await import('./bulk-review-page')

const listing = (id: string) => ({
  id,
  product_id: 'p1',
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
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 50, next_cursor: null } })
const scan = (id: string, listingId: string, status = 'succeeded') => ({
  id,
  listing_id: listingId,
  status,
  created_at: '2026-12-10T08:00:00Z',
  checks_version: '1',
  engine_version: '0.10.0',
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
    'GET /listing-health/scans': (c) =>
      json(200, page(c.query.includes('listing_id=a') ? [scan('Sa', 'a')] : c.query.includes('listing_id=b') ? [scan('Sb', 'b')] : c.query.includes('listing_id=c') ? [scan('Sc', 'c', 'failed')] : [])),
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
  s.actions = new Set(['listing:approve', 'listing:regenerate', 'tenant:read'])
  s.rows = [listing('a'), listing('b'), listing('c'), listing('d')]
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  vi.unstubAllGlobals()
})

describe('Fix selected', () => {
  it('is hidden while fixes are off for the brand (listing_health_fixes_enabled false), and sends nothing', async () => {
    s.fixes = false
    const { user, calls } = setup()
    await selectAll(user)
    await waitFor(() => expect(calls.some((c) => c.path === '/tenants/me')).toBe(true))
    expect(screen.getByTestId('bulk-approve')).toBeTruthy()
    expect(screen.queryByTestId('bulk-fix')).toBeNull()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('is hidden, and reads nothing, for a role that can’t fix', async () => {
    s.actions = new Set(['listing:approve', 'tenant:read'])
    const { user, calls } = setup()
    await selectAll(user)
    await waitFor(() => expect(calls.some((c) => c.path === '/tenants/me')).toBe(true))
    expect(screen.queryByTestId('bulk-fix')).toBeNull()
    expect(calls.some((c) => c.path.startsWith('/listing-health'))).toBe(false)
  })

  it('is shown from the tenant switch alone: no fix has to have run, and no fixes list is read', async () => {
    const { user, calls } = setup()
    await selectAll(user)
    expect(await screen.findByTestId('bulk-fix')).toBeTruthy()
    expect(calls.some((c) => c.path.startsWith('/listing-health/fixes'))).toBe(false)
  })

  it('is hidden while Listing Health is off (the fixes switch is false with it)', async () => {
    s.on = false
    const { calls } = setup()
    await waitFor(() => expect(calls.some((c) => c.path === '/tenants/me')).toBe(true))
    expect(screen.queryByTestId('bulk-fix')).toBeNull()
  })

  it('fixes the selection from each latest health check and shows every item’s answer', async () => {
    const { user, calls } = setup({
      'POST /listing-health/fixes': () =>
        json(202, {
          data: [
            { scan_id: 'Sa', fix_id: 'F1', job_id: 'J1', error_code: null },
            { scan_id: 'Sb', fix_id: null, job_id: null, error_code: 'STALE_VERSION' },
          ],
        }),
    })
    await selectAll(user)
    // The button names how many listings it acts on, like Approve and Publish.
    const fixButton = await screen.findByTestId('bulk-fix')
    expect(fixButton.textContent).toBe('Fix 4')
    await user.click(fixButton)
    const result = await screen.findByTestId('fix-result')
    expect(result.textContent).toContain('1 being fixed · 1 refused · 2 skipped')
    expect(within(result).getByTestId('fix-refused').textContent).toContain('The listing or Kuinn’s checks changed after its last health check')
    const skipped = within(result).getByTestId('fix-skipped').textContent
    expect(skipped).toContain('Its last health check failed. Check the listing again.')
    expect(skipped).toContain('No health check yet')
    expect(result.textContent).toContain('a person approves it before anything is sent')
    const post = calls.find((c) => c.method === 'POST' && c.path === '/listing-health/fixes')
    expect(post?.body).toEqual({ items: [{ scan_id: 'Sa' }, { scan_id: 'Sb' }] })
  })

  it('a listing where Kuinn only asked questions reads as such, not as a failure', async () => {
    const { user } = setup({
      'POST /listing-health/fixes': () => json(202, { data: [{ scan_id: 'Sa', fix_id: null, job_id: null, error_code: null }, { scan_id: 'Sb', fix_id: 'F2', job_id: 'J2', error_code: null }] }),
    })
    await selectAll(user)
    await user.click(await screen.findByTestId('bulk-fix'))
    const result = await screen.findByTestId('fix-result')
    expect(within(result).getByTestId('fix-questions').textContent).toContain('Kuinn needs answers from you first')
    expect(within(result).queryByTestId('fix-refused')).toBeNull()
  })

  it('409 NOT_IMPLEMENTED (no fix step yet) says so calmly and hides the action', async () => {
    const { user } = setup({ 'POST /listing-health/fixes': () => envelope(409, 'NOT_IMPLEMENTED', 'Fixes are not available yet.') })
    await selectAll(user)
    await user.click(await screen.findByTestId('bulk-fix'))
    expect((await screen.findByTestId('fix-unavailable')).textContent).toContain('Nothing was changed')
    await selectAll(user)
    expect(screen.queryByTestId('bulk-fix')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a whole-call refusal (today’s limit used) marks its items not sent, in plain words', async () => {
    const { user } = setup({ 'POST /listing-health/fixes': () => envelope(429, 'BUDGET_EXCEEDED', 'It resets at 5:30 am IST.') })
    await selectAll(user)
    await user.click(await screen.findByTestId('bulk-fix'))
    const result = await screen.findByTestId('fix-result')
    expect(result.textContent).toContain('2 not sent')
    expect(within(result).getByTestId('fix-refused').textContent).toContain('No more fixes today')
  })
})
