/**
 * Review after a hand edit: the saved answers are still not used, so the banner stays until Kuinn
 * writes again; a question nobody answered never reads as answered; and the saved message never
 * offers an approval the listing cannot get. The real route tree over a small fake server that keeps
 * versions the way the API does: a hand edit is a version of its own, its content carries no
 * `created_at`, it locks the text it changed, and every read and save names `affected_sections`.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
/** One page of `rows` as GET /tasks cuts it: by `limit`, from the row the cursor names. */
const cut = (rows: unknown[], query: string) => {
  const q = new URLSearchParams(query)
  const [from, limit] = [Number(q.get('cursor') ?? 0), Number(q.get('limit') ?? 50)]
  const more = from + limit < rows.length
  return { data: rows.slice(from, from + limit), page: { has_more: more, limit, next_cursor: more ? String(from + limit) : null } }
}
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
const ASKED = { ...BLOCKED, status_reason: 'human_task_open' }
const READY = { status: 'validated', status_reason: null, display_state: 'ready_to_approve', needs_you_count: 0, can_approve: true }

type Origin = 'generation' | 'regeneration' | 'edit'

/** The path that locks each section whole; one locked attribute never locks them all. */
const SECTION_LOCK = { title: 'content.title', bullets: 'content.bullets', description: 'content.description', keywords: 'keywords.search_terms', attributes: null }

/**
 * The fake server's listing: `write` and `edit` add a version, as Kuinn and the PATCH do. `body` is
 * what a read or a save answers. `namesSections: false` is a server that names no sections.
 */
function server(state: Record<string, unknown> = BLOCKED, { namesSections = true } = {}) {
  const versions: Record<string, unknown>[] = []
  const answers: Record<string, unknown>[] = []
  /** The brand's open questions, newest first. */
  const questions: Record<string, unknown>[] = []
  const row: Record<string, unknown> = {
    id: 'l1',
    product_id: 'p1',
    marketplace: 'amazon',
    marketplace_state: 'not_submitted',
    approved_version_id: null,
    category: 'kurtas',
    locked_paths: [],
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
  // Backend sections.stale_sections: an answer newer than the last text Kuinn wrote feeds every
  // section (the fabric does), less the locked ones.
  const affected = () => {
    const written = String(versions.find((v) => v.origin !== 'edit')?.created_at)
    const unused = answers.some((a) => a.product_id === row.product_id && String(a.answered_at) > written)
    const locked = row.locked_paths as string[]
    return namesSections && unused ? Object.entries(SECTION_LOCK).flatMap(([name, path]) => (path && locked.includes(path) ? [] : [name])) : []
  }
  return {
    row,
    versions,
    answers,
    questions,
    // A server that names no sections leaves the field out; an empty list says no answer waits.
    body: () => (namesSections ? { ...row, affected_sections: affected() } : { ...row }),
    write: (minute: number, next: Record<string, unknown> = {}) => add(versions.length ? 'regeneration' : 'generation', minute, 'Cotton kurta set', next),
    edit: (minute: number, next: Record<string, unknown> = {}, title = 'Blue cotton kurta set') =>
      add('edit', minute, title, { locked_paths: ['content.title'], ...next }),
  }
}

function open(s: ReturnType<typeof server>, routes: Record<string, Handler> = {}, { ownApproval = true } = {}) {
  const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' }]
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships } as never)
  const api = installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', owner_self_approval: ownApproval, capabilities: {} }, { ETag: 'W/"1"' }),
    'GET /listings/l1': () => json(200, s.body(), { ETag: `"${String(s.row.current_version_id)}"` }),
    'GET /listings': () => json(200, page([s.row])),
    'GET /listings/l1/history': () => json(200, page([])),
    'GET /listings/l1/versions': () => json(200, page(s.versions)),
    'GET /listings/l1/preview': () => json(200, { items: [], report: { errors: [] }, product_type: 'KURTA' }),
    'GET /listings/l1/resolution': () => json(200, resolution({ attempts: [] })),
    'GET /products/p1': () =>
      json(200, { id: 'p1', sku: 'KS-1', title: 'Cotton kurta', status: 'active', category: 'kurtas', attributes: {}, mrp: null, selling_price: null, created_at: at(0), updated_at: at(0) }, { ETag: 'W/"1"' }),
    'GET /rules': () => json(200, page([])),
    'GET /issues': () => json(200, page([])),
    'GET /tasks': (c) => json(200, c.query.includes('status=applied') ? page(s.answers) : cut(s.questions, c.query)),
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
      return json(200, s.body(), { ETag: `"${String(s.row.current_version_id)}"` })
    },
  }
}

