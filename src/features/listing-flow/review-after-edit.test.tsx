/**
 * Review after a hand edit: the saved answers are still not used, so the banner stays until Kuinn
 * writes again, and the saved message never offers an approval the listing cannot get. The real
 * route tree over a small fake server that keeps versions the way the API does: a hand edit is a
 * version of its own, and its content carries no `created_at`.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { installFetch, json, jwt, type Handler } from '@/test/fake-api'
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

const at = (minute: number) => new Date(Date.UTC(2026, 11, 9, 9, minute)).toISOString()
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 50, next_cursor: null } })
const answer = (minute: number, over: Record<string, unknown> = {}) => ({
  id: `q${minute}`,
  kind: 'missing_fact',
  blocking: true,
  status: 'applied',
  question: 'Which fabric is it?',
  reason: 'The marketplace needs it.',
  target_path: 'facts.attributes.fabric_type',
  product_id: 'p1',
  resume_from: 'generate',
  expected_answer: { kind: 'text' },
  suggestions: [],
  answered_at: at(minute),
  created_at: at(0),
  updated_at: at(minute),
  ...over,
})
const person = { user_id: 'u1', name: 'Owner' }
const BLOCKED = { status: 'blocked', status_reason: 'validation_errors', display_state: 'needs_you', needs_you_count: 1, can_approve: null }
const READY = { status: 'validated', status_reason: null, display_state: 'ready_to_approve', needs_you_count: 0, can_approve: true }

type Origin = 'generation' | 'regeneration' | 'edit'

/** The fake server's listing: `write` and `edit` add a version, as Kuinn and the PATCH do. */
function server(state: Record<string, unknown> = BLOCKED) {
  const versions: Record<string, unknown>[] = []
  const answers: Record<string, unknown>[] = []
  const row: Record<string, unknown> = {
    id: 'l1',
    product_id: 'p1',
    marketplace: 'amazon',
    marketplace_state: 'not_submitted',
    approved_version_id: null,
    category: 'kurtas',
    locked_paths: [],
    affected_sections: [],
    created_at: at(0),
    updated_at: at(0),
    status_changed_at: at(0),
    ...state,
  }
  const add = (origin: Origin, minute: number, title: string, next: Record<string, unknown>) => {
    const version = versions.length + 1
    const kuinn = origin !== 'edit'
    versions.unshift({ id: `v${version}`, version, origin, written_by: kuinn ? 'kuinn' : 'person', created_at: at(minute), generated_by: person, edited_by: kuinn ? null : person })
    Object.assign(row, {
      current_version_id: `v${version}`,
      content: {
        version,
        category: 'kurtas',
        images: [],
        claims: [],
        attributes: {},
        keywords: { search_terms: [], hidden_terms: [] },
        content: { title, bullets: ['Soft cotton'], description: 'A kurta set.' },
        created_at: kuinn ? at(minute) : null,
      },
      ...next,
    })
    row.validation = { passed: row.status !== 'blocked', listing_version_id: `v${version}`, blocking_count: 0, warning_count: 0, stages: [] }
  }
  return {
    row,
    versions,
    answers,
    write: (minute: number, next: Record<string, unknown> = {}) => add(versions.length ? 'regeneration' : 'generation', minute, 'Cotton kurta set', next),
    edit: (minute: number, next: Record<string, unknown> = {}, title = 'Blue cotton kurta set') => add('edit', minute, title, next),
  }
}

function open(s: ReturnType<typeof server>, routes: Record<string, Handler> = {}, { ownApproval = true } = {}) {
  const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' }]
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships } as never)
  const api = installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', owner_self_approval: ownApproval, capabilities: {} }, { ETag: 'W/"1"' }),
    'GET /listings/l1': () => json(200, s.row, { ETag: `"${String(s.row.current_version_id)}"` }),
    'GET /listings': () => json(200, page([s.row])),
    'GET /listings/l1/history': () => json(200, page([])),
    'GET /listings/l1/versions': () => json(200, page(s.versions)),
    'GET /listings/l1/preview': () => json(200, { items: [], report: { errors: [] }, product_type: 'KURTA' }),
    'GET /listings/l1/resolution': () => json(200, resolution({ attempts: [] })),
    'GET /products/p1': () =>
      json(200, { id: 'p1', sku: 'KS-1', title: 'Cotton kurta', status: 'active', category: 'kurtas', attributes: {}, mrp: null, selling_price: null, created_at: at(0), updated_at: at(0) }, { ETag: 'W/"1"' }),
    'GET /rules': () => json(200, page([])),
    'GET /issues': () => json(200, page([])),
    'GET /tasks': (c) => json(200, page(c.query.includes('status=applied') ? s.answers : [])),
    ...routes,
  })
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ['/listings/l1/review'] }), context: { queryClient } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return api
}

