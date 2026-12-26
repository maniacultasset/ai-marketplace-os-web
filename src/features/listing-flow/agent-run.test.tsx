/** A run whose listing waits for the seller leads with the same next step as Review and Live. */
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { installFetch, json, jwt } from '@/test/fake-api'
import { resolution } from '@/test/resolution-fixtures'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

const { routeTree } = await import('@/routeTree.gen')

const AT = '2026-12-09T09:00:00Z'
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 50, next_cursor: null } })
const wait = { timeout: 10_000 }

function open(listing: Record<string, unknown>, role: 'owner' | 'reviewer' = 'owner') {
  const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role }]
  const row = {
    id: 'l1',
    product_id: 'p1',
    marketplace: 'amazon',
    status: 'failed',
    status_reason: 'marketplace_rejected',
    marketplace_state: 'not_submitted',
    current_version_id: 'v1',
    approved_version_id: 'v1',
    validation: null,
    content: null,
    created_at: AT,
    updated_at: AT,
    status_changed_at: AT,
    ...listing,
  }
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const { calls } = installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role, memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: {} }, { ETag: 'W/"1"' }),
    'GET /jobs/j1': () =>
      json(200, { job_id: 'j1', kind: 'listing_publish', status: 'failed', stage: null, listing_id: 'l1', attempt: 1, max_attempts: 3, progress_pct: 100, queued_at: AT, started_at: AT, finished_at: AT, error: null, request_id: 'r1' }),
    'GET /listings/l1': () => json(200, row, { ETag: 'W/"1"' }),
    'GET /listings': () => json(200, page([row])),
    'GET /listings/l1/history': () => json(200, page([])),
    'GET /listings/l1/resolution': () => json(200, resolution({ state: 'needs_you', next_step: { kind: 'answer', task_ids: ['q1'], text: 'Answer.' } })),
    'GET /products/p1': () => json(200, { id: 'p1', sku: 'KS-1', title: 'Cotton kurta', status: 'active', attributes: {}, created_at: AT, updated_at: AT }, { ETag: 'W/"1"' }),
    'GET /issues': () => json(200, page([])),
    'GET /tasks': () => json(200, page([])),
  })
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ['/runs/j1'] }), context: { queryClient } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { calls }
}

beforeEach(() => {
  vi.stubGlobal('scrollTo', () => {})
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('the header of a run that failed', () => {
  it('leads with the open question, and trying again steps back', async () => {
    open({ display_state: 'needs_you', needs_you_count: 2 })
    const answer = await screen.findByTestId('resolution-answer', {}, wait)
    expect([answer.textContent, answer.getAttribute('data-variant')]).toEqual(['Answer the question', 'primary'])
    const header = within(answer.closest('header')!)
    expect([...answer.closest('header')!.querySelectorAll('[data-variant="primary"]')]).toEqual([answer])
    expect(header.getByRole('button', { name: 'Send again' }).getAttribute('data-variant')).toBe('secondary')
    // What the run did, and one count of what is left: the lane gives the time only.
    expect(answer.closest('header')!.textContent).toContain('Sending failed')
    const lane = document.querySelector('[data-lane="amazon"]')!
    expect(lane.textContent!.match(/Needs you/g)).toHaveLength(1)
  }, 20_000)

  it('keeps trying again as the one step when nothing waits for the seller, and reads no resolution', async () => {
    const { calls } = open({ display_state: undefined })
    const again = await screen.findByRole('button', { name: 'Send again' }, wait)
    expect(again.getAttribute('data-variant')).toBe('primary')
    expect(calls.some((c) => c.path.endsWith('/resolution'))).toBe(false)
  }, 20_000)
})
