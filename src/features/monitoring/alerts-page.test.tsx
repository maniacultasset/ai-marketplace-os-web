/**
 * Monitoring alerts page (V2 Week 2) against the real client and a fake fetch: the switch, 501,
 * the list in the server order with each lifecycle in words, the open/all filter, cursor paging,
 * the detail and Mark as seen.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import type { Schema } from '@/api/types'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...rest }: { children: ReactNode; to?: string; 'data-variant'?: string }) => (
    <a href={to} data-variant={rest['data-variant']}>
      {children}
    </a>
  ),
}))
vi.mock('@/components/app/page-header', () => ({
  Page: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  PageHeader: ({ title, description }: { title: ReactNode; description?: ReactNode }) => (
    <header>
      <h1>{title}</h1>
      <p>{description}</p>
    </header>
  ),
}))

const { AlertsPage } = await import('./alerts-page')
type Search = Parameters<typeof AlertsPage>[0]['search']

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'reviewer' as const }]
const me = { user_id: 'u1', email: 'r@acme.test', display_name: 'Reviewer', tenant_id: 't1', role: 'reviewer', memberships, is_platform_admin: false }
const tenant = (on: boolean) => ({ id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { listing_health_enabled: true, monitoring_enabled: on } })
const alert = (id: string, over: Partial<Schema<'MonitoringAlertOut'>> = {}): Schema<'MonitoringAlertOut'> => ({
  id,
  listing_id: 'l1',
  marketplace: 'amazon',
  source: 'monitor',
  error_code: 'LISTING_SUPPRESSED',
  severity: 'error',
  field_path: 'content.title',
  message: `Alert ${id}`,
  occurrences: 1,
  first_seen_at: '2026-12-10T08:00:00Z',
  last_seen_at: '2026-12-10T09:00:00Z',
  status: 'open',
  lifecycle: 'open',
  reraised: false,
  created_at: '2026-12-10T08:00:00Z',
  seller_sku: 'KURTA-01',
  ...over,
})
const account = (over: Partial<Schema<'MarketplaceAccountOut'>> = {}): Schema<'MarketplaceAccountOut'> => ({
  id: 'acc1',
  marketplace: 'amazon',
  seller_id: 'SELLER1',
  publishing_enabled: true,
  region: 'IN',
  status: 'active',
  needs_reconnect_since: null,
  expires_at: null,
  created_at: '2026-12-01T09:00:00Z',
  ...over,
})
const page = (data: unknown[], next: string | null = null) => ({ data, page: { has_more: !!next, limit: 50, next_cursor: next } })

function Harness({ initial }: { initial: Search }) {
  const [search, setSearch] = useState<Search>(initial)
  return (
    <>
      <AlertsPage search={search} onSearch={(p) => setSearch((s) => ({ ...s, ...p }))} />
      <output data-testid="search">{JSON.stringify(search)}</output>
    </>
  )
}

function setup(routes: Record<string, Handler | Handler[]> = {}, opts: { on?: boolean; search?: Search; role?: 'owner' | 'admin' | 'operator' | 'reviewer' } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, { ...me, role: opts.role ?? 'reviewer' }),
    'GET /marketplaces/accounts': () => json(200, page([account()])),
    'GET /tenants/me': () => json(200, tenant(opts.on ?? true), { ETag: 'W/"1"' }),
    'GET /monitoring/alerts': () => json(200, page([alert('a1'), alert('a2', { lifecycle: 'acknowledged', acknowledged_at: '2026-12-10T08:30:00Z', severity: 'warning' })])),
    ...routes,
  })
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={queryClient}>
      <Harness initial={opts.search ?? {}} />
    </QueryClientProvider>,
  )
  return { ...api, user }
}

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('AlertsPage', () => {
  it('shows nothing new while monitoring is off, and reads no monitoring route', async () => {
    const { calls } = setup({}, { on: false })
    expect(await screen.findByText('Monitoring is not on for this brand')).toBeTruthy()
    expect(calls.some((c) => c.path.startsWith('/monitoring'))).toBe(false)
  })

  it('a 501 reads as not available yet, never as an error', async () => {
    setup({ 'GET /monitoring/alerts': () => envelope(501, 'NOT_IMPLEMENTED') })
    expect(await screen.findByText('Monitoring is not available yet')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('lists the alerts in the server order with their lifecycle in words, not fixed yet by default', async () => {
    const { calls } = setup()
    const rows = await screen.findAllByTestId('alert-row')
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Alert a1'), expect.stringContaining('Alert a2')])
    expect(rows[0]!.textContent).toContain('Open')
    expect(rows[0]!.textContent).toContain('Needs fixing')
    expect(rows[1]!.textContent).toContain('Seen')
    expect(rows[1]!.textContent).toContain('Worth a look')
    expect(calls.find((c) => c.path === '/monitoring/alerts')?.query).toContain('state=open')
  })

  it('the filter asks the server for all alerts', async () => {
    const { user, calls } = setup({
      'GET /monitoring/alerts': (c) =>
        json(200, page(c.query.includes('state=all') ? [alert('a3', { lifecycle: 'resolved', status: 'resolved', resolved_at: '2026-12-10T10:00:00Z' })] : [alert('a1')])),
    })
    await screen.findAllByTestId('alert-row')
    await user.click(screen.getByRole('radio', { name: 'All' }))
    await waitFor(() => expect(screen.getByTestId('alert-row').textContent).toContain('Resolved'))
    expect(calls.some((c) => c.path === '/monitoring/alerts' && c.query.includes('state=all'))).toBe(true)
  })

  it('pages with the server cursor', async () => {
    const { user, calls } = setup({
      'GET /monitoring/alerts': (c) => json(200, c.query.includes('cursor=c2') ? page([alert('a3')]) : page([alert('a1')], 'c2')),
    })
    await screen.findAllByTestId('alert-row')
    await user.click(screen.getByTestId('alerts-more'))
    await waitFor(() => expect(screen.getAllByTestId('alert-row')).toHaveLength(2))
    expect(screen.queryByTestId('alerts-more')).toBeNull()
    expect(calls.some((c) => c.query.includes('cursor=c2'))).toBe(true)
  })

  it('says calmly when nothing needs a look', async () => {
    setup({ 'GET /monitoring/alerts': () => json(200, page([])) })
    expect((await screen.findByTestId('alerts-empty')).textContent).toContain('Nothing needs a look')
    expect(screen.queryByTestId('amazon-connection')).toBeNull()
  })

  describe('the Amazon account behind the alerts', () => {
    const none = { 'GET /monitoring/alerts': () => json(200, page([])) }
    const noAccount = { 'GET /marketplaces/accounts': () => json(200, page([account({ status: 'revoked' }), account({ id: 'acc2', marketplace: 'flipkart' })])) }
    const reconnect = (since: string | null = '2026-12-01T09:00:00Z') => ({ 'GET /marketplaces/accounts': () => json(200, page([account({ status: 'needs_reconnect', needs_reconnect_since: since })])) })
    const text = () => document.body.textContent ?? ''
    const untrue = /Nothing needs a look|keeps reading|Kuinn watches/

    it.each(['open', 'all'] as const)('with no Amazon account it says so and never says that Kuinn keeps reading (%s)', async (state) => {
      setup({ ...none, ...noAccount }, { role: 'owner', search: { state } })
      expect(await screen.findByText('Connect Amazon so Kuinn can watch your listings')).toBeTruthy()
      expect(screen.getByRole('link', { name: 'Connect Amazon' }).getAttribute('href')).toBe('/marketplaces')
      expect(text()).not.toMatch(untrue)
      expect(text()).not.toContain('has not raised an alert')
    })

    it.each(['reviewer', 'operator'] as const)('with no account, a person who may not connect one reads who can, with no link (%s)', async (role) => {
      setup({ ...none, ...noAccount }, { role })
      expect((await screen.findByTestId('alerts-empty')).textContent).toBe(
        'No Amazon account is connectedKuinn can’t watch your listings until one is. An owner or admin can connect it.',
      )
      expect(screen.queryByRole('link')).toBeNull()
      expect(text()).not.toMatch(untrue)
    })

    it('with no account and old alerts, the list stays under a line that says how old it is', async () => {
      setup(noAccount, { role: 'admin' })
      const banner = await screen.findByTestId('amazon-connection')
      expect(banner.textContent).toContain('No Amazon account is connected')
      expect(banner.textContent).toContain('These alerts are from the last read.')
      expect((await within(banner).findByRole('link', { name: 'Connect Amazon' })).getAttribute('href')).toBe('/marketplaces')
      expect(screen.getAllByTestId('alert-row')).toHaveLength(2)
      expect(text()).not.toMatch(untrue)
    })

    it('an account that has to be connected again says since when, and never that Kuinn keeps reading', async () => {
      setup({ ...none, ...reconnect() }, { role: 'owner' })
      const banner = await screen.findByTestId('amazon-connection')
      await within(banner).findByText('Connect Amazon again')
      expect(banner.textContent).toMatch(/has not accepted the connection since 1 Dec, \d\d:\d\d, so Kuinn can’t read your listings\./)
      expect(within(banner).getByRole('link', { name: 'Reconnect Amazon' }).getAttribute('href')).toBe('/marketplaces')
      expect(screen.getByTestId('alerts-empty').textContent).toContain('Kuinn has not read your listings since the connection stopped.')
      expect(text()).not.toMatch(untrue)
    })

    it('connect again, for a person who may not, with alerts and no known time', async () => {
      setup(reconnect(null))
      const banner = await screen.findByTestId('amazon-connection')
      expect(banner.textContent).toBe(
        'Amazon has to be connected againAmazon no longer accepts the connection, so Kuinn can’t read your listings. These alerts are from the last read. An owner or admin can reconnect it.',
      )
      expect(within(banner).queryByRole('link')).toBeNull()
      expect(screen.getAllByTestId('alert-row')).toHaveLength(2)
    })

    it('a failed accounts read makes no claim about the account, and can be tried again', async () => {
      const { user } = setup({ ...none, 'GET /marketplaces/accounts': [() => envelope(400, 'BAD_REQUEST'), () => json(200, page([account()]))] }, { role: 'owner' })
      const empty = await screen.findByTestId('alerts-empty')
      expect(empty.textContent).toContain('No open alerts')
      expect(empty.textContent).toContain('couldn’t check the Amazon connection')
      expect(text()).not.toMatch(untrue)
      expect(text()).not.toMatch(/No Amazon account|Connect Amazon/)
      await user.click(screen.getByRole('button', { name: 'Try again' }))
      expect(await screen.findByText('Nothing needs a look')).toBeTruthy()
    })

    it('says nothing about an empty list until the account is known', async () => {
      let release!: () => void
      const gate = new Promise<void>((r) => (release = r))
      const { calls } = setup({
        ...none,
        'GET /marketplaces/accounts': async () => {
          await gate
          return noAccount['GET /marketplaces/accounts']()
        },
      })
      await waitFor(() => expect(calls.some((c) => c.path === '/monitoring/alerts')).toBe(true))
      await new Promise((r) => setTimeout(r, 50))
      expect(screen.queryByTestId('alerts-empty')).toBeNull()
      expect(text()).not.toMatch(untrue)
      release()
      expect((await screen.findByTestId('alerts-empty')).textContent).toContain('No Amazon account is connected')
    })
  })

  it('opens an alert, shows how far it got and marks it as seen', async () => {
    const { user, calls } = setup({
      'GET /monitoring/alerts/a1': [() => json(200, alert('a1')), () => json(200, alert('a1', { lifecycle: 'acknowledged', acknowledged_at: '2026-12-10T09:30:00Z' }))],
      'POST /monitoring/alerts/a1/acknowledge': () => json(200, alert('a1', { lifecycle: 'acknowledged', acknowledged_at: '2026-12-10T09:30:00Z' })),
    })
    await user.click((await screen.findAllByTestId('alert-row'))[0]!)
    const detail = await screen.findByTestId('alert-detail')
    expect(within(detail).getByRole('list', { name: 'Alert progress' }).textContent).toContain('Open (now)')
    expect(within(detail).getByTestId('alert-lifecycle-line').textContent).toContain('Nobody has looked at this yet.')
    expect(within(detail).getByTestId('acknowledge').textContent).toBe('Mark as seen')
    // The way to the problem leads; marking it seen fixes nothing.
    const fix = within(detail).getByRole('link', { name: 'Open listing health' })
    expect(fix.getAttribute('data-variant')).toBe('primary')
    expect(within(detail).getByTestId('acknowledge').getAttribute('data-variant')).toBe('secondary')
    expect(fix.compareDocumentPosition(within(detail).getByTestId('acknowledge')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await user.click(within(detail).getByTestId('acknowledge'))
    await waitFor(() => expect(within(screen.getByTestId('alert-detail')).getByTestId('alert-lifecycle-line').textContent).toContain('Someone marked it as seen'))
    expect(screen.queryByTestId('acknowledge')).toBeNull()
    // Focus lands on the announced lifecycle line, not on the page body.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('alert-lifecycle-line')))
    expect(screen.getByTestId('alert-lifecycle-line').getAttribute('aria-live')).toBe('polite')
    const post = calls.find((c) => c.method === 'POST' && c.path === '/monitoring/alerts/a1/acknowledge')
    expect(post?.body).toBeNull()
  })

  it('an alert marked as seen and raised again reads open and can be marked again', async () => {
    setup({ 'GET /monitoring/alerts/a1': () => json(200, alert('a1', { reraised: true, acknowledged_at: '2026-12-10T08:30:00Z' })) }, { search: { alert: 'a1' } })
    const detail = await screen.findByTestId('alert-detail')
    expect(detail.textContent).toContain('raised again by a new change')
    expect(within(detail).getByTestId('acknowledge')).toBeTruthy()
  })

  it('says each thing once: the state in the steps, one Found time, no Field for the whole listing', async () => {
    setup({ 'GET /monitoring/alerts/a1': () => json(200, alert('a1', { field_path: 'listing', last_seen_at: '2026-12-10T08:00:00Z' })) }, { search: { alert: 'a1' } })
    const detail = await screen.findByTestId('alert-detail')
    expect(detail.querySelector('[data-lifecycle]')).toBeNull()
    expect([...detail.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['SKU', 'Found'])
    expect(detail.textContent).toContain('Mark as seen tells your team you have looked. The alert closes by itself once it is fixed.')
  })

  it('with no SKU, names the product of the listing it opens', async () => {
    setup(
      {
        'GET /monitoring/alerts/a1': () => json(200, alert('a1', { seller_sku: null })),
        'GET /listings/l1': () => json(200, { id: 'l1', product_id: 'p1', marketplace: 'amazon', status: 'published' }, { ETag: 'W/"1"' }),
        'GET /products/p1': () => json(200, { id: 'p1', sku: 'KS-1', title: 'Cotton kurta', attributes: {} }, { ETag: 'W/"1"' }),
      },
      { search: { alert: 'a1' } },
    )
    expect(await screen.findByText('Cotton kurta')).toBeTruthy()
    expect([...screen.getByTestId('alert-detail').querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['Field', 'Product', 'First found', 'Last found'])
  })

  it('a resolved alert offers no Mark as seen', async () => {
    setup({ 'GET /monitoring/alerts/a1': () => json(200, alert('a1', { lifecycle: 'resolved', status: 'resolved', resolved_at: '2026-12-10T10:00:00Z' })) }, { search: { alert: 'a1' } })
    const detail = await screen.findByTestId('alert-detail')
    expect(detail.textContent).toContain('Closed after a new check of the marketplace.')
    expect(within(detail).queryByTestId('acknowledge')).toBeNull()
  })

  describe('the answers to a difference', () => {
    const side = (text: string) => ({ state: 'known', texts: [text], cut: false, read_at: '2026-12-10T09:00:00Z' })
    const sent = (result = 'different') => () =>
      json(200, {
        state: 'compared', sent_at: '2026-12-01T09:00:00Z', read_at: '2026-12-10T09:00:00Z', unsent_edits: false, listing_version_id: 'v1', resend: { state: 'none', listing_version_id: null },
        items: [{ seller_sku: 'KURTA-01', read_at: '2026-12-10T09:00:00Z', cut: false, fields: [{ field: 'content.title', label: 'Title', kind: 'text', result, sent: side('a'), amazon: side('b'), can_resend: true, can_keep: true, difference_id: '1'.padStart(32, '0') }] }],
      })
    const open = async (over: Partial<Schema<'MonitoringAlertOut'>>, role: 'owner' | 'reviewer' = 'owner', answer = sent()) => {
      const api = setup(
        {
          'GET /monitoring/alerts/a1': () => json(200, alert('a1', over)),
          'GET /monitoring/listings/l1/sent': answer,
          'GET /listings/l1/history': () => json(200, page([])),
          'GET /listings/l1/versions': () => json(200, page([])),
          'POST /monitoring/listings/l1/sent/keep': () => json(200, { listing_id: 'l1', difference_ids: ['1'.padStart(32, '0')], alerts_closed: 1, note: 'Your own text is not changed.' }),
        },
        { search: { alert: 'a1' }, role },
      )
      return { ...api, detail: await screen.findByTestId('alert-detail') }
    }
    const buttons = (el: HTMLElement) => within(el).queryAllByRole('button').map((b) => b.textContent)

    it.each([
      ['is not as it was sent', { field_path: 'sent_version', kind: 'changed' as const }],
      ['changed on the marketplace', { field_path: 'attributes', kind: 'changed' as const }],
    ])('are on an alert that a listing %s', async (_name, over) => {
      const { detail } = await open(over)
      await within(detail).findByRole('button', { name: 'Send my version again' })
      expect(within(detail).getByRole('button', { name: 'Keep Amazon’s version' })).toBeTruthy()
      expect(within(detail).getByRole('link', { name: 'See both side by side' })).toBeTruthy()
      // One leading way on the alert: look at both first.
      expect(within(detail).getByRole('button', { name: 'Send my version again' }).getAttribute('data-variant')).not.toBe('primary')
    })

    it('of a price, which has no answer in Kuinn: says where it is changed', async () => {
      const price = () =>
        json(200, {
          state: 'compared', sent_at: '2026-12-01T09:00:00Z', read_at: '2026-12-10T09:00:00Z', alert_after: '2026-12-04T09:00:00Z', unsent_edits: false, listing_version_id: 'v1', resend: { state: 'none', listing_version_id: null },
          items: [{ seller_sku: 'KURTA-01', read_at: '2026-12-10T09:00:00Z', cut: false, fields: [{ field: 'facts.selling_price', label: 'Price', kind: 'text', result: 'different', sent: { ...side('499'), read_at: '2026-12-01T09:00:00Z' }, amazon: side('399'), can_resend: false, can_keep: false, difference_id: '1'.padStart(32, '0') }] }],
        })
      const { detail } = await open({ field_path: 'attributes', kind: 'changed' }, 'owner', price)
      expect((await within(detail).findByTestId('sent-price')).textContent).toBe('Amazon has another price. Kuinn leaves it as it is. To change it, use Seller Central.')
      expect(detail.textContent).not.toContain('Edit the listing for it')
    })

    it('one is given from here', async () => {
      const { detail, user, calls } = await open({ field_path: 'sent_version', kind: 'changed' }, 'reviewer')
      expect(await within(detail).findByText('An owner or operator can send your version again.')).toBeTruthy()
      await user.click(within(detail).getByRole('button', { name: 'Keep Amazon’s version' }))
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Keep Amazon’s version' }))
      expect(await within(detail).findByText(/^Kept\. Your own text in Kuinn stays as it is\./)).toBeTruthy()
      expect(calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual(['/monitoring/listings/l1/sent/keep'])
    })

    it('are not on a closed alert, on another problem, or when both sides are equal', async () => {
      for (const [over, answer] of [
        [{ field_path: 'sent_version', kind: 'changed', lifecycle: 'resolved', status: 'resolved' }, sent()],
        [{ kind: 'hidden' }, sent()],
        [{ field_path: 'attributes', kind: 'changed' }, sent('same')],
      ] as const) {
        const { detail } = await open(over, 'owner', answer)
        await new Promise((r) => setTimeout(r, 30))
        expect(buttons(detail)).not.toContain('Send my version again')
        cleanup()
        queryClient.clear()
      }
    })
  })

  it('shows the first alert at once where both panes fit, without choosing it in the URL', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(min-width: 1024px)', addEventListener: () => {}, removeEventListener: () => {} }))
    const { user } = setup({ 'GET /monitoring/alerts/a1': () => json(200, alert('a1')), 'GET /monitoring/alerts/a2': () => json(200, alert('a2')) })
    expect((await screen.findByTestId('alert-detail')).textContent).toContain('Alert a1')
    expect(screen.getAllByTestId('alert-row')[0]!.getAttribute('aria-current')).toBe('true')
    // Chosen nowhere: on a small screen the same address still shows the list.
    expect(screen.getByTestId('search').textContent).toBe('{}')
    await user.click(screen.getAllByTestId('alert-row')[1]!)
    await waitFor(() => expect(screen.getByTestId('alert-detail').textContent).toContain('Alert a2'))
    expect(screen.getByTestId('search').textContent).toContain('a2')
  })

  it('on a small screen shows the list until an alert is chosen', async () => {
    setup()
    await screen.findAllByTestId('alert-row')
    expect(screen.queryByTestId('alert-detail')).toBeNull()
    expect(screen.getByText('Choose an alert to see what changed')).toBeTruthy()
  })

  it('has a way back to the list from an open alert (one pane at a time on small screens)', async () => {
    const { user } = setup({ 'GET /monitoring/alerts/a1': () => json(200, alert('a1')) }, { search: { alert: 'a1' } })
    await screen.findByTestId('alert-detail')
    await user.click(screen.getByTestId('alert-back'))
    await waitFor(() => expect(screen.queryByTestId('alert-detail')).toBeNull())
    expect(screen.getAllByTestId('alert-row')).toHaveLength(2)
  })
})
