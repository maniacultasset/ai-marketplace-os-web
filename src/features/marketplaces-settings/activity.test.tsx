/**
 * Activity > a listing's opened history: what people did (GET /listings/{id}/history) and what the
 * marketplace answered (GET /listings/{id}/submissions). One read failing never hides the other.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children: ReactNode; to?: string }) => <a href={to}>{children}</a>,
}))

const { ActivityView } = await import('./activity')

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const me = { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }
const tenant = { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: {} }
const listing = {
  id: 'l1',
  product_id: 'p1',
  marketplace: 'amazon',
  status: 'published',
  marketplace_state: 'live',
  category: 'ethnic_wear_kurta_sets',
  status_changed_at: '2026-12-10T10:00:00Z',
}
const created = (id: string, at: string) => ({ id, action: 'listing.version_created', actor_kind: 'user', actor_user_id: 'u1', occurred_at: at })
const sent = (id: string, at: string) => ({ id, operation: 'put', attempt: 1, outcome: 'pending', created_at: at, sent_at: at, responded_at: null, resolved_at: null, error: null })
const page = (data: unknown[], next: string | null = null) => ({ data, page: { has_more: !!next, limit: 20, next_cursor: next } })

const HISTORY = 'GET /listings/l1/history'
const SUBMISSIONS = 'GET /listings/l1/submissions'

async function open(routes: Record<string, Handler | Handler[]>) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, me),
    'GET /tenants/me': () => json(200, tenant, { ETag: 'W/"1"' }),
    'GET /marketplaces/accounts': () => json(200, page([])),
    'GET /listings': () => json(200, page([listing])),
    'GET /products/p1': () => json(200, { id: 'p1', title: 'Kurta', sku: 'K-1' }),
    ...routes,
  })
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={queryClient}>
      <ActivityView />
    </QueryClientProvider>,
  )
  await user.click(await screen.findByRole('button', { name: 'History' }))
  return { ...api, user }
}

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('Activity: a listing’s history', () => {
  it('keeps what people did when the marketplace’s answers cannot be read, says so, and tries again', async () => {
    let up = false
    const { user } = await open({
      [HISTORY]: () => json(200, page([created('e1', '2026-12-10T09:00:00Z')])),
      [SUBMISSIONS]: () => (up ? json(200, page([sent('s1', '2026-12-10T10:00:00Z')])) : envelope(500, 'INTERNAL_ERROR')),
    })
    expect(await screen.findByText('Couldn’t load what Amazon said.', {}, { timeout: 8000 })).toBeTruthy()
    expect(screen.getByRole('list', { name: 'History, newest first' }).children).toHaveLength(1)
    up = true
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Sent to Amazon')).toBeTruthy()
    expect(screen.queryByText('Couldn’t load what Amazon said.')).toBeNull()
  }, 12_000)

  it('never says that nothing was recorded when one of the reads failed', async () => {
    await open({ [HISTORY]: () => json(200, page([])), [SUBMISSIONS]: () => envelope(500, 'INTERNAL_ERROR') })
    expect(await screen.findByText('Couldn’t load what Amazon said.', {}, { timeout: 8000 })).toBeTruthy()
    expect(screen.queryByText(/Nothing recorded yet/)).toBeNull()
  }, 12_000)

  it('says nothing is recorded when both reads worked and are empty', async () => {
    await open({ [HISTORY]: () => json(200, page([])), [SUBMISSIONS]: () => json(200, page([])) })
    expect(await screen.findByText(/Nothing recorded yet/)).toBeTruthy()
  })

  it('older events come from each read that has more', async () => {
    const { user, calls } = await open({
      [HISTORY]: () => json(200, page([created('e1', '2026-12-10T09:00:00Z')])),
      [SUBMISSIONS]: (c) => json(200, c.query.includes('cursor=c2') ? page([sent('s0', '2026-12-01T10:00:00Z')]) : page([sent('s1', '2026-12-10T10:00:00Z')], 'c2')),
    })
    await user.click(await screen.findByRole('button', { name: 'Older events' }))
    await waitFor(() => expect(screen.getAllByText('Sent to Amazon')).toHaveLength(2))
    expect(screen.queryByRole('button', { name: 'Older events' })).toBeNull()
    expect(calls.filter((c) => c.path === '/listings/l1/history')).toHaveLength(1)
  })
})
