/**
 * What the Inbox reads per row. The groups bring each row's SKU and title, so while they load, and
 * once they show, the list reads no listing and only the products the screen needs: the open item, the next
 * one, and a row the groups gave no SKU for. The ungrouped list keeps its row reads, except for the
 * names a good groups read gave before one failed.
 */
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeGroups } from '@/features/inbox-groups/model'
import { summary as summaryBody } from '@/test/home-summary'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, ...rest }: { to: string; children: ReactNode; 'data-testid'?: string; 'data-item'?: string }) => (
    <a data-testid={rest['data-testid']} data-item={rest['data-item']}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
}))
let brand = 'tn'
let person = 'u1'
vi.mock('@/lib/auth', () => ({ useSession: () => ({ tenantId: brand, userId: person }) }))
vi.mock('@/lib/permissions', () => ({ useCan: () => () => true }))
// The right pane makes its own reads; this looks at the list's.
type Detail = {
  products: { map: ReadonlyMap<string, { sku: string }> }
  onOutcome: (o: { kind: 'answered'; task: unknown; body: object }) => void
  grouped?: { onDone: (group: unknown, line: string) => void }
}
let detail: Detail | null = null
vi.mock('@/features/home-inbox/inbox-detail', () => ({
  InboxDetail: (props: Detail) => {
    detail = props
    return null
  },
}))

const AT = '2026-12-28T09:00:00Z'
const ROWS = 20
const task = (i: number) => ({
  id: `t${i}`,
  kind: 'missing_fact',
  status: 'open',
  product_id: `pt${i}`,
  target_path: 'facts.gender',
  question: `Question ${i}`,
  expected_answer: { kind: 'text' },
  suggestions: [],
  blocking: true,
  created_at: AT,
  updated_at: AT,
})
const issue = (i: number) => ({
  id: `i${i}`,
  listing_id: `l${i}`,
  product_id: `pi${i}` as string | null,
  human_task_id: null,
  status: 'open',
  severity: 'error',
  source: 'schema',
  error_code: 'MISSING_REQUIRED_FIELD',
  message: 'A field is missing.',
  marketplace: 'amazon',
  created_at: AT,
  last_seen_at: AT,
})
const taskGroup = (i: number, sku: string | null) => ({
  key: `g-t${i}`,
  item_kind: 'task',
  scope: 'product_fact',
  count: 1,
  products: 1,
  listings: 1,
  blocking: true,
  at: AT,
  field: 'gender',
  task_kind: 'missing_fact',
  categories: [],
  sample_task: task(i),
  members: [{ task_id: `t${i}`, product_id: `pt${i}`, sku, title: `Kurta ${i}`, listing_ids: [`lt${i}`], has_value: false, at: AT }],
  members_more: false,
})
/** Every listed issue in one group: no row of its own while the groups show. */
const issueGroup = () => ({
  key: 'g-issues',
  item_kind: 'issue',
  scope: 'per_item',
  count: ROWS,
  products: ROWS,
  listings: ROWS,
  blocking: true,
  at: AT,
  error_code: 'MISSING_REQUIRED_FIELD',
  marketplace: 'amazon',
  severity: 'error',
  categories: [],
  sample_issue: issue(0),
  members: Array.from({ length: ROWS }, (_, i) => ({ issue_id: `i${i}`, product_id: `pi${i}`, sku: `SKU-I${i}`, title: `Shirt ${i}`, listing_ids: [`l${i}`], has_value: false, at: AT })),
  members_more: false,
})

