/**
 * MKT-11: "supported" means "has an adapter". Myntra, Meesho and Nykaa are in the contract enum but
 * staged, so their tiles stay on the roadmap and never show Connect, on the Marketplaces page and
 * the setup step, even for someone who may connect and even when an account for one comes back.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CurrentAccounts, MarketplaceAccount } from '@/features/marketplaces/api'
import { TooltipProvider } from '@/components/ui/tooltip'

const account = (marketplace: MarketplaceAccount['marketplace']): MarketplaceAccount => ({
  id: `0b1c2d3e-0000-4000-8000-0000000003${marketplace.length.toString().padStart(2, '0')}`,
  marketplace,
  seller_id: 'SELLER1',
  publishing_enabled: true,
  region: 'IN',
  status: 'active',
  needs_reconnect_since: null,
  expires_at: null,
  created_at: '2026-12-01T09:00:00Z',
})

// A staged account coming back from the API is the worst case: it must still not read as supported.
const accounts: CurrentAccounts = {
  live: { amazon: null, flipkart: null, myntra: account('myntra'), meesho: account('meesho'), nykaa: account('nykaa') },
  previous: { amazon: null, flipkart: null, myntra: null, meesho: null, nykaa: null },
}

vi.mock('@/features/marketplaces/api', () => ({
  useCurrentMarketplaceAccounts: () => ({ data: accounts, error: null, refetch: vi.fn() }),
  useConnectMarketplace: () => ({ mutate: vi.fn(), isPending: false, isSuccess: false }),
}))
vi.mock('@/lib/permissions', () => ({ useCan: () => () => true }))
vi.mock('./use-start-connect', () => ({
  useStartConnect: () => ({ start: vi.fn(), redirecting: false, notConfigured: false }),
  rememberConnectOrigin: vi.fn(),
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
  useNavigate: () => vi.fn(),
}))
vi.mock('@/features/team-account/approver-notice', () => ({ ApprovalRule: () => null }))
vi.mock('@/features/onboarding/setup-frame', () => ({
  SetupBody: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SetupFooter: ({ children }: { children: ReactNode }) => <div data-testid="setup-footer">{children}</div>,
}))

const { MarketplaceConnections } = await import('./marketplace-connections')
const { MarketplacesStep } = await import('@/features/onboarding/marketplaces-step')

afterEach(cleanup)

const ROADMAP_IDS = ['myntra', 'ajio', 'meesho', 'nykaa'] as const
const fold = () => screen.getByRole('button', { name: '4 more on the roadmap: Myntra, AJIO, Meesho, Nykaa Fashion' })

describe('roadmap tiles never show Connect (MKT-11)', () => {
  it('on the Marketplaces page: only Amazon and Flipkart have rows that can connect', () => {
    render(
      <TooltipProvider>
        <MarketplaceConnections onSelect={vi.fn()} />
      </TooltipProvider>,
    )
    // One closed line, whatever comes back for them; it opens to the four rows, and closes again.
    expect(fold().getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('On the roadmap')).toBeNull()
    fireEvent.click(fold())
    expect(within(screen.getByRole('list', { name: 'On the roadmap' })).getAllByRole('listitem')).toHaveLength(4)
    for (const id of ROADMAP_IDS) {
      const row = screen.getByTestId(`marketplace-row-${id}`)
      expect(row.textContent).toContain('On the roadmap')
      expect(within(row).queryByRole('button', { name: /connect/i })).toBeNull()
      expect(row.textContent).not.toMatch(/connected|connect\b/i)
    }
    // Amazon still offers Connect, so the check above is not vacuous.
    expect(screen.getByRole('button', { name: 'Connect Amazon' })).toBeTruthy()
  })

  it('on the setup step: staged rows and their detail card stay on the roadmap, and do not finish setup', () => {
    render(
      <TooltipProvider>
        <MarketplacesStep />
      </TooltipProvider>,
    )
    expect(fold().getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(fold())
    for (const id of ROADMAP_IDS) {
      const row = screen.getByTestId(`setup-mp-${id}`)
      expect(row.textContent).toContain('On the roadmap')
      expect(row.textContent).not.toMatch(/connected/i)
      expect(within(row).queryByRole('button', { name: /connect/i })).toBeNull()
    }
    // A staged account is not an active one: the step opens on Amazon and Finish stays off.
    expect(screen.getByTestId('setup-connect').textContent).toContain('Connect Amazon')
    const finish = within(screen.getByTestId('setup-footer')).getByRole('button', { name: /finish/i }) as HTMLButtonElement
    expect(finish.disabled).toBe(true)

    for (const id of ['myntra', 'meesho', 'nykaa'] as const) {
      fireEvent.click(within(screen.getByTestId(`setup-mp-${id}`)).getAllByRole('button')[0]!)
      const detail = screen.getByTestId('setup-mp-detail')
      expect(detail.textContent).toContain('On the roadmap')
      expect(within(detail).queryByRole('button', { name: /connect/i })).toBeNull()
      expect(screen.queryByTestId('setup-connect')).toBeNull()
    }
    // Closing the line keeps the choice and its detail.
    fireEvent.click(fold())
    expect(screen.queryByTestId('setup-mp-nykaa')).toBeNull()
    expect(screen.getByTestId('setup-mp-detail').textContent).toContain('Nykaa Fashion')
  })
})
