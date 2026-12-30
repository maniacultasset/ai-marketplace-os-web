/**
 * The Live page tells the truth from the open issues of the listing, against the real client and a
 * fake fetch: hidden from search, changed on the marketplace, a failed read of the issues, and the
 * status answer of a backend that sends one.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import type { Schema } from '@/api/types'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryClient } from '@/lib/query-client'
import { keysFor } from '@/lib/query-keys'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'

const success = vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
  return vi.fn()
})
vi.mock('@/lib/toast', () => ({ toast: { success, info: vi.fn(), error: vi.fn() }, toastError: vi.fn() }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, search, children, ...rest }: { to: string; params?: Record<string, string>; search?: Record<string, string>; children: ReactNode }) => (
    <a {...rest} href={`${Object.entries(params ?? {}).reduce((h, [k, v]) => h.replace(`$${k}`, v), to)}${search ? `?${new URLSearchParams(search).toString()}` : ''}`}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
}))

const { LiveScreen } = await import('./live')

type Row = Partial<Schema<'IssueOut'>>
type Answer = Schema<'ListingAnswerOut'>

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 20, next_cursor: null } })
const AT = '2026-12-24T04:00:00Z' // 24 Dec, 09:30 in the pinned zone
const HIDDEN = 'Amazon is hiding this listing from search. Check the listing on Amazon to see why.'
const CHANGED = 'This listing changed on Amazon, and the change did not come from Kuinn.'
const GONE = 'Amazon no longer shows this listing. Check it in your Amazon seller account.'
const GONE_ONE = 'Amazon no longer shows one item of this listing, SKU K1-M. Check it in your Amazon seller account.'
const CATALOGUE = 'Amazon removed this product from its catalogue, so nobody can buy it. Check it in your Amazon seller account.'
const row = (over: Row): Row => ({ id: 'i1', listing_id: 'l1', status: 'open', source: 'monitor', severity: 'warning', field_path: 'listing', last_seen_at: AT, ...over })
const hidden = (over: Row = {}) => row({ id: 'h1', error_code: 'LISTING_SUPPRESSED', severity: 'error', message: HIDDEN, ...over })
const changed = (over: Row = {}) => row({ id: 'c1', error_code: 'CONTENT_DRIFT', field_path: 'attributes', message: CHANGED, ...over })
const noSale = (over: Row = {}) => row({ id: 'n1', error_code: 'LISTING_NOT_BUYABLE', message: 'Buyers cannot buy this listing on Amazon right now.', ...over })
const good: Answer = { answer: 'good', last_read_at: AT }

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  success.mockClear()
  vi.unstubAllGlobals()
})

interface Setup {
  issues?: Row[]
  failed?: boolean
  answer?: Answer | null
  /** What the marketplace says when the page opens; `market.state` changes it. */
  state?: 'live' | 'processing' | 'removed' | 'inactive' | 'partially_live'
  confirmed?: boolean
  monitoring?: boolean
  /** Kuinn's own status. */
  status?: 'published' | 'blocked'
  /** GET /monitoring/listings/{id}/sent; without it the backend does not know the route. */
  sent?: () => Response
}
function setup({ issues = [], failed = false, answer, state = 'live', confirmed = true, monitoring = true, status = 'published', sent }: Setup = {}) {
  const market = { state, issues, failed, slow: 0, statusFails: false }
  const onAmazon = () => market.state !== 'processing'
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const routes: Record<string, Handler> = {
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { monitoring_enabled: monitoring } }, { ETag: 'W/"1"' }),
    'GET /listings/l1': () =>
      json(
        200,
        {
          id: 'l1', product_id: 'p1', marketplace: 'amazon', status, status_reason: null, marketplace_state: market.state,
          external_id: onAmazon() ? 'B0C9X12345' : null, live_url: onAmazon() ? 'https://www.amazon.in/dp/B0C9X12345' : null,
          current_version_id: 'v1', approved_version_id: 'v1', validation: null, content: null, created_at: AT, updated_at: AT, status_changed_at: AT,
        },
        { ETag: 'W/"1"' },
      ),
    'GET /listings/l1/status': () => market.statusFails ? envelope(400, 'BAD_REQUEST') : json(200, { listing_id: 'l1', status, status_reason: null, marketplace_state: market.state, status_changed_at: AT, ...(answer === undefined ? {} : { answer }) }),
    'GET /listings/l1/submissions': () =>
      json(200, page([{ id: 's1', attempt: 1, created_at: AT, sent_at: AT, outcome: onAmazon() && confirmed ? 'live' : 'accepted', resolved_at: onAmazon() && confirmed ? AT : null, operation: 'create', listing_version_id: 'v1', requested_by_user_id: 'u1', items: [{ listing_item_id: 'i1', marketplace_state: market.state, seller_sku: 'K1' }] }])),
    'GET /listings/l1/history': () => json(200, page([])),
    'GET /listings/l1/resolution': () => json(200, { listing_id: 'l1', marketplace: 'amazon', state: 'live', attempts: [{ kind: 'submission', actor: 'user', outcome: 'live', at: AT, resolved_at: AT }], cycles_used: 0, max_cycles: 3 }),
    'GET /listings': () => json(200, page([])),
    'GET /issues': async (c) => {
      await new Promise((r) => setTimeout(r, market.slow))
      return market.failed ? envelope(400, 'BAD_REQUEST') : json(200, page(market.issues.filter((i) => c.query.includes(`status=${i.status}`))))
    },
    'GET /products/p1': () => json(200, { id: 'p1', sku: 'K1', title: 'Kurta set' }, { ETag: 'W/"1"' }),
    ...(sent ? { 'GET /monitoring/listings/l1/sent': sent } : {}),
  }
  // Another listing in the same state.
  for (const [key, answers] of Object.entries(routes))
    if (key.includes('/l1')) routes[key.replace('/l1', '/l2')] = async (c) => new Response((await (await answers(c)).text()).replaceAll('"l1"', '"l2"'), { headers: { 'content-type': 'application/json', ETag: 'W/"1"' } })
  const { calls } = installFetch(routes)
  const at = (listingId: string) => (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <LiveScreen listingId={listingId} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  const { rerender } = render(at('l1'))
  return { market, calls, open: (listingId: string) => rerender(at(listingId)) }
}

