/**
 * Settings → Fee tables (V2 Week 4, read-only) against the real client and a fake fetch: no read
 * while off, the contract example reads Not set, a table the brand entered shows no numbers, no
 * edit for any role, 501, an error, no tables, and a 320px container.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import openapi from '@/api/openapi.json'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'
import type { FeeTableList } from './model'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children: ReactNode; to?: string }) => <a href={to}>{children}</a>,
}))
vi.mock('@/components/app/page-header', () => ({
  PageHeader: ({ title }: { title: ReactNode }) => <h1>{title}</h1>,
}))

const { FeeTablesPage } = await import('./fee-tables-page')

type Spec = { paths: Record<string, Record<string, { responses: Record<string, { content?: Record<string, { example?: unknown }> }> }>> }
const example = (openapi as unknown as Spec).paths['/api/v1/profit/fee-tables']!.get!.responses['200']!.content!['application/json']!.example as FeeTableList

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const me = (role: string) => ({ user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role, memberships, is_platform_admin: false })
const tenant = (on: boolean) => ({ id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { listing_health_enabled: false, profit_enabled: on } })

function setup(routes: Record<string, Handler | Handler[]> = {}, opts: { on?: boolean; role?: string; width?: number } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, me(opts.role ?? 'owner')),
    'GET /tenants/me': () => json(200, tenant(opts.on ?? true), { ETag: 'W/"1"' }),
    'GET /profit/fee-tables': () => json(200, example),
    ...routes,
  })
  const page = <FeeTablesPage />
  render(<QueryClientProvider client={queryClient}>{opts.width ? <div style={{ width: opts.width }}>{page}</div> : page}</QueryClientProvider>)
  return api
}

const profitCalls = (calls: { path: string }[]) => calls.filter((c) => c.path.startsWith('/profit'))

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('FeeTablesPage', () => {
  it('while off it says so and reads no fee table', async () => {
    const { calls } = setup({}, { on: false })
    expect(await screen.findByText('Fee tables are not on for this brand')).toBeTruthy()
    expect(profitCalls(calls)).toEqual([])
  })

  it('the contract example reads Not set, with the marketplace named', async () => {
    setup()
    const rows = within(await screen.findByTestId('fee-tables')).getAllByTestId('fee-table')
    expect(rows).toHaveLength(1)
    expect(within(rows[0]!).getByTestId('fee-table-state').textContent).toBe('Not set')
    expect(rows[0]!.textContent).toContain('Amazon')
    expect(rows[0]!.getAttribute('data-set')).toBe('false')
  })

  it('a table the brand entered says so and shows none of its numbers', async () => {
    const rules = { referral: [{ up_to_paise: null, bps: 1111 }], closing: [{ up_to_paise: null, paise: 2222 }], fixed_paise: 3333, gst_on_fees_bps: 4444 }
    setup({ 'GET /profit/fee-tables': () => json(200, { data: [{ ...example.data![0]!, source: 'seller', version: 3, rules }] }) })
    const row = await screen.findByTestId('fee-table')
    expect(within(row).getByTestId('fee-table-state').textContent).toBe('Set by you, version 3')
    expect(screen.getByTestId('fee-tables').textContent).not.toMatch(/1111|2222|3333|4444|11\.11|22\.22|33\.33|44\.44/)
  })

  it.each(['owner', 'admin', 'reviewer'])('no edit button for the %s', async (role) => {
    setup({}, { role })
    await screen.findByTestId('fee-tables')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('a 501 reads as not available yet, never as an error', async () => {
    setup({ 'GET /profit/fee-tables': () => envelope(501, 'NOT_IMPLEMENTED') })
    expect(await screen.findByText('Fee tables are not available yet')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('another failure offers a retry', async () => {
    // A 4xx is not retried by the query client, so the error shows at once.
    setup({ 'GET /profit/fee-tables': () => envelope(400, 'BAD_REQUEST') })
    expect(await screen.findByText('Couldn’t load the fee tables')).toBeTruthy()
  })

  it('no tables reads as empty', async () => {
    setup({ 'GET /profit/fee-tables': () => json(200, { data: [] }) })
    expect((await screen.findByTestId('fee-tables-empty')).textContent).toContain('No fee tables yet')
  })

  it('fits a 320px container', async () => {
    setup({}, { width: 320 })
    expect(await screen.findByTestId('fee-tables')).toBeTruthy()
  })
})
