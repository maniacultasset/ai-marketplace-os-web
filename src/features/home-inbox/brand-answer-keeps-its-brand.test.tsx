/** A brand detail saved from the Inbox starts rewrites by itself: they stay with the brand of the save. */
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})

import { clearSession } from '@/api/session'
import { envelope, json } from '@/test/fake-api'
import { summary } from '@/test/home-summary'
import { installBrands, signInTo } from '@/test/two-brands'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useNavigate: () => vi.fn(),
  useLocation: () => ({}),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/permissions', async (original) => ({
  ...(await original<typeof import('@/lib/permissions')>()),
  useCan: () => () => true,
}))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => false }))

const { InboxPage } = await import('./inbox-page')
const { queryClient } = await import('@/lib/query-client')
const { TooltipProvider } = await import('@/components/ui/tooltip')

const AT = '2026-11-15T09:00:00Z'
const id = (n: number) => `0b1c2d3e-0000-4000-8000-${String(n).padStart(12, '0')}`
const page = { next_cursor: null, has_more: false, limit: 50 }
const packer = {
  id: 'p1',
  legal_name: 'Ravi Packers',
  address_line1: '4 Ring Road',
  city: 'Surat',
  state_code: 'GJ',
  postal_code: '395002',
  country_code: 'IN',
  inherited: false,
}
const groups = {
  enabled: true,
  as_of: AT,
  view: 'all',
  total_items: 2,
  more: false,
  groups: [
    {
      key: 't|missing_fact|facts.packer|aa',
      item_kind: 'task',
      scope: 'brand',
      count: 2,
      products: 2,
      listings: 2,
      blocking: true,
      at: AT,
      field: 'packer',
      task_kind: 'missing_fact',
      answer: { kind: 'text' },
      categories: ['kurta_sets'],
      brand_value_set: false,
      sample_task: null,
      members: [1, 2].map((i) => ({
        task_id: id(1000 + i),
        product_id: id(100 + i),
        sku: `K-${i}`,
        title: `Kurta ${i}`,
        listing_ids: [id(200 + i)],
        has_value: false,
        at: AT,
      })),
      members_more: false,
    },
  ],
}
const affected = [1, 2].map((i) => ({
  listing_id: id(200 + i),
  product_id: id(100 + i),
  marketplace: 'amazon',
  status: 'approved',
  redraft: true,
  redraft_blocked: null,
  sections: ['attributes'],
}))

afterEach(() => {
  cleanup()
  act(() => clearSession('logout'))
  vi.unstubAllGlobals()
  queryClient.clear()
})

/** Save the packer from the Inbox and hold the answer. `release` lets it through. */
async function savePacker() {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  Element.prototype.scrollIntoView ??= () => {}
  signInTo('t1')
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  const log = installBrands(async ({ method, path }) => {
    if (path === '/inbox/groups') return json(200, groups)
    if (path === '/home/summary') return json(200, summary({}))
    if (['/tasks', '/issues', '/listings', '/products'].includes(path)) return json(200, { data: [], page })
    if (path === '/brand-profile' && method === 'PATCH') {
      await held
      return json(200, { default_packer: packer, updated_at: AT, affected_listings: affected }, { ETag: '"v2"' })
    }
    if (path === '/brand-profile')
      return json(200, { default_manufacturer: null, default_packer: packer, updated_at: null }, { ETag: '"v1"' })
    if (path.endsWith('/regenerate'))
      return json(202, { job_id: 'j', status: 'running', waiting_for_slot: false, listing_id: 'x' })
    return envelope(404, 'NOT_FOUND')
  })
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <InboxPage search={{}} onSearch={() => {}} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  fireEvent.click(await screen.findByTestId('packer-edit', {}, { timeout: 4000 }))
  fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Vadodara' } })
  fireEvent.click(screen.getByTestId('packer-save'))
  await waitFor(() => expect(log.lines()).toEqual(['/brand-profile as t1/u1']))
  return { log, release: () => act(async () => release()) }
}

const rewrites = (lines: string[]) => lines.filter((l) => l.includes('/regenerate'))

describe('a brand detail saved from the Inbox', () => {
  it('writes the listings again in the same brand', async () => {
    const { log, release } = await savePacker()
    await release()
    await waitFor(() =>
      expect(rewrites(log.lines())).toEqual([
        `/listings/${id(201)}/regenerate as t1/u1`,
        `/listings/${id(202)}/regenerate as t1/u1`,
      ]),
    )
  }, 15_000)

  it('starts no rewrite in another brand', async () => {
    const { log, release } = await savePacker()
    act(() => signInTo('t2'))
    await release()
    await act(() => new Promise<void>((done) => setTimeout(done, 200)))
    expect(rewrites(log.lines())).toEqual([])
  }, 15_000)
})