const hero = () => screen.getByTestId('live-hero')
const state = () => hero().getAttribute('data-state')
const text = () => document.body.textContent ?? ''
const at = (s: string) => waitFor(() => expect(state()).toBe(s))
const titled = () => screen.findByText(/Kurta set/, { selector: 'h2' })
/** Nothing on the page is dressed as a plain "all is well". */
const expectNotGreen = () => {
  expect(hero().getAttribute('data-emphasis')).toBe('default')
  expect(hero().querySelector('[data-tone="ok"]')).toBeNull()
  expect(text()).not.toMatch(/Kurta set is live|reports the listing live/)
  expect(success).not.toHaveBeenCalled()
}

describe('Live page: an open alert of the marketplace', () => {
  it('hidden from search: not green, says so with its date, one way to the problem', async () => {
    setup({ issues: [hidden()] })
    await at('hidden')
    expect((await titled()).textContent).toBe('Kurta set is hidden from search on Amazon')
    expect(hero().textContent).toContain(HIDDEN)
    expect(hero().textContent).toContain('Last found 24 Dec, 09:30.')
    expect((await screen.findByTestId('proof-state')).textContent).toBe('Hidden from search')
    expect(text()).not.toContain('Proof it is live')
    expect(screen.getAllByTestId('live-see-issue')).toHaveLength(1)
    await waitFor(() => expect(screen.getByTestId('live-see-issue').getAttribute('href')).toBe('/monitoring?listing=l1&alert=h1'))
    await screen.findByTestId('resolution')
    expectNotGreen()
  })

  it('with monitoring off for the brand the problem opens on its issue page', async () => {
    setup({ issues: [hidden()], monitoring: false })
    await at('hidden')
    expect(screen.getByTestId('live-see-issue').getAttribute('href')).toBe('/issues/h1?listing=l1')
  })

  it.each([
    ['the content', changed()],
    ['a lost main photo', changed({ field_path: 'images[0]', message: 'This listing no longer has a main photo on Amazon.' })],
    ['another product number', changed({ field_path: 'asin', message: 'Amazon now shows this SKU under another product number (ASIN).' })],
    ['a refused value', row({ error_code: 'VALUE_NOT_ALLOWED', field_path: 'attributes', message: 'Amazon did not accept one of this listing’s details.' })],
  ])('changed (%s): still live, with the problem named and led to', async (_name, issue) => {
    setup({ issues: [issue] })
    await at('changed')
    expect((await titled()).textContent).toBe('Kurta set: live on Amazon, with an open problem')
    expect(hero().textContent).toContain(issue.message)
    expect(screen.getByTestId('view-live')).toBeTruthy()
    await waitFor(() => expect(screen.getByTestId('live-see-issue').getAttribute('href')).toBe(`/monitoring?listing=l1&alert=${issue.id}`))
    expectNotGreen()
  })

  it('names the worst first and says how many more there are', async () => {
    setup({ issues: [changed(), changed({ id: 'c2', field_path: 'content.title' }), hidden()] })
    await at('hidden')
    expect(hero().textContent).toContain('There are 2 more open problems.')
  })

  it('cannot be bought stays first, as today, and the hidden one is counted', async () => {
    setup({ issues: [hidden(), noSale()] })
    await at('not-buyable')
    expect((await titled()).textContent).toBe('Kurta set is on Amazon but cannot be bought yet')
    expect(hero().textContent).toContain('There is 1 more open problem.')
    expect(screen.getByTestId('live-see-issue').getAttribute('href')).toBe('/issues/n1?listing=l1')
  })

  it('a hidden row whose text now tells of a stop reads as cannot be bought, never as hidden', async () => {
    setup({ issues: [hidden({ kind: 'not_for_sale', message: 'Amazon stopped buyers from buying this listing.' })] })
    await at('not-buyable')
    expect(text()).not.toMatch(/hidden from search/i)
  })

  it.each([
    ['resolved', [hidden({ status: 'resolved' }), changed({ status: 'resolved' })]],
    ['dismissed', [changed({ status: 'dismissed' })]],
    ['fixed', [hidden({ status: 'auto_fixed' })]],
    ['of another listing', [hidden({ listing_id: 'l2' }), changed({ listing_id: 'l2' }), noSale({ listing_id: 'l2' })]],
    ['of a check before sending', [hidden({ source: 'amazon_adapter' }), changed({ source: 'amazon_adapter' })]],
    ['advice only', [row({ error_code: 'HEALTH_SCORE_DROP' })]],
  ])('an alert that is %s does not count', async (_name, issues) => {
    setup({ issues })
    await at('live')
    expect((await titled()).textContent).toBe('Kurta set is live on Amazon')
    expect(screen.queryByTestId('live-see-issue')).toBeNull()
  })

  it.each([
    ['removed', 'problem', 'Kurta set is not live on Amazon'],
    ['inactive', 'not-buyable', 'Kurta set is on Amazon but cannot be bought yet'],
  ] as const)('a listing Amazon reports %s keeps its own words', async (market, shown, title) => {
    setup({ state: market, issues: [hidden(), noSale()] })
    await at(shown)
    expect((await titled()).textContent).toBe(title)
    expect(text()).not.toContain('hiding')
  })

  it.each([
    ['not confirmed yet', { confirmed: false }, 'unconfirmed'],
    ['partly live', { state: 'partially_live' }, 'partial'],
  ] as const)('a listing that is %s names the problem beside its own words', async (_name, over, shown) => {
    setup({ ...over, issues: [hidden()] })
    await at(shown)
    expect(hero().textContent).toContain(HIDDEN)
    expect(screen.getByTestId('live-see-issue')).toBeTruthy()
  })
})

