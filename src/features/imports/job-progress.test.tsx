import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), useSession: () => ({ tenantId: 't1', userId: 'u1' }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => () => true }))
const { JobProgress } = await import('./job-progress')
type Polling = Parameters<typeof JobProgress>[0]['polling']

afterEach(cleanup)

const job = { job_id: 'j1', kind: 'bulk_import', status: 'queued', progress_pct: 0, attempt: 0, max_attempts: 3, queued_at: '2026-12-24T05:00:00Z', started_at: null, finished_at: null }
const show = (over: object) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <JobProgress polling={{ job, isWaitingForWorker: false, isWaitingForSlot: false, rateLimitedFor: null, error: null, refetch: vi.fn(), ...over } as unknown as Polling} />
    </QueryClientProvider>,
  )

it('says a waiting upload starts on its own', () => {
  show({})
  expect(screen.getByRole('status').textContent).toBe('Waiting to start. It starts on its own.')
  expect(screen.queryByTestId('waiting-for-worker')).toBeNull()
})

it('says so again when it waits longer', () => {
  show({ isWaitingForWorker: true })
  expect(screen.getByTestId('waiting-for-worker').textContent).toBe('Still waiting to start. It starts on its own.')
})
