/**
 * The words of a connected account: a connection the marketplace stopped accepting, when it was
 * connected, and the marketplace's own id, kept for support.
 */
import { cleanup, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { CurrentAccounts, MarketplaceAccount } from '@/features/marketplaces/api'

const amazon = {
  id: 'a1',
  marketplace: 'amazon',
  marketplace_id: 'A21TJRUUN4KGV',
  seller_id: 'A1SELLER',
  publishing_enabled: true,
  region: 'India',
  status: 'needs_reconnect',
  needs_reconnect_since: '2026-12-01T09:00:00Z',
  expires_at: null,
  created_at: '2026-11-01T09:00:00Z',
} as MarketplaceAccount
const none = { amazon: null, flipkart: null, myntra: null, meesho: null, nykaa: null }
const accounts: CurrentAccounts = { live: { ...none, amazon }, previous: none }

vi.mock('@/features/marketplaces/api', () => ({
  useCurrentMarketplaceAccounts: () => ({ data: accounts, error: null, refetch: vi.fn() }),
  useRevokeAccount: () => ({ mutate: vi.fn(), isPending: false }),
}))
const may = vi.hoisted(() => ({ connect: true }))
vi.mock('@/lib/permissions', () => ({ useCan: () => () => may.connect }))
vi.mock('./use-start-connect', () => ({ useStartConnect: () => ({ start: vi.fn(), redirecting: false, notConfigured: false }) }))
vi.mock('@tanstack/react-router', () => ({ Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a> }))

const { MarketplaceConnections } = await import('./marketplace-connections')
const { AccountsHistory } = await import('@/features/marketplaces/accounts-history')

afterEach(cleanup)

it('says which seller account to reconnect, when it was connected, and keeps the marketplace id for support', () => {
  render(
    <TooltipProvider>
      <MarketplaceConnections onSelect={vi.fn()} />
    </TooltipProvider>,
  )
  const card = screen.getByTestId('marketplace-detail')
  expect(within(card).getByRole('status').textContent).toMatch(
    /Amazon stopped accepting this connection .+\. Reconnect with the same seller account \(A1SELLER\)\. Another account will not work\./,
  )
  expect(within(card).getByText('Connected on')).toBeTruthy()
  expect(within(card).queryByText('Authorized')).toBeNull()
  expect(within(card).getByTestId('detail-region').textContent).toBe('India')
  const support = within(card).getByTestId('support-details') as HTMLDetailsElement
  expect(support.open).toBe(false)
  expect(within(support).getByTestId('detail-marketplace-id').textContent).toBe('A21TJRUUN4KGV')
})

const DELETED = 'its listings in Kuinn, their history and what Kuinn read from Amazon. Your products stay.'
const KEEPS = `Kuinn keeps this account’s data until 21 December 2026, then deletes it: ${DELETED} Reconnect before that date to keep it.`
const KEPT_20 = `Kuinn deletes this account’s data after 20 days without a connection: ${DELETED} Reconnect now to keep what is still there.`
const MAIN_USER = 'Sign in to Amazon as the main user of the seller account.'
const screenText = () => {
  render(
    <TooltipProvider>
      <MarketplaceConnections onSelect={vi.fn()} />
    </TooltipProvider>,
  )
  return document.body.textContent!
}

it('says once which user signs in, before a connect and before a reconnect, to a role that may do it', () => {
  // Reconnect needed: beside the Reconnect words.
  expect(screenText().split(MAIN_USER)).toHaveLength(2)
  expect(within(screen.getByTestId('marketplace-detail')).getByRole('status').textContent).toContain(MAIN_USER)
  cleanup()
  // Not connected, and connected: under the list with the Connect button.
  for (const account of [null, { ...amazon, status: 'active' as const, needs_reconnect_since: null }]) {
    accounts.live.amazon = account
    expect(screenText().split(MAIN_USER)).toHaveLength(2)
    cleanup()
  }
  may.connect = false
  for (const account of [null, amazon]) {
    accounts.live.amazon = account
    expect(screenText()).not.toContain(MAIN_USER)
    cleanup()
  }
  may.connect = true
  accounts.live.amazon = amazon
})

it.each([
  ['before the date', '2026-12-05T09:00:00Z', KEEPS],
  ['the day before', '2026-12-20T09:00:00Z', KEEPS],
  ['on the date', '2026-12-21T06:00:00Z', KEPT_20],
  ['after it', '2026-12-29T09:00:00Z', KEPT_20],
])('a stopped connection says until when its data is kept: %s', (_, now, words) => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
  try {
    screenText()
    expect(within(screen.getByTestId('marketplace-detail')).getByRole('status').textContent).toContain(words)
  } finally {
    vi.useRealTimers()
  }
})

it('the history says Connected on, in the table and in its phone cards', () => {
  const list = { rows: [amazon], data: {}, isPending: false, error: null, hasNextPage: false } as unknown as Parameters<typeof AccountsHistory>[0]['list']
  render(
    <TooltipProvider>
      <AccountsHistory list={list} />
    </TooltipProvider>,
  )
  expect(screen.getByRole('columnheader', { name: 'Connected on' })).toBeTruthy()
  expect(within(screen.getByTestId('history-card')).getByText('Connected on')).toBeTruthy()
  expect(screen.queryByText('Authorized')).toBeNull()
})
