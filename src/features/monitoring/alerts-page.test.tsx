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
  PageHeader: ({ title }: { title: ReactNode }) => (
    <header>
      <h1>{title}</h1>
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

function setup(routes: Record<string, Handler | Handler[]> = {}, opts: { on?: boolean; search?: Search } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, me),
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
    expect(detail.textContent).toContain('A fresh read of the marketplace showed it is fixed.')
    expect(within(detail).queryByTestId('acknowledge')).toBeNull()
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