const wait = { timeout: 10_000 }
const banner = () => screen.queryByTestId('answered-regenerate')
const bannerText = () => banner()?.textContent ?? 'no banner'
const seen = () => screen.findByTestId('answered-regenerate', {}, wait)
/** Every read has landed and none starts after it: one read can ask for the next, a moment later. */
const settled = async () => {
  await screen.findByTestId('section-title-edit', {}, wait)
  do {
    await vi.waitFor(() => expect(queryClient.isFetching()).toBe(0), wait)
    await act(() => new Promise((r) => setTimeout(r, 25)))
  } while (queryClient.isFetching())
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

const ALL = 'They affect: Title, Key features, Description, Search terms and Attributes.'
const UNLOCKED = 'They affect: Key features, Description, Search terms and Attributes.'

it('keeps the banner when the seller answers, then edits a text by hand, less the locked section', async () => {
  const s = server()
  s.write(1)
  s.answers.push(answer(5))
  open(s, patches(s, { minute: 10 }, { minute: 12 }))
  expect((await seen()).textContent).toContain(ALL)
  await saveTitle('Blue cotton kurta set')
  expect(s.versions[0]).toMatchObject({ id: 'v2', origin: 'edit' })
  expect(bannerText()).toContain('Your answers are saved.')
  expect(bannerText()).toContain(UNLOCKED)
  await saveTitle('Navy cotton kurta set')
  expect(bannerText()).toContain(UNLOCKED)
}, 20_000)

it('keeps it after two edits when the server names no sections', async () => {
  const s = server(BLOCKED, { namesSections: false })
  s.write(1)
  s.answers.push(answer(5))
  open(s, patches(s, { minute: 10 }, { minute: 12 }))
  expect((await seen()).textContent).toContain('Until then it stays blocked.')
  await saveTitle('Blue cotton kurta set')
  expect(bannerText()).toContain('Your answers are saved.')
  await saveTitle('Navy cotton kurta set')
  expect(s.versions.map((v) => v.origin)).toEqual(['edit', 'edit', 'generation'])
  expect(bannerText()).toContain('Write the listing again to use them.')
  expect(screen.getByTestId('answered-regenerate-button').textContent).toContain('Write again')
}, 20_000)

describe('blocked on a question, with more open questions in the brand than one page', () => {
  const ask = (id: string, over: Record<string, unknown> = {}) => answer(0, { id, status: 'open', answered_at: null, ...over })
  const others = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ask(`o${from + i}`, { product_id: `other${from + i}` }))
  const color = ask('color', { target_path: 'facts.attributes.color', question: 'Which colour is it?' })
  const mrp = ask('mrp', { target_path: 'facts.mrp', question: 'Add the mrp on the product.' })
  /** The listing waits on a question; `questions` are what is open in the brand now, newest first. */
  const asked = (questions: Record<string, unknown>[], state: Record<string, unknown> = ASKED) => {
    const s = server(state)
    s.write(1)
    s.questions.push(...questions)
    return s
  }
  const withPrice = (price: () => string | null): Record<string, Handler> => ({
    'GET /products/p1': () =>
      json(200, { id: 'p1', sku: 'KS-1', title: 'Cotton kurta', status: 'active', category: 'kurtas', attributes: {}, mrp: price(), selling_price: null, created_at: at(0), updated_at: at(0) }, { ETag: 'W/"1"' }),
  })
  const reads = (api: ReturnType<typeof open>) => api.calls.filter((c) => c.path === '/tasks' && !c.query.includes('status=applied'))

  it('asks for a new version after a value typed on the product page, which closes the question', async () => {
    // The fabric was asked for further down; typing it on the product page cancels the question.
    const s = asked([...others(60), ask('fabric')])
    open(s)
    await settled()
    expect(bannerText()).toBe('no banner')
    s.questions.pop()
    await readAgain()
    expect(bannerText()).toContain('No question is open.')
    expect(bannerText()).toContain('Until then it stays blocked.')
  }, 20_000)

  it('counts a price added on the product, whose question is past the first page', async () => {
    let price: string | null = null
    open(asked([...others(60), mrp, ...others(200, 60)]), withPrice(() => price))
    await settled()
    expect(bannerText()).toBe('no banner')
    price = '1999.00'
    await readAgain()
    expect(bannerText()).toContain('Your answers are saved.')
  }, 20_000)

  it('says nothing for a price added while a colour question of the same product is open on page 2', async () => {
    const s = asked([mrp, ...others(59), color])
    open(s, withPrice(() => '1999.00'))
    await settled()
    expect(bannerText()).toBe('no banner')
    s.questions.pop()
    await readAgain()
    expect(bannerText()).toContain('Your answers are saved.')
  }, 20_000)

  it('says nothing while nothing was answered, before or after an edit', async () => {
    const s = asked([...others(60), color])
    open(s, patches(s, { minute: 10, next: ASKED }, { minute: 12, next: BLOCKED }))
    await settled()
    expect(bannerText()).toBe('no banner')
    await saveTitle('Blue cotton kurta set')
    expect(bannerText()).toBe('no banner')
    await saveTitle('Navy cotton kurta set')
    expect(bannerText()).toBe('no banner')
  }, 20_000)

  it('claims nothing while the pages are read, the first time or again', async () => {
    const s = asked(others(260))
    let hold: Promise<void> | null = null
    let release = () => {}
    const pause = () => (hold = new Promise((r) => (release = r)))
    pause()
    const api = open(s, {
      'GET /tasks': async (c) => {
        if (c.query.includes('status=applied')) return json(200, page([]))
        const answered = json(200, cut(s.questions, c.query))
        if (c.query.includes('cursor=')) await hold
        return answered
      },
    })
    const further = () => reads(api).filter((c) => c.query.includes('cursor='))
    await vi.waitFor(() => expect(further()).toHaveLength(1), wait)
    await screen.findByTestId('section-title-edit', {}, wait)
    expect(bannerText()).toBe('no banner')
    await act(async () => release())
    await seen()
    await settled()
    // A new question opens: what was read before proves nothing until the pages are read again.
    s.questions.push(color)
    pause()
    void queryClient.invalidateQueries()
    await vi.waitFor(() => expect(further()).toHaveLength(2), wait)
    await vi.waitFor(() => expect(bannerText()).toBe('no banner'), wait)
    await act(async () => release())
    await settled()
    expect(bannerText()).toBe('no banner')
  }, 20_000)

  it('stops after a few pages, and then claims nothing', async () => {
    const api = open(asked(others(5000)))
    await settled()
    expect(bannerText()).toBe('no banner')
    expect(reads(api).length).toBeLessThanOrEqual(6)
  }, 20_000)

  it('claims nothing when a page cannot be read', async () => {
    const s = asked(others(260))
    open(s, {
      'GET /tasks': (c) => (c.query.includes('cursor=') ? json(403, { error: { code: 'FORBIDDEN', message: 'No.' } }) : json(200, c.query.includes('status=applied') ? page([]) : cut(s.questions, c.query))),
    })
    await settled()
    expect(bannerText()).toBe('no banner')
  }, 20_000)

  it('keeps a real answer on screen, before and after an edit, and reads no more pages for it', async () => {
    const s = asked(others(60))
    s.answers.push(answer(5))
    const api = open(s, patches(s, { minute: 10, next: BLOCKED }))
    expect((await seen()).textContent).toContain(ALL)
    await settled()
    expect(reads(api)).toHaveLength(1)
    await saveTitle('Blue cotton kurta set')
    expect(bannerText()).toContain(UNLOCKED)
  }, 20_000)

  it('reads no more pages when the first one already holds an open question of the product', async () => {
    const api = open(asked([color, ...others(60)]))
    await settled()
    expect(bannerText()).toBe('no banner')
    expect(reads(api)).toHaveLength(1)
  }, 20_000)

  it.each([
    ['is blocked by the checks', BLOCKED],
    ['is ready to approve', READY],
  ])('reads no open questions for a listing that %s', async (_, state) => {
    const api = open(asked(others(60), state))
    await settled()
    expect(reads(api)).toHaveLength(0)
  }, 20_000)

  it('reads only the first page for a next step that names a question', async () => {
    const api = open(asked(others(60), BLOCKED), {
      'GET /listings/l1/resolution': () => json(200, resolution({ attempts: [], next_step: { kind: 'answer', task_ids: ['color'], text: 'Answer.' } })),
    })
    await settled()
    expect(reads(api)).toHaveLength(1)
  }, 20_000)
})

