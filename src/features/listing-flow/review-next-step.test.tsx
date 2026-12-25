/**
 * Review's next step: while Approve is off the bottom bar says why, with the same step as "What
 * Kuinn did"; a price question goes straight to its field. The real route tree over a fake API.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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
Element.prototype.scrollIntoView ??= () => {}

const { routeTree } = await import('@/routeTree.gen')

const AT = '2026-12-09T09:00:00Z'
const REASON = 'Blocked listings can’t be approved. Fix the issues or write it again first.'
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 50, next_cursor: null } })
const question = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: 'missing_fact',
  blocking: true,
  status: 'open',
  question: 'Add the fabric type on the product.',
  reason: 'The marketplace needs it.',
  target_path: 'facts.attributes.fabric_type',
  product_id: 'p1',
  resume_from: 'generate',
  expected_answer: { kind: 'text' },
  suggestions: [],
  created_at: AT,
  updated_at: AT,
  ...over,
})
const blocked = { status: 'blocked', status_reason: 'human_task_open', display_state: 'needs_you', needs_you_count: 1, can_approve: false }
const ready = { status: 'validated', status_reason: null, display_state: 'ready_to_approve', needs_you_count: 0, can_approve: true }

function open({
  listing = blocked,
  tasks = [],
  taskIds = tasks.map((t) => t.id),
  product = {},
  role = 'owner',
}: {
  listing?: Record<string, unknown>
  tasks?: ReturnType<typeof question>[]
  taskIds?: string[]
  product?: Record<string, unknown>
  role?: 'owner' | 'reviewer'
}) {
  const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role }]
  const row = {
    id: 'l1',
    product_id: 'p1',
    marketplace: 'amazon',
    marketplace_state: 'not_submitted',
    current_version_id: 'v1',
    approved_version_id: null,
    category: 'kurtas',
    validation: { passed: true, listing_version_id: 'v1', blocking_count: 0, warning_count: 0, stages: [] },
    content: {
      version: 1,
      category: 'kurtas',
      images: [],
      claims: [],
      attributes: {},
      keywords: { search_terms: [], backend_keywords: [] },
      content: { title: 'Cotton kurta set', bullets: ['Soft cotton'], description: 'A kurta set.' },
    },
    created_at: AT,
    updated_at: AT,
    status_changed_at: AT,
    ...listing,
  }
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role, memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: {} }, { ETag: 'W/"1"' }),
    'GET /listings/l1': () => json(200, row, { ETag: 'W/"1"' }),
    'GET /listings': () => json(200, page([row])),
    'GET /listings/l1/history': () => json(200, page([])),
    'GET /listings/l1/preview': () => json(200, { items: [], report: { errors: [] }, product_type: 'KURTA' }),
    'GET /listings/l1/resolution': () =>
      json(200, taskIds.length ? resolution({ state: 'needs_you', next_step: { kind: 'answer', task_ids: taskIds, text: 'Answer.' } }) : resolution()),
    'GET /products/p1': () =>
      json(200, { id: 'p1', sku: 'KS-1', title: 'Cotton kurta', status: 'active', category: 'kurtas', attributes: {}, mrp: null, selling_price: null, created_at: AT, updated_at: AT, ...product }, { ETag: 'W/"1"' }),
    'GET /rules': () => json(200, page([])),
    'GET /issues': () => json(200, page([])),
    'GET /tasks': (c) => json(200, page(c.query.includes('status=open') ? tasks : [])),
  })
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ['/listings/l1/review'] }), context: { queryClient } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

const wait = { timeout: 10_000 }

beforeEach(() => {
  vi.stubGlobal('scrollTo', () => {})
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('why Approve is off, beside the button', () => {
  it('says the button’s reason and links to the open question, as "What Kuinn did" does', async () => {
    open({ tasks: [question('q1')] })
    const link = await screen.findByTestId('approve-off-link', {}, wait)
    const off = screen.getByTestId('approve-off')
    expect(off.textContent).toContain(REASON)
    expect(off.closest('[data-slot="footer-bar"]')).toBeTruthy()
    expect(link.textContent).toBe('Answer the question')
    const card = await screen.findByTestId('resolution-answer', {}, wait)
    expect(link.getAttribute('href')).toBe(card.getAttribute('href'))
    expect(decodeURIComponent(link.getAttribute('href')!)).toContain('task:q1')
    // The line under it stays.
    expect(off.parentElement!.textContent).toContain('Approving does not send it. After that you can send it to Amazon.')
  }, 20_000)

  it('gives a reviewer the reason, without a link to a question they cannot answer', async () => {
    open({ tasks: [question('q1')], role: 'reviewer' })
    expect((await screen.findByTestId('approve-off', {}, wait)).textContent).toBe(REASON)
    expect(screen.queryByTestId('approve-off-link')).toBeNull()
  }, 20_000)

  it('adds nothing while Approve is on', async () => {
    open({ listing: ready })
    await vi.waitFor(() => expect(screen.getByTestId('approve').getAttribute('aria-disabled')).toBeNull(), wait)
    expect(screen.queryByTestId('approve-off')).toBeNull()
    expect(screen.getByText('Approving does not send it. After that you can send it to Amazon.')).toBeTruthy()
  }, 20_000)
})

it('holds Approve and Send back while a section has an unsaved edit', async () => {
  open({ listing: ready })
  const approve = () => screen.getByTestId('approve')
  await vi.waitFor(() => expect(approve().getAttribute('aria-disabled')).toBeNull(), wait)
  fireEvent.click(screen.getByTestId('section-title-edit'))
  expect(approve().getAttribute('aria-disabled')).toBe('true')
  expect(screen.getByTestId('send-back').getAttribute('aria-disabled')).toBe('true')
  expect(screen.getByTestId('approve-off').textContent).toBe('Save or cancel your edit first.')
  // A second open edit still holds it when the first one closes.
  fireEvent.click(screen.getByTestId('section-description-edit'))
  fireEvent.click(within(screen.getByTestId('section-title')).getByRole('button', { name: 'Cancel' }))
  expect(approve().getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(within(screen.getByTestId('section-description')).getByRole('button', { name: 'Cancel' }))
  expect(approve().getAttribute('aria-disabled')).toBeNull()
  expect(screen.getByTestId('send-back').getAttribute('aria-disabled')).toBeNull()
  expect(screen.queryByTestId('approve-off')).toBeNull()
}, 20_000)

it('keeps the marketplace product type for support, closed, out of the sentence', async () => {
  open({ listing: ready })
  const code = await screen.findByTestId('preview-product-type', {}, wait)
  expect(code.textContent).toBe('KURTA')
  expect(code.closest('details')!.open).toBe(false)
  expect(screen.getByTestId('preview-note').textContent).not.toContain('as product type')
}, 20_000)

describe('a price question goes straight to the field', () => {
  const mrp = question('q1', { target_path: 'facts.mrp', question: 'Add the mrp on the product.' })
  const selling = question('q2', { target_path: 'facts.selling_price', question: 'Add the selling price on the product.' })

  it('on the card, in the bar and on each checks row; any other question still opens the Inbox', async () => {
    open({ tasks: [selling, mrp, question('q3')] })
    const card = await screen.findByTestId('resolution-answer', {}, wait)
    expect(card.textContent).toBe('Add the MRP')
    expect(card.getAttribute('href')).toBe('/products/p1?edit=mrp')
    const bar = screen.getByTestId('approve-off-link')
    expect([bar.textContent, bar.getAttribute('href')]).toEqual(['Add the MRP', '/products/p1?edit=mrp'])
    const rows = within(await screen.findByTestId('gates-questions', {}, wait)).getAllByRole('link')
    expect(rows.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Add the selling price', '/products/p1?edit=selling_price'],
      ['Add the MRP', '/products/p1?edit=mrp'],
      ['Answer in the Inbox', '/inbox?view=questions'],
    ])
  }, 20_000)

  it('once the price is on the product, asks to write it again instead of asking for it twice', async () => {
    open({ tasks: [mrp], product: { mrp: '1999.00' } })
    expect((await screen.findByTestId('approve-off-link', {}, wait)).textContent).toBe('Write again')
    expect(screen.queryByTestId('resolution-answer')).toBeNull()
    expect(screen.queryByTestId('gates-questions')).toBeNull()
    expect(screen.getByTestId('answered-regenerate').textContent).toContain('Your answers are saved.')
  }, 20_000)
})
