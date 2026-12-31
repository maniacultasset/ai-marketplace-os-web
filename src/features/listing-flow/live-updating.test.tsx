/**
 * The Live page after an update of a listing that is on sale: it says that the update went out, never that
 * the marketplace confirmed it. Against the real client and a fake fetch.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryClient } from '@/lib/query-client'
import { installFetch, json, jwt } from '@/test/fake-api'

const success = vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
  return vi.fn()
})
vi.mock('@/lib/toast', () => ({ toast: { success, info: vi.fn(), error: vi.fn() }, toastError: vi.fn() }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, children, ...rest }: { to: string; params?: Record<string, string>; children: ReactNode }) => (
    <a {...rest} href={Object.entries(params ?? {}).reduce((h, [k, v]) => h.replace(`$${k}`, v), to)}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
}))

const { LiveScreen } = await import('./live')

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 20, next_cursor: null } })
const FIRST = '2026-12-01T04:00:00Z' // 1 Dec, 09:30 in the pinned zone
const LATER = '2026-12-20T04:00:00Z' // 20 Dec, 09:30
const WENT = 'Your update was sent. Amazon can take some time to show it.'
const REMOVED = 'What you removed in Kuinn must be removed in Seller Central too.'
const HIDDEN = 'Amazon is hiding this listing from search. Check the listing on Amazon to see why.'

const send = (over: object = {}) => ({ id: 's1', attempt: 1, created_at: FIRST, sent_at: FIRST, resolved_at: FIRST, outcome: 'live', operation: 'create', listing_version_id: 'v1', requested_by_user_id: 'u1', items: [{ listing_item_id: 'i1', marketplace_state: 'live', seller_sku: 'K1' }], ...over })
const update = (over: object = {}) => send({ id: 's2', created_at: LATER, sent_at: LATER, resolved_at: null, outcome: 'accepted', operation: 'update', listing_version_id: 'v2', ...over })
const done = { outcome: 'live', resolved_at: LATER }

function setup(sends: object[], { state = 'live', marketplace = 'amazon', issues = [] as object[], sent = null as object | null } = {}) {
  const market = { sends }
  const flipkart = marketplace === 'flipkart'
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { monitoring_enabled: !!sent } }, { ETag: 'W/"1"' }),
    'GET /monitoring/listings/l1/sent': () => json(200, sent),
    'GET /listings/l1': () =>
      json(200, { id: 'l1', product_id: 'p1', marketplace, status: 'published', status_reason: null, marketplace_state: state, external_id: flipkart ? 'F1' : 'B0C9X12345', live_url: flipkart ? null : 'https://www.amazon.in/dp/B0C9X12345', current_version_id: 'v2', approved_version_id: 'v2', validation: null, content: null, created_at: FIRST, updated_at: LATER, status_changed_at: LATER }, { ETag: 'W/"1"' }),
    'GET /listings/l1/status': () => json(200, { listing_id: 'l1', status: 'published', status_reason: null, marketplace_state: state, status_changed_at: LATER }),
    'GET /listings/l1/submissions': () => json(200, page(market.sends)),
    'GET /listings/l1/history': () => json(200, page([])),
    'GET /listings/l1/resolution': () => json(200, { listing_id: 'l1', marketplace: 'amazon', state: 'live', attempts: [{ kind: 'submission', number: 1, version: 2, actor: 'user', outcome: 'accepted', at: LATER, failed: [], changed: [] }], cycles_used: 0, max_cycles: 3 }),
    'GET /listings': () => json(200, page([])),
    'GET /issues': (c) => json(200, page(c.query.includes('status=open') ? issues : [])),
    'GET /products/p1': () => json(200, { id: 'p1', sku: 'K1', title: 'Kurta set' }, { ETag: 'W/"1"' }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <LiveScreen listingId="l1" />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return market
}

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  success.mockClear()
  vi.unstubAllGlobals()
})

const hero = () => screen.getByTestId('live-hero')
const at = (s: string) => waitFor(() => expect(hero().getAttribute('data-state')).toBe(s))
const settled = async () => {
  await screen.findByTestId('proof-state')
  await waitFor(() => expect(queryClient.isFetching()).toBe(0))
}
const text = () => document.body.textContent ?? ''

describe('Live page after an update', () => {
  it('sent, and Amazon may still show the old text: live, and nothing says that it was confirmed', async () => {
    setup([update(), send()])
    await at('updating')
    await settled()
    expect(hero().querySelector('h2')!.textContent).toBe('Kurta set is live on Amazon')
    expect(hero().textContent).toContain(`${WENT} ${REMOVED}`)
    expect(text()).not.toMatch(/confirm/i)
    expect(screen.getByTestId('view-live').textContent).toContain('View live listing')
  })

  it('done: says when the last update was sent, and still not that it was confirmed', async () => {
    setup([update(done), send()])
    await at('live')
    await settled()
    expect(hero().querySelector('h2')!.textContent).toBe('Kurta set is live on Amazon')
    expect(hero().textContent).toContain('Your last update was sent at 20 Dec, 09:30.')
    expect(text()).not.toMatch(/confirm/i)
  })

  it('a brought in listing: its change is told, and no word on what was removed, which it never sends', async () => {
    setup([update({ operation: 'patch' }), send({ operation: 'patch' })])
    await at('updating')
    await settled()
    expect(hero().textContent).toContain(WENT)
    expect(text()).not.toContain(REMOVED)
  })

  const side = (texts: string[] | null) => ({ state: texts === null ? 'not_known' : texts.length ? 'known' : 'none', texts: texts ?? [], cut: false, read_at: LATER })
  const row = (field: string, label: string, result: string, sent: string[] | null, amazon: string[]) => ({ field, label, kind: 'text', result, sent: side(sent), amazon: side(amazon), can_resend: false, can_keep: false })
  const compared = {
    state: 'compared', sent_at: LATER, read_at: LATER, alert_after: LATER, unsent_edits: false, listing_version_id: 'v2', resend: { state: 'none', listing_version_id: null },
    items: [{ seller_sku: 'K1', read_at: LATER, cut: false, fields: [row('content.title', 'Title', 'same', ['Kurta'], ['Kurta']), row('attributes.pattern', 'Pattern', 'only_on_amazon', [], ['Solid']), row('attributes.material', 'Material', 'not_known', null, ['Cotton'])] }],
  }
  it.each<[string, object[]]>([
    ['a change that adds a size', [update({ operation: 'patch', ...done }), send()]],
    ['an update taken in part, then finished', [update({ id: 's3', operation: 'patch', ...done }), update({ outcome: 'partially_accepted' }), send()]],
  ])('%s: the comparison never says that what was removed in Kuinn was not sent', async (_name, sends) => {
    setup(sends, { sent: compared })
    ;(await screen.findByRole('button', { name: '1 field only on Amazon' })).click()
    await waitFor(() => expect(text()).toContain('If you removed it in Kuinn, remove it in Seller Central too.'))
    expect(text()).toContain('Kuinn has no record of Material on Amazon, so it was not sent. Check it in Seller Central.')
    expect(text()).not.toContain('You did not send these')
    expect(text()).not.toContain('could not read these values')
  })

  it('an open problem still comes first', async () => {
    setup([update(), send()], { issues: [{ id: 'h1', listing_id: 'l1', status: 'open', source: 'monitor', severity: 'error', field_path: 'listing', error_code: 'LISTING_SUPPRESSED', message: HIDDEN, last_seen_at: LATER }] })
    await at('hidden')
    await settled()
    expect(hero().textContent).toContain(HIDDEN)
    expect(text()).not.toContain(WENT)
  })

  it('turning from sent to done is no news: the listing was live all along', async () => {
    const market = setup([update(), send()])
    await at('updating')
    await settled()
    market.sends = [update(done), send()]
    await act(() => queryClient.refetchQueries())
    await at('live')
    expect(success).not.toHaveBeenCalled()
  })

  it.each<[string, object[], Parameters<typeof setup>[1], string]>([
    ['a first send that is live', [send()], {}, 'live'],
    ['a first send Amazon took', [send({ outcome: 'accepted', resolved_at: null })], {}, 'unconfirmed'],
    ['a listing Amazon does not show as live', [update(), send()], { state: 'processing' }, 'waiting'],
    ['a brought in listing, its first change just sent', [update({ operation: 'patch' })], {}, 'unconfirmed'],
    ['Flipkart', [update(), send()], { marketplace: 'flipkart' }, 'unconfirmed'],
  ])('%s: today’s words', async (_name, sends, over, state) => {
    setup(sends, over)
    await at(state)
    await settled()
    expect(text()).not.toContain('Your update was sent')
    expect(text()).not.toContain('Your last update was sent')
  })

  it('a first send keeps its confirmation and its time', async () => {
    setup([send()])
    await at('live')
    await settled()
    expect(hero().textContent).toContain('Amazon confirmed it at 1 Dec, 09:30.')
  })
})
