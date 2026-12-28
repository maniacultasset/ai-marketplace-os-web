/**
 * The issue page of an open problem on the marketplace says what the Live page says of it: the chip,
 * the heading and the next step. Against the real client and a fake fetch.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import type { Schema } from '@/api/types'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt } from '@/test/fake-api'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, search: _search, hash: _hash, children, ...rest }: { to: string; params?: Record<string, string>; search?: unknown; hash?: string; children: ReactNode }) => (
    <a {...rest} href={Object.entries(params ?? {}).reduce((h, [k, v]) => h.replace(`$${k}`, v), to)}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
}))

const { IssueDetailPage } = await import('./issue-detail-page')

type Row = Partial<Schema<'IssueOut'>>
const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 20, next_cursor: null } })
const AT = '2026-12-24T04:00:00Z'
const row = (over: Row): Row => ({
  id: 'i1', listing_id: 'l1', marketplace: 'amazon', status: 'open', source: 'monitor', severity: 'warning', field_path: 'listing', error_class: 'compliance_error',
  retry_class: 'ai_correct', occurrences: 1, created_at: AT, last_seen_at: AT, ...over,
})
const HIDDEN = row({ error_code: 'LISTING_SUPPRESSED', severity: 'error', message: 'Amazon is hiding this listing from search. Check the listing on Amazon to see why.' })
const STOPPED: Row = { ...HIDDEN, kind: 'not_for_sale', message: 'Amazon stopped buyers from buying this listing. Check it in your Amazon seller account.' }
const CHANGED = row({ error_code: 'CONTENT_DRIFT', field_path: 'attributes', message: 'This listing changed on Amazon, and the change did not come from Kuinn.' })
const NO_SALE = row({ error_code: 'LISTING_NOT_BUYABLE', message: 'Buyers cannot buy this listing on Amazon right now. Check its status on Amazon.' })
const GONE: Row = { ...NO_SALE, kind: 'gone', message: 'Amazon no longer shows this listing. Check it in your Amazon seller account.' }
const CATALOGUE: Row = { ...NO_SALE, kind: 'not_for_sale', message: 'Amazon removed this product from its catalogue, so nobody can buy it. Check it in your Amazon seller account.' }
const SELLER = 'Check this listing in Seller Central first.'
const STOCK = 'Check the stock in Seller Central first, then the price and listing issues.'

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

function setup(issues: Row[], { state = 'live', status = 'published', tenant = true }: { state?: string; status?: string; tenant?: boolean } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => (tenant ? json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: {} }, { ETag: 'W/"1"' }) : envelope(400, 'BAD_REQUEST')),
    'GET /listings/l1': () =>
      json(200, { id: 'l1', product_id: 'p1', marketplace: 'amazon', status, status_reason: null, marketplace_state: state, live_url: 'https://www.amazon.in/dp/B0C9X12345', current_version_id: 'v1', approved_version_id: 'v1', created_at: AT, updated_at: AT, status_changed_at: AT }, { ETag: 'W/"1"' }),
    'GET /listings/l1/submissions': () => json(200, page([])),
    'GET /issues': (c) => json(200, page(issues.filter((i) => c.query.includes(`status=${i.status}`)))),
    'GET /products/p1': () => json(200, { id: 'p1', sku: 'K1', title: 'Kurta set' }, { ETag: 'W/"1"' }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <IssueDetailPage issueId="i1" listingId="l1" />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

/** The listing's chip: the first one on the page, above the issue card. */
async function read() {
  await screen.findByTestId('issue-product-title')
  await waitFor(() => expect(document.querySelectorAll('[data-status]').length).toBeGreaterThan(1))
  const chip = document.querySelector('[data-status]')!
  return { chip: chip.textContent!.slice(1), tone: chip.getAttribute('data-status'), heading: screen.getByTestId('issue-card').querySelector('h2')!.textContent, text: document.body.textContent ?? '' }
}

describe('Issue page of a listing reported live', () => {
  it.each([
    ['stopped, on an old hidden alert', STOPPED, 'Cannot be bought', 'Buyers can’t buy this', SELLER],
    ['removed from the catalogue', CATALOGUE, 'Cannot be bought', 'Buyers can’t buy this', SELLER],
    ['no longer found', GONE, 'Needs a check', 'Not found', SELLER],
    ['hidden', HIDDEN, 'Hidden from search', 'Hidden from search', SELLER],
    ['changed', CHANGED, 'Live, with an open problem', 'Changed outside Kuinn', SELLER],
    ['cannot be bought, no reason named', NO_SALE, 'Live but cannot be bought', 'Buyers can’t buy this', STOCK],
  ])('%s: chip, heading and next step agree with the Live page', async (_name, issue, chip, heading, next) => {
    setup([issue])
    const seen = await read()
    expect([seen.chip, seen.heading]).toEqual([chip, heading])
    expect(seen.tone).not.toBe('live')
    expect(seen.text).toContain(next)
    expect(seen.text).not.toContain('Content needs a correction')
    if (next !== STOCK) expect(seen.text).not.toContain('Check the stock')
  })

  it('says the same when the brand could not be read', async () => {
    setup([HIDDEN], { tenant: false })
    expect((await read()).chip).toBe('Hidden from search')
  })

  it('the chip names the worst open problem, also on the page of another one', async () => {
    setup([CHANGED, { ...GONE, id: 'i2' }])
    expect((await read()).chip).toBe('Needs a check')
  })

  it('a closed problem leaves the plain Live chip and asks nothing', async () => {
    setup([{ ...HIDDEN, status: 'resolved', resolution: 'marketplace_cleared', resolved_at: AT }])
    const seen = await read()
    expect([seen.chip, seen.tone]).toEqual(['Live', 'live'])
    expect(seen.text).toContain('Nothing. This is resolved.')
  })

  it.each([
    ['removed', 'published', HIDDEN, 'Removed'],
    ['live', 'validated', GONE, 'Ready to approve'],
    ['inactive', 'published', GONE, 'Needs a check'],
    ['inactive', 'published', CATALOGUE, 'Cannot be bought'],
    ['inactive', 'published', NO_SALE, 'Live but cannot be bought'],
    ['partially_live', 'published', GONE, 'Needs a check'],
    ['partially_live', 'published', HIDDEN, 'Partly live'],
  ])('marketplace %s, listing %s', async (state, status, issue, chip) => {
    setup([issue], { state, status })
    expect((await read()).chip).toBe(chip)
  })
})