const server = {
  calls: [] as string[],
  groups: null as null | (() => void),
  groupsOn: true,
  groupsFail: false,
  /** The lists say there is a next page; that page is refused. */
  more: false,
  /** The open lists: answered, refused, or not answered. */
  lists: 'ok' as 'ok' | 'wait' | 'refused',
  noSku: null as number | null,
  /** The groups hold every row of the lists, not only the first four questions. */
  groupsHoldAll: false,
  /** Product reads that do not answer, or are refused. */
  products: 'ok' as 'ok' | 'wait' | 'refused',
  /** Lets the product reads that wait answer. */
  release: [] as (() => void)[],
  /** An older backend: no product on the issue. */
  issueHasProduct: true,
}
const groups = () => {
  const questions = Array.from({ length: server.groupsHoldAll ? ROWS : 4 }, (_, i) => taskGroup(i, server.noSku === i ? null : `SKU-${i}`))
  return server.groupsHoldAll ? [...questions, issueGroup()] : questions
}
const pageOf = () => ({ next_cursor: server.more ? 'c2' : null, has_more: server.more, limit: 50 })
vi.mock('@/api/client', () => ({
  api: {
    GET: (path: string, init?: { params?: { path?: Record<string, string>; query?: { cursor?: string } } }) => {
      const id = Object.values(init?.params?.path ?? {})[0]
      server.calls.push(id ? `${path} ${id}` : path)
      const ok = (data: unknown) => Promise.resolve({ data, response: new Response() })
      if (init?.params?.query?.cursor) return Promise.reject(new Error('busy'))
      if ((path === '/tasks' || path === '/issues') && server.lists !== 'ok') return server.lists === 'wait' ? new Promise(() => {}) : Promise.reject(new Error('busy'))
      if (path === '/tasks') return ok({ data: Array.from({ length: ROWS }, (_, i) => task(i)), page: pageOf() })
      if (path === '/issues') return ok({ data: Array.from({ length: ROWS }, (_, i) => ({ ...issue(i), product_id: server.issueHasProduct ? `pi${i}` : null })), page: pageOf() })
      if (path === '/home/summary') return ok(summaryBody())
      if (path === '/inbox/groups')
        return new Promise((resolve, reject) => {
          server.groups = () =>
            server.groupsFail
              ? reject(new Error('no groups'))
              : resolve({
                  data: server.groupsOn
                    ? { enabled: true, as_of: AT, view: 'all', total_items: 4, groups: groups(), more: false }
                    : { enabled: false, as_of: AT, view: 'all', total_items: 0, groups: [], more: false },
                  response: new Response(),
                })
        })
      if (path === '/products/{product_id}' && server.products === 'refused') return Promise.reject(new Error('busy'))
      if (path === '/products/{product_id}') {
        const read = () => ok(JSON.stringify({ id, sku: `READ-${id}`, title: 'Kurta', image_details: [], images: [], attributes: {} }))
        return server.products === 'wait' ? new Promise((resolve) => server.release.push(() => resolve(read()))) : read()
      }
      if (path === '/listings/{listing_id}') return ok({ id, product_id: `p-of-${id}` })
      throw new Error(`unexpected GET ${path}`)
    },
  },
  unwrap: async (p: Promise<{ data: unknown }>) => (await p).data,
}))

const { createQueryClient } = await import('@/lib/query-client')
const { InboxPage } = await import('./inbox-page')

let qc: QueryClient
beforeEach(() => {
  brand = 'tn'
  person = 'u1'
  qc = createQueryClient()
  Object.assign(server, { calls: [], groups: null, groupsOn: true, groupsFail: false, more: false, lists: 'ok', noSku: null, groupsHoldAll: false, products: 'ok', release: [], issueHasProduct: true })
})
afterEach(() => {
  cleanup()
  qc.clear()
})

/** A group the way the groups read gives it to the page. */
const asRead = (group: object) => normalizeGroups({ enabled: true, as_of: AT, view: 'all', total_items: 1, groups: [group], more: false } as unknown as Parameters<typeof normalizeGroups>[0]).groups[0]

const products = () => server.calls.filter((c) => c.startsWith('/products/')).map((c) => c.split(' ')[1])
const listings = () => server.calls.filter((c) => c.startsWith('/listings/')).map((c) => c.split(' ')[1])
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)))
const inbox = (search = {}) => (
  <QueryClientProvider client={qc}>
    <InboxPage search={search} onSearch={() => {}} />
  </QueryClientProvider>
)
const open = (search = {}) => render(inbox(search))
/** The lists have answered; the groups have not. */
async function untilListsAnswered() {
  await waitFor(() => expect(server.calls.filter((c) => c === '/tasks' || c === '/issues')).toHaveLength(2))
  await settle()
}
async function groupsAnswer() {
  await act(async () => server.groups!())
  await settle()
}