describe('Live page: the success message', () => {
  const turnLive = async (issuesAfter: Row[], failed = false) => {
    const { market } = setup({ state: 'processing' })
    await at('waiting')
    market.state = 'live'
    market.issues = issuesAfter
    market.failed = failed
    market.slow = 60 // the listing answers first
    await act(() => queryClient.refetchQueries({ queryKey: keysFor('t1').listings.status('l1') }))
  }

  it('shows once when it turns live with nothing open', async () => {
    await turnLive([])
    await at('live')
    await waitFor(() => expect(success).toHaveBeenCalledTimes(1))
    expect(success.mock.calls[0]![0]).toBe('Kurta set is live')
  })

  it.each([
    ['hidden', [hidden()], 'hidden'],
    ['changed', [changed()], 'changed'],
  ])('never while it is %s, also when that was raised after the page opened', async (_name, issues, shown) => {
    await turnLive(issues)
    await at(shown)
    await new Promise((r) => setTimeout(r, 100))
    expect(success).not.toHaveBeenCalled()
  })

  it('not when the open problems could not be read', async () => {
    await turnLive([], true)
    await at('unknown')
    expect(success).not.toHaveBeenCalled()
  })
})

describe('Live page: the open issues could not be read', () => {
  it('says only what Amazon reports; trying again brings the answer, with no success message', async () => {
    const { market } = setup({ failed: true })
    await at('unknown')
    expect((await titled()).textContent).toBe('Amazon reports Kurta set live')
    expect(hero().textContent).toContain('can’t say if there is one')
    expect(text()).not.toContain('Proof it is live')
    expectNotGreen()
    market.failed = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await at('live')
    expect(success).not.toHaveBeenCalled()
  })

  it.each([
    ['a problem it knew stays', [hidden()], 'hidden'],
    ['no problem before is no all-clear now', [], 'unknown'],
  ])('a later read fails: %s', async (_name, issues, shown) => {
    const { market } = setup({ issues })
    await at(issues.length ? 'hidden' : 'live')
    market.failed = true
    await act(() => queryClient.refetchQueries({ queryKey: keysFor('t1').issues.all() }))
    await at(shown)
  })

  it('a good answer of the server covers it: no problem is open', async () => {
    setup({ failed: true, answer: good })
    await at('live')
  })
})

