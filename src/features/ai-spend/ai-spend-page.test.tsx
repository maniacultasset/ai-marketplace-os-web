/**
 * AI spend page (V2 Week 3) against the real client and a fake fetch: the switch, 501, 429, 403,
 * an empty range, a cap of 0, an unknown spend/held split, untagged rows, a 320px container and
 * a 31-day range.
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
  Link: ({ children, to }: { children: ReactNode; to?: string }) => <a href={to}>{children}</a>,
}))
vi.mock('@/components/app/page-header', () => ({
  Page: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  PageHeader: ({ title, actions }: { title: ReactNode; actions?: ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {actions}
    </header>
  ),
}))

const { AiSpendPage } = await import('./ai-spend-page')
type SpendRange = Parameters<typeof AiSpendPage>[0]['range']

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'reviewer' as const }]
const me = { user_id: 'u1', email: 'r@acme.test', display_name: 'Reviewer', tenant_id: 't1', role: 'reviewer', memberships, is_platform_admin: false }
const tenant = (on: boolean) => ({ id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { ai_spend_view_enabled: on } })

const cap = (over: Partial<Schema<'AiSpendCap'>> = {}): Schema<'AiSpendCap'> => ({
  cap_usd: '1.800000',
  used_usd: '0.470000',
  spent_usd: '0.420000',
  reserved_usd: '0.050000',
  remaining_usd: '1.330000',
  reached: false,
  ...over,
})
const day = (d: string, drafting = '0.000000', scan = '0.000000') => ({ day: d, drafting_spent_usd: drafting, scan_spent_usd: scan })
const spend = (over: Partial<Schema<'AiSpendOut'>> = {}): Schema<'AiSpendOut'> => ({
  brand: cap(),
  scans: cap({ cap_usd: '0.500000', used_usd: '0.070000', spent_usd: '0.070000', reserved_usd: '0.000000', remaining_usd: '0.430000' }),
  total: { used_usd: '0.540000' },
  next_generation: 'allowed',
  scan_enabled: true,
  day: '2026-12-07',
  from: '2026-12-01',
  to: '2026-12-07',
  resets_at: '2026-12-08T00:00:00Z',
  days: [day('2026-12-06', '0.910000', '0.000800'), day('2026-12-07', '0.420000', '0.070000')],
  by_agent: [
    { agent_name: 'content', calls: 30, drafting_spent_usd: '1.330000', scan_spent_usd: '0.000000' },
    { agent_name: 'health', calls: 9, drafting_spent_usd: '0.000000', scan_spent_usd: '0.070800' },
  ],
  by_feature: [
    { feature: 'creation', calls: 30, spent_usd: '1.330000' },
    { feature: null, calls: 1, spent_usd: '0.000800' },
  ],
  by_marketplace: [
    { marketplace: 'amazon', calls: 39, spent_usd: '1.400000' },
    { marketplace: null, calls: 1, spent_usd: '0.000800' },
  ],
  by_sku: { rows: [{ sku: 'KUR-001', calls: 20, spent_usd: '0.900000' }, { sku: null, calls: 19, spent_usd: '0.500000' }], other: { skus: 12, calls: 40, spent_usd: '0.010000' } },
  ...over,
})

function Harness({ initial }: { initial: SpendRange }) {
  const [range, setRange] = useState<SpendRange>(initial)
  return <AiSpendPage range={range} onRange={setRange} />
}

function setup(routes: Record<string, Handler | Handler[]> = {}, opts: { on?: boolean; range?: SpendRange; width?: number } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, me),
    'GET /tenants/me': () => json(200, tenant(opts.on ?? true), { ETag: 'W/"1"' }),
    'GET /analytics/ai-spend': () => json(200, spend()),
    ...routes,
  })
  const user = userEvent.setup()
  const page = <Harness initial={opts.range ?? 7} />
  render(<QueryClientProvider client={queryClient}>{opts.width ? <div style={{ width: opts.width }} data-testid="frame">{page}</div> : page}</QueryClientProvider>)
  return { ...api, user }
}

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

const spendCalls = <C extends { path: string }>(calls: C[]) => calls.filter((c) => c.path === '/analytics/ai-spend')

describe('AiSpendPage', () => {
  it('is hidden while the switch is off, and reads no spend route', async () => {
    const { calls } = setup({}, { on: false })
    expect(await screen.findByText('AI spend is not on for this brand')).toBeTruthy()
    expect(spendCalls(calls)).toHaveLength(0)
  })

  it('a 501 reads as not available yet, never as an error, and is not retried', async () => {
    const { calls } = setup({ 'GET /analytics/ai-spend': () => envelope(501, 'NOT_IMPLEMENTED') })
    expect(await screen.findByText('AI spend is not available yet')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(spendCalls(calls)).toHaveLength(1)
  })

  it('a 429 waits once, then shows its error with Try again', async () => {
    const limited = () => json(429, { error: { type: 'RATE_LIMITED', message: 'm', status: 429, correlation_id: 'req-test', details: null, error_report: null } }, { 'Retry-After': '0' })
    const { calls, user } = setup({ 'GET /analytics/ai-spend': [limited, limited, () => json(200, spend())] })
    const alert = await screen.findByRole('alert', {}, { timeout: 3000 })
    expect(alert.textContent).toContain('Too many requests')
    expect(spendCalls(calls)).toHaveLength(2)
    await user.click(within(alert).getByRole('button', { name: /Try again/ }))
    expect(await screen.findByTestId('cap-brand')).toBeTruthy()
  })

  it('a 403 shows the no-access state', async () => {
    setup({ 'GET /analytics/ai-spend': () => envelope(403, 'FORBIDDEN') })
    expect(await screen.findByText("You don't have access to this page")).toBeTruthy()
  })

  it('shows today against both caps: brand is drafting only, scans apart, total as sent', async () => {
    setup()
    const brand = await screen.findByTestId('cap-brand')
    expect(brand.textContent).toContain('Listing health scans are not in it')
    expect(brand.textContent).toContain('$0.47')
    expect(brand.textContent).toContain('$1.80')
    expect(screen.getByTestId('cap-scans').textContent).toContain('$0.07')
    expect(screen.getByTestId('spend-total').textContent).toContain('$0.54')
    expect(screen.getByTestId('next-generation').textContent).toContain('Can start now')
    // A reviewer cannot start a draft, so the first line does not say "you can".
    expect(screen.getByTestId('spend-lead').textContent).toBe('Kuinn can still write listings today')
    const details = within(brand).getByText(/^See the details/).closest('details')!
    expect(details.open).toBe(false)
    expect(details.textContent).toContain('Set aside for work in progress')
    expect(screen.getByText(/Resets at 5:30 am IST/i)).toBeTruthy()
    // The chip says it once: no second line under it, and none on a card that is within its budget.
    for (const id of ['next-generation-line', 'cap-brand-line', 'cap-scans-line']) expect(screen.queryByTestId(id)).toBeNull()
  })

  it('keeps sub-cent figures: $0.0008 is never $0.00', async () => {
    setup()
    const days = await screen.findAllByTestId('spend-day')
    expect(days[0]!.textContent).toContain('$0.0008')
    expect(days[0]!.textContent).toContain('$0.9108')
    expect(within(screen.getByTestId('by-agent')).getByText('$0.0708')).toBeTruthy()
  })

  it('takes the next-draft chip from next_generation, not from reached', async () => {
    setup({ 'GET /analytics/ai-spend': () => json(200, spend({ next_generation: 'brand_cap' })) })
    expect((await screen.findByTestId('next-generation')).textContent).toContain('Waits for the reset')
    expect(screen.getByTestId('next-generation-line').textContent).toContain('less than one listing left')
    expect(screen.getByTestId('spend-lead').textContent).toBe('Writing starts again at 5:30 am')
    expect(screen.getByTestId('cap-brand').getAttribute('data-state')).toBe('open')
  })

  it('a cap of 0 says no budget, with no bar', async () => {
    setup({ 'GET /analytics/ai-spend': () => json(200, spend({ scans: cap({ cap_usd: '0.000000', used_usd: '0.000000', spent_usd: '0.000000', reserved_usd: '0.000000', remaining_usd: '0.000000' }), scan_enabled: false })) })
    const scans = await screen.findByTestId('cap-scans')
    expect(scans.getAttribute('data-state')).toBe('no-cap')
    expect(scans.textContent).toContain('No budget is set for today')
    expect(scans.textContent).toContain('Listing Health is off for this brand')
    expect(within(scans).queryByRole('progressbar')).toBeNull()
    expect(within(screen.getByTestId('cap-brand')).getByRole('progressbar')).toBeTruthy()
  })

  it('an unknown spend/held split reads "Not known", never $0', async () => {
    setup({ 'GET /analytics/ai-spend': () => json(200, spend({ brand: cap({ spent_usd: null, reserved_usd: null }) })) })
    expect((await screen.findByTestId('cap-brand-spent')).textContent).toBe('Not known')
    expect(screen.getByTestId('cap-brand-reserved').textContent).toBe('Not known')
    expect(screen.getByTestId('cap-brand').textContent).toContain('$0.47')
  })

  it('an empty range says so calmly and still shows today', async () => {
    setup({ 'GET /analytics/ai-spend': () => json(200, spend({ days: [day('2026-12-06'), day('2026-12-07')], by_agent: [], by_feature: [], by_marketplace: [], by_sku: { rows: [] } })) })
    expect((await screen.findByTestId('spend-empty')).textContent).toContain('No AI spend in this range')
    expect(screen.getByTestId('cap-brand')).toBeTruthy()
    expect(screen.queryByTestId('spend-days')).toBeNull()
  })

  it('breakdowns keep the server order, label untagged rows and fold the extra SKUs', async () => {
    setup()
    const features = await screen.findAllByTestId('by-feature-row')
    expect(features.map((r) => r.textContent)).toEqual([expect.stringContaining('New listings'), expect.stringContaining('Not tagged')])
    const markets = screen.getAllByTestId('by-marketplace-row')
    expect(markets[1]!.textContent).toContain('Not tagged')
    const skus = screen.getAllByTestId('by-sku-row')
    expect(skus.map((r) => r.textContent)).toEqual([expect.stringContaining('KUR-001'), expect.stringContaining('No SKU'), expect.stringContaining('12 more SKUs')])
    expect(screen.getAllByTestId('by-agent-row')[1]!.textContent).toContain('Listing health')
  })

  it('31 days: asks for 31 days and lists every day', async () => {
    const days = Array.from({ length: 31 }, (_, i) => day(`2026-11-${String(i + 1).padStart(2, '0')}`.replace('2026-11-31', '2026-12-01'), '0.010000'))
    const { calls, user } = setup({ 'GET /analytics/ai-spend': (c) => json(200, spend(c.query.includes('from=') ? { days } : {})) })
    await screen.findAllByTestId('spend-day')
    expect(spendCalls(calls)[0]!.query).toBe('')
    await user.click(screen.getByRole('radio', { name: '31 days' }))
    await waitFor(() => expect(screen.getAllByTestId('spend-day')).toHaveLength(31))
    const q = new URLSearchParams(spendCalls(calls).at(-1)!.query)
    const from = Date.parse(`${q.get('from')}T00:00:00Z`)
    const to = Date.parse(`${q.get('to')}T00:00:00Z`)
    expect((to - from) / 86_400_000 + 1).toBe(31)
  })

  it('fits a 320px container: tables scroll inside their card, long SKUs wrap', async () => {
    setup({ 'GET /analytics/ai-spend': () => json(200, spend({ by_sku: { rows: [{ sku: 'KURTA-COTTON-BLOCKPRINT-INDIGO-XXL-0001-LONGVARIANT', calls: 1, spent_usd: '0.000800' }] } })) }, { width: 320 })
    await screen.findByTestId('spend-days')
    for (const t of screen.getAllByRole('table')) expect(t.parentElement?.className).toContain('overflow-x-auto')
    const cell = within(screen.getByTestId('by-sku')).getByText('KURTA-COTTON-BLOCKPRINT-INDIGO-XXL-0001-LONGVARIANT')
    expect(cell.className).toContain('break-all')
  })
})
