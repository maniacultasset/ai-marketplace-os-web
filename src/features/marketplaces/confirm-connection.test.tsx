import { cleanup, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/errors'

const PAUSED = 'Sending to Amazon is paused for now. Approving keeps the listing ready.'
const s = vi.hoisted(() => ({
  tenant: undefined as undefined | { capabilities?: { amazon_publishing_enabled?: boolean; catalog_import_enabled?: boolean } },
  account: { publishing_enabled: true } as Record<string, unknown>,
  error: null as Error | null,
  origin: {} as { marketplace?: string; from?: string },
  denied: [] as string[],
  own: { live: {} as Record<string, object | null>, isError: false, read: true },
}))
const refetch = vi.hoisted(() => vi.fn())

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  useNavigate: () => vi.fn(),
}))
vi.mock('@/lib/permissions', () => ({ useCan: () => (action: string) => !s.denied.includes(action), OP_ACTION: { 'POST /listing-health/catalog-imports': 'product:import' } }))
vi.mock('@/features/marketplaces-settings/use-start-connect', () => ({
  clearConnectOrigin: vi.fn(),
  readConnectOrigin: () => s.origin,
}))
vi.mock('@/features/brand/api', async (orig) => ({
  ...(await orig<typeof import('@/features/brand/api')>()),
  useBrandProfile: () => ({ data: s.tenant ? { data: s.tenant, etag: null } : undefined, isPending: !s.tenant }),
}))
vi.mock('./api', () => ({
  PENDING_HANDLE_RE: /^.+$/,
  useCurrentMarketplaceAccounts: () => ({ data: { live: s.own.live }, isError: s.own.isError, isFetchedAfterMount: s.own.read, refetch }),
  useConfirmConnection: () => ({
    mutate: vi.fn(),
    isSuccess: !s.error,
    isError: !!s.error,
    error: s.error,
    data: {
      id: 'a1',
      marketplace: 'amazon',
      seller_id: 'A1SELLER',
      status: 'active',
      created_at: '2026-11-09T10:00:00Z',
      ...s.account,
    },
  }),
}))

const { ConfirmConnection } = await import('./confirm-connection')

afterEach(() => {
  cleanup()
  s.tenant = undefined
  s.account = { publishing_enabled: true }
  s.error = null
  s.origin = {}
  s.denied = []
  s.own = { live: {}, isError: false, read: true }
  refetch.mockClear()
})

const success = () => screen.getByTestId('connect-success').textContent ?? ''

describe('connect success (tenant capabilities)', () => {
  it('says publishing is paused while Amazon publishing is off, and never that it will publish', () => {
    s.tenant = { capabilities: { amazon_publishing_enabled: false } }
    render(<ConfirmConnection urlPending="h1" />)
    expect(success()).toContain(PAUSED)
    expect(success()).not.toMatch(/can now be sent/)
  })

  it('reads the account switch too, before the tenant read lands', () => {
    s.account = { publishing_enabled: false }
    render(<ConfirmConnection urlPending="h1" />)
    expect(success()).toContain(PAUSED)
  })

  it('keeps the publish line while Amazon publishing is on', () => {
    s.tenant = { capabilities: { amazon_publishing_enabled: true } }
    render(<ConfirmConnection urlPending="h1" />)
    expect(success()).toContain('Approved listings can now be sent to Amazon.')
  })
})

describe('a second account for a connected marketplace (409)', () => {
  it.each([
    ['amazon', 'This brand already has an Amazon account connected'],
    ['flipkart', 'This brand already has a Flipkart account connected'],
    [undefined, 'This brand already has an account connected'],
  ])('names the marketplace in a plain sentence: %s', (marketplace, title) => {
    s.error = new ApiError({ type: 'MARKETPLACE_ACCOUNT_CONFLICT', status: 409, message: 'm' })
    s.origin = { marketplace }
    s.own.live = { [marketplace ?? 'amazon']: { id: 'a0' } }
    render(<ConfirmConnection urlPending="h1" />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(title)
  })

  const conflict = () => {
    s.error = new ApiError({ type: 'MARKETPLACE_ACCOUNT_CONFLICT', status: 409, message: 'm', correlationId: 'req-9' })
    s.origin = { marketplace: 'amazon' }
    render(<ConfirmConnection urlPending="h1" />)
  }

  it.each([
    ['this brand has no account of its own', {}, false],
    ['the accounts could not be read', { amazon: { id: 'a0' } }, true],
  ])('says to ask support when %s', (_, live, isError) => {
    s.own = { live, isError, read: true }
    conflict()
    const panel = screen.getByTestId('connect-refused')
    expect(panel.textContent).toContain('This account cannot be connected to this brand')
    expect(panel.textContent).toContain('Ask support.')
    expect(panel.textContent).not.toContain('This brand already has')
    expect(within(panel).queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(within(panel).getByRole('link', { name: 'Ask support' }).getAttribute('href')).toMatch(/^mailto:.*req-9/)
  })

  it('reads the accounts of this brand again before it says anything', () => {
    s.own = { live: { amazon: { id: 'a0' } }, isError: false, read: false }
    conflict()
    expect(refetch).toHaveBeenCalled()
    expect(screen.getByTestId('connect-confirming')).toBeTruthy()
    expect(screen.queryByTestId('connect-conflict')).toBeNull()
  })
})

describe('the way to the listings that are on Amazon already', () => {
  const link = () => screen.queryByRole('link', { name: 'Read my Amazon listings' })

  it.each([[undefined], ['/setup/marketplaces']])('is on the success card, started from %s', (from) => {
    s.tenant = { capabilities: { catalog_import_enabled: true } }
    s.origin = { from }
    render(<ConfirmConnection urlPending="h1" />)
    expect(link()?.getAttribute('href')).toBe('/marketplace-listings')
    expect(success()).toContain('Kuinn can read the listings you already have on Amazon. This changes nothing on Amazon.')
    if (from) expect(screen.getByRole('link', { name: 'Back to setup' })).toBeTruthy()
  })

  it.each([
    ['reading is off', {}, {}, []],
    ['the role may not start it', { catalog_import_enabled: true }, {}, ['product:import']],
    ['the account is not an Amazon one', { catalog_import_enabled: true }, { marketplace: 'flipkart' }, []],
  ])('is not there when %s', (_, capabilities, account, denied) => {
    s.tenant = { capabilities }
    s.account = account
    s.denied = denied
    render(<ConfirmConnection urlPending="h1" />)
    expect(link()).toBeNull()
    expect(success()).not.toContain('This changes nothing on Amazon')
  })
})
