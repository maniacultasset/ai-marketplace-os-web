/**
 * Review's next step: while Approve is off the bottom bar says why, with the same step as "What
 * Kuinn did"; a price question goes straight to its field. The real route tree over a fake API.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { installFetch, json, jwt, type Handler } from '@/test/fake-api'
import { attempt, resolution } from '@/test/resolution-fixtures'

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
  history = [],
  versions = [],
  attempts = [],
  routes = () => ({}),
}: {
  /** Extra routes. `row` is the listing as the server holds it: a handler changes it to move the listing on. */
  routes?: (row: Record<string, unknown>) => Record<string, Handler>
  history?: unknown[]
  versions?: unknown[]
  attempts?: ReturnType<typeof attempt>[]
  listing?: Record<string, unknown>
  tasks?: ReturnType<typeof question>[]
  taskIds?: string[]
  product?: Record<string, unknown>
  role?: 'owner' | 'reviewer' | 'operator'
}) {
  const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role }]
  const row: Record<string, unknown> = {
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
  const { calls } = installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role, memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: {} }, { ETag: 'W/"1"' }),
    'GET /listings/l1': () => json(200, row, { ETag: 'W/"1"' }),
    'GET /listings': () => json(200, page([row])),
    'GET /listings/l1/history': () => json(200, page(history)),
    'GET /listings/l1/versions': () => json(200, page(versions)),
    'GET /listings/l1/preview': () => json(200, { items: [], report: { errors: [] }, product_type: 'KURTA' }),
    'GET /listings/l1/resolution': () =>
      json(200, taskIds.length ? resolution({ state: 'needs_you', next_step: { kind: 'answer', task_ids: taskIds, text: 'Answer.' } }) : resolution({ attempts })),
    'GET /products/p1': () =>
      json(200, { id: 'p1', sku: 'KS-1', title: 'Cotton kurta', status: 'active', category: 'kurtas', attributes: {}, mrp: null, selling_price: null, created_at: AT, updated_at: AT, ...product }, { ETag: 'W/"1"' }),
    'GET /rules': () => json(200, page([])),
    'GET /issues': () => json(200, page([])),
    'GET /tasks': (c) => json(200, page(c.query.includes('status=open') ? tasks : [])),
    ...routes(row),
  })
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ['/listings/l1/review'] }), context: { queryClient } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { calls }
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

