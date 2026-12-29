/** Setup, Connect marketplaces: what a person reads before the marketplace's own sign-in. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { MarketplaceAccount } from '@/features/marketplaces/api'

const s = vi.hoisted(() => ({ amazon: null as object | null, may: true }))
vi.mock('@/features/marketplaces/api', () => ({
  useCurrentMarketplaceAccounts: () => ({ data: { live: { amazon: s.amazon, flipkart: null }, previous: {} }, error: null, refetch: vi.fn() }),
  useConnectMarketplace: () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, isSuccess: false }),
}))
vi.mock('@/lib/permissions', () => ({ useCan: () => () => s.may }))
vi.mock('@/features/team-account/approver-notice', () => ({ ApprovalRule: () => null }))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('./setup-frame', () => ({
  SetupBody: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
  SetupFooter: () => null,
}))

const { MarketplacesStep } = await import('./marketplaces-step')

const MAIN_USER = 'Sign in to Amazon as the main user of the seller account.'
const lost = { id: 'a1', marketplace: 'amazon', seller_id: 'A1SELLER', status: 'needs_reconnect', needs_reconnect_since: '2026-12-01T09:00:00Z', created_at: '2026-11-01T09:00:00Z' } as MarketplaceAccount

afterEach(cleanup)

const detail = (amazon: object | null, may = true) => {
  s.amazon = amazon
  s.may = may
  render(
    <TooltipProvider>
      <MarketplacesStep />
    </TooltipProvider>,
  )
  const text = screen.getByTestId('setup-mp-detail').textContent!
  cleanup()
  return text
}

it('says which user signs in, before a connect and before a reconnect, to a role that may do it', () => {
  expect(detail(null)).toContain(MAIN_USER)
  expect(detail(lost)).toContain(MAIN_USER)
  expect(detail({ ...lost, status: 'active' })).not.toContain(MAIN_USER)
  expect(detail(null, false)).not.toContain(MAIN_USER)
  expect(detail(lost, false)).not.toContain(MAIN_USER)
})

it('a stopped connection says until when its data is kept', () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-05T09:00:00Z') })
  try {
    expect(detail(lost)).toContain('Kuinn keeps this account’s data until 21 December 2026, then deletes it')
    expect(detail({ ...lost, status: 'active' })).not.toContain('then deletes it')
  } finally {
    vi.useRealTimers()
  }
})
