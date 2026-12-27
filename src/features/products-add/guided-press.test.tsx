import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { forgetPage } from '@/test/forget-page'
import { signInAs } from '@/test/forget-page'
import { writeDraft } from './guided-draft'
import { emptyGuided, type GuidedValues } from './guided-model'
import type { StepId } from './guided-steps'
import { MOVE_ON_MS } from './use-move-on'
import { QUIET_MS } from './use-late-press'

/** A press that was meant for the screen before: it opens, saves and writes nothing. The real times count here. */

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => () => undefined,
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<object>()), useSession: () => ({ tenantId: 't1', userId: 'u1' }), useMe: () => ({ data: undefined }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<object>()), useCan: () => () => true }))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => false }))

const ok = (data: unknown) => Promise.resolve({ data, error: undefined, response: new Response(null, { status: 200 }) })
const post = vi.fn<(path: string, init: { body?: object }) => Promise<unknown>>()
const MAKER = { legal_name: 'Asha Mills', address_line1: '4 Mill Road', city: 'Surat', state: 'GJ', pincode: '395001', country: 'IN' }
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<object>()),
  api: {
    GET: (path: string) => {
      if (path === '/brand-profile') return ok({ default_manufacturer: MAKER })
      if (path === '/skus/availability') return ok({ sku: 'T-1', available: true, product_id: null, title: null, is_variant: false, deleted: false })
      if (path === '/products') return ok({ data: [], page: { has_more: false, next_cursor: null } })
      return new Promise(() => {})
    },
    POST: (path: string, init: { body?: object }) => post(path, init),
  },
}))
const { GuidedForm } = await import('./guided-form')

beforeEach(() => {
  localStorage.clear()
  signInAs('t1')
  post.mockReset().mockImplementation((path, init) => {
    if (path === '/products') return ok({ id: 'p1', created_at: new Date().toISOString(), image_details: [], parent_product_id: null, ...init.body })
    if (path === '/listings/generate') return ok({ job_id: 'j1', listing_id: 'l1', poll_url: '/x', status: 'queued', estimated_duration_seconds: 30, waiting_for_slot: false })
    return new Promise(() => {})
  })
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(() => {
  cleanup()
  // A save that a test leaves without its answer would go on into the next one.
  forgetPage()
})

const KEPT: Partial<GuidedValues> = { title: 'Blue tee', sku: 'T-1', category: 'tshirts', gender: 'women', pkg: { ...emptyGuided().pkg, length: '30', breadth: '25', height: '4', weight: '650' } }
function open(step: StepId, photosFirst = true) {
  writeDraft('t1', { values: { ...emptyGuided(), ...KEPT }, photos: [], attempts: [], id: 'd1' })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <GuidedForm listOn={['amazon']} step={step} photosFirst={photosFirst} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}
const title = () => screen.getByRole('heading', { level: 1 }).textContent
const box = (id: string) => document.getElementById(id) as HTMLInputElement
/** A press with a mouse or finger. */
const press = (id: string) => userEvent.click(screen.getByTestId(id))
const wait = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)))
const paid = () => post.mock.calls.map(([p]) => p).filter((p) => p === '/products' || p === '/listings/generate')
const settled = () => waitFor(() => expect(screen.getByTestId('guided-card').dataset.settled).toBe('true'), { timeout: 2500 })

describe('a press meant for the screen before', () => {
  it('a press on Next that comes after the last screen opened by itself saves and writes nothing', async () => {
    open('sizes')
    await press('guided-step')
    expect(title()).toBe('How is it packed?')
    await waitFor(() => expect(screen.getByTestId('maker').textContent).toContain('Asha Mills'))
    await userEvent.click(box('g-country'))
    await userEvent.click(await screen.findByRole('option', { name: 'India' }))
    await waitFor(() => expect(title()).toBe('Check and finish'), { timeout: 1500 })
    await press('guided-send')
    await press('guided-save-only')
    await wait(600)
    await press('guided-send')
    expect(paid()).toEqual([])
    // A press on what the person has read counts.
    await settled()
    await press('guided-send')
    await waitFor(() => expect(paid()).toEqual(['/products', '/listings/generate']))
  })

  it('a double press on Next opens one screen, and never saves or writes', async () => {
    open('pack')
    await userEvent.dblClick(screen.getByTestId('guided-step'))
    expect(title()).toBe('Check and finish')
    await press('guided-send')
    await wait(100)
    expect(paid()).toEqual([])
    cleanup()
    open('what')
    await press('guided-step')
    await press('guided-step')
    expect(title()).toBe('What does it cost?')
    await settled()
    await press('guided-step')
    expect(title()).toBe('What is on the label?')
  })

  it('after a screen opened by itself, a late press on Next, Skip or "Skip the rest" jumps over nothing', async () => {
    open('what')
    await press('guided-step')
    await userEvent.type(box('g-mrp'), '900')
    await userEvent.type(box('g-selling_price'), '800{Enter}')
    await waitFor(() => expect(title()).toBe('What is on the label?'), { timeout: MOVE_ON_MS * 3 })
    await wait(QUIET_MS.pressed + 50)
    for (const id of ['guided-step', 'guided-skip', 'guided-skip-rest']) await press(id)
    expect(title()).toBe('What is on the label?')
    await settled()
    await press('guided-skip-rest')
    expect(title()).toBe('Check and finish')
  })

  it('a key press counts at once: focus is on the title, so it was meant', async () => {
    open('what')
    await press('guided-step')
    act(() => screen.getByTestId('guided-step').focus())
    await userEvent.keyboard('{Enter}')
    expect(title()).toBe('What is on the label?')
  })
})
