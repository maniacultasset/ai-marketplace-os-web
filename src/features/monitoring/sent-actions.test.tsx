/**
 * The seller's answers on the comparison (V2 Week 2, T67), against the real client and a fake fetch:
 * who may ask, what goes out, one request for a double press, a lost answer, each refusal, another
 * brand in between, and the way from "waiting for approval" to "fixed".
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import type { Role } from '@/api/types'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'
import { signInTo } from '@/test/two-brands'
import type { SentAnswer, SentField } from './sent'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, children, ...rest }: { to: string; params?: Record<string, string>; children: ReactNode }) => (
    <a {...rest} href={Object.entries(params ?? {}).reduce((h, [k, v]) => h.replace(`$${k}`, v), to)}>
      {children}
    </a>
  ),
}))

const { SentCard } = await import('./sent-card')

const SENT = '2026-12-20T18:40:00Z'
const READ = '2026-12-24T04:00:00Z' // 24 Dec, 09:30 in the pinned zone
const ASKED = '2026-12-20T18:00:00Z'
const V1 = '0b1c2d3e-0000-4000-8000-000000000001'
const V2 = '0b1c2d3e-0000-4000-8000-000000000002'
const SEND = 'POST /monitoring/listings/l1/sent/resend'
const KEEP = 'POST /monitoring/listings/l1/sent/keep'

const id = (n: number) => String(n).padStart(32, '0')
const side = (text: string) => ({ state: 'known', texts: [text], cut: false, read_at: READ })
const row = (label: string, n: number, over: Partial<SentField> = {}): SentField => ({ field: `content.${label.toLowerCase()}`, label, kind: 'text', result: 'different', sent: side('Soft'), amazon: side('Hard'), can_resend: true, can_keep: true, difference_id: id(n), ...over })
const same = (label: string): SentField => row(label, 0, { result: 'same', amazon: side('Soft'), difference_id: null, can_resend: false, can_keep: false })
const price = row('Price', 9, { field: 'facts.selling_price', can_resend: false, can_keep: false })
const type = row('Product type', 8, { field: 'product_type', can_resend: false, can_keep: false })
type Item = NonNullable<SentAnswer['items']>[number]
const item = (seller_sku: string, ...fields: SentField[]): Item => ({ seller_sku, read_at: READ, cut: false, fields })
const answer = (items: Item[], over: Partial<SentAnswer> = {}): SentAnswer => ({ state: 'compared', sent_at: SENT, read_at: READ, alert_after: SENT, unsent_edits: false, listing_version_id: V1, resend: { state: 'none', listing_version_id: null }, items, ...over })
const one = answer([item('A', row('Description', 1), same('Title'))])
const waits = (state: string) => answer([item('A', row('Description', 1), same('Title'))], { resend: { state, listing_version_id: V2 } })
const resent = { listing_id: 'l1', listing_version_id: V2, status: 'validated', fields: [{ seller_sku: 'A', field: 'content.description', label: 'Description', difference_id: id(1) }], price_sent: false, note: 'Nothing is sent yet. A person approves it first.' }
const keptOut = { listing_id: 'l1', difference_ids: [id(1)], alerts_closed: 1, note: 'Your own text in Kuinn is not changed. When you publish the whole listing again, your text goes out and replaces what the marketplace shows.' }

interface Setup {
  sent?: SentAnswer | (() => SentAnswer)
  role?: Role
  routes?: Record<string, Handler | Handler[]>
  /** The fields a request to send again named; it made version V2. */
  asked?: string
  /** The marketplace did not show the listing at the last look. */
  gone?: boolean
}
function setup({ sent = one, role = 'owner', routes = {}, asked, gone }: Setup = {}) {
  const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role }]
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const page = (data: unknown[]) => json(200, { data, page: { has_more: false, limit: 50, next_cursor: null } })
  const api = installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Me', tenant_id: 't1', role, memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { monitoring_enabled: true } }, { ETag: 'W/"1"' }),
    'GET /monitoring/listings/l1/sent': () => json(200, typeof sent === 'function' ? sent() : sent),
    'GET /listings/l1/history': () => page(asked ? [{ id: 'e1', action: 'listing.resend_requested', actor_type: 'user', entity_type: 'listing', entity_id: 'l1', occurred_at: ASKED, reason: asked }] : []),
    'GET /listings/l1/versions': () => page([...(asked ? [{ id: V2, version: 2, created_at: ASKED, origin: 'edit', written_by: 'person' }] : []), { id: V1, version: 1, created_at: '2026-12-01T00:00:00Z', origin: 'generation', written_by: 'kuinn' }]),
    ...routes,
  })
  render(
    <QueryClientProvider client={queryClient}>
      <SentCard listingId="l1" marketplace="amazon" gone={gone} />
    </QueryClientProvider>,
  )
  const posts = () => api.fetchMock.mock.calls.map(([r]) => r as Request).filter((r) => r.method === 'POST')
  return { ...api, posts, keys: () => posts().map((r) => r.headers.get('Idempotency-Key')), user: userEvent.setup() }
}
const ready = () => screen.findByTestId('sent-line')
const settled = async () => {
  await ready()
  await act(() => new Promise((r) => setTimeout(r, 20)))
}
const card = () => screen.getByTestId('sent-card')
const button = (name: string | RegExp) => screen.queryByRole('button', { name })
const SEND_IT = 'Send my version again'
const KEEP_IT = 'Keep Amazon’s version'
const dialog = () => screen.findByRole('dialog')
const status = () => screen.queryByTestId('sent-resend')?.textContent ?? null

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('who may answer', () => {
  it.each<[Role, string[], string | null]>([
    ['owner', [SEND_IT, KEEP_IT, 'Edit the listing'], null],
    ['operator', [SEND_IT, 'Edit the listing'], 'An owner or reviewer can keep Amazon’s version.'],
    ['reviewer', [KEEP_IT], 'An owner or operator can send your version again.'],
    ['admin', [], 'An owner or operator can send your version again. An owner or reviewer can keep Amazon’s version.'],
  ])('%s', async (role, may, line) => {
    setup({ role })
    await ready()
    await waitFor(() => expect(within(screen.getByTestId('sent-answers')).queryAllByRole('button').concat(within(screen.getByTestId('sent-answers')).queryAllByRole('link')).map((b) => b.textContent)).toEqual(may))
    expect(screen.queryByTestId('sent-who')?.textContent ?? null).toBe(line)
    if (may.includes('Edit the listing')) expect(screen.getByRole('link', { name: 'Edit the listing' }).getAttribute('href')).toBe('/listings/l1/review')
  })

  it('there is nothing to answer when all is the same, not compared, or the server names no difference', async () => {
    for (const sent of [answer([item('A', same('Title'))]), answer([], { state: 'waiting' }), answer([item('A', row('Description', 1, { difference_id: null }))])]) {
      setup({ sent })
      await settled()
      expect(screen.queryByTestId('sent-answers')).toBeNull()
      cleanup()
      queryClient.clear()
    }
  })

  it('a change that is not sent comes first: no send again, and why', async () => {
    setup({ sent: { ...one, unsent_edits: true } })
    await settled()
    expect(button(SEND_IT)).toBeNull()
    expect(button(KEEP_IT)).toBeTruthy()
    expect(card().textContent).toContain('Your earlier version cannot go out again while a change waits. Send or edit the change first.')
  })
})

