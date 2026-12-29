/**
 * What the seller sent beside what the marketplace has, on the page of one live listing (V2 Week 2,
 * T62), against the real client and a fake fetch: every state of the answer, the differences first, one
 * row for what several sizes share, and nothing at all on a backend without the route.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'
import type { SentAnswer, SentField } from './sent'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})

const { SentCard } = await import('./sent-card')

const SENT = '2026-12-20T18:40:00Z' // 21 Dec, 00:10 in the pinned zone
const READ = '2026-12-24T04:00:00Z' // 24 Dec, 09:30
const ROUTE = 'GET /monitoring/listings/l1/sent'
const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]

type Side = SentField['sent']
const side = (texts: string[] | null, at: string): Side => ({ state: texts === null ? 'not_known' : texts.length ? 'known' : 'none', texts: texts ?? [], cut: false, read_at: at })
const field = (label: string, result: string, sent: string[] | null, amazon: string[] | null, over: Partial<SentField> = {}): SentField => ({ field: label, label, kind: 'text', result, sent: side(sent, SENT), amazon: side(amazon, READ), can_resend: false, can_keep: false, ...over })
const title = field('Title', 'same', ['Cotton kurta'], ['Cotton kurta'])
const fabric = field('Fabric', 'different', ['Cotton'], ['Polyester'])
const photo = field('Main image', 'not_known', null, ['https://img.test/a.jpg'], { kind: 'image' })
const item = (seller_sku: string, fields: SentField[], read_at: string | null = READ, cut = false) => ({ seller_sku, read_at, cut, fields })
const answer = (items: ReturnType<typeof item>[], over: Partial<SentAnswer> = {}): SentAnswer => ({ state: 'compared', sent_at: SENT, read_at: READ, alert_after: '2026-12-23T18:40:00Z', unsent_edits: false, items, ...over })

function setup(route: SentAnswer | Handler | Handler[], { on = true, marketplace = 'amazon' }: { on?: boolean; marketplace?: string } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { listing_health_enabled: true, monitoring_enabled: on } }, { ETag: 'W/"1"' }),
    [ROUTE]: typeof route === 'object' && !Array.isArray(route) ? () => json(200, route) : route,
  })
  render(
    <QueryClientProvider client={queryClient}>
      <SentCard listingId="l1" marketplace={marketplace} />
    </QueryClientProvider>,
  )
  return { ...api, user: userEvent.setup() }
}
const asked = (calls: { path: string }[]) => calls.filter((c) => c.path === '/monitoring/listings/l1/sent').length
const line = async () => (await screen.findByTestId('sent-line')).textContent
const card = () => screen.getByTestId('sent-card')
/** Label, what was sent, what is there, of the rows in view. */
const rows = (within_: HTMLElement = card()) =>
  within(within_).queryAllByTestId('sent-row').map((r) => [within(r).getByRole('heading').textContent, ...within(r).getAllByRole('definition').map((d) => d.querySelector('img')?.getAttribute('src') ?? d.textContent)])

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  window.location.hash = ''
  vi.unstubAllGlobals()
})

