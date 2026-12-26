/**
 * The Live page against the real client and a fake fetch: only the status alias polls, so when it
 * moves, the listing (the marketplace's ID) and the submissions (the confirmation) are read again
 * and the page says Live without a reload.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryClient } from '@/lib/query-client'
import { keysFor } from '@/lib/query-keys'
import { installFetch, json, jwt } from '@/test/fake-api'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, search, children, ...rest }: { to: string; params?: Record<string, string>; search?: Record<string, string>; children: ReactNode }) => (
    <a {...rest} href={`${Object.entries(params ?? {}).reduce((h, [k, v]) => h.replace(`$${k}`, v), to)}${search ? `?${new URLSearchParams(search).toString()}` : ''}`}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
}))

const { LiveScreen } = await import('./live')

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 20, next_cursor: null } })
const AT = '2026-12-24T09:00:00Z'
const sent = { id: 's1', attempt: 1, created_at: AT, sent_at: AT, resolved_at: null, outcome: 'accepted', operation: 'create', listing_version_id: 'v1', requested_by_user_id: 'u1' }
const items = (state: string) => [{ listing_item_id: 'i1', marketplace_state: state, seller_sku: 'K1' }]

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

/** The Live page of a listing Amazon has taken; `market.live` turns every read to confirmed live. */
function setup({ live = false, notBuyable }: { live?: boolean; notBuyable?: 'open' | 'resolved' } = {}) {
  const market = { live }
  const issue = { id: 'i1', listing_id: 'l1', status: notBuyable, error_code: 'LISTING_NOT_BUYABLE', source: 'monitor', severity: 'warning' }
  const listing = () => ({
    id: 'l1',
    product_id: 'p1',
    marketplace: 'amazon',
    status: 'published',
    status_reason: null,
    marketplace_state: market.live ? 'live' : 'processing',
    external_id: market.live ? 'B0C9X12345' : null,
    live_url: market.live ? 'https://www.amazon.in/dp/B0C9X12345' : null,
    current_version_id: 'v1',
    approved_version_id: 'v1',
    validation: null,
    content: null,
    created_at: AT,
    updated_at: AT,
    status_changed_at: AT,
  })
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const { calls } = installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: {} }, { ETag: 'W/"1"' }),
    'GET /listings/l1': () => json(200, listing(), { ETag: 'W/"1"' }),
    'GET /listings/l1/status': () => json(200, { status: 'published', status_reason: null, marketplace_state: market.live ? 'live' : 'processing', status_changed_at: AT }),
    'GET /listings/l1/submissions': () => json(200, page([market.live ? { ...sent, outcome: 'live', resolved_at: AT, items: items('live') } : { ...sent, items: items('processing') }])),
    'GET /listings/l1/history': () => json(200, page([])),
    'GET /listings': () => json(200, page([])),
    'GET /issues': (c) => json(200, page(notBuyable && c.query.includes(`status=${notBuyable}`) ? [issue] : [])),
    'GET /products/p1': () => json(200, { id: 'p1', sku: 'K1', title: 'Kurta set' }, { ETag: 'W/"1"' }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <LiveScreen listingId="l1" />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return { market, calls }
}

const state = () => screen.getByTestId('live-hero').getAttribute('data-state')
const reads = (calls: { method: string; path: string }[], path: string) => calls.filter((c) => c.method === 'GET' && c.path === path).length

describe('Live page: the polled status moved', () => {
  it('reads the listing and its submissions again, so it says Live with no reload, and reads them once', async () => {
    const { market, calls } = setup()
    await waitFor(() => expect(state()).toBe('waiting'))
    const before = reads(calls, '/listings/l1/submissions')

    market.live = true
    // What the 30 s poll does: the status alias alone is read again.
    await act(() => queryClient.refetchQueries({ queryKey: keysFor('t1').listings.status('l1') }))

    await waitFor(() => expect(state()).toBe('live'))
    await screen.findByText('Kurta set is live on Amazon', { selector: 'h2' })
    expect(screen.getByTestId('view-live')).toBeTruthy()
    await new Promise((r) => setTimeout(r, 100))
    expect(reads(calls, '/listings/l1/submissions')).toBe(before + 1)
  })

  it('a status that did not move reads nothing else again', async () => {
    const { calls } = setup()
    await waitFor(() => expect(state()).toBe('waiting'))
    const before = [reads(calls, '/listings/l1'), reads(calls, '/listings/l1/submissions')]
    await act(() => queryClient.refetchQueries({ queryKey: keysFor('t1').listings.status('l1') }))
    await new Promise((r) => setTimeout(r, 100))
    expect([reads(calls, '/listings/l1'), reads(calls, '/listings/l1/submissions')]).toEqual(before)
  })
})

describe('Live page: Amazon reports it live, but buyers cannot buy it', () => {
  it('with that issue open it never reads as live, and leads to the issue', async () => {
    setup({ live: true, notBuyable: 'open' })
    await screen.findByText('Kurta set is on Amazon but cannot be bought yet', { selector: 'h2' })
    expect(state()).toBe('not-buyable')
    expect((await screen.findByTestId('proof-state')).textContent).toBe('Live but cannot be bought')
    expect(screen.getByTestId('live-see-issue').getAttribute('href')).toBe('/issues/i1?listing=l1')
    expect(document.body.textContent).not.toMatch(/is live on|Proof it is live/)
  })

  it('once that issue is closed it is live as before', async () => {
    setup({ live: true, notBuyable: 'resolved' })
    await screen.findByText('Kurta set is live on Amazon', { selector: 'h2' })
    expect(state()).toBe('live')
    expect((await screen.findByTestId('proof-state')).textContent).toBe('Live')
    expect(screen.queryByTestId('live-see-issue')).toBeNull()
  })
})
