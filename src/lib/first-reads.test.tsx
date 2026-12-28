/**
 * A full page load: sign-in refresh, then GET /auth/me. The two reads every screen of the app needs
 * (the summary and the brand) start beside /auth/me, not after it. Real app shell and routes.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, getSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Call, type Handler } from '@/test/fake-api'
import { summary } from '@/test/home-summary'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

const { startScreenCode } = await import('./first-reads')
const { routeTree } = await import('@/routeTree.gen')

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const ME = { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }
const tokens = () => ({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer' as const, memberships })
const ok = { me: () => json(200, ME), summary: () => json(200, summary()) }

/** An answer that waits until `open` is called. */
function gate(answer: Handler) {
  let open!: () => void
  const opened = new Promise<void>((r) => (open = r))
  const handler: Handler = async (call) => {
    await opened
    return answer(call)
  }
  return { open: () => act(async () => open()), handler }
}

let router: ReturnType<typeof make>
const make = (path: string) => createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }), context: { queryClient } })
function start(path: string, routes: Record<string, Handler | Handler[]>) {
  const { calls } = installFetch({
    'GET /auth/me': ok.me,
    'GET /home/summary': ok.summary,
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: {} }, { ETag: 'W/"1"' }),
    ...routes,
  })
  router = make(path)
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return calls
}
const signedIn = () => storeTokens(tokens())
const paths = (calls: Call[]) => calls.map((c) => c.path).sort()
const count = (calls: Call[], path: string) => calls.filter((c) => c.path === path).length
const wait = (ms = 30) => act(() => new Promise((r) => setTimeout(r, ms)))
const home = () => screen.findByTestId('home-tiles', {}, { timeout: 5000 })
const FIRST = ['/auth/me', '/home/summary', '/tenants/me']

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn())
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the first reads of a full page load', () => {
  // First in the file: only here has this page not restored its session yet.
  it('wait for the sign-in refresh, then go out beside /auth/me, once each', async () => {
    localStorage.setItem('mkos.rt', 'rt-0')
    const refresh = gate(() => json(200, tokens()))
    const me = gate(ok.me)
    const calls = start('/home', { 'POST /auth/refresh': refresh.handler, 'GET /auth/me': me.handler })
    await waitFor(() => expect(count(calls, '/auth/refresh')).toBe(1))
    await wait()
    expect(paths(calls)).toEqual(['/auth/refresh'])
    await refresh.open()
    await waitFor(() => expect(paths(calls.slice(1))).toEqual(FIRST))
    expect(calls.slice(1).every((c) => c.auth?.startsWith('Bearer '))).toBe(true)
    await me.open()
    await home()
    await wait()
    for (const p of FIRST) expect({ p, n: count(calls, p) }).toEqual({ p, n: 1 })
  })

  it('are not made again by moving to another screen', async () => {
    signedIn()
    const calls = start('/home', {})
    await home()
    await wait()
    const before = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => before + 45_000)
    await act(() => router.navigate({ to: '/activity' }))
    await wait(100)
    expect(router.state.location.pathname).toBe('/activity')
    expect(count(calls, '/home/summary')).toBe(1)
    expect(count(calls, '/tenants/me')).toBe(1)
  })

  it('a setup screen has no sidebar, so nothing is read for it', async () => {
    signedIn()
    const me = gate(ok.me)
    const calls = start('/setup/brand', { 'GET /auth/me': me.handler })
    await waitFor(() => expect(count(calls, '/auth/me')).toBe(1))
    await wait()
    expect(paths(calls)).toEqual(['/auth/me'])
  })

  it('one that failed early is read again by the screen, which shows as today', async () => {
    signedIn()
    const me = gate(ok.me)
    const calls = start('/home', { 'GET /auth/me': me.handler, 'GET /home/summary': [() => envelope(503, 'UNAVAILABLE'), ok.summary] })
    await waitFor(() => expect(count(calls, '/home/summary')).toBe(1))
    await wait(1200)
    // Nobody looks at it yet: no repeats behind the loading screen.
    expect(count(calls, '/home/summary')).toBe(1)
    await me.open()
    await home()
    expect(count(calls, '/home/summary')).toBe(2)
  })

  it('one still on its way when the screen opens is tried again like the screen’s own read', async () => {
    signedIn()
    const first = gate(() => envelope(503, 'UNAVAILABLE'))
    const calls = start('/home', { 'GET /home/summary': [first.handler, ok.summary] })
    await screen.findByTestId('agent-status', {}, { timeout: 5000 })
    expect(count(calls, '/home/summary')).toBe(1)
    await first.open()
    await home()
    expect(count(calls, '/home/summary')).toBe(2)
  })

  it('a busy brand (429) still gets the busy screen, with no extra message from these reads', async () => {
    signedIn()
    const info = vi.spyOn(toast, 'info')
    const me = gate(() => envelope(429, 'RATE_LIMITED'))
    const busy = () => envelope(429, 'RATE_LIMITED')
    const calls = start('/home', { 'GET /auth/me': me.handler, 'GET /home/summary': busy, 'GET /tenants/me': busy })
    await waitFor(() => expect(paths(calls)).toEqual(FIRST))
    await wait()
    expect(info).not.toHaveBeenCalled()
    await me.open()
    await waitFor(() => expect(document.body.textContent).toMatch(/busy/i), { timeout: 3000 })
    expect(paths(calls)).toEqual(FIRST)
    // Trying again from that screen asks for /auth/me only, as before.
    await act(() => router.invalidate())
    await waitFor(() => expect(count(calls, '/auth/me')).toBe(2))
    await wait()
    expect(count(calls, '/home/summary')).toBe(1)
    expect(count(calls, '/tenants/me')).toBe(1)
  })

  it('a refused session (401) ends once, after one refresh', async () => {
    signedIn()
    const no = () => envelope(401, 'UNAUTHORIZED')
    const calls = start('/home', { 'GET /auth/me': no, 'GET /home/summary': no, 'GET /tenants/me': no, 'POST /auth/refresh': no })
    await waitFor(() => expect(getSession()).toMatchObject({ status: 'anonymous', endReason: 'expired' }))
    await wait()
    expect(count(calls, '/auth/refresh')).toBe(1)
  })
})

describe('the code of the screen', () => {
  const codeOf = (path: string) => {
    const r = make(path)
    const load = vi.spyOn(r, 'loadRouteChunk').mockResolvedValue(undefined)
    return { r, asked: () => load.mock.calls.map(([route]) => (route as { id: string }).id), load }
  }

  it('is asked for once the session is known', async () => {
    signedIn()
    const { r, asked } = codeOf('/products')
    await startScreenCode(r)
    expect(asked()).toEqual(['__root__', '/_app', '/_app/products/'])
  })

  it('is left alone when signed out, and on a public page', async () => {
    const out = codeOf('/products')
    await startScreenCode(out.r)
    expect(out.asked()).toEqual([])
    signedIn()
    const open = codeOf('/')
    await startScreenCode(open.r)
    expect(open.asked()).toEqual([])
  })

  it('a file that fails is the router’s to report', async () => {
    signedIn()
    const { r, load } = codeOf('/products')
    load.mockRejectedValue(new Error('no file'))
    await expect(startScreenCode(r)).resolves.toBeUndefined()
  })
})
