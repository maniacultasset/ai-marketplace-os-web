import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { useKeys } from '@/lib/query-keys'
import type { MarketplaceAccount } from './api'

vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), useSession: () => ({ tenantId: 't1', userId: 'u1' }) }))
const success = vi.fn()
vi.mock('@/lib/toast', () => ({ toast: { success: (...a: unknown[]) => success(...a) }, toastError: vi.fn() }))
const account = { id: 'a1', marketplace: 'amazon', seller_id: 'A1SELLER', status: 'active' } as MarketplaceAccount
const post = vi.fn(() => {
  const body = { ...account, status: 'revoked' }
  return Promise.resolve({ data: body, error: undefined, response: new Response(JSON.stringify(body), { status: 200 }) })
})
vi.mock('@/api/client', async (orig) => ({ ...(await orig<typeof import('@/api/client')>()), api: { POST: () => post() } }))

const { RevokeDialog } = await import('./revoke-dialog')

afterEach(cleanup)

/**
 * As on Marketplaces: the dialog belongs to the live account, and goes with it when the accounts are
 * read again. The history, under the same key, can answer later than the accounts do.
 */
function Screen({ read }: { read: () => Promise<MarketplaceAccount | null> }) {
  const keys = useKeys()
  const q = useQuery({ queryKey: [...keys.marketplaceAccounts.list(), 'current'], queryFn: read })
  useQuery({ queryKey: keys.marketplaceAccounts.list(), queryFn: () => new Promise((r) => setTimeout(() => r([]), 60)) })
  return q.data ? <RevokeDialog account={q.data} open onOpenChange={() => {}} /> : <p>Not connected</p>
}

it('says the connection was revoked although the accounts, read again, have already removed the dialog', async () => {
  const read = vi.fn<() => Promise<MarketplaceAccount | null>>().mockResolvedValueOnce(account).mockResolvedValue(null)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Screen read={read} />
    </QueryClientProvider>,
  )
  // What stops, what stays, and what else to do.
  expect((await screen.findByRole('alertdialog')).textContent).toContain(
    'Kuinn will stop reading from and sending to Amazon for seller A1SELLER. Listings already on Amazon stay there. Also remove the app in Seller Central. To connect again, approve access again.',
  )
  await userEvent.click(await screen.findByRole('button', { name: 'Revoke' }))
  await screen.findByText('Not connected')
  await waitFor(() => expect(success).toHaveBeenCalledTimes(1))
  expect(success).toHaveBeenCalledWith('Amazon connection revoked', { description: 'Seller A1SELLER is no longer connected.' })
})

it('says until when Kuinn keeps the data of the account, and how to keep its listings', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-29T09:00:00Z') })
  try {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RevokeDialog account={account} open onOpenChange={() => {}} />
      </QueryClientProvider>,
    )
    expect((await screen.findByRole('alertdialog')).textContent).toContain(
      'Kuinn keeps this account’s data until 18 January 2027, then deletes it: its listings in Kuinn, their history and what Kuinn read from Amazon. Your products stay. To keep the listings, connect the same seller again before that date.',
    )
  } finally {
    vi.useRealTimers()
  }
})
