/** Inbox > a stopped connection: until when Kuinn keeps the data of the account. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Task } from '@/features/inbox/model'

const s = vi.hoisted(() => ({ amazon: null as object | null, isPending: false, isError: false, can: true }))
vi.mock('@tanstack/react-router', () => ({ Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>, useNavigate: () => () => {} }))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), useSession: () => ({ tenantId: 't1' }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => () => s.can }))
vi.mock('@/features/marketplaces/api', async (orig) => ({
  ...(await orig<typeof import('@/features/marketplaces/api')>()),
  useCurrentMarketplaceAccounts: () => ({ data: s.isPending || s.isError ? undefined : { live: { amazon: s.amazon }, previous: {} }, isPending: s.isPending, isError: s.isError }),
}))

const { InboxDetail } = await import('./inbox-detail')

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  Object.assign(s, { amazon: null, isPending: false, isError: false, can: true })
})

const task: Task = {
  id: 'k1',
  kind: 'reconnect_account',
  blocking: true,
  status: 'open',
  question: 'Reconnect the account.',
  reason: 'Amazon stopped accepting this connection.',
  target_path: null,
  resume_from: 'publish',
  expected_answer: {},
  suggestions: [],
  marketplace_account_id: 'a1',
  created_at: '2026-12-01T09:00:00Z',
  updated_at: '2026-12-01T09:00:00Z',
}
const account = { id: 'a1', marketplace: 'amazon', status: 'needs_reconnect', needs_reconnect_since: '2026-12-01T09:00:00Z' }

const words = () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-05T09:00:00Z') })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <InboxDetail selectedKey="task:k1" items={[{ kind: 'task', id: 'k1', at: task.created_at, task }]} pending={false} search={{}} products={{ map: new Map(), pending: false }} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return screen.getByTestId('reconnect-how').textContent!
}

it('names the date once the account is read', () => {
  s.amazon = account
  expect(words()).toContain('Kuinn keeps this account’s data until 21 December 2026, then deletes it')
})

it('asks a role that may not connect to go to an owner or admin', () => {
  s.amazon = account
  s.can = false
  expect(words()).toContain('Your products stay. Ask an owner or admin to reconnect before that date to keep it.')
})

it('says 20 days without a date when the accounts could not be read', () => {
  s.isError = true
  expect(words()).toContain('Kuinn deletes this account’s data after 20 days without a connection')
})

it('says nothing about it while the accounts are read, or when the account no longer waits', () => {
  s.isPending = true
  expect(words()).not.toMatch(/deletes/)
  cleanup()
  s.isPending = false
  s.amazon = { ...account, status: 'active', needs_reconnect_since: null }
  expect(words()).not.toMatch(/deletes/)
})

it('says that sending waits only while the account waits for a reconnect', () => {
  s.amazon = account
  expect(words()).toContain('Sending to this marketplace waits until you do.')
  cleanup()
  s.isError = true
  expect(words()).toContain('Sending to this marketplace waits until you do.')
  cleanup()
  // Amazon refused two reads: the task is open, the account still works and still sends
  s.isError = false
  s.amazon = { ...account, status: 'active', needs_reconnect_since: null }
  const active = words()
  expect(active).not.toMatch(/waits/)
  expect(active).toContain('Reconnect the account to close this.')
})
