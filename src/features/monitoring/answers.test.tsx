/**
 * V2 Week 2, T46 and T49 on /monitoring, against the real client and a fake fetch: one plain line
 * per live listing, the kind of each alert and its filter, and a backend that has neither yet.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import type { Schema } from '@/api/types'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, search: _search, ...rest }: { children: ReactNode; to?: string; params?: { listingId?: string }; search?: unknown }) => (
    <a href={params?.listingId ? to?.replace('$listingId', params.listingId) : to} {...rest}>
      {children}
    </a>
  ),
}))
vi.mock('@/components/app/page-header', () => ({
  Page: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  PageHeader: ({ title }: { title: ReactNode }) => <h1>{title}</h1>,
}))

const { AlertsPage } = await import('./alerts-page')
type Search = Parameters<typeof AlertsPage>[0]['search']
type Answer = Schema<'ListingAnswerOut'>
type Line = Schema<'MonitoringListingOut'>

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const me = { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }
const tenant = { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { listing_health_enabled: true, monitoring_enabled: true } }
const READ = '2026-12-24T04:00:00Z' // 24 Dec, 09:30 in the pinned zone
const good: Answer = { answer: 'good', last_read_at: READ }
const needs: Answer = { answer: 'needs_you', kind: 'hidden', reason: 'Amazon is hiding this listing from search.', last_read_at: READ }
const unread: Answer = { answer: 'not_read_since', last_read_at: '2026-12-20T21:00:00Z' }
const line = (id: string, answer: Answer | null, over: Partial<Line> = {}): Line => ({ listing_id: id, product_id: `p-${id}`, product_title: `Kurta ${id}`, marketplace: 'amazon', answer, ...over })
const alert = (id: string, over: Partial<Schema<'MonitoringAlertOut'>> = {}): Schema<'MonitoringAlertOut'> => ({
  id,
  listing_id: 'l1',
  marketplace: 'amazon',
  source: 'monitor',
  error_code: 'LISTING_SUPPRESSED',
  severity: 'error',
  field_path: 'listing',
  message: `Alert ${id}`,
  kind: 'hidden',
  occurrences: 1,
  first_seen_at: READ,
  last_seen_at: READ,
  status: 'open',
  lifecycle: 'open',
  reraised: false,
  created_at: READ,
  seller_sku: 'KURTA-01',
  ...over,
})
const account = { id: 'acc1', marketplace: 'amazon', seller_id: 'S1', publishing_enabled: true, region: 'IN', status: 'active', needs_reconnect_since: null, expires_at: null, created_at: READ }
const page = (data: unknown[], next: string | null = null) => ({ data, page: { has_more: !!next, limit: 50, next_cursor: next } })

function Harness({ initial }: { initial: Search }) {
  const [search, setSearch] = useState<Search>(initial)
  return (
    <>
      <AlertsPage search={search} onSearch={(p) => setSearch((s) => ({ ...s, ...p }))} />
      <output data-testid="search">{JSON.stringify(search)}</output>
    </>
  )
}

/** The new backend with no alert; `lines` answers GET /monitoring/listings. */
function setup(lines: Line[] | Handler | Handler[], routes: Record<string, Handler | Handler[]> = {}, search: Search = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, me),
    'GET /marketplaces/accounts': () => json(200, page([account])),
    'GET /tenants/me': () => json(200, tenant, { ETag: 'W/"1"' }),
    'GET /monitoring/alerts': () => json(200, page([])),
    'GET /monitoring/listings': Array.isArray(lines) && typeof lines[0] !== 'function' ? () => json(200, page(lines)) : (lines as Handler | Handler[]),
    ...routes,
  })
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={queryClient}>
      <Harness initial={search} />
    </QueryClientProvider>,
  )
  return { ...api, user }
}
const shown = async () => (await screen.findAllByTestId('listing-line')).map((l) => l.textContent)
const empty = async () => (await screen.findByTestId('alerts-empty')).textContent
const text = () => document.body.textContent ?? ''
const asked = (calls: { path: string }[], path: string) => calls.filter((c) => c.path === path).length

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('one line per live listing', () => {
  it('says each answer in words, the ones that need the seller first', async () => {
    setup([line('a', good), line('b', unread), line('c', null), line('d', needs)])
    const rows = await shown()
    expect(rows[0]).toContain('Kurta d')
    expect(rows[0]).toContain('Needs you: Amazon is hiding this listing from search.')
    expect(rows[0]).toContain('Hidden from search')
    expect(rows[0]).toContain('last read 24 Dec, 09:30')
    expect(rows[1]).toContain('Kurta b')
    expect(rows[1]).toContain('Not read since 21 Dec, 02:30')
    expect(rows[2]).toContain('Waiting for Amazon')
    expect(rows[3]).toContain('Live, no problems, last read 24 Dec, 09:30')
    expect(screen.getByTestId('lines-summary').textContent).toBe('1 needs you · 1 not read lately · 1 waiting for a marketplace · 1 with no problems')
  })

  it('every line leads to its own listing, with a name of its own', async () => {
    setup([line('d', needs)])
    await shown()
    expect(screen.getByRole('link', { name: 'Open listing: Kurta d' }).getAttribute('href')).toBe('/listings/d/live')
  })

  it.each([
    ['an answer this build does not know', { answer: 'sleeping', last_read_at: READ }, 'Not read since 24 Dec, 09:30'],
    ['no time of a read', { answer: 'not_read_since', last_read_at: null }, 'Not read lately'],
    ['good with no time of a read', { answer: 'good' }, 'Not read lately'],
    ['a need with no reason', { answer: 'needs_you', kind: 'brand_new' }, 'Needs you: Kuinn found a problem with this listing.'],
  ] as const)('%s never reads as fine', async (_name, answer, words) => {
    setup([line('a', answer as Answer)])
    expect((await shown())[0]).toContain(words)
    expect(await empty()).toContain('No open alerts')
    expect(text()).not.toMatch(/Nothing needs a look|no problems|since \.|since $/)
  })

  it('a product with no title and an unknown kind still read well', async () => {
    setup([line('a', { ...needs, kind: 'brand_new' }, { product_title: null })])
    expect((await shown())[0]).toContain('General problem')
    expect(screen.getByRole('link', { name: 'Open listing: Product with no title' })).toBeTruthy()
  })

  it('pages, keeps the needy lines first, and says that the rest may need the seller too', async () => {
    const { user, calls } = setup((c) => json(200, c.query.includes('cursor=c2') ? page([line('z', needs)]) : page([line('a', good)], 'c2')))
    await shown()
    expect(screen.getByTestId('lines-summary').textContent).toContain('In the newest 1 loaded: ')
    expect(screen.getByTestId('lines-rest').textContent).toContain('may need you too')
    expect(await empty()).not.toContain('Nothing needs a look')
    await user.click(screen.getByRole('button', { name: 'Load more listings' }))
    await waitFor(async () => expect(await shown()).toHaveLength(2))
    expect((await shown())[0]).toContain('Kurta z')
    expect(screen.queryByTestId('lines-rest')).toBeNull()
    expect(calls.some((c) => c.path === '/monitoring/listings' && c.query.includes('cursor=c2'))).toBe(true)
  })

  it('a long list folds, with every need counted, and opens with the keyboard on the next line', async () => {
    const { user } = setup([...'abcdefghij'].map((id) => line(id, good)))
    expect(await shown()).toHaveLength(8)
    expect(screen.getByTestId('lines-summary').textContent).toBe('10 with no problems')
    screen.getByRole('button', { name: 'Show 2 more' }).focus()
    await user.keyboard('{Enter}')
    expect(await shown()).toHaveLength(10)
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Open listing: Kurta i' }))
  })

  it('says so when the next page fails, and keeps the lines', async () => {
    const { user } = setup((c) => (c.query.includes('cursor=c2') ? envelope(400, 'BAD_REQUEST') : json(200, page([line('a', good)], 'c2'))))
    await shown()
    await user.click(screen.getByRole('button', { name: 'Load more listings' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Couldn’t load more listings')
    expect(await shown()).toHaveLength(1)
  })

  it('with no live listing it says so, and claims nothing', async () => {
    setup([])
    expect((await screen.findByTestId('lines-empty')).textContent).toContain('No listing is live yet')
    expect(await empty()).toContain('No open alerts')
    expect(text()).not.toMatch(/Nothing needs a look|keeps reading/)
  })

  it('on one listing (from the Inbox) shows that line only', async () => {
    setup([line('a', good), line('b', needs)], {}, { listing: 'a' })
    expect(await shown()).toEqual([expect.stringContaining('Kurta a')])
    expect(await empty()).toContain('This listing has no open alert.')
    expect(text()).not.toContain('Nothing needs a look')
  })
})

describe('"Nothing needs a look" is said only when it is known', () => {
  it('every listing read and good, no open alert', async () => {
    setup([line('a', good), line('b', good)])
    expect(await empty()).toContain('Nothing needs a look')
  })

  it.each([
    ['needs the seller with no alert', needs, 'still needs you'],
    ['was not read', unread, 'has not read'],
    ['is with the marketplace', null, 'still working'],
  ] as const)('not while a listing %s', async (_name, answer, why) => {
    setup([line('a', good), line('b', answer)])
    const said = await empty()
    expect(said).toContain('No open alerts')
    expect(said).toContain(why)
    expect(text()).not.toMatch(/Nothing needs a look|keeps reading/)
  })

  it('not when the listings could not be read; trying again brings them back', async () => {
    const { user } = setup([() => envelope(400, 'BAD_REQUEST'), () => json(200, page([line('a', good)]))])
    expect(await screen.findByText('Couldn’t load your listings')).toBeTruthy()
    expect(await empty()).toContain('can’t say that all is well')
    expect(text()).not.toContain('Nothing needs a look')
    await user.click(screen.getByRole('button', { name: /try again|retry/i }))
    expect(await empty()).toContain('Nothing needs a look')
  })

  it('not when a later read of the listings fails: the old lines stay, marked as old', async () => {
    setup([() => json(200, page([line('a', good)])), () => envelope(400, 'BAD_REQUEST')])
    await waitFor(() => expect(text()).toContain('Nothing needs a look'))
    await queryClient.refetchQueries({ predicate: (q) => q.queryKey.includes('listings') })
    await waitFor(() => expect(text()).not.toContain('Nothing needs a look'))
    expect(text()).toContain('Couldn’t refresh your listings')
    expect(await shown()).toHaveLength(1)
  })

  it('not before the listings are read', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const { calls } = setup([
      async () => {
        await gate
        return json(200, page([line('a', unread)]))
      },
    ])
    await waitFor(() => expect(asked(calls, '/monitoring/alerts')).toBe(1))
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByTestId('alerts-empty')).toBeNull()
    release()
    expect(await empty()).toContain('No open alerts')
  })

  it.each([
    ['no account', [], 'No Amazon account is connected'],
    ['one to connect again', [{ ...account, status: 'needs_reconnect' }], 'Connect Amazon again'],
  ] as const)('not with %s: one notice on top, the lines under it', async (_name, accounts, title) => {
    setup([line('a', unread)], { 'GET /marketplaces/accounts': () => json(200, page([...accounts])) })
    await shown()
    const banner = await screen.findByTestId('amazon-connection')
    expect(banner.textContent).toContain(title)
    expect(banner.compareDocumentPosition(screen.getByTestId('listing-line')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(await empty()).toContain('No open alerts')
    expect(screen.getAllByRole('link', { name: /onnect Amazon/ })).toHaveLength(1)
    expect(text()).not.toMatch(/Nothing needs a look|keeps reading/)
  })
})

describe('the kind of an alert', () => {
  const pick = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(await screen.findByRole('combobox', { name: 'Kind of problem' }))
    await user.click(await screen.findByRole('option', { name }))
  }

  it.each([
    ['image', 'Photo problem'],
    ['price', 'Price problem'],
    ['barcode', 'Barcode problem'],
    ['category', 'Category problem'],
    ['approval', 'Approval or rules'],
    ['missing', 'Missing fact'],
    ['wrong_value', 'Value not accepted'],
    ['hidden', 'Hidden from search'],
    ['not_for_sale', 'Cannot be bought'],
    ['gone', 'Not found'],
    ['changed', 'Changed on the marketplace'],
    ['score', 'Health score fell'],
    ['other', 'General problem'],
    ['a_later_kind', 'General problem'],
  ])('%s reads "%s" on the row', async (kind, words) => {
    setup([line('l1', needs)], { 'GET /monitoring/alerts': () => json(200, page([alert('a1', { kind })])) })
    expect((await screen.findByTestId('alert-row')).textContent).toContain(` · ${words} · Amazon`)
  })

  it('shows on the open alert too', async () => {
    setup([], { 'GET /monitoring/alerts': () => json(200, page([alert('a1')])), 'GET /monitoring/alerts/a1': () => json(200, alert('a1')) }, { alert: 'a1' })
    expect((await screen.findByTestId('alert-detail')).textContent).toContain('Needs fixing · Hidden from search · Amazon')
  })

  it('filters by kind on the server, and closes the open alert', async () => {
    const { user, calls } = setup([line('l1', needs)], {
      'GET /monitoring/alerts': (c) => json(200, page(c.query.includes('kind=price') ? [alert('a2', { kind: 'price' })] : [alert('a1'), alert('a2', { kind: 'price' })])),
    })
    await waitFor(() => expect(screen.getAllByTestId('alert-row')).toHaveLength(2))
    await pick(user, 'Price problem')
    await waitFor(() => expect(screen.getAllByTestId('alert-row')).toHaveLength(1))
    expect(screen.getByTestId('search').textContent).toBe('{"kind":"price"}')
    expect(calls.some((c) => c.path === '/monitoring/alerts' && c.query.includes('kind=price') && c.query.includes('state=open'))).toBe(true)
    await pick(user, 'Every kind')
    await waitFor(() => expect(screen.getAllByTestId('alert-row')).toHaveLength(2))
  })

  it('an empty page with more behind it says only that, and goes on when asked', async () => {
    const { user, calls } = setup(
      [line('l1', good)],
      { 'GET /monitoring/alerts': (c) => json(200, c.query.includes('cursor=c2') ? page([alert('a9', { kind: 'price' })]) : page([], 'c2')) },
      { kind: 'price' },
    )
    expect((await screen.findByTestId('alerts-so-far')).textContent).toContain('None of this kind so far')
    expect(screen.queryByTestId('alerts-empty')).toBeNull()
    expect(text()).not.toMatch(/Nothing needs a look|No open alerts/)
    expect(asked(calls, '/monitoring/alerts')).toBe(1)
    await user.click(screen.getByRole('button', { name: 'Show more' }))
    expect((await screen.findByTestId('alert-row')).textContent).toContain('Alert a9')
    expect(screen.queryByTestId('alerts-so-far')).toBeNull()
  })

  it('no alert of a kind is said of that kind only, with a way back to every kind', async () => {
    const { user } = setup([line('l1', good)], {}, { kind: 'price' })
    expect(await empty()).toContain('No open alerts of this kind')
    expect(text()).not.toContain('Nothing needs a look')
    await user.click(screen.getByRole('button', { name: 'Show every kind' }))
    expect(await screen.findByText('Nothing needs a look')).toBeTruthy()
  })

  it('a new kind says nothing until its own answer is there', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const { user } = setup([line('l1', good)], {
      'GET /monitoring/alerts': async (c) => {
        if (!c.query.includes('kind=price')) return json(200, page([]))
        await gate
        return json(200, page([alert('a2', { kind: 'price' })]))
      },
    })
    await screen.findByText('Nothing needs a look')
    await pick(user, 'Price problem')
    expect(screen.queryByTestId('alerts-empty')).toBeNull()
    release()
    expect(await screen.findByTestId('alert-row')).toBeTruthy()
  })
})

describe('a backend that has neither yet', () => {
  const old = { 'GET /monitoring/alerts': () => json(200, page([alert('a1', { kind: undefined })])) }

  it.each([404, 501])('%s on the listings: the page as before, no message, asked once', async (status) => {
    const { calls } = setup([() => envelope(status, status === 404 ? 'NOT_FOUND' : 'NOT_IMPLEMENTED')], old)
    const row = await screen.findByTestId('alert-row')
    await waitFor(() => expect(asked(calls, '/monitoring/listings')).toBe(1))
    await waitFor(() => expect(screen.queryByTestId('lines-loading')).toBeNull())
    expect(row.textContent).toContain('Needs fixing · Amazon · SKU')
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText('Your listings')).toBeNull()
    // Back on the tab: the answer "not there" is kept like any other, not asked for again at once.
    window.dispatchEvent(new Event('visibilitychange'))
    await new Promise((r) => setTimeout(r, 50))
    expect(asked(calls, '/monitoring/listings')).toBe(1)
  })

  it('no alert reads as today', async () => {
    setup([() => envelope(404, 'NOT_FOUND')])
    expect(await empty()).toContain('Nothing needs a look')
  })

  it('a link with a kind shows the alerts as they are, with no filter to be wrong about', async () => {
    setup([() => envelope(404, 'NOT_FOUND')], old, { kind: 'price' })
    expect(await screen.findByTestId('alert-row')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
    expect(within(screen.getByRole('main')).queryByText(/of this kind/)).toBeNull()
  })
})