describe('Live page: the status answer', () => {
  it.each([
    ['none (an older backend)', undefined],
    ['null (monitoring off, or never shown)', null],
    ['good', good],
  ])('%s changes nothing', async (_name, answer) => {
    setup({ answer })
    await at('live')
  })

  it.each([
    ['hidden', HIDDEN, 'hidden'],
    ['not_for_sale', 'At the last check, this listing was out of stock on Amazon.', 'not-buyable'],
    ['other', 'Amazon reports a problem with this listing.', 'changed'],
    ['a_later_kind', 'Something new.', 'changed'],
  ])('a problem with no alert yet (%s) is told with its reason', async (kind, reason, shown) => {
    setup({ answer: { answer: 'needs_you', kind, reason, last_read_at: AT } })
    await at(shown)
    expect(hero().textContent).toContain(reason)
    expect(hero().textContent).toContain('Last read 24 Dec, 09:30.')
    expect(screen.getByTestId('view-live')).toBeTruthy()
    expect(screen.queryByTestId('live-see-issue')).toBeNull()
    expectNotGreen()
  })

  it('an old read is never "is live"', async () => {
    setup({ answer: { answer: 'not_read_since', last_read_at: AT } })
    await at('unknown')
    expect((await titled()).textContent).toBe('Kurta set was live on Amazon at the last read')
    expect(hero().textContent).toContain('Not read since 24 Dec, 09:30. Kuinn can’t say how it is now.')
    expect((await screen.findByTestId('proof-state')).textContent).toBe('Live at the last read')
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expectNotGreen()
  })
})

describe('Live page: Kuinn still has it as removed or not on sale, and Amazon said something newer', () => {
  const good: Answer = { answer: 'good', last_read_at: AT }

  it.each([
    ['removed', 'blocked'],
    ['inactive', 'blocked'],
    ['inactive', 'published'],
  ] as const)('on sale again (%s, %s): says so with the time, and never that it is not live', async (state, status) => {
    setup({ state, status, answer: good })
    await at('back')
    expect((await titled()).textContent).toBe('Kurta set could be bought on Amazon at the last read')
    expect(hero().textContent).toContain('Last read 24 Dec, 09:30.')
    expect(hero().textContent?.includes('In Kuinn this listing is still stopped.')).toBe(status === 'blocked')
    expect((await screen.findByTestId('proof-state')).textContent).toBe('Could be bought at the last read')
    expect(text()).not.toMatch(/is not live|cannot be bought|Amazon reports: |0 of 1|1 of 1/)
    expect(screen.getByTestId('view-live')).toBeTruthy()
    expectNotGreen()
  })

  it('a later status read that fails does not turn it back to "not live"', async () => {
    const { market } = setup({ state: 'removed', status: 'blocked', answer: good })
    await at('back')
    market.statusFails = true
    await act(() => queryClient.invalidateQueries())
    await screen.findByText(/last known state/)
    await at('back')
    expect(text()).not.toMatch(/is not live/)
  })

  it.each(['removed', 'inactive'] as const)('found again but not on sale (%s): the reason and its alert, not "removed"', async (state) => {
    setup({ state, status: 'blocked', issues: [noSale({ kind: 'not_for_sale', message: 'At the last check, this listing was out of stock on Amazon.' })] })
    await at('not-buyable')
    expect((await titled()).textContent).toBe('Kurta set cannot be bought on Amazon')
    expect(hero().textContent).toContain('out of stock on Amazon')
    expect(text()).not.toMatch(/Amazon reports: /)
    expect(screen.getByTestId('live-see-issue')).toBeTruthy()
    expectNotGreen()
  })

  it.each(['removed', 'inactive'] as const)('not found, with its alert open (%s)', async (state) => {
    setup({ state, status: 'blocked', issues: [noSale({ kind: 'gone', message: GONE })], answer: good })
    await at('gone')
    expect(hero().textContent).toContain(GONE)
    expect(screen.getByTestId('live-see-issue')).toBeTruthy()
  })

  it('hidden from search', async () => {
    setup({ state: 'removed', status: 'blocked', answer: { answer: 'needs_you', kind: 'hidden', reason: HIDDEN, last_read_at: AT } })
    await at('hidden')
    expect(hero().textContent).toContain(HIDDEN)
    expect(text()).not.toMatch(/Amazon reports: /)
  })

  it('an old read: Kuinn cannot say, instead of "not live"', async () => {
    setup({ state: 'removed', status: 'blocked', answer: { answer: 'not_read_since', last_read_at: AT } })
    await at('gone')
    expect((await titled()).textContent).toBe('Kurta set needs a check on Amazon')
    expect(hero().textContent).toContain('Kuinn can’t say how it is now.')
    expectNotGreen()
  })

  it.each([
    ['no answer', { answer: null }],
    ['a backend without answers', {}],
  ] as [string, Setup][])('%s: what Kuinn stored stays', async (_name, over) => {
    setup({ state: 'removed', status: 'blocked', ...over })
    await at('problem')
  })
})