/** PATCH /listings/l1/content: saves the sent title as an edit made at each `minutes` in turn. */
function patches(s: ReturnType<typeof server>, ...edits: { minute: number; next?: Record<string, unknown> }[]): Record<string, Handler> {
  let n = 0
  return {
    'PATCH /listings/l1/content': (c) => {
      const e = edits[n++]!
      s.edit(e.minute, e.next, (c.body as { content: { title: string } }).content.title)
      return json(200, s.row, { ETag: `"${String(s.row.current_version_id)}"` })
    },
  }
}

const wait = { timeout: 10_000 }
const banner = () => screen.queryByTestId('answered-regenerate')
const bannerText = () => banner()?.textContent ?? 'no banner'
const seen = () => screen.findByTestId('answered-regenerate', {}, wait)
/** Every read has landed and nothing is being read again. */
const settled = async () => {
  await screen.findByTestId('section-title-edit', {}, wait)
  await vi.waitFor(() => expect(queryClient.isFetching()).toBe(0), wait)
  await act(async () => {})
}
async function saveTitle(title: string) {
  fireEvent.click(await screen.findByTestId('section-title-edit', {}, wait))
  fireEvent.change(screen.getByTestId('section-title-input'), { target: { value: title } })
  fireEvent.click(screen.getByTestId('section-title-save'))
  await vi.waitFor(() => expect(screen.getByTestId('section-title-value').textContent).toBe(title), wait)
  await settled()
}
/** The server moved on by itself: every read is made again, as after a run. */
const readAgain = async () => {
  await act(async () => {
    await queryClient.invalidateQueries()
  })
  await settled()
}

let said: ReturnType<typeof vi.spyOn>
const lastSaid = () => {
  const [title, opts] = said.mock.calls.at(-1) as [string, { description: string }]
  return { title, description: opts.description }
}

