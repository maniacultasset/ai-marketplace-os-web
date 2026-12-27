/**
 * The Monitoring row on Home (V2 Week 2) against the real client and a fake fetch: hidden with
 * no read while the switch is off, loading, zero, some, a full page as a lower bound, an error
 * with retry, and a 501 that hides it.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Call, type Handler } from '@/test/fake-api'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, ...rest }: { children: ReactNode; to?: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}))

const { MonitoringHomeTile } = await import('./home-tile')

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'reviewer' as const }]
const me = { user_id: 'u1', email: 'r@acme.test', display_name: 'Reviewer', tenant_id: 't1', role: 'reviewer', memberships, is_platform_admin: false }
const tenant = (on: boolean) => ({ id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { listing_health_enabled: true, monitoring_enabled: on } })
const alert = (id: string) => ({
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
})
const account = (status: string) => ({
  id: 'acc1',
  marketplace: 'amazon',
  seller_id: 'SELLER1',
  publishing_enabled: true,
  region: 'IN',
  status,
  needs_reconnect_since: null,
  expires_at: null,
  created_at: '2026-12-01T09:00:00Z',
})
const page = (data: unknown[], next: string | null = null) => ({ data, page: { has_more: !!next, limit: 50, next_cursor: next } })

function setup(routes: Record<string, Handler | Handler[]> = {}, opts: { on?: boolean; role?: string } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, { ...me, role: opts.role ?? 'reviewer' }),
    'GET /marketplaces/accounts': () => json(200, page([account('active')])),
    'GET /tenants/me': () => json(200, tenant(opts.on ?? true), { ETag: 'W/"1"' }),
    'GET /monitoring/alerts': () => json(200, page([alert('a1'), alert('a2'), alert('a3')])),
    ...routes,
  })
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={queryClient}>
      <MonitoringHomeTile />
    </QueryClientProvider>,
  )
  return { ...api, user }
}

const alertCalls = (calls: Call[]) => calls.filter((c) => c.path.startsWith('/monitoring'))

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('MonitoringHomeTile', () => {
  it('shows nothing and reads no monitoring route while monitoring is off', async () => {
    const { calls } = setup({}, { on: false })
    // Wait for the brand profile (GET /tenants/me) to land with the switch off, so the check is real.
    const profileRead = () =>
      queryClient
        .getQueryCache()
        .findAll()
        .some((q) => q.queryKey.includes('profile') && q.state.status === 'success')
    await waitFor(() => expect(profileRead()).toBe(true))
    expect(screen.queryByTestId('home-monitoring')).toBeNull()
    expect(alertCalls(calls)).toEqual([])
  })

  it('shows a loading line, then the open count, and links to /monitoring', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const { calls } = setup({
      'GET /monitoring/alerts': async () => {
        await gate
        return json(200, page([alert('a1'), alert('a2'), alert('a3')]))
      },
    })
    expect(await screen.findByTestId('home-monitoring-loading')).toBeTruthy()
    expect(screen.queryByTestId('home-monitoring-value')).toBeNull()
    release()
    expect((await screen.findByTestId('home-monitoring-value')).textContent?.trim()).toBe('3')
    expect(screen.getByTestId('home-monitoring-caption').textContent).toBe('3 open alerts on your live listings, including ones marked as seen')
    const link = screen.getByRole('link', { name: 'Open Monitoring' })
    expect(link.getAttribute('href')).toBe('/monitoring')
    expect(new URLSearchParams(alertCalls(calls)[0]?.query).get('state')).toBe('open')
  })

  it('zero reads as no open alerts, with no number', async () => {
    setup({ 'GET /monitoring/alerts': () => json(200, page([])) })
    expect((await screen.findByTestId('home-monitoring-caption')).textContent).toBe('No open alerts')
    expect(screen.queryByTestId('home-monitoring-value')).toBeNull()
    expect(screen.getByRole('link', { name: 'Open Monitoring' })).toBeTruthy()
  })

  describe('without a working Amazon account', () => {
    const none = { 'GET /monitoring/alerts': () => json(200, page([])) }
    const accounts = (...rows: unknown[]) => ({ 'GET /marketplaces/accounts': () => json(200, page(rows)) })
    const caption = async () => (await screen.findByTestId('home-monitoring-caption')).textContent

    it.each([
      ['owner', 'Connect Amazon so Kuinn can watch your listings.'],
      ['reviewer', 'No Amazon account is connected, so Kuinn is not watching your listings. An owner or admin can connect it.'],
    ])('no account and no alerts: never "No open alerts" (%s)', async (role, words) => {
      setup({ ...none, ...accounts() }, { role })
      expect(await caption()).toBe(words)
    })

    it.each([
      ['admin', 'Connect Amazon again so Kuinn can watch your listings.'],
      ['operator', 'Amazon has to be connected again, so Kuinn is not watching your listings. An owner or admin can reconnect it.'],
    ])('has to be connected again and no alerts (%s)', async (role, words) => {
      setup({ ...none, ...accounts(account('needs_reconnect')) }, { role })
      expect(await caption()).toBe(words)
    })

    it('old alerts keep their count, and say they are from the last read', async () => {
      setup(accounts(), { role: 'owner' })
      expect(await caption()).toBe('3 open alerts from the last read. Connect Amazon so Kuinn can watch your listings.')
    })

    it('a failed accounts read keeps the plain count and claims nothing about the account', async () => {
      setup({ ...none, 'GET /marketplaces/accounts': () => envelope(400, 'BAD_REQUEST') })
      expect(await caption()).toBe('No open alerts')
    })
  })

  it('on a phone the words keep a readable width, and the button goes under them', async () => {
    setup()
    const text = (await screen.findByTestId('home-monitoring-caption')).parentElement!
    expect(text.className).toContain('basis-44')
    expect(text.className).toContain('sm:basis-0')
  })

  it('a full page with more to come reads as a lower bound', async () => {
    const rows = Array.from({ length: 50 }, (_, i) => alert(`a${i}`))
    setup({ 'GET /monitoring/alerts': () => json(200, page(rows, 'c2')) })
    expect((await screen.findByTestId('home-monitoring-value')).textContent?.trim()).toBe('50+')
  })

  it('an error (not retried by the client) says so, offers a retry and keeps the link', async () => {
    const { user } = setup({
      'GET /monitoring/alerts': [() => envelope(400, 'BAD_REQUEST'), () => json(200, page([alert('a1')]))],
    })
    expect(await screen.findByText('Couldn’t load the alerts')).toBeTruthy()
    expect(screen.queryByTestId('home-monitoring-caption')).toBeNull()
    expect(screen.getByRole('link', { name: 'Open Monitoring' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /try again/i }))
    expect((await screen.findByTestId('home-monitoring-value')).textContent?.trim()).toBe('1')
    expect(screen.getByTestId('home-monitoring-caption').textContent).toBe('1 open alert on your live listings, including ones marked as seen')
  })

  it('a 501 hides the row, never an error', async () => {
    const { calls } = setup({ 'GET /monitoring/alerts': () => envelope(501, 'NOT_IMPLEMENTED') })
    await waitFor(() => expect(alertCalls(calls).length).toBeGreaterThan(0))
    await waitFor(() => expect(screen.queryByTestId('home-monitoring')).toBeNull())
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