describe('Live page: the server says why it is not on sale', () => {
  const answered = (kind: string, reason: string): Answer => ({ answer: 'needs_you', kind, reason, last_read_at: AT })
  const noClaim = async () => {
    await screen.findByTestId('resolution')
    // Not in the title, the status row, the stock steps or the card of what Kuinn did.
    expect(text()).not.toMatch(/is on Amazon|On Amazon|Live but|has the product page|add the quantity|Check the quantity|reports Kurta set live|[Hh]idden from search|1 of 1/)
    expectNotGreen()
  }

  describe.each([
    ['the listing', GONE],
    ['one of its sizes', GONE_ONE],
  ])('Amazon no longer shows %s', (_name, reason) => {
    it.each([
      ['its alert', { issues: [noSale({ kind: 'gone', message: reason })] }],
      ['the status answer', { answer: answered('gone', reason) }],
      ['the status answer, and the open problems could not be read', { answer: answered('gone', reason), failed: true }],
      ['its alert, reported not on sale', { issues: [noSale({ kind: 'gone', message: reason })], state: 'inactive' }],
      ['the status answer, reported not on sale', { answer: answered('gone', reason), state: 'inactive' }],
      ['its alert, not confirmed', { issues: [noSale({ kind: 'gone', message: reason })], confirmed: false }],
      ['its alert, reported removed', { issues: [noSale({ kind: 'gone', message: reason })], state: 'removed' }],
      ['the status answer, reported removed', { answer: answered('gone', reason), state: 'removed' }],
      ['its alert, reported partly live', { issues: [noSale({ kind: 'gone', message: reason })], state: 'partially_live' }],
    ] as [string, Setup][])('from %s: never says it is there', async (_from, over) => {
      setup(over)
      await at('gone')
      // True for the whole listing and for one size.
      expect((await titled()).textContent).toBe('Kurta set needs a check on Amazon')
      expect(hero().textContent).toContain(reason)
      expect((await screen.findByTestId('proof-state')).textContent).toBe('Needs a check')
      await noClaim()
    })
  })

  it.each([
    ['its alert', { issues: [noSale({ kind: 'not_for_sale', message: CATALOGUE })] }],
    ['a hidden alert with the new text', { issues: [hidden({ kind: 'not_for_sale', message: CATALOGUE })] }],
    ['the status answer', { answer: answered('not_for_sale', CATALOGUE) }],
    ['its alert, reported not on sale', { issues: [noSale({ kind: 'not_for_sale', message: CATALOGUE })], state: 'inactive' }],
    ['the status answer, reported not on sale', { answer: answered('not_for_sale', CATALOGUE), state: 'inactive' }],
    ['its alert, not confirmed', { issues: [noSale({ kind: 'not_for_sale', message: CATALOGUE })], confirmed: false }],
  ] as [string, Setup][])('removed from the catalogue, from %s: says why, never that it is there', async (_from, over) => {
    setup(over)
    await at('not-buyable')
    expect((await titled()).textContent).toBe('Kurta set cannot be bought on Amazon')
    expect(hero().textContent).toContain(CATALOGUE)
    expect((await screen.findByTestId('proof-state')).textContent).toBe('Cannot be bought')
    await noClaim()
  })

  it('a missing listing is told before a size that cannot be bought, and the rest is counted once', async () => {
    setup({ issues: [noSale({ kind: 'not_for_sale' }), noSale({ id: 'g1', kind: 'gone', message: GONE_ONE })] })
    await at('gone')
    expect(hero().textContent).toContain(GONE_ONE)
    expect(text().match(/1 more open problem/g)).toHaveLength(1)
  })

  it.each([
    ['gone', noSale({ kind: 'gone', message: GONE })],
    ['stopped', hidden({ kind: 'not_for_sale', message: 'Amazon stopped buyers from buying this listing. Check it in your Amazon seller account.' })],
  ])('its one button opens the alert, which has the same words (%s)', async (_name, issue) => {
    setup({ issues: [issue] })
    await waitFor(() => expect(screen.getByTestId('live-see-issue').getAttribute('href')).toBe(`/monitoring?listing=l1&alert=${issue.id}`))
    expect(screen.getAllByTestId('live-see-issue')).toHaveLength(1)
  })

  it('with monitoring off for the brand it opens its issue page', async () => {
    setup({ issues: [noSale({ kind: 'gone', message: GONE })], monitoring: false })
    await at('gone')
    expect(screen.getByTestId('live-see-issue').getAttribute('href')).toBe('/issues/n1?listing=l1')
  })
})