beforeEach(() => {
  vi.stubGlobal('scrollTo', () => {})
  said = vi.spyOn(toast, 'success')
})
afterEach(() => {
  cleanup()
  said.mockRestore()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

it('keeps the banner when the seller answers, then edits a text by hand', async () => {
  const s = server()
  s.write(1)
  s.answers.push(answer(5))
  open(s, patches(s, { minute: 10 }))
  expect((await seen()).textContent).toContain('Until then it stays blocked.')
  await saveTitle('Blue cotton kurta set')
  expect(s.versions[0]).toMatchObject({ id: 'v2', origin: 'edit' })
  expect(bannerText()).toContain('Your answers are saved.')
  expect(screen.getByTestId('answered-regenerate-button').textContent).toContain('Write again')
}, 20_000)

it('keeps it after a second edit', async () => {
  const s = server()
  s.write(1)
  s.answers.push(answer(5))
  open(s, patches(s, { minute: 10 }, { minute: 12 }))
  await seen()
  await saveTitle('Blue cotton kurta set')
  await saveTitle('Navy cotton kurta set')
  expect(s.versions.map((v) => v.origin)).toEqual(['edit', 'edit', 'generation'])
  expect(banner()).toBeTruthy()
}, 20_000)

it('shows it for an answer given after an edit, and nothing before there is one', async () => {
  const s = server()
  s.write(1)
  s.edit(10)
  // Answered before the text was written: that answer is in it.
  s.answers.push(answer(0))
  open(s)
  await settled()
  expect(banner()).toBeNull()
  s.answers.push(answer(15))
  await readAgain()
  expect(bannerText()).toContain('Your answers are saved.')
}, 20_000)

it('takes it away once Kuinn writes the edited listing again', async () => {
  const s = server()
  s.write(1)
  s.edit(10)
  s.answers.push(answer(5))
  open(s)
  await seen()
  s.write(20)
  await readAgain()
  expect(banner()).toBeNull()
}, 20_000)

it('does not flash it for a new text while the list of versions is still the old one', async () => {
  const s = server()
  s.write(1)
  s.edit(10)
  s.answers.push(answer(5))
  let hold: Promise<void> | null = null
  let release = () => {}
  open(s, {
    'GET /listings/l1/versions': async () => {
      await hold
      return json(200, page(s.versions))
    },
  })
  await seen()
  hold = new Promise((r) => (release = r))
  s.write(20, {}) // the listing's own read lands first
  void queryClient.invalidateQueries()
  await vi.waitFor(() => expect(screen.getByTestId('section-title-value').textContent).toBe('Cotton kurta set'), wait)
  await vi.waitFor(() => expect(banner()).toBeNull(), wait)
  await act(async () => release())
  await settled()
  expect(banner()).toBeNull()
}, 20_000)

it('keeps it when the edit locked one field, with the sections the server names or without', async () => {
  const s = server()
  s.write(1)
  s.answers.push(answer(5))
  open(s, patches(s, { minute: 10, next: { locked_paths: ['content.title'] } }))
  await seen()
  await saveTitle('Blue cotton kurta set')
  expect(bannerText()).toContain('Write the listing again to use them.')
  s.row.affected_sections = ['bullets', 'description']
  await readAgain()
  expect(bannerText()).toContain('They affect: Key features and Description.')
}, 20_000)

it('says nothing of answers when there are none, or only for another product', async () => {
  const s = server()
  s.write(1)
  s.edit(10)
  s.answers.push(answer(15, { product_id: 'p2' }))
  open(s)
  await settled()
  expect(banner()).toBeNull()
  s.answers.push(answer(16))
  await readAgain()
  expect(banner()).toBeTruthy()
}, 20_000)

it('says a section edit is saved and still blocked, and offers the approval only once it can be given', async () => {
  const s = server()
  s.write(1)
  open(s, patches(s, { minute: 10 }, { minute: 12, next: READY }, { minute: 14, next: BLOCKED }))
  await saveTitle('Blue cotton kurta set')
  expect(lastSaid()).toEqual({
    title: 'Title saved',
    description: 'Kept as your edit and locked. The checks ran again and the listing is still blocked. What to do next is on this page.',
  })
  await saveTitle('Navy cotton kurta set')
  expect(lastSaid().description).toBe('Kept as your edit and locked. The checks ran again. You can approve it yourself.')
  await saveTitle('Best navy cotton kurta set')
  expect(lastSaid().description).toBe('Kept as your edit and locked. The checks ran again and the listing is now blocked. What to do next is on this page.')
}, 20_000)

it.each([true, false])('says the same after the edit dialog, with owner approval %s', async (ownApproval) => {
  const s = server()
  s.write(1)
  const claim = { error_code: 'UNSUPPORTED_CLAIM', field: 'content.bullets[0]', message: 'Nothing supports this.', severity: 'error', source: 'rules_engine', value_submitted: 'Soft' }
  s.row.validation = { passed: false, listing_version_id: 'v1', blocking_count: 1, warning_count: 0, stages: [{ listing_version_id: 'v1', source: 'rules_engine', passed: false, report: { errors: [claim] } }] }
  open(s, patches(s, { minute: 10 }), { ownApproval })
  fireEvent.click(within(await screen.findByTestId('claim-card', {}, wait)).getByRole('button', { name: 'Edit the text' }))
  const dialog = within(await screen.findByRole('dialog', {}, wait))
  fireEvent.change(dialog.getByLabelText(/^Title/), { target: { value: 'Blue cotton kurta set' } })
  fireEvent.click(dialog.getByRole('button', { name: /^Save/ }))
  await vi.waitFor(() => expect(said).toHaveBeenCalled(), wait)
  expect(lastSaid()).toEqual({
    title: 'Saved as a new version',
    description: 'The checks ran again and the listing is still blocked. What to do next is on this page.',
  })
}, 20_000)