describe('what approving leads to, by the account of the listing’s own marketplace', () => {
  const account = (marketplace: string, status: string) => ({ id: `a-${marketplace}`, marketplace, marketplace_id: 'M', region: 'India', seller_id: 'S', status, created_at: AT })
  const accounts = (...rows: unknown[]) => () => ({ 'GET /marketplaces/accounts': () => json(200, page(rows)) })
  const bar = () => screen.getByTestId('approve').closest('[data-slot="footer-bar"]')!.textContent

  it.each([
    ['no account', 'owner', 'amazon', [], 'Sending needs a connected Amazon account.'],
    ['a connection to renew', 'owner', 'amazon', [account('amazon', 'needs_reconnect')], 'Sending needs a connected Amazon account.'],
    ['no account', 'reviewer', 'amazon', [], 'Sending needs a connected Amazon account.'],
    ['an Amazon account only', 'owner', 'flipkart', [account('amazon', 'active')], 'Sending needs a connected Flipkart account.'],
  ] as const)('%s (%s, %s) promises no send', async (_, role, marketplace, rows, says) => {
    open({ role, listing: { ...ready, marketplace }, routes: accounts(...rows) })
    await screen.findByTestId('approve', {}, wait)
    await vi.waitFor(() => expect(bar()).toContain(`Approving does not send it. ${says}`), wait)
    expect(bar()).not.toMatch(/you can send it|sends it to/)
  }, 20_000)

  it('with a working account the send is named as before', async () => {
    open({ listing: ready, routes: accounts(account('amazon', 'active')) })
    await screen.findByTestId('approve', {}, wait)
    await new Promise((r) => setTimeout(r, 100))
    expect(bar()).toContain('Approving does not send it. After that you can send it to Amazon.')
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

describe('the footer of a version that is already approved', () => {
  const approved = { status: 'approved', status_reason: null, display_state: undefined, approved_version_id: 'v1', can_approve: false }
  const noApproval = () => {
    expect(screen.queryByTestId('approve')).toBeNull()
    expect(screen.queryByTestId('send-back')).toBeNull()
    expect(screen.queryByText(/Approving does not send it/)).toBeNull()
  }

  it.each(['owner', 'operator'] as const)('sends it once, from the footer (%s)', async (role) => {
    open({ listing: approved, role })
    const send = await screen.findByTestId('publish', {}, wait)
    expect(send.textContent).toBe('Send to Amazon')
    // Nothing was approved here just now, so nothing holds it.
    expect(send.getAttribute('aria-disabled')).toBeNull()
    expect(send.closest('[data-slot="footer-bar"]')).toBeTruthy()
    expect(screen.getByText('Approved for Amazon.')).toBeTruthy()
    expect(screen.getByText('Only Amazon gets this listing.')).toBeTruthy()
    noApproval()
  }, 20_000)

  it('holds Send while a section has an unsaved edit, and says why in the bar', async () => {
    const { calls } = open({ listing: approved })
    const send = () => screen.getByTestId('publish')
    await vi.waitFor(() => expect(send().getAttribute('aria-disabled')).toBeNull(), wait)
    const bar = send().closest('[data-slot="footer-bar"]')!
    fireEvent.click(screen.getByTestId('section-title-edit'))
    expect(send().getAttribute('aria-disabled')).toBe('true')
    expect(send().textContent).toBe('Send to Amazon')
    expect(bar.querySelector('[aria-live="polite"]')!.textContent).toBe('Save or cancel your edit first.')
    fireEvent.click(send())
    await new Promise((r) => setTimeout(r, 50))
    expect(calls.filter((c) => c.path === '/listings/publish')).toHaveLength(0)
    fireEvent.click(within(screen.getByTestId('section-title')).getByRole('button', { name: 'Cancel' }))
    expect(send().getAttribute('aria-disabled')).toBeNull()
    expect(bar.querySelector('[aria-live="polite"]')!.textContent).toBe('This version is approved.')
  }, 20_000)

  it('has no footer for a reviewer, who cannot send it', async () => {
    open({ listing: approved, role: 'reviewer' })
    await screen.findByText('Approved for Amazon.', {}, wait)
    expect(screen.getByText('An operator or owner sends it to Amazon.')).toBeTruthy()
    expect(screen.queryByTestId('publish')).toBeNull()
    expect(document.querySelector('[data-slot="footer-bar"]')).toBeNull()
  }, 20_000)

  it('has none once it is sent; the banner leads to its status', async () => {
    open({ listing: { ...approved, status: 'published', marketplace_state: 'processing' } })
    expect((await screen.findByRole('link', { name: 'See status' }, wait)).getAttribute('href')).toBe('/listings/l1/live')
    expect(document.querySelector('[data-slot="footer-bar"]')).toBeNull()
  }, 20_000)

  it('says so with the one next step when Amazon refused it', async () => {
    open({ listing: { ...blocked, approved_version_id: 'v1' }, tasks: [question('q1')] })
    const line = await screen.findByTestId('approved-already', {}, wait)
    await within(line).findByText('Answer the question')
    expect(line.textContent).toBe('This version is approved.Answer the question')
    noApproval()
  }, 20_000)
})

describe('a second click after Approve never sends', () => {
  const item = (over: Record<string, unknown> = {}) => ({ items: [{ listing_id: 'l1', http_status: 200, listing_status: 'approved', job_id: null, error: null, ...over }] })
  /** The server takes the approval: from now on the listing reads as approved. */
  const approves = (row: Record<string, unknown>) => () => {
    Object.assign(row, { status: 'approved', approved_version_id: 'v1', display_state: undefined, can_approve: false })
    return json(200, item())
  }
  const refusedSend = () => json(200, item({ http_status: 409, listing_status: null, error: { error_code: 'LISTING_BUSY', errors: [], request_id: 'req-1' } }))
  /** Send is held, a click on it does nothing, and about a second later it is on, in the same button. */
  const heldThenOn = async (sends: () => number) => {
    const send = await screen.findByTestId('publish', {}, { ...wait, interval: 10 })
    const before = sends()
    expect(send.getAttribute('aria-disabled')).toBe('true')
    send.focus()
    expect(document.activeElement).toBe(send)
    fireEvent.click(send)
    await vi.waitFor(() => expect(screen.getByTestId('publish').getAttribute('aria-disabled')).toBeNull(), { ...wait, interval: 10 })
    expect(sends()).toBe(before)
    expect(screen.getByTestId('publish')).toBe(send)
    expect(document.activeElement).toBe(send)
    fireEvent.click(send)
    await vi.waitFor(() => expect(sends()).toBe(before + 1), wait)
  }

  it('holds Send for a second once the approval made here shows', async () => {
    const { calls } = open({ listing: ready, routes: (row) => ({ 'POST /listings/approve': approves(row), 'POST /listings/publish': refusedSend }) })
    await vi.waitFor(() => expect(screen.getByTestId('approve').getAttribute('aria-disabled')).toBeNull(), wait)
    fireEvent.click(screen.getByTestId('approve'))
    await heldThenOn(() => calls.filter((c) => c.path === '/listings/publish').length)
  }, 30_000)

  it('holds it too when "Approve and send again" approved but could not send', async () => {
    const { calls } = open({
      listing: ready,
      attempts: [attempt({ outcome: 'rejected' })],
      routes: (row) => ({ 'POST /listings/approve': approves(row), 'POST /listings/publish': refusedSend }),
    })
    await vi.waitFor(() => expect(screen.getByTestId('approve-resend').getAttribute('aria-disabled')).toBeNull(), wait)
    fireEvent.click(screen.getByTestId('approve-resend'))
    await vi.waitFor(() => expect(calls.filter((c) => c.path === '/listings/publish')).toHaveLength(1), wait)
    await vi.waitFor(() => expect((screen.getByTestId('publish') as HTMLButtonElement).disabled).toBe(false), { ...wait, interval: 10 })
    await heldThenOn(() => calls.filter((c) => c.path === '/listings/publish').length)
  }, 30_000)
})

it('never turns a focused Send back into Send when a teammate approves', async () => {
  let row: Record<string, unknown> = {}
  open({
    listing: ready,
    routes: (r) => {
      row = r
      return {}
    },
  })
  const back = await screen.findByTestId('send-back', {}, wait)
  await vi.waitFor(() => expect(back.getAttribute('aria-disabled')).toBeNull(), wait)
  back.focus()
  expect(document.activeElement).toBe(back)
  Object.assign(row, { status: 'approved', approved_version_id: 'v1', display_state: undefined, can_approve: false })
  void queryClient.invalidateQueries()
  const send = await screen.findByTestId('publish', {}, wait)
  expect(send).not.toBe(back)
  expect(document.activeElement).not.toBe(send)
}, 20_000)

it('keeps Send back on an approved version that is up for review again', async () => {
  open({ listing: { ...ready, approved_version_id: 'v1' } })
  const back = await screen.findByTestId('send-back', {}, wait)
  expect(back.getAttribute('aria-disabled')).toBeNull()
  expect(back.closest('[data-slot="footer-bar"]')!.textContent).toContain('This version is approved.')
  expect(screen.queryByTestId('approve')).toBeNull()
  fireEvent.click(back)
  expect(await screen.findByRole('dialog', { name: 'Send back with a note' }, wait)).toBeTruthy()
}, 20_000)

it('names Kuinn as the last to change the text when its fix came after an edit by the team', async () => {
  const event = (id: string, action: string) => ({ id, action, at: AT, actor: null, before: null, after: null })
  open({
    listing: { ...ready, current_version_id: 'v3', content: { version: 3, category: 'kurtas', images: [], claims: [], attributes: {}, confidence_score: 0.9, keywords: { search_terms: [], backend_keywords: [] }, content: { title: 'Cotton kurta set', bullets: ['Soft cotton'], description: 'A kurta set.' } } },
    history: [event('h3', 'listing.fix_requested'), event('h2', 'listing.edited'), event('h1', 'listing.generate_requested')],
    versions: [
      { id: 'v3', version: 3, origin: 'regeneration', written_by: 'kuinn' },
      { id: 'v2', version: 2, origin: 'edit', written_by: 'person' },
    ],
  })
  await screen.findByText('· last changed by Kuinn', {}, wait)
  expect(screen.getByText('Version 3')).toBeTruthy()
  expect(screen.getByLabelText('Source: Kuinn · 90%')).toBeTruthy()
  expect(screen.queryByText(/last edited by your team/)).toBeNull()
}, 20_000)

describe('nothing is said that the page already says', () => {
  it('has no standing approval banner, and no card for a clean pre-check with no fix running', async () => {
    open({ listing: ready, attempts: [attempt({ kind: 'precheck', outcome: 'clean' })] })
    await vi.waitFor(() => expect(screen.getByTestId('gates-card').textContent).not.toBe(''), wait)
    await screen.findByTestId('gates-tally', {}, wait)
    expect(screen.queryByText('Approval is always on.')).toBeNull()
    expect(screen.queryByText('No fix is running')).toBeNull()
  }, 20_000)

  it('keeps the card once there is more than the pre-check', async () => {
    open({ listing: ready, attempts: [attempt({ outcome: 'rejected' }), attempt({ kind: 'precheck', outcome: 'clean' })] })
    expect(await screen.findByText('No fix is running', {}, wait)).toBeTruthy()
  }, 20_000)

  it('keeps the card when the pre-check did not finish', async () => {
    open({ listing: ready, attempts: [attempt({ kind: 'precheck', outcome: 'failed' })] })
    expect(await screen.findByText('Check did not finish', {}, wait)).toBeTruthy()
  }, 20_000)

  it('says Live on Amazon once the listing is live, never that it waits to be confirmed', async () => {
    open({ listing: { ...ready, status: 'published', marketplace_state: 'live', approved_version_id: 'v1', display_state: undefined } })
    expect(await screen.findByText('Live on Amazon.', {}, wait)).toBeTruthy()
    expect(screen.queryByText(/Live is shown only once/)).toBeNull()
  }, 20_000)
})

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

describe('the next step is an edit', () => {
  const APPROVED_BEFORE = 'This version was approved before, so it cannot be approved again. Edit the text and save it as a new version.'
  const approvedBefore = { ...ready, status: 'needs_review', can_approve: false, approve_hint: null }
  const step = (text: string) => () => ({
    'GET /listings/l1/resolution': () => json(200, resolution({ state: 'needs_you', attempts: [attempt({ outcome: 'rejected' })], next_step: { kind: 'edit_content', task_ids: [], text } })),
  })

  it('after a skipped question: no "Your answers are saved", no paid rewrite, and a button to edit', async () => {
    const text = 'The question was skipped, so nothing changed. Edit the listing to go on. If the detail is still missing, the question comes back.'
    open({ routes: step(text) })
    const card = await screen.findByTestId('resolution', {}, wait)
    expect(card.textContent).toContain(text)
    expect(card.textContent).not.toContain('Kuinn needs an answer')
    expect(within(card).getByTestId('resolution-edit').textContent).toBe('Edit the text')
    expect(screen.queryByTestId('answered-regenerate')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Write again' })).toBeNull()
    expect(screen.getByTestId('approve-off-link').textContent).toBe('Edit the text')
  })

  it('a version approved before: says so beside Approve, and never that a teammate approves it', async () => {
    const text = APPROVED_BEFORE
    open({ listing: { ...ready, status: 'needs_review', can_approve: false, approve_hint: null }, routes: step(text) })
    expect((await screen.findByTestId('resolution', {}, wait)).textContent).toContain(text)
    const off = screen.getByTestId('approve-off')
    expect(off.textContent).toContain('This version was approved before. Edit the text to make a new one.')
    expect(document.body.textContent).not.toContain('You made this version')
    expect(document.body.textContent).not.toContain('Approving sends this version')
    fireEvent.click(within(off).getByTestId('approve-off-link'))
    expect(await screen.findByRole('textbox', { name: /title/i }, wait)).toBeTruthy()
  })

  it('a version approved before: an operator is not told to wait for a reviewer, who cannot approve it', async () => {
    open({ role: 'operator', listing: approvedBefore, routes: step(APPROVED_BEFORE) })
    expect((await screen.findByTestId('resolution', {}, wait)).textContent).toContain(APPROVED_BEFORE)
    expect(screen.queryByTestId('waiting-for-reviewer')).toBeNull()
  })

  it('a version approved before, with no card to say so (Flipkart): no wait for a reviewer either', async () => {
    open({ role: 'operator', listing: { ...approvedBefore, marketplace: 'flipkart' } })
    await waitFor(() => expect(screen.getByTestId('review-product').textContent).toContain('KS-1'), wait)
    expect(screen.queryByTestId('waiting-for-reviewer')).toBeNull()
  })

  it('tells a reviewer, who may not edit, who can', async () => {
    open({ role: 'reviewer', listing: approvedBefore, routes: step(APPROVED_BEFORE) })
    const card = await screen.findByTestId('resolution', {}, wait)
    expect(card.textContent).toContain('Ask an operator or owner to edit the text')
    expect(card.textContent).not.toContain('Edit the text and save it')
    expect(screen.getByTestId('approve-off').textContent).toContain('This version was approved before. Ask an operator or owner to edit the text.')
  })

  it('after the edit a skipped question asked for: still no "Your answers are saved"', async () => {
    const skipped = question('q1', { status: 'applied', answered_at: '2026-12-09T09:05:00Z' })
    const versions = [
      { id: 'v2', version: 2, origin: 'edit', written_by: 'person', created_at: '2026-12-09T09:10:00Z' },
      { id: 'v1', version: 1, origin: 'generation', written_by: 'kuinn', created_at: AT },
    ]
    const routes = (named: unknown) => () => ({
      'GET /tasks': (c: { query: string }) => json(200, page(c.query.includes('status=open') ? [] : [skipped])),
      'GET /listings/l1': () => json(200, { ...saved, affected_sections: named }, { ETag: 'W/"1"' }),
    })
    const saved = { ...ready, id: 'l1', product_id: 'p1', marketplace: 'amazon', marketplace_state: 'not_submitted', current_version_id: 'v2', approved_version_id: null, category: 'kurtas', created_at: AT, updated_at: AT, status_changed_at: AT, validation: { passed: true, listing_version_id: 'v2', blocking_count: 0, warning_count: 0, stages: [] }, content: { version: 2, category: 'kurtas', images: [], claims: [], attributes: {}, keywords: { search_terms: [], backend_keywords: [] }, content: { title: 'Cotton kurta set', bullets: ['Soft cotton'], description: 'A kurta set.' } } }
    open({ versions, routes: routes([]) as never })
    await screen.findByRole('button', { name: /^Approve/ }, wait)
    await new Promise((r) => setTimeout(r, 300))
    expect(screen.queryByTestId('answered-regenerate')).toBeNull()
    cleanup()
    queryClient.clear()
    // A real answer: the server names what it feeds.
    open({ versions, routes: routes(['title']) as never })
    expect(await screen.findByTestId('answered-regenerate', {}, wait)).toBeTruthy()
  })
})

describe('a step that is not a question', () => {
  const at = (kind: string, text: string) => () => ({
    'GET /listings/l1/resolution': () => json(200, resolution({ state: 'needs_you', attempts: [attempt({ outcome: 'rejected' })], next_step: { kind, task_ids: [], text } as never })),
  })

  it.each([
    ['regenerate', 'Your answers are saved. Generate the listing again to use them.', 'No question is open. Write the listing again to go on.'],
    ['edit_identifier', 'Check the barcode on the product.', 'Check the barcode on the product.'],
    ['recategorize', 'Choose the matching category, then regenerate the listing.', 'Choose the matching category'],
  ])('%s never asks for an answer', async (kind, text, said) => {
    open({ routes: at(kind, text) })
    const card = await screen.findByTestId('resolution', {}, wait)
    expect(card.textContent).toContain(said)
    expect(card.textContent).not.toContain('needs an answer')
    expect(card.textContent).not.toContain('Answer the question')
  })

  it.each(['operator', 'owner'] as const)('refused for its category, the %s gets both halves of the step: change it, then write again', async (role) => {
    open({ role, routes: at('recategorize', 'Choose the matching category, then regenerate the listing.') })
    const card = await screen.findByTestId('resolution', {}, wait)
    expect((await within(card).findByTestId('resolution-recategorize', {}, wait)).getAttribute('href')).toBe('/products/p1')
    expect(within(card).getByTestId('resolution-regenerate').textContent).toBe('Write again')
  })

  it.each([
    ['edit_identifier', 'Check the barcode on the product.'],
    ['recategorize', 'Choose the matching category, then regenerate the listing.'],
  ])('%s: a reviewer, who may not change the product, is told who can', async (kind, text) => {
    open({ role: 'reviewer', routes: at(kind, text) })
    const card = await screen.findByTestId('resolution', {}, wait)
    expect(card.textContent).toContain('Ask an operator or owner to change the product.')
    expect(card.textContent).not.toContain(text)
    expect(within(card).queryByRole('link', { name: /category|barcode/i })).toBeNull()
  })

  it('regenerate: a reviewer may write it again, and is not sent to someone else', async () => {
    open({ role: 'reviewer', routes: at('regenerate', 'Your answers are saved. Generate the listing again to use them.') })
    const card = await screen.findByTestId('resolution', {}, wait)
    expect(card.textContent).toContain('No question is open. Write the listing again to go on.')
    expect(card.textContent).not.toContain('Ask an operator')
  })
})

it('a listed question names the Settings page by the name it has in the app', async () => {
  open({ tasks: [question('q1', { target_path: 'facts.manufacturer', question: 'Add the manufacturer. Set it once for the brand in Settings > Compliance, or on this product.' })] })
  const list = await screen.findByTestId('gates-questions', {}, wait)
  expect(list.textContent).toContain('in Settings > Legal details, or on this product.')
  expect(list.textContent).not.toContain('Compliance')
}, 20_000)

describe('the only question was skipped, and the server asks for a new version', () => {
  it('an answer about one size, for which the server names no section, still reads as saved', async () => {
    const size = question('q1', { status: 'applied', answered_at: '2026-12-09T09:05:00Z', target_path: 'variants[KS-1-M].facts.size' })
    open({
      listing: { status: 'blocked', status_reason: 'human_task_open', affected_sections: [] },
      versions: [{ id: 'v1', version: 1, origin: 'generation', written_by: 'kuinn', created_at: AT }],
      routes: () => ({ 'GET /tasks': (c) => json(200, page(c.query.includes('status=applied') ? [size] : [])) }),
    })
    await waitFor(() => expect(screen.getByTestId('answered-regenerate').textContent).toContain('Your answers are saved.'), wait)
    expect(screen.getByTestId('answered-regenerate').textContent).not.toContain('skipped')
  })

  it('says no answer is saved, that the question comes back, and what to do instead', async () => {
    open({ listing: { status: 'blocked', status_reason: 'human_task_open', affected_sections: [] }, tasks: [] })
    const banner = await screen.findByTestId('answered-regenerate', {}, wait)
    expect(banner.textContent).toContain('No question is open.')
    expect(banner.textContent).toContain('A question you skipped comes back. You can edit the text instead.')
    expect(banner.textContent).not.toContain('Your answers are saved')
  })
})