describe('a difference nobody can answer here', () => {
  it('only the price is different: its own row says where it is changed, and nothing here says another way', async () => {
    setup({ sent: answer([item('A', price, same('Title'))]) })
    await settled()
    expect(button(SEND_IT)).toBeNull()
    expect(button(KEEP_IT)).toBeNull()
    expect(screen.queryByTestId('sent-alone')).toBeNull()
    expect(card().textContent).toContain('To change it, use Seller Central.')
  })

  it('another field that cannot go alone is named, without the price', async () => {
    setup({ sent: answer([item('A', price, type)]) })
    await settled()
    expect(screen.getByTestId('sent-alone').textContent).toBe('Kuinn cannot send this alone: Product type. Kuinn leaves it as it is on Amazon. To change it, use Seller Central.')
  })

  it('no button to edit stands beside it: an edit does not send what is the same in Kuinn', async () => {
    setup({ sent: answer([item('A', { ...type, can_keep: true })]) })
    await settled()
    expect(screen.getByTestId('sent-alone')).toBeTruthy()
    expect(button(KEEP_IT)).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Edit the listing' })).toBeNull()
  })

  it('while a change waits, it can be part of that change', async () => {
    setup({ sent: answer([item('A', type)], { unsent_edits: true }) })
    await settled()
    expect(screen.getByTestId('sent-alone').textContent).toBe('Kuinn cannot send this alone: Product type. If you did not change it in Kuinn, it stays as it is on Amazon. To change it there, use Seller Central.')
  })

  it('is told in the dialog, not twice, when another field can be sent', async () => {
    setup({ sent: answer([item('A', type, row('Description', 1))]) })
    await settled()
    expect(button(SEND_IT)).toBeTruthy()
    expect(screen.queryByTestId('sent-alone')).toBeNull()
  })
})