describe('the Inbox reads per row', () => {
  it('reads no row while the groups load, then the open item and the next one only', async () => {
    open()
    await untilListsAnswered()
    expect(products()).toEqual([])
    expect(listings()).toEqual([])
    await groupsAnswer()
    await waitFor(() => expect(screen.getAllByTestId('inbox-item')).toHaveLength(4))
    expect(products()).toEqual(['pt0', 'pt1'])
    expect(listings()).toEqual([])
    expect(screen.getAllByTestId('inbox-item')[3]!.textContent).toContain('SKU-3')
    // A row the seller jumps to has its name at once, before its product is read.
    expect(detail!.products.map.get('pt3')).toMatchObject({ sku: 'SKU-3' })
    expect(detail!.products.map.get('pt0')).toMatchObject({ sku: 'READ-pt0' })
  })

  it('reads the product of a linked item while the groups load', async () => {
    open({ item: 'task:t2' })
    await untilListsAnswered()
    expect(products()).toEqual(['pt2'])
    await groupsAnswer()
    expect(products()).toEqual(['pt2', 'pt3'])
  })

  it('reads the product of a row whose group gave no SKU, and shows it', async () => {
    server.noSku = 3
    open()
    await untilListsAnswered()
    await groupsAnswer()
    expect(products()).toEqual(['pt0', 'pt1', 'pt3'])
    await waitFor(() => expect(screen.getAllByTestId('inbox-item')[3]!.textContent).toContain('READ-pt3'))
  })

  it.each([
    ['switched off', { groupsOn: false }],
    ['failed', { groupsFail: true }],
  ])('groups %s: the list reads its rows as before, and no listing for an issue that names its product', async (_, over) => {
    Object.assign(server, over)
    open()
    await untilListsAnswered()
    await groupsAnswer()
    await waitFor(() => expect(screen.getAllByTestId('inbox-item')).toHaveLength(ROWS * 2))
    expect(products()).toHaveLength(25)
    expect(listings()).toEqual([])
  })

  it.each([
    ['switched off', { groupsOn: false }],
    ['failed', { groupsFail: true }],
  ])('groups %s: the rows show with that answer, and each gets its SKU when its product is read', async (_, over) => {
    Object.assign(server, over, { products: 'wait' })
    open()
    await untilListsAnswered()
    expect(texts()).toEqual([])
    await groupsAnswer()
    expect(products()).toHaveLength(25)
    expect(texts()).toHaveLength(ROWS * 2)
    expect(texts().filter((t) => t!.includes('READ-'))).toEqual([])
    await act(async () => server.release.forEach((go) => go()))
    await settle()
    expect(texts().filter((t) => t!.includes('READ-'))).toHaveLength(25)
  })

  it('a closed list still shows its rows once, with their SKU', async () => {
    server.products = 'wait'
    open({ view: 'issues', status: 'resolved' })
    await waitFor(() => expect(products()).toHaveLength(ROWS))
    expect(texts()).toEqual([])
    await act(async () => server.release.forEach((go) => go()))
    await settle()
    expect(texts().filter((t) => t!.includes('READ-'))).toHaveLength(ROWS)
  })

  /** The groups have shown; then a re-read of them fails, while the product reads are `products`. */
  async function groupsFailLater(products: typeof server.products) {
    open()
    await untilListsAnswered()
    await groupsAnswer()
    Object.assign(server, { groupsFail: true, products, calls: [] })
    await act(async () => void qc.invalidateQueries({ queryKey: ['t', 'tn', 'tasks', 'inbox-groups'] }))
    await groupsAnswer()
  }
  const texts = () => screen.queryAllByTestId('inbox-item').map((el) => el.textContent)

  it.each(['wait', 'refused'] as const)('groups fail after a good read, product reads %s: every row stays with its SKU', async (how) => {
    server.groupsHoldAll = true
    await groupsFailLater(how)
    expect(texts()).toHaveLength(ROWS * 2)
    // The first two questions had their product read before: that name wins.
    const skus = texts().map((t) => /(?:SKU|READ)-\w+/.exec(t!)?.[0])
    const named = Array.from({ length: ROWS }, (_, i) => [i < 2 ? `READ-pt${i}` : `SKU-${i}`, `SKU-I${i}`]).flat()
    expect([...skus].sort()).toEqual([...named].sort())
    // The open item and the next one only.
    expect(products().length).toBeLessThanOrEqual(2)
    expect(listings()).toEqual([])
    // Their products are read for the detail; until then they have the name too.
    expect(detail!.products.map.get('pi0')).toMatchObject({ sku: 'SKU-I0' })
  })

  it('groups fail after a good read that named only some rows: the others are read, and no row waits for them', async () => {
    await groupsFailLater('wait')
    expect(texts()).toHaveLength(ROWS * 2)
    expect(texts().filter((t) => /(SKU|READ)-/.test(t!))).toHaveLength(4)
    // The rows without a name, up to the limit of 25 reads.
    expect(products()).toContain('pt7')
    expect(products()).not.toContain('pt3')
  })

  it('groups fail on another tab: the names of the last good read still serve', async () => {
    server.groupsHoldAll = true
    const { rerender } = open()
    await untilListsAnswered()
    await groupsAnswer()
    Object.assign(server, { groupsFail: true, products: 'refused', calls: [] })
    rerender(inbox({ view: 'issues' }))
    await settle()
    await groupsAnswer()
    expect(texts()).toHaveLength(ROWS)
    expect(texts().every((t) => t!.includes('SKU-I'))).toBe(true)
    expect(products().length).toBeLessThanOrEqual(2)
  })

  /** Every state the list goes through while `run` runs: how many rows, and how many of them have a SKU. */
  async function watched(run: () => Promise<void>, sku = /(SKU|READ)-/) {
    const seen = new Set<string>()
    const look = () => seen.add(`${texts().length} rows, ${texts().filter((t) => sku.test(t!)).length} named`)
    look()
    const watch = new MutationObserver(look)
    watch.observe(document.body, { subtree: true, childList: true, characterData: true })
    await run()
    watch.disconnect()
    look()
    return [...seen]
  }
  const reRead = (...area: string[]) => act(async () => void qc.invalidateQueries({ queryKey: ['t', 'tn', ...area] }))

  it('groups keep failing on another tab: the names stay after the first tab leaves the cache', async () => {
    // What nobody looks at leaves the cache after 40 ms here, not 5 minutes.
    qc.setQueryDefaults(['t', 'tn'], { gcTime: 40 })
    server.groupsHoldAll = true
    const { rerender } = open()
    await untilListsAnswered()
    await groupsAnswer()
    Object.assign(server, { groupsFail: true, products: 'wait' })
    rerender(inbox({ view: 'issues' }))
    await settle()
    await groupsAnswer()
    server.calls = []
    const seen = await watched(async () => {
      await act(() => new Promise((r) => setTimeout(r, 80)))
      await reRead('issues')
      await settle()
    })
    expect(qc.getQueryData(['t', 'tn', 'tasks', 'inbox-groups', 'all'])).toBeUndefined()
    expect(seen).toEqual([`${ROWS} rows, ${ROWS} named`])
    expect(products()).toEqual([])
  })

  it('groups that failed on a tab are tried again: the rows stay meanwhile', async () => {
    server.groupsHoldAll = true
    const { rerender } = open()
    await untilListsAnswered()
    await groupsAnswer()
    server.groupsFail = true
    rerender(inbox({ view: 'issues' }))
    await settle()
    await groupsAnswer()
    const seen = await watched(async () => {
      await reRead('tasks', 'inbox-groups')
      await settle()
      await groupsAnswer()
      // The issues of this tab, not the questions of the last one.
    }, /SKU-I|READ-pi/)
    expect(seen).toEqual([`${ROWS} rows, ${ROWS} named`])
  })

  it('the Inbox is opened again after its groups failed: it waits for them, and reads no row meanwhile', async () => {
    server.groupsFail = true
    const { unmount } = open()
    await untilListsAnswered()
    await groupsAnswer()
    unmount()
    qc.removeQueries({ queryKey: ['t', 'tn', 'products'] })
    Object.assign(server, { groupsFail: false, calls: [] })
    open()
    await settle()
    expect(products()).toEqual([])
    await groupsAnswer()
    expect(products()).toEqual(['pt0', 'pt1'])
  })

  it('every later read fails: the rows stay, and the page says the list may be old', async () => {
    server.groupsHoldAll = true
    open()
    await untilListsAnswered()
    await groupsAnswer()
    expect(screen.queryByTestId('inbox-not-refreshed')).toBeNull()
    Object.assign(server, { groupsFail: true, lists: 'refused', products: 'refused' })
    await reRead()
    await settle()
    await groupsAnswer()
    expect(texts()).toHaveLength(ROWS * 2)
    expect(screen.getByTestId('inbox-not-refreshed')).toBeTruthy()
    expect(screen.queryByText("Couldn't load your Inbox")).toBeNull()
    // Try again reads all of it, and the note goes when that works.
    Object.assign(server, { groupsFail: false, lists: 'ok', products: 'ok' })
    await act(async () => screen.getByRole('button', { name: 'Try again' }).click())
    await groupsAnswer()
    expect(screen.queryByTestId('inbox-not-refreshed')).toBeNull()
  })

  it.each(['wait', 'refused'] as const)('groups fail while the lists were never read (%s): the groups on screen stay', async (lists) => {
    server.lists = lists
    open()
    await untilListsAnswered()
    await groupsAnswer()
    server.groupsFail = true
    const seen = await watched(async () => {
      await reRead('tasks', 'inbox-groups')
      await settle()
      await groupsAnswer()
    })
    expect(seen).toEqual(['4 rows, 4 named'])
    // They are the last good read, so the page says they may be old.
    expect(screen.getByTestId('inbox-not-refreshed')).toBeTruthy()
  })

  it('"Load more" fails: the rows stay, and the page says so', async () => {
    Object.assign(server, { groupsOn: false, more: true })
    open()
    await untilListsAnswered()
    await groupsAnswer()
    expect(texts()).toHaveLength(ROWS * 2)
    await act(async () => screen.getByRole('button', { name: 'Load more' }).click())
    await settle()
    expect(texts()).toHaveLength(ROWS * 2)
    expect(screen.getByTestId('inbox-not-refreshed')).toBeTruthy()
  })

  it.each([
    ['groups', {}],
    ['a list', { view: 'issues', status: 'resolved' }],
  ])('another brand opens while %s of the first is on screen: no row of the first stays', async (_, search) => {
    const { rerender } = open(search)
    await settle()
    server.groups?.()
    await waitFor(() => expect(texts().length).toBeGreaterThan(0))
    await settle()
    // The new brand's reads have not answered.
    Object.assign(server, { lists: 'wait' })
    brand = 'tb'
    qc.clear()
    rerender(inbox(search))
    await settle()
    expect(texts()).toEqual([])
  })

  it.each([
    ['another brand opens', () => (brand = 'tb')],
    ['another person signs in', () => (person = 'u2')],
  ])('%s: what was answered here before does not show', async (_, change) => {
    const { rerender } = open()
    await untilListsAnswered()
    await groupsAnswer()
    act(() => {
      detail!.onOutcome({ kind: 'answered', task: { ...task(90), question: 'A question of the first' }, body: {} })
      detail!.grouped!.onDone(asRead({ ...issueGroup(), key: 'g-first' }), 'Saved for the first')
    })
    expect(document.body.textContent).toContain('A question of the first')
    expect(document.body.textContent).toContain('Saved for the first')
    const seen: string[] = []
    const look = () => seen.push(document.body.textContent ?? '')
    change()
    qc.clear()
    rerender(inbox())
    look()
    const watch = new MutationObserver(look)
    watch.observe(document.body, { subtree: true, childList: true, characterData: true })
    await settle()
    await groupsAnswer()
    watch.disconnect()
    look()
    // The rows of the new one are there, and at no moment beside those of the first.
    expect(texts()).toHaveLength(4)
    expect(seen.filter((t) => t.includes('of the first') || t.includes('for the first'))).toEqual([])
  })

  it('no groups: a product that could not be read is tried again without hiding the rows', async () => {
    Object.assign(server, { groupsOn: false, products: 'refused' })
    open()
    await untilListsAnswered()
    await groupsAnswer()
    expect(texts()).toHaveLength(ROWS * 2)
    server.products = 'wait'
    const seen = await watched(async () => {
      await reRead('products')
      await settle()
    })
    expect(seen).toEqual([`${ROWS * 2} rows, 0 named`])
  })

  it('a groups answer that lands after the brand or person changed leaves nothing behind', async () => {
    open()
    await untilListsAnswered()
    cleanup()
    // What a brand switch and a sign-out do.
    qc.clear()
    await groupsAnswer()
    expect(qc.getQueryCache().getAll()).toEqual([])
  })

  it('an issue without a product is still found through its listing', async () => {
    server.issueHasProduct = false
    open({ view: 'issues', status: 'resolved' })
    await waitFor(() => expect(screen.getAllByTestId('inbox-item')[0]!.textContent).toContain('READ-p-of-l0'))
    expect(listings()).toHaveLength(ROWS)
    expect(server.groups).toBeNull()
  })
})