describe('the comparison', () => {
  it('everything the same is one short line, with the fields behind a button', async () => {
    const { user } = setup(answer([item('A', [title, photo])]))
    expect(await line()).toBe('Everything Kuinn can compare is the same on Amazon.')
    expect(rows()).toEqual([])
    expect(screen.getByTestId('sent-times').textContent).toMatch(/^Last sent: 21 Dec( 2026)?, 00:10Last read on Amazon: 24 Dec( 2026)?, 09:30$/)
    await user.click(screen.getByRole('button', { name: '1 field is the same' }))
    expect(rows()).toEqual([['Title', 'Cotton kurta', 'Cotton kurta']])
  })

  it('puts the difference first and in view, and keeps the rest folded', async () => {
    setup(answer([item('A', [title, field('Fit', 'missing_on_amazon', ['Slim'], []), fabric, photo, field('Pattern', 'only_on_amazon', [], ['Solid'])])]))
    expect(await line()).toBe('1 field is different on Amazon and 1 is missing.')
    expect(rows()).toEqual([
      ['Fit', 'Slim', 'Not there'],
      ['Fabric', 'Cotton', 'Polyester'],
    ])
    const fit = screen.getAllByTestId('sent-row')[0]!
    expect(within(fit).getByText('Missing')).toBeTruthy()
    expect(within(fit).getAllByRole('term').map((t) => t.textContent)).toEqual(['You sent', 'On Amazon'])
    // One item: no SKU heading over its rows.
    expect(screen.queryByTestId('sent-group')).toBeNull()
  })

  it('what only the marketplace has, and what cannot be compared, is told as no fault', async () => {
    const { user } = setup(answer([item('A', [title, photo, field('Pattern', 'only_on_amazon', [], ['Solid'])])]))
    await user.click(await screen.findByRole('button', { name: '1 field only on Amazon' }))
    expect(card().textContent).toContain('You did not send these. That is no fault.')
    expect(rows()).toEqual([['Pattern', 'Not sent', 'Solid']])
    await user.click(screen.getByRole('button', { name: '1 field not compared' }))
    expect(card().textContent).toContain('Amazon gives each photo an address of its own')
    expect(rows()[1]).toEqual(['Main image', 'A photo', 'https://img.test/a.jpg'])
    expect(within(card()).queryByText(/^(Different|Missing)$/)).toBeNull()
  })

  it('with sizes: a shared difference once, then each size, and the sizes that are the same or not read by name', async () => {
    const long = (s: string) => field('Title', 'different', [`Kurta ${s}`], [s])
    setup(answer([item('K-L', [long('L'), fabric]), item('K-M', [long('M'), fabric]), item('K-S', [title]), item('K-XL', [], null)]))
    expect(await line()).toBe('2 fields are different on Amazon.')
    const groups = screen.getAllByTestId('sent-group')
    expect(groups.map((g) => within(g).getAllByRole('heading')[0]!.textContent)).toEqual(['2 items: K-L, K-M', 'SKU K-L', 'SKU K-M'])
    expect(groups.map((g) => rows(g))).toEqual([[['Fabric', 'Cotton', 'Polyester']], [['Title', 'Kurta L', 'L']], [['Title', 'Kurta M', 'M']]])
    expect(card().textContent).toContain('No difference found on K-S.')
    expect(card().textContent).toContain('Not read since the send: K-XL.')
  })

  it('says so when every size has the same difference', async () => {
    setup(answer([item('K-L', [fabric]), item('K-M', [fabric])]))
    await line()
    expect(screen.getAllByTestId('sent-row')).toHaveLength(1)
    expect(within(screen.getByTestId('sent-group')).getAllByRole('heading')[0]!.textContent).toBe('All 2 items')
  })

  it('shows eight differences, then the rest on request', async () => {
    const { user } = setup(answer([item('A', Array.from({ length: 11 }, (_, i) => field(`Detail ${i + 1}`, 'different', ['a'], ['b'])), READ, true)]))
    expect(await line()).toBe('11 fields are different on Amazon.')
    expect(rows()).toHaveLength(8)
    expect(card().textContent).toContain('Not every field is here. The ones with a difference come first.')
    await user.click(screen.getByRole('button', { name: 'Show 3 more fields' }))
    expect(rows()).toHaveLength(11)
    expect(document.activeElement?.textContent).toBe('Detail 9')
  })

  it('soon after the send it says that a difference can still go away, and later it does not', async () => {
    setup(answer([item('A', [fabric])], { alert_after: new Date(Date.now() + 3_600_000).toISOString() }))
    await line()
    expect(card().textContent).toContain('Amazon can take a few days to show what you sent, so this can still change.')
    cleanup()
    queryClient.clear()
    setup(answer([item('A', [fabric])], { alert_after: new Date(Date.now() - 1000).toISOString() }))
    await line()
    expect(card().textContent).not.toContain('can still change')
  })

  it('says that there are changes that were not sent', async () => {
    setup(answer([item('A', [title])], { unsent_edits: true }))
    await line()
    expect(card().textContent).toContain('This listing has changes in Kuinn that are not sent yet. They are not compared here.')
  })

  it('offers no action on a difference', async () => {
    setup(answer([item('A', [fabric, title])], { unsent_edits: true }))
    await line()
    expect(within(card()).getAllByRole('button').map((b) => b.textContent)).toEqual(['1 field is the same'])
    expect(within(card()).queryByRole('link')).toBeNull()
  })
})