describe('what was sent beside what the marketplace has', () => {
  const NOT_AS_SENT = 'Amazon still shows this listing differently from what you sent. Open the listing to see both side by side.'
  const notAsSent = (over: Row = {}) => changed({ id: 's1', field_path: 'sent_version', message: NOT_AS_SENT, ...over })
  const side = (text: string) => ({ state: 'known', texts: [text], cut: false, read_at: AT })
  const sent = () =>
    json(200, {
      state: 'compared', sent_at: AT, read_at: AT, alert_after: AT, unsent_edits: false,
      items: [{ seller_sku: 'K1', read_at: AT, cut: false, fields: [{ field: 'content.title', label: 'Title', kind: 'text', result: 'different', sent: side('Cotton kurta'), amazon: side('Kurta') }] }],
    })

  it('shows on the page of a live listing', async () => {
    setup({ sent })
    expect((await screen.findByTestId('sent-line')).textContent).toBe('1 field is different on Amazon.')
    expect(state()).toBe('live')
  })

  describe('the marketplace did not show it at the last look: the read is from before', () => {
    const K1 = { seller_sku: 'K1', read_at: AT, cut: false, fields: [{ field: 'content.title', label: 'Title', kind: 'text', result: 'same', sent: side('Cotton kurta'), amazon: side('Cotton kurta') }] }
    const compared = (items: unknown[]) => () => json(200, { state: 'compared', sent_at: AT, read_at: AT, alert_after: AT, unsent_edits: false, items })
    const allSame = compared([K1])
    const NOT_FOUND = 'Kuinn did not find this listing, or one item of it, on Amazon. Both sides show here once Kuinn finds and reads it again.'
    const goneAlert = (message = GONE) => noSale({ kind: 'gone', message })

    it.each([
      ['its alert', { issues: [goneAlert()], sent: allSame }],
      ['its alert, with a difference in the old read', { issues: [goneAlert()], sent }],
      ['the status answer', { answer: { answer: 'needs_you', kind: 'gone', reason: GONE, last_read_at: AT }, sent: allSame }],
      ['one size', { issues: [goneAlert(GONE_ONE)], state: 'partially_live', sent: compared([K1, { ...K1, seller_sku: 'K1-M' }]) }],
      ['one size, and another differs', { issues: [goneAlert(GONE_ONE)], sent: compared([{ ...K1, seller_sku: 'K1-M' }, { ...K1, fields: [{ ...K1.fields[0], result: 'different' }] }]) }],
      ['reported removed, no alert', { state: 'removed', sent: allSame }],
      ['reported removed, an old read', { state: 'removed', answer: { answer: 'not_read_since', last_read_at: AT }, sent: allSame }],
      ['reported removed, only the alert of the difference', { state: 'removed', issues: [notAsSent()], sent }],
    ] as [string, Setup][])('%s: no "same" or "different", no green mark, no time of a last read', async (_name, over) => {
      setup(over)
      expect((await screen.findByTestId('sent-line')).textContent).toBe(NOT_FOUND)
      const card = screen.getByTestId('sent-card')
      expect(card.textContent).not.toMatch(/the same|different|No difference|Last read/)
      expect(card.querySelector('.text-success')).toBeNull()
      expect(screen.queryByTestId('sent-row')).toBeNull()
    })

    it.each([
      ['found again', { state: 'removed', status: 'blocked', answer: good }],
      ['found again, but hidden', { state: 'removed', status: 'blocked', issues: [hidden()] }],
      ['found again, but not on sale', { state: 'removed', status: 'blocked', issues: [noSale({ kind: 'not_for_sale' })] }],
      ['there, but not on sale, and not read for a while', { state: 'inactive', status: 'blocked', answer: { answer: 'not_read_since', last_read_at: AT } }],
    ] as [string, Setup][])('%s: the comparison stays', async (_name, over) => {
      setup({ ...over, sent: allSame })
      expect((await screen.findByTestId('sent-line')).textContent).toBe('Everything Kuinn can compare is the same on Amazon.')
    })
  })

  it('today’s backend, which does not know the route, leaves the page as it was', async () => {
    const { calls } = setup()
    await waitFor(() => expect(calls.some((c) => c.path === '/monitoring/listings/l1/sent')).toBe(true))
    await waitFor(() => expect(screen.queryByTestId('sent-card')).toBeNull())
    expect(state()).toBe('live')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('another listing starts with a card of its own', async () => {
    const same = () => json(200, { state: 'compared', sent_at: AT, read_at: AT, alert_after: AT, unsent_edits: false, items: [{ seller_sku: 'K1', read_at: AT, cut: false, fields: [{ field: 'content.title', label: 'Title', kind: 'text', result: 'same', sent: side('Cotton kurta'), amazon: side('Cotton kurta') }] }] })
    const { open } = setup({ sent: same })
    const fold = () => screen.findByRole('button', { name: '1 field is the same' })
    open('l2')
    await fold()
    open('l1')
    await userEvent.setup().click(await fold())
    expect((await fold()).getAttribute('aria-expanded')).toBe('true')
    // Its answers are held already, so nothing on the page loads in between.
    open('l2')
    expect((await fold()).getAttribute('aria-expanded')).toBe('false')
  })

  it('its alert leads down to it on this page, and not away', async () => {
    const { calls } = setup({ issues: [notAsSent()], sent })
    const go = await screen.findByRole('button', { name: 'See both side by side' })
    expect(screen.queryByTestId('live-see-issue')).toBeNull()
    await screen.findByTestId('sent-line')
    await userEvent.setup().click(go)
    expect(document.activeElement).toBe(screen.getByTestId('sent-card'))
    expect(calls.every((c) => c.method === 'GET')).toBe(true)
  })

  it('its alert keeps the way to Monitoring while there is no comparison to go to', async () => {
    setup({ issues: [notAsSent()] })
    expect((await screen.findByTestId('live-see-issue')).textContent).toBe('See the problem')
    await waitFor(() => expect(screen.queryByTestId('sent-card')).toBeNull())
    expect(screen.getByTestId('live-see-issue')).toBeTruthy()
  })

  it('a lost detail comes before it', async () => {
    setup({ issues: [notAsSent(), changed({ field_path: 'images', message: 'This listing no longer has a main photo on Amazon.' })], sent })
    await waitFor(() => expect(hero().textContent).toContain('no longer has a main photo'))
  })
})

/** A barcode changed after the marketplace took the listing is never sent: only the seller can change it there. */
describe('a barcode that was not sent', () => {
  const SAID = 'The barcode or barcode exemption of K1 was changed after Amazon accepted the listing, so that change was not sent. Change it in Seller Central.'
  const barcode = (over: Row = {}) => row({ id: 'b1', source: 'amazon_adapter', error_code: 'SUBMISSION_NOT_APPLIED', field_path: 'facts.identifier', message: SAID, ...over })

  it('stands beside live, with the way to its own page', async () => {
    setup({ issues: [barcode()] })
    await at('changed')
    expect(hero().textContent).toContain('Kurta set: live on Amazon, with an open problem')
    expect(hero().textContent).toContain(`${SAID} Last found`)
    expect(screen.getByTestId('live-see-issue').getAttribute('href')).toBe('/issues/b1?listing=l1')
  })

  it('counts the other sizes', async () => {
    setup({ issues: ['K1-M', 'K1-L'].map((k) => barcode({ id: k, field_path: `variants[${k}].facts.identifier` })) })
    await at('changed')
    expect(hero().textContent).toContain('There is 1 more open problem.')
  })

  it.each(['processing', 'inactive'] as const)('is told while the marketplace says %s', async (state) => {
    setup({ issues: [barcode()], state })
    await waitFor(() => expect(hero().textContent).toContain(SAID))
    expect(screen.getByTestId('live-see-issue').getAttribute('href')).toBe('/issues/b1?listing=l1')
  })

  // The marketplace's own word and an old read keep the title; the barcode stands beside them.
  it.each([
    ['no longer shown', { answer: { answer: 'needs_you', kind: 'gone', reason: GONE, last_read_at: AT } }, 'gone', 'Kurta set needs a check on Amazon', GONE],
    ['cannot be bought', { answer: { answer: 'needs_you', kind: 'not_for_sale', reason: CATALOGUE, last_read_at: AT } }, 'not-buyable', 'Kurta set cannot be bought on Amazon', CATALOGUE],
    ['hidden', { answer: { answer: 'needs_you', kind: 'hidden', reason: HIDDEN, last_read_at: AT } }, 'hidden', 'Kurta set is hidden from search on Amazon', HIDDEN],
    ['an old read', { answer: { answer: 'not_read_since', last_read_at: AT } }, 'unknown', 'Kurta set was live on Amazon at the last read', 'Not read since 24 Dec, 09:30.'],
    ['stored as not on sale, read on sale', { state: 'inactive', answer: good }, 'back', 'Kurta set could be bought on Amazon at the last read', 'Last read 24 Dec, 09:30.'],
    ['stored as removed, read on sale', { state: 'removed', answer: good }, 'back', 'Kurta set could be bought on Amazon at the last read', 'Last read 24 Dec, 09:30.'],
    ['stored as removed, an old read', { state: 'removed', answer: { answer: 'not_read_since', last_read_at: AT } }, 'gone', 'Kurta set needs a check on Amazon', 'Not read since 24 Dec, 09:30.'],
    ['not confirmed, an old read', { confirmed: false, answer: { answer: 'not_read_since', last_read_at: AT } }, 'unconfirmed', 'Amazon reports Kurta set live', 'Not read since 24 Dec, 09:30.'],
    ['its alert of a stop', { issues: [noSale({ kind: 'not_for_sale', message: CATALOGUE })] }, 'not-buyable', 'Kurta set cannot be bought on Amazon', CATALOGUE],
    ['its alert of a lost detail', { issues: [changed()] }, 'changed', 'Kurta set: live on Amazon, with an open problem', CHANGED],
  ] as [string, Setup, string, string, string][])('stands beside what is known of the listing (%s)', async (_name, over, shown, title, says) => {
    setup({ ...over, issues: [barcode(), ...(over.issues ?? [])] })
    await at(shown)
    expect((await titled()).textContent).toBe(title)
    const said = hero().textContent ?? ''
    expect(said).toContain(says)
    expect(said.split(SAID)).toHaveLength(2)
    expect(said).not.toContain('more open problem')
    expect(screen.getAllByTestId('live-see-issue')).toHaveLength(1)
    // A listing that is not confirmed keeps "reports the listing live" further down, with or without a barcode.
    if (shown === 'unconfirmed') expect(hero().getAttribute('data-emphasis')).toBe('default')
    else expectNotGreen()
  })

  it('not confirmed, with no barcode: the same line further down', async () => {
    setup({ confirmed: false, answer: { answer: 'not_read_since', last_read_at: AT } })
    await at('unconfirmed')
    await waitFor(() => expect(text()).toContain('reports the listing live'))
  })

  it('beside a problem of the listing, the rest is counted once', async () => {
    setup({ issues: [hidden(), changed(), ...['K1-M', 'K1-L'].map((k) => barcode({ id: k, field_path: `variants[${k}].facts.identifier` }))] })
    await at('hidden')
    expect(hero().textContent).toContain(HIDDEN)
    expect(hero().textContent).toContain(SAID)
    expect(hero().textContent?.match(/more open problem/g)).toHaveLength(1)
    expect(hero().textContent).toContain('There are 2 more open problems.')
  })

  it('a good answer and a later read that fails leave it as it was', async () => {
    const { market } = setup({ issues: [barcode()], answer: good })
    await at('changed')
    market.failed = true
    await act(() => queryClient.refetchQueries({ queryKey: keysFor('t1').issues.all() }))
    await at('changed')
    expect(hero().textContent).toContain(SAID)
  })

  it('is over once it is settled, and a check of another field is not one', async () => {
    setup({ issues: [barcode({ status: 'resolved' }), barcode({ id: 'b2', field_path: 'facts.brand' }), barcode({ id: 'b3', source: 'validation' as Row['source'] })] })
    await at('live')
  })
})
