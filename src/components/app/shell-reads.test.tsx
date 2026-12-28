/**
 * What the shell reads by itself, on every screen: the Kuinn card counts the listings in progress
 * from the summary the badge already reads, and the menu asks no "is this live?" questions.
 */
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { envelope, installFetch, json, type Call } from '@/test/fake-api'
import { summary } from '@/test/home-summary'
import { signInTo } from '@/test/two-brands'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})

vi.mock('@tanstack/react-router', async (orig) => ({
  ...(await orig<object>()),
  Link: ({ children, ...rest }: { children: ReactNode; 'data-testid'?: string }) => <a data-testid={rest['data-testid']}>{children}</a>,
  useRouter: () => ({ routesByPath: new Proxy({}, { has: () => true }) }),
}))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<object>()), useCan: () => () => true }))

const { createQueryClient } = await import('@/lib/query-client')
const { homeSummaryKey } = await import('@/features/inbox/api')
const { keysFor } = await import('@/lib/query-keys')
const { AgentStatusCard } = await import('./agent-status')
const { useCapability } = await import('@/hooks/use-capabilities')
const { useNavItems } = await import('@/lib/nav')

let qc: QueryClient
let calls: Call[]
let inProgress = 0
let summaryFails = false
beforeEach(() => {
  sessionStorage.clear()
  signInTo('tn')
  qc = createQueryClient()
  inProgress = 0
  summaryFails = false
  calls = installFetch({
    'GET /home/summary': () => (summaryFails ? envelope(403, 'FORBIDDEN') : json(200, summary({ listings: { ...summary().listings, in_progress: inProgress } }))),
    'GET /tenants/me': () => json(200, { capabilities: {} }),
  }).calls
})
afterEach(() => {
  cleanup()
  qc.clear()
  vi.unstubAllGlobals()
})
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)))
const line = () => screen.getByTestId('agent-status').textContent

describe('the Kuinn card', () => {
  it('counts the listings in progress from the summary, with no listings read of its own', async () => {
    inProgress = 3
    render(<AgentStatusCard />, { wrapper })
    expect(line()).toContain('Checking…')
    await waitFor(() => expect(line()).toContain('Working on 3 listings'))
    await settle()
    expect(calls.map((c) => c.path)).toEqual(['/home/summary'])
  })

  it('says Idle with nothing in progress', async () => {
    render(<AgentStatusCard />, { wrapper })
    await waitFor(() => expect(line()).toContain('Idle'))
  })

  it('never shows an old count as current: a failed re-read says the status is unavailable', async () => {
    inProgress = 1
    render(<AgentStatusCard />, { wrapper })
    await waitFor(() => expect(line()).toContain('Working on 1 listing'))
    summaryFails = true
    await act(() => qc.invalidateQueries({ queryKey: homeSummaryKey(keysFor('tn')) }))
    await waitFor(() => expect(line()).toContain('Status unavailable'))
    expect(line()).not.toContain('Working')
  })
})

describe('features this build has', () => {
  it('the menu shows Inbox and Sign-up requests at once, and only reads the brand', async () => {
    const { result } = renderHook(() => useNavItems('main'), { wrapper })
    expect(result.current.map((i) => i.id)).toEqual(expect.arrayContaining(['inbox', 'signups']))
    await settle()
    expect(calls.map((c) => c.path)).toEqual(['/tenants/me'])
  })

  it('photos are on without asking the backend', async () => {
    const { result } = renderHook(() => useCapability('images'), { wrapper })
    expect(result.current).toBe(true)
    await settle()
    expect(calls).toEqual([])
  })
})