describe('no comparison', () => {
  it.each([
    ['not_sent', 'Kuinn has not sent this listing, so there is nothing to compare.'],
    ['not_recorded', 'Kuinn has no copy of what it sent for this listing. It keeps one from the next send on.'],
    ['waiting', 'Waiting for Amazon. Both sides show here once Amazon is done with what was sent and Kuinn has read the listing again.'],
    ['last_send_unfinished', 'The last send is not finished, or Amazon did not take all of it. Kuinn compares after a send that Amazon took in full.'],
  ])('%s says why', async (state, words) => {
    setup(answer([], { state, read_at: null, sent_at: state === 'not_sent' ? null : SENT, unsent_edits: state === 'waiting' }))
    expect(await line()).toBe(words)
    expect(rows()).toEqual([])
    expect(within(card()).queryByRole('button')).toBeNull()
    expect(card().textContent).not.toContain('Last read')
    // The time of an unfinished send is the time of its answer, so it is not told as sent.
    expect(card().textContent!.includes('Last sent: 21 Dec')).toBe(state === 'waiting' || state === 'not_recorded')
    expect(card().textContent!.includes('not sent yet')).toBe(state === 'waiting')
  })

  it('not_available can be tried again', async () => {
    const { user } = setup([() => json(200, answer([], { state: 'not_available', read_at: null })), () => json(200, answer([item('A', [title])]))])
    expect(await line()).toBe('Kuinn could not open its copy of what was sent just now.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(async () => expect(await line()).toBe('Everything Kuinn can compare is the same on Amazon.'))
  })
})

describe('the read', () => {
  it('asks nothing and shows nothing while monitoring is off', async () => {
    const { calls } = setup(answer([item('A', [title])]), { on: false })
    await waitFor(() => expect(calls.some((c) => c.path === '/tenants/me')).toBe(true))
    await act(async () => {})
    expect(screen.queryByTestId('sent-card')).toBeNull()
    expect(asked(calls)).toBe(0)
  })

  it.each([
    [404, 'NOT_FOUND'],
    [501, 'NOT_IMPLEMENTED'],
  ])('a backend that answers %s shows nothing at all', async (status, type) => {
    const { calls } = setup(() => envelope(status, type))
    await waitFor(() => expect(asked(calls)).toBe(1))
    await waitFor(() => expect(screen.queryByTestId('sent-card')).toBeNull())
    expect(document.body.textContent).toBe('')
    // It is an answer: the page can come and go without asking again at once.
    cleanup()
    render(
      <QueryClientProvider client={queryClient}>
        <SentCard listingId="l1" marketplace="amazon" />
      </QueryClientProvider>,
    )
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(asked(calls)).toBe(1)
    expect(screen.queryByTestId('sent-card')).toBeNull()
  })

  it('a marketplace Kuinn does not compare has no card, and is not asked for', async () => {
    const { calls } = setup(answer([], { state: 'not_recorded' }), { marketplace: 'flipkart' })
    await waitFor(() => expect(calls.some((c) => c.path === '/tenants/me')).toBe(true))
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(screen.queryByTestId('sent-card')).toBeNull()
    expect(asked(calls)).toBe(0)
  })

  it('holds its place while it loads', async () => {
    let send!: (r: Response) => void
    setup(() => new Promise<Response>((r) => (send = r)))
    expect((await screen.findByTestId('sent-card')).getAttribute('aria-busy')).toBe('true')
    await waitFor(() => expect(send).toBeTruthy())
    send(json(200, answer([item('A', [title])])))
    await line()
    expect(card().getAttribute('aria-busy')).toBeNull()
  })

  it('a failed read is an error with a way to try again', async () => {
    const { user } = setup([() => envelope(400, 'BAD_REQUEST'), () => json(200, answer([item('A', [title])]))])
    const error = await screen.findByRole('alert')
    expect(error.textContent).toContain('Couldn’t load the comparison')
    expect(screen.queryByTestId('sent-line')).toBeNull()
    await user.click(within(error).getByRole('button', { name: 'Try again' }))
    expect(await line()).toBe('Everything Kuinn can compare is the same on Amazon.')
  })

  it('a later read that fails keeps the last answer and says so', async () => {
    setup([() => json(200, answer([item('A', [fabric])])), () => envelope(400, 'BAD_REQUEST')])
    await line()
    await act(() => queryClient.refetchQueries())
    expect((await screen.findByRole('alert')).textContent).toContain('Couldn’t refresh this. It is from the last time it worked.')
    expect(rows()).toHaveLength(1)
  })
})

describe('the way here from the alert', () => {
  it('moves to the comparison once it is on the page', async () => {
    window.location.hash = '#sent'
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    setup(answer([item('A', [fabric])]))
    await line()
    await waitFor(() => expect(document.activeElement).toBe(card()))
    expect(scrolled).toHaveBeenCalledTimes(1)
    expect(card().id).toBe('sent')
  })

  it('leaves the focus alone without it', async () => {
    setup(answer([item('A', [fabric])]))
    await line()
    expect(document.activeElement).toBe(document.body)
  })
})
