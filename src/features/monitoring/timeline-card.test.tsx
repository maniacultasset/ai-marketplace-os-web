/**
 * The listing's change timeline (V2 Week 2): hidden while monitoring is off and on 501 or 404,
 * the server's events in the server's order with plain labels, cursor paging and the empty state.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import type { Schema } from '@/api/types'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children: ReactNode; to?: string }) => <a href={to}>{children}</a>,
}))

const { TimelineCard } = await import('./timeline-card')

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const me = { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }
const tenant = (on: boolean) => ({ id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { listing_health_enabled: true, monitoring_enabled: on } })
const event = (kind: string, occurred_at: string, detail: Record<string, unknown> = {}, severity = 'low'): Schema<'MonitoringEventOut'> => ({
  kind,
  severity,
  occurred_at,
  marketplace_account_id: 'acc1',
  seller_sku: 'KURTA-01',
  snapshot_id: `snap-${occurred_at}`,
  detail,
})
const page = (data: unknown[], next: string | null = null) => ({ data, page: { has_more: !!next, limit: 50, next_cursor: next } })

function setup(routes: Record<string, Handler | Handler[]> = {}, opts: { on?: boolean; notSent?: boolean } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, me),
    'GET /tenants/me': () => json(200, tenant(opts.on ?? true), { ETag: 'W/"1"' }),
    ...routes,
  })
  const user = userEvent.setup()
  const view = render(
    <QueryClientProvider client={queryClient}>
      <TimelineCard listingId="l1" notSent={opts.notSent} />
    </QueryClientProvider>,
  )
  return { ...api, user, view }
}

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

const TIMELINE = 'GET /monitoring/listings/l1/timeline'

describe('TimelineCard', () => {
  it('renders nothing and reads nothing while monitoring is off', async () => {
    const { calls } = setup({ [TIMELINE]: () => json(200, page([])) }, { on: false })
    await waitFor(() => expect(calls.some((c) => c.path === '/tenants/me')).toBe(true))
    expect(screen.queryByTestId('monitoring-timeline')).toBeNull()
    expect(calls.some((c) => c.path.startsWith('/monitoring'))).toBe(false)
  })

  it.each([
    [501, 'NOT_IMPLEMENTED'],
    [404, 'NOT_FOUND'],
  ])('a %i hides the card', async (status, type) => {
    const { calls } = setup({ [TIMELINE]: () => envelope(status, type) })
    await waitFor(() => expect(calls.some((c) => c.path === '/monitoring/listings/l1/timeline')).toBe(true))
    await waitFor(() => expect(screen.queryByTestId('monitoring-timeline')).toBeNull())
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows the events in the server order with plain labels, an unknown kind as a plain change', async () => {
    setup({
      [TIMELINE]: () =>
        json(
          200,
          page([
            event('price_change', '2026-12-10T10:00:00Z', { from: '499.00', to: '549.00' }),
            event('suppressed', '2026-12-10T09:00:00Z', {}, 'critical'),
            event('brand_new_kind', '2026-12-10T08:00:00Z'),
            event('score_drop', '2026-12-10T07:00:00Z', { score: '61.5', baseline: '74.0' }, 'high'),
          ]),
        ),
    })
    const rows = await screen.findAllByTestId('timeline-event')
    expect(rows.map((r) => r.getAttribute('data-kind'))).toEqual(['price_change', 'suppressed', 'brand_new_kind', 'score_drop'])
    expect(rows[0]!.textContent).toContain('Price changed')
    expect(rows[0]!.textContent).toContain('Was 499.00, now 549.00.')
    expect(rows[1]!.textContent).toContain('Hidden from search on the marketplace')
    expect(rows[1]!.textContent).toContain('Critical')
    expect(rows[2]!.textContent).toContain('Something changed on the marketplace')
    expect(rows[3]!.textContent).toContain('Now 61.5, was 74.0.')
  })

  it('names another title, image or product number and a lost detail in plain words', async () => {
    setup({
      [TIMELINE]: () =>
        json(200, page([
          event('amazon_title_changed', '2026-12-10T10:00:00Z', {}),
          event('amazon_image_changed', '2026-12-10T09:00:00Z', {}),
          event('asin_changed', '2026-12-10T08:00:00Z', { from: 'B0C9X12345', to: 'B0D1Y67890' }),
          event('fact_lost', '2026-12-10T07:00:00Z', { fact: 'color' }),
        ])),
    })
    const rows = (await screen.findAllByTestId('timeline-event')).map((r) => r.textContent)
    expect(rows[0]).toContain('Amazon shows another title')
    expect(rows[1]).toContain('Amazon shows another main image')
    expect(rows[2]).toContain('The product number (ASIN) changed')
    expect(rows[2]).toContain('Was B0C9X12345, now B0D1Y67890.')
    expect(rows[3]).toContain('A detail is gone from the listing')
    expect(rows[3]).toContain('It no longer has a colour.')
  })

  it('a marketplace error says where to look, with its code kept for support', async () => {
    setup({ [TIMELINE]: () => json(200, page([event('marketplace_error', '2026-12-10T10:00:00Z', { raw_code: '8541' }, 'high')])) })
    const row = await screen.findByTestId('timeline-event')
    expect(row.textContent).toContain('Check this listing on the marketplace to see why.')
    expect(row.textContent).not.toContain('Code: 8541')
    const support = within(row).getByTestId('support-details')
    expect((support as HTMLDetailsElement).open).toBe(false)
    expect(support.textContent).toContain('8541')
  })

  it('pages older changes with the server cursor, and an empty first page with more is not "no changes"', async () => {
    const { user } = setup({
      [TIMELINE]: (c) => json(200, c.query.includes('cursor=c2') ? page([event('content_published', '2026-12-01T10:00:00Z', { paths: ['content.title'] })]) : page([], 'c2')),
    })
    const more = await screen.findByTestId('timeline-more')
    expect(screen.queryByTestId('timeline-empty')).toBeNull()
    await user.click(more)
    expect((await screen.findByTestId('timeline-event')).textContent).toContain('Your change is now on the marketplace')
  })

  it('says when no change was seen yet', async () => {
    setup({ [TIMELINE]: () => json(200, page([])) })
    expect((await screen.findByTestId('timeline-empty')).textContent).toContain('No changes seen yet')
  })

  it('says changes show once live for a listing never sent to the marketplace', async () => {
    setup({ [TIMELINE]: () => json(200, page([])) }, { notSent: true })
    const empty = await screen.findByTestId('timeline-empty')
    expect(empty.textContent).toBe('Changes show here once the listing is live on the marketplace.')
  })
})