describe('send my version again', () => {
  it('says that nothing goes out now, which fields will, and that the price is not sent', async () => {
    const { user } = setup({ sent: answer([item('A', row('Description', 1), price, type)]) })
    await ready()
    await user.click(await screen.findByRole('button', { name: SEND_IT }))
    const box = await dialog()
    expect(box.textContent).toContain('Nothing goes out now.')
    expect(box.textContent).toContain('approves it')
    expect(box.textContent).toContain('Only this field goes to Amazon, as you last sent it: Description')
    expect(box.textContent).toContain('The price is not sent.')
    expect(box.textContent).toContain('Not part of this: Product type. Kuinn cannot send it alone and leaves it as it is on Amazon. To change it, use Seller Central.')
    expect(box.textContent).not.toContain('A price is changed on the product')
  })

  it('asks for the chosen fields of every item, in one request, and then waits for approval', async () => {
    let now = answer([item('A', row('Description', 1), row('Title', 2)), item('B', row('Description', 3))])
    const { user, posts, calls } = setup({
      sent: () => now,
      asked: 'content.description of A, content.description of B',
      routes: { [SEND]: () => ((now = { ...now, resend: { state: 'waiting_for_approval', listing_version_id: V2 } }), json(200, resent)) },
    })
    await ready()
    await user.click(await screen.findByRole('button', { name: SEND_IT }))
    const box = await dialog()
    expect(within(box).getAllByRole('checkbox').map((c) => c.getAttribute('aria-checked'))).toEqual(['true', 'true'])
    await user.click(within(box).getByRole('checkbox', { name: /^Title/ }))
    await user.click(within(box).getByRole('button', { name: 'Ask to send again' }))
    await waitFor(() => expect(status()).toContain('Waiting for approval'))
    expect(calls.filter((c) => c.method === 'POST').map((c) => [c.path, c.body])).toEqual([['/monitoring/listings/l1/sent/resend', { listing_version_id: V1, difference_ids: [id(1), id(3)] }]])
    expect(posts()[0]!.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/)
    expect(screen.queryByRole('dialog')).toBeNull()
    // Said once: the line of the send has it.
    expect(card().textContent!.match(/Nothing is sent yet/g)).toHaveLength(1)
    expect(button(SEND_IT)).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('sent-answers'))
    // Which field waits is told, and the other one can still be kept.
    await waitFor(() => expect(status()).toContain('Description'))
    expect(status()).not.toContain('Title')
    expect(button(KEEP_IT)).toBeTruthy()
  })

  it('needs one field at least', async () => {
    const { user } = setup({ sent: answer([item('A', row('Description', 1), row('Title', 2))]) })
    await ready()
    await user.click(await screen.findByRole('button', { name: SEND_IT }))
    const box = await dialog()
    for (const c of within(box).getAllByRole('checkbox')) await user.click(c)
    expect((within(box).getByRole('button', { name: 'Ask to send again' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('a double press sends one request', async () => {
    let send!: (r: Response) => void
    const { user, posts } = setup({ routes: { [SEND]: () => new Promise<Response>((r) => (send = r)) } })
    await ready()
    await user.click(await screen.findByRole('button', { name: SEND_IT }))
    const go = within(await dialog()).getByRole('button', { name: 'Ask to send again' })
    // Both in one tick: the button is not off yet for the second.
    act(() => {
      go.click()
      go.click()
    })
    await waitFor(() => expect(posts()).toHaveLength(1))
    fireEvent.click(go)
    await act(async () => send(json(200, resent)))
    expect(posts()).toHaveLength(1)
  })

  it('a lost answer is tried again with the same key, and other fields get another one', async () => {
    const { user, keys } = setup({
      sent: answer([item('A', row('Description', 1), row('Title', 2))]),
      routes: { [SEND]: [() => Promise.reject(new TypeError('gone')), () => json(500, { error: { type: 'INTERNAL_ERROR', message: 'm', status: 500, correlation_id: 'r' } }), () => json(200, resent)] },
    })
    await ready()
    await user.click(await screen.findByRole('button', { name: SEND_IT }))
    const box = await dialog()
    await user.click(within(box).getByRole('button', { name: 'Ask to send again' }))
    expect((await within(box).findByRole('alert')).textContent).toContain('did not come through. Try again: it is asked only once.')
    await user.click(within(box).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(keys()).toHaveLength(2))
    expect(keys()[1]).toBe(keys()[0])
    await within(box).findByRole('button', { name: 'Try again' })
    await user.click(within(box).getByRole('checkbox', { name: /^Title/ }))
    await user.click(within(box).getByRole('button', { name: 'Ask to send again' }))
    await waitFor(() => expect(keys()).toHaveLength(3))
    expect(keys()[2]).not.toBe(keys()[0])
  })

  it('an answer that was lost, but was taken, shows as waiting', async () => {
    let now = one
    const { user } = setup({ sent: () => now, routes: { [SEND]: () => ((now = waits('waiting_for_approval')), Promise.reject(new TypeError('gone'))) } })
    await ready()
    await user.click(await screen.findByRole('button', { name: SEND_IT }))
    await user.click(within(await dialog()).getByRole('button', { name: 'Ask to send again' }))
    await waitFor(() => expect(status()).toContain('Waiting for approval'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a refusal is told in the server’s words, with a next step and no second press', async () => {
    const message = 'You have a change that is not sent. Approve and publish it, or edit it.'
    const { user } = setup({ routes: { [SEND]: () => envelope(409, 'INVALID_STATUS_TRANSITION', message, [{ loc: ['listing', 'unsent_change'], msg: message }]) } })
    await ready()
    await user.click(await screen.findByRole('button', { name: SEND_IT }))
    const box = await dialog()
    await user.click(within(box).getByRole('button', { name: 'Ask to send again' }))
    expect((await within(box).findByRole('alert')).textContent).toContain(message)
    expect(within(box).getByRole('link', { name: 'Open the listing' }).getAttribute('href')).toBe('/listings/l1/review')
    expect(within(box).queryByRole('button', { name: 'Ask to send again' })).toBeNull()
  })

  it('today’s checks stop it: the words and the way to edit', async () => {
    const { user } = setup({ routes: { [SEND]: () => envelope(422, 'VALIDATION_FAILED', 'Request validation failed.', [{ loc: ['body', 'listing'], msg: 'Today’s checks stop this version.' }]) } })
    await ready()
    await user.click(await screen.findByRole('button', { name: SEND_IT }))
    const box = await dialog()
    await user.click(within(box).getByRole('button', { name: 'Ask to send again' }))
    expect((await within(box).findByRole('alert')).textContent).toContain('Today’s checks stop this version.')
    expect(within(box).getByRole('link', { name: 'Edit the listing' })).toBeTruthy()
  })

  it('a listing that is busy, for days while a sent fix is checked: true words and a way on that is not a reload', async () => {
    const { user } = setup({ routes: { [SEND]: () => envelope(409, 'LISTING_BUSY', 'The request conflicts with the current state.') } })
    await ready()
    await user.click(await screen.findByRole('button', { name: SEND_IT }))
    const box = await dialog()
    await user.click(within(box).getByRole('button', { name: 'Ask to send again' }))
    const words = (await within(box).findByRole('alert')).textContent
    expect(words).toContain('still checking the last fix it sent. That check can take up to 3 days.')
    expect(words).not.toContain('right now')
    expect(within(box).getByRole('link', { name: 'Edit the listing' }).getAttribute('href')).toBe('/listings/l1/review')
    expect(within(box).queryByRole('button', { name: 'Show the newest' })).toBeNull()
    expect(within(box).getByRole('button', { name: 'Close' })).toBeTruthy()
  })

  it('a difference that moved is read again before the seller chooses', async () => {
    let now = one
    const { user, calls } = setup({ sent: () => now, routes: { [SEND]: () => ((now = answer([item('A', row('Description', 7, { amazon: side('Rough') }))])), envelope(409, 'STALE_VERSION', 'It has changed. Open it again, then choose.')) } })
    await ready()
    await user.click(await screen.findByRole('button', { name: SEND_IT }))
    const box = await dialog()
    await user.click(within(box).getByRole('button', { name: 'Ask to send again' }))
    expect((await within(box).findByRole('alert')).textContent).toContain('It has changed.')
    const reads = calls.filter((c) => c.path.endsWith('/sent')).length
    await user.click(within(box).getByRole('button', { name: 'Show the newest' }))
    await waitFor(() => expect(card().textContent).toContain('Rough'))
    expect(calls.filter((c) => c.path.endsWith('/sent')).length).toBeGreaterThan(reads)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('never goes to another brand: one that is chosen in between gets no request', async () => {
    const { user, posts } = setup({ routes: { [SEND]: () => json(200, resent) } })
    await ready()
    await user.click(await screen.findByRole('button', { name: SEND_IT }))
    const go = within(await dialog()).getByRole('button', { name: 'Ask to send again' })
    // The session moves before the page does.
    act(() => {
      signInTo('t2')
      go.click()
    })
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(posts()).toHaveLength(0)
  })
})

describe('keep the marketplace’s version', () => {
  it('says what it means, sends nothing, and shows the field as kept', async () => {
    let now = one
    const { user, calls } = setup({ sent: () => now, role: 'reviewer', routes: { [KEEP]: () => ((now = answer([item('A', row('Description', 1, { kept_at: READ }), same('Title'))])), json(200, keptOut)) } })
    await ready()
    await user.click(await screen.findByRole('button', { name: KEEP_IT }))
    const box = await dialog()
    expect(box.textContent).toContain('Nothing is sent.')
    expect(box.textContent).toContain('Your own text in Kuinn stays as it is.')
    await user.click(within(box).getByRole('button', { name: KEEP_IT }))
    await waitFor(() => expect(screen.getByTestId('sent-line').textContent).toBe('You kept what Amazon has for 1 field. Everything else Kuinn can compare is the same.'))
    expect(calls.filter((c) => c.method === 'POST').map((c) => [c.path, c.body])).toEqual([['/monitoring/listings/l1/sent/keep', { difference_ids: [id(1)] }]])
    // The same as the dialog said: an update does not send a text that did not change.
    expect(card().textContent).toContain('Kept. Your own text in Kuinn stays as it is. When you change it in Kuinn and publish, your text goes out and replaces what Amazon has.')
    expect(card().textContent).not.toContain('publish the whole listing again')
    expect(within(card()).queryByText('Different')).toBeNull()
    expect(button(KEEP_IT)).toBeNull()
  })

  it('a kept field can still be sent again, and is not chosen by itself beside another', async () => {
    const { user } = setup({ sent: answer([item('A', row('Description', 1, { kept_at: READ }), row('Title', 2))]) })
    await ready()
    await user.click(await screen.findByRole('button', { name: SEND_IT }))
    const boxes = within(await dialog()).getAllByRole('checkbox')
    expect(boxes.map((b) => [b.getAttribute('aria-label') ?? b.parentElement?.textContent, b.getAttribute('aria-checked')])).toEqual([
      ['Title', 'true'],
      ['DescriptionYou kept Amazon’s version of this.', 'false'],
    ])
  })
})

describe('on its way', () => {
  it.each<[string, Role, string, string | null]>([
    ['waiting_for_approval', 'reviewer', 'Waiting for approval. Nothing is sent yet.', 'Review and approve'],
    ['waiting_for_approval', 'operator', 'Waiting for approval. Nothing is sent yet. An owner or reviewer can approve it.', null],
    ['approved', 'operator', 'Approved, but not sent yet.', 'Open and publish'],
    ['approved', 'reviewer', 'Approved, but not sent yet. An owner or operator can publish it.', null],
    ['not_sent', 'operator', 'The last try to send your version again did not go through.', 'Open the listing'],
    ['not_sent', 'reviewer', 'The last try to send your version again did not go through. An owner or operator can publish it again or edit it.', null],
  ])('%s for %s', async (state, role, words, link) => {
    setup({ sent: waits(state), role })
    await ready()
    await waitFor(() => expect(status()).toContain(words))
    expect(button(SEND_IT)).toBeNull()
    const links = within(screen.getByTestId('sent-resend')).queryAllByRole('link')
    expect(links.map((l) => [l.textContent, l.getAttribute('href')])).toEqual(link ? [[link, '/listings/l1/review']] : [])
    // Which field waits is not known here, so nothing is offered to keep.
    expect(button(KEEP_IT)).toBeNull()
  })

  it('sending is waiting for the marketplace', async () => {
    setup({ sent: answer([], { state: 'waiting', resend: { state: 'sending', listing_version_id: V2 } }) })
    expect((await ready()).textContent).toContain('Waiting for Amazon. Your version is going out again.')
    expect(status()).toBeNull()
  })

  it('one that was turned down can be asked for again', async () => {
    setup({ sent: waits('rejected') })
    await ready()
    await waitFor(() => expect(status()).toContain('Your version was not approved, so it was not sent. You can ask again.'))
    expect(button(SEND_IT)).toBeTruthy()
  })
})

describe('fixed', () => {
  const after = (...fields: SentField[]) => answer([item('A', ...fields)], { listing_version_id: V2 })

  it('is told with the time of the read once both sides are equal', async () => {
    setup({ sent: after(same('Description')), asked: 'content.description of A' })
    expect((await screen.findByTestId('sent-outcome')).textContent).toMatch(/^Fixed, seen at 24 Dec( 2026)?, 09:30\. Amazon shows your version of Description\.$/)
  })

  it('is not told while the other text is still there, and the answers are back', async () => {
    setup({ sent: after(row('Description', 5)), asked: 'content.description of A' })
    expect((await screen.findByTestId('sent-outcome')).textContent).toBe('Your version went out again, but Amazon still shows something else for Description.')
    expect(card().textContent).not.toContain('Fixed')
    expect(button(SEND_IT)).toBeTruthy()
  })

  it('is not told beside "not found": the older read is not what Amazon shows now', async () => {
    setup({ sent: after(same('Description')), asked: 'content.description of A', gone: true })
    await settled()
    expect(card().textContent).toContain('Kuinn did not find this listing')
    expect(card().textContent).not.toContain('Fixed')
  })

  it('a field the seller kept after the send is not told as still wrong', async () => {
    setup({ sent: after(row('Description', 5, { kept_at: READ })), asked: 'content.description of A' })
    await settled()
    expect(screen.queryByTestId('sent-outcome')).toBeNull()
  })

  it('is not told while Kuinn has not read the listing since, nor for a listing nobody sent again', async () => {
    setup({ sent: answer([], { state: 'waiting', listing_version_id: V2 }), asked: 'content.description of A' })
    await settled()
    expect(card().textContent).not.toContain('Fixed')
    cleanup()
    queryClient.clear()
    setup({ sent: answer([item('A', same('Description'))]) })
    await settled()
    expect(screen.queryByTestId('sent-outcome')).toBeNull()
  })
})