it('asks for a new version, with one page of open questions and none for this product, in one read', async () => {
  const s = server(ASKED)
  s.write(1)
  s.questions.push(answer(0, { id: 'other', status: 'open', answered_at: null, product_id: 'p2' }))
  const api = open(s)
  expect((await seen()).textContent).toContain('Until then it stays blocked.')
  await settled()
  expect(api.calls.filter((c) => c.path === '/tasks' && !c.query.includes('status=applied'))).toHaveLength(1)
}, 20_000)

it('claims nothing while that one page is read again', async () => {
  const s = server(ASKED)
  s.write(1)
  let hold: Promise<void> | null = null
  let release = () => {}
  open(s, {
    'GET /tasks': async (c) => {
      if (c.query.includes('status=applied')) return json(200, page([]))
      await hold
      return json(200, cut(s.questions, c.query))
    },
  })
  await seen()
  s.questions.push(answer(0, { id: 'new', status: 'open', answered_at: null }))
  hold = new Promise((r) => (release = r))
  void queryClient.invalidateQueries()
  await vi.waitFor(() => expect(bannerText()).toBe('no banner'), wait)
  await act(async () => release())
  await settled()
  expect(bannerText()).toBe('no banner')
}, 20_000)

describe('"Write again" on the banner, with the questions read again around the click', () => {
  const ACCEPTED = () => json(202, { job_id: 'j1', listing_id: 'l1', status: 'queued' })
  const other = (n: number) => answer(0, { id: `o${n}`, status: 'open', answered_at: null, product_id: `other${n}` })
  /** Waits on a question that is answered. `holdReads` and `holdStart` keep those replies back until the function they return is called. */
  const waiting = (start: Handler, brandQuestions = 1) => {
    const s = server(ASKED)
    s.write(1)
    s.questions.push(...Array.from({ length: brandQuestions }, (_, n) => other(n)))
    const gate = () => {
      let held: Promise<void> | null = null
      let release = () => {}
      const hold = () => {
        held = new Promise((r) => (release = r))
        return release
      }
      return { wait: () => held, hold }
    }
    const [tasks, starts] = [gate(), gate()]
    const api = open(s, {
      'GET /tasks': async (c) => {
        if (c.query.includes('status=applied')) return json(200, page([]))
        await tasks.wait()
        return json(200, cut(s.questions, c.query))
      },
      'POST /listings/l1/regenerate': async (c) => {
        await starts.wait()
        return start(c)
      },
    })
    const keysSent = () =>
      api.fetchMock.mock.calls.flatMap(([input]) => (input instanceof Request && input.url.endsWith('/listings/l1/regenerate') ? [input.headers.get('Idempotency-Key')] : []))
    return { s, api, keysSent, holdReads: tasks.hold, holdStart: starts.hold }
  }
  const button = () => screen.findByTestId<HTMLButtonElement>('answered-regenerate-button', {}, wait)
  /** The questions start being read again: the banner goes until they are in. */
  const bannerGoes = async () => {
    void queryClient.invalidateQueries()
    await vi.waitFor(() => expect(bannerText()).toBe('no banner'), wait)
  }
  let refused: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    refused = vi.spyOn(toast, 'error')
  })
  afterEach(() => refused.mockRestore())

  it('says so when the start is refused while they are read', async () => {
    const { holdReads, holdStart } = waiting(() => json(409, { error: { type: 'CONFLICT', message: 'Busy.', status: 409 } }))
    await button()
    const answerStart = holdStart()
    fireEvent.click(await button())
    const readsLand = holdReads()
    await bannerGoes()
    await act(async () => answerStart())
    await vi.waitFor(() => expect(refused).toHaveBeenCalledTimes(1), wait)
    expect(refused.mock.calls[0]![0]).toBe('Kuinn couldn’t start writing')
    await act(async () => readsLand())
    expect((await button()).disabled).toBe(false)
  }, 20_000)

  it('opens the run when the start is accepted while they are read', async () => {
    const { api, holdReads, holdStart } = waiting(ACCEPTED)
    await button()
    const answerStart = holdStart()
    fireEvent.click(await button())
    holdReads()
    await bannerGoes()
    await act(async () => answerStart())
    await vi.waitFor(() => expect(api.calls.some((c) => c.path === '/jobs/j1')).toBe(true), wait)
    await vi.waitFor(() => expect(screen.queryByTestId('section-title-edit')).toBeNull(), wait)
  }, 20_000)

  it('stays off while the start is running, when the banner comes back before it is answered', async () => {
    const { keysSent, holdReads, holdStart } = waiting(ACCEPTED)
    await button()
    holdStart()
    fireEvent.click(await button())
    const readsLand = holdReads()
    await bannerGoes()
    await act(async () => readsLand())
    expect((await button()).textContent).toContain('Starting…')
    expect((await button()).disabled).toBe(true)
    fireEvent.click(await button())
    await act(async () => {})
    expect(keysSent()).toHaveLength(1)
  }, 20_000)

  it.each([
    ['one page', 1],
    ['more than one page', 60],
  ])('sends the same request after a network fault, with %s of open questions', async (_, brandQuestions) => {
    const { keysSent, holdReads } = waiting(() => Promise.reject(new TypeError('Failed to fetch')), brandQuestions)
    fireEvent.click(await button())
    await vi.waitFor(() => expect(refused).toHaveBeenCalledTimes(1), wait)
    const readsLand = holdReads()
    await bannerGoes()
    await act(async () => readsLand())
    fireEvent.click(await button())
    await vi.waitFor(() => expect(keysSent()).toHaveLength(2), wait)
    expect(keysSent()[0]).toBeTruthy()
    expect(keysSent()[1]).toBe(keysSent()[0])
  }, 20_000)

  it('sends a new request once another question was asked and answered in between', async () => {
    // The first start got through after all: its run asked this question. The old key would only
    // bring back that run.
    const { s, keysSent } = waiting(() => Promise.reject(new TypeError('Failed to fetch')))
    fireEvent.click(await button())
    await vi.waitFor(() => expect(refused).toHaveBeenCalledTimes(1), wait)
    s.questions.push(answer(0, { id: 'new', status: 'open', answered_at: null }))
    await readAgain()
    expect(bannerText()).toBe('no banner')
    s.questions.pop()
    await readAgain()
    fireEvent.click(await button())
    await vi.waitFor(() => expect(keysSent()).toHaveLength(2), wait)
    expect(keysSent()[1]).not.toBe(keysSent()[0])
  }, 20_000)
})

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

it('never says blocked of a saved listing that is not, when something still needs the seller', async () => {
  // A photo problem the checks opened: the status is ready, the server would refuse the approval.
  const photo = { ...READY, display_state: 'needs_you', needs_you_count: 1 }
  const s = server(READY)
  s.write(1)
  open(s, patches(s, { minute: 10, next: photo }))
  await saveTitle('Blue cotton kurta set')
  expect(lastSaid()).toEqual({
    title: 'Title saved',
    description: 'Kept as your edit and locked. The checks ran again. Something needs you before it can be approved.',
  })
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
