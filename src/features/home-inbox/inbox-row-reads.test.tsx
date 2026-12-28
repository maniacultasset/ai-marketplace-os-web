/**
 * What the Inbox reads per row. The groups bring each row's SKU and title, so while they load, and
 * once they show, the list reads no listing and only the products the screen needs: the open item, the next
 * one, and a row the groups gave no SKU for. The ungrouped list keeps its row reads.
 */
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { summary as summaryBody } from '@/test/home-summary'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, ...rest }: { to: string; children: ReactNode; 'data-testid'?: string; 'data-item'?: string }) => (
    <a data-testid={rest['data-testid']} data-item={rest['data-item']}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
}))
vi.mock('@/lib/auth', () => ({ useSession: () => ({ tenantId: 'tn' }) }))
vi.mock('@/lib/permissions', () => ({ useCan: () => () => true }))
// The right pane makes its own reads; this looks at the list's.
let detail: { products: { map: ReadonlyMap<string, { sku: string }> } } | null = null
vi.mock('@/features/home-inbox/inbox-detail', () => ({
  InboxDetail: (props: NonNullable<typeof detail>) => {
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

const server = {
  calls: [] as string[],
  groups: null as null | (() => void),
  groupsOn: true,
  groupsFail: false,
  noSku: null as number | null,
  /** An older backend: no product on the issue. */
  issueHasProduct: true,
}
const page = { next_cursor: null, has_more: false, limit: 50 }
vi.mock('@/api/client', () => ({
  api: {
    GET: (path: string, init?: { params?: { path?: Record<string, string> } }) => {
      const id = Object.values(init?.params?.path ?? {})[0]
      server.calls.push(id ? `${path} ${id}` : path)
      const ok = (data: unknown) => Promise.resolve({ data, response: new Response() })
      if (path === '/tasks') return ok({ data: Array.from({ length: ROWS }, (_, i) => task(i)), page })
      if (path === '/issues') return ok({ data: Array.from({ length: ROWS }, (_, i) => ({ ...issue(i), product_id: server.issueHasProduct ? `pi${i}` : null })), page })
      if (path === '/home/summary') return ok(summaryBody())
      if (path === '/inbox/groups')
        return new Promise((resolve, reject) => {
          server.groups = () =>
            server.groupsFail
              ? reject(new Error('no groups'))
              : resolve({
                  data: server.groupsOn
                    ? { enabled: true, as_of: AT, view: 'all', total_items: 4, groups: [0, 1, 2, 3].map((i) => taskGroup(i, server.noSku === i ? null : `SKU-${i}`)), more: false }
                    : { enabled: false, as_of: AT, view: 'all', total_items: 0, groups: [], more: false },
                  response: new Response(),
                })
        })
      if (path === '/products/{product_id}') return ok(JSON.stringify({ id, sku: `READ-${id}`, title: 'Kurta', image_details: [], images: [], attributes: {} }))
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
  qc = createQueryClient()
  Object.assign(server, { calls: [], groups: null, groupsOn: true, groupsFail: false, noSku: null, issueHasProduct: true })
})
afterEach(() => {
  cleanup()
  qc.clear()
})

const products = () => server.calls.filter((c) => c.startsWith('/products/')).map((c) => c.split(' ')[1])
const listings = () => server.calls.filter((c) => c.startsWith('/listings/')).map((c) => c.split(' ')[1])
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)))
const open = (search = {}) =>
  render(
    <QueryClientProvider client={qc}>
      <InboxPage search={search} onSearch={() => {}} />
    </QueryClientProvider>,
  )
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

  it('an issue without a product is still found through its listing', async () => {
    server.issueHasProduct = false
    open({ view: 'issues', status: 'resolved' })
    await waitFor(() => expect(screen.getAllByTestId('inbox-item')[0]!.textContent).toContain('READ-p-of-l0'))
    expect(listings()).toHaveLength(ROWS)
    expect(server.groups).toBeNull()
  })
})
