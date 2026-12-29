/**
 * Similar products of a product, against the real client and a fake fetch: each state the page can be in, what is
 * said for each refusal, a reload in the middle of a read, and a server that does not have the reads yet.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import openapi from '@/api/openapi.json'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'
import type { ComparableSet } from './model'
import type { ResearchRead } from './research'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, search, ...rest }: { children: ReactNode; to: string; params?: Record<string, string>; search?: Record<string, string> }) => (
    <a href={to.replace('$productId', params?.productId ?? '') + (search ? `?${new URLSearchParams(search)}` : '')} {...rest}>
      {children}
    </a>
  ),
}))

const { SimilarProductsPage } = await import('./similar-products-page')

type Spec = { paths: Record<string, Record<string, { responses: Record<string, { content?: Record<string, { example?: unknown }> }> }>> }
const example = {
  ...((openapi as unknown as Spec).paths['/api/v1/competitors/products/{product_id}']!.get!.responses['200']!.content!['application/json']!.example as ResearchRead),
  product_id: 'p1',
}
const READ = 'GET /competitors/products/p1'
const START = 'POST /competitors/products/p1/refresh'
const none: ResearchRead = { product_id: 'p1', comparables: null, cannot_measure: [], last_refresh: null }
const last = (status: NonNullable<ResearchRead['last_refresh']>['status']) => ({ job_id: 'j1', status, stopped: null, finished_at: null })
const withSet = (over: Partial<ComparableSet>, more: Partial<ResearchRead> = {}): ResearchRead => ({ ...example, comparables: { ...example.comparables!, ...over }, ...more })
const COUNT = example.comparables!.items!.length
const found = `${COUNT} products found`
const one = example.comparables!.items![0]!
const items = (n: number) => Array.from({ length: n }, (_, i) => ({ ...one, asin: `B0MANY${String(i).padStart(4, '0')}`, title: `Shirt ${i}` }))
const accounts = (...status: string[]) => ({
  'GET /marketplaces/accounts': () =>
    json(200, { data: status.map((s) => ({ id: 'a1', marketplace: 'amazon', marketplace_id: 'A21TJRUUN4KGV', region: 'India', seller_id: 'A1', status: s, created_at: '2026-12-09T09:00:00Z' })), page: { has_more: false, next_cursor: null, limit: 100 } }),
})
const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const product = (over: object = {}) => ({ id: 'p1', sku: 'S-1', title: 'Black oversized T-shirt', category: 'tshirts', selling_price: '699.00', parent_product_id: null, ...over })

function setup(routes: Record<string, Handler | Handler[]> = {}, opts: { on?: boolean; role?: string } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: opts.role ?? 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { listing_health_enabled: true, competitors_enabled: opts.on ?? true } }, { ETag: 'W/"1"' }),
    'GET /products/p1': () => json(200, product(), { ETag: 'W/"1"' }),
    ...accounts('active'),
    [READ]: () => json(200, example),
    ...routes,
  })
  const page = () => render(<QueryClientProvider client={queryClient}><SimilarProductsPage productId="p1" /></QueryClientProvider>)
  page()
  return { ...api, user: userEvent.setup(), page }
}
/** An answer that takes a moment, so the page is drawn while the press is on its way. */
const slow = (answer: () => Response) => () => new Promise<Response>((r) => setTimeout(() => r(answer()), 50))
const reads = (calls: { method: string; path: string }[]) => calls.filter((c) => c.method === 'GET' && c.path === '/competitors/products/p1').length
const presses = (calls: { method: string; path: string }[]) => calls.filter((c) => c.method === 'POST').length

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('similar products of a product: the result', () => {
  it('the products in the server’s order, rupees, the place of the price, and where and when each fact was read', async () => {
    const { calls } = setup()
    const rows = within(await screen.findByTestId('similar-products')).getAllByTestId('comparable')
    expect(rows.map((r) => r.getAttribute('data-asin'))).toEqual(example.comparables!.items!.map((i) => i.asin))
    expect(within(rows[0]!).getByTestId('comparable-price').textContent).toBe('₹649')
    expect(screen.getByText(found)).toBeTruthy()
    expect(screen.queryByTestId('show-all')).toBeNull()
    const card = screen.getByTestId('price-position')
    expect(within(card).getByTestId('own-price').textContent).toBe('₹699')
    expect(within(card).getByTestId('own-position').textContent).toBe('Within the others’ range')
    expect(['position-min', 'position-median', 'position-max'].map((id) => within(card).getByTestId(id).textContent)).toEqual(['₹499', '₹649', '₹899'])
    const from = screen.getByTestId('similar-sources').textContent!
    expect(from).toMatch(/Names, brands and ranks: from Amazon’s catalog, read .*\d\d:\d\d\./)
    expect(from).toMatch(/Prices: from Amazon, read .*\d\d:\d\d\./)
    expect(screen.getByTestId('own-source').textContent).toMatch(/^Your price: saved in Kuinn .*\d\d:\d\d\.$/)
    // Opening the page asks Amazon nothing.
    expect(presses(calls)).toBe(0)
  })

  it('five at first, the rest on a press', async () => {
    const { user } = setup({ [READ]: () => json(200, withSet({ items: items(8) })) })
    const card = await screen.findByTestId('similar-products')
    expect(within(card).getAllByTestId('comparable')).toHaveLength(5)
    const more = screen.getByRole('button', { name: 'Show all 8' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    await user.click(more)
    expect(within(card).getAllByTestId('comparable')).toHaveLength(8)
    expect(screen.getByRole('button', { name: 'Show the first 5' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('no sales rank on any of them is said once, not on every row', async () => {
    const bare = items(6).map((i) => ({ ...i, sales_rank: null, cannot_measure: ['sales_rank' as const] }))
    setup({ [READ]: () => json(200, withSet({ items: bare })) })
    const card = await screen.findByTestId('similar-products')
    expect(within(card).queryByText('No sales rank in this category.')).toBeNull()
    expect(screen.getByTestId('similar-sources').textContent).toContain('No sales ranks for these products.')
    expect(screen.getByTestId('similar-sources').textContent).toContain('Names and brands: from Amazon’s catalog')
    cleanup()
    queryClient.clear()
    setup({ [READ]: () => json(200, withSet({ items: [one, bare[1]!] })) })
    expect(await screen.findAllByText('No sales rank in this category.')).toHaveLength(1)
    expect(screen.getByTestId('similar-sources').textContent).not.toContain('No sales ranks')
  })

  it('with no selling price the range stays, and the way to add one', async () => {
    setup({ [READ]: () => json(200, withSet({ price_position: null, cannot_measure: ['reviews', 'ratings', 'price'] })) })
    const card = await screen.findByTestId('price-position')
    expect(within(card).getByTestId('position-median').textContent).toBe('₹649')
    expect(within(card).queryByTestId('own-price')).toBeNull()
    expect(within(card).queryByTestId('own-position')).toBeNull()
    expect((await within(card).findByRole('link', { name: 'Add a selling price' })).getAttribute('href')).toBe('/products/p1?edit=selling_price')
    expect(card.textContent).not.toContain('Amazon did not give a price')
  })

  it('sizes that have prices: the range stays, without a button to a price that changes nothing', async () => {
    const size = (id: string, selling_price: string) => product({ id, parent_product_id: 'p1', selling_price })
    const { calls } = setup({
      [READ]: () => json(200, withSet({ price_position: null, insights: null })),
      'GET /products': () => json(200, { data: [product({ selling_price: null }), size('s', '599.00'), size('m', '699.00')], page: { has_more: false, next_cursor: null, limit: 200 } }),
    })
    const card = await screen.findByTestId('no-own-price')
    await waitFor(() => expect(calls.some((c) => c.path === '/products')).toBe(true))
    await new Promise((r) => setTimeout(r, 50))
    expect(card.textContent).toContain('This product has no single selling price')
    expect(within(card).queryByRole('link')).toBeNull()
  })

  it('no price access: no made-up number, and what may help', async () => {
    setup({ [READ]: () => json(200, withSet({ pricing: 'role_missing', price_position: null, price_range: null, cannot_measure: ['pricing_role_missing'], items: [{ ...one, price: null, price_source: null }] })) })
    const card = await screen.findByTestId('price-position')
    expect(within(card).getByTestId('no-price-access').textContent).toContain('may turn prices on')
    expect(within(card).queryByTestId('no-own-price')).toBeNull()
    expect(screen.getByTestId('comparable-price').textContent).toBe('No price')
    expect(document.body.textContent).not.toMatch(/₹\s?0/)
    expect(screen.getByTestId('similar-sources').textContent).not.toContain('Prices:')
  })

  it('a size answers for its style: the name and the links are the style’s', async () => {
    setup({ [READ]: () => json(200, { ...withSet({ price_position: null }), product_id: 'p0' }), 'GET /products/p0': () => json(200, product({ id: 'p0', title: 'The style' }), { ETag: 'W/"1"' }) })
    expect(await screen.findByText('The style')).toBeTruthy()
    expect((await screen.findByRole('link', { name: 'Add a selling price' })).getAttribute('href')).toBe('/products/p0?edit=selling_price')
  })
})

describe('similar products of a product: before and while reading', () => {
  it('nothing read yet: one press starts one read, and the page follows it to its end', async () => {
    const { user, calls } = setup({
      [READ]: [() => json(200, none), () => json(200, { ...none, last_refresh: last('running') }), () => json(200, example)],
      [START]: () => json(202, { job_id: 'j1', poll_url: '/api/v1/jobs/j1', status: 'queued', estimated_duration_seconds: 30 }),
    })
    expect((await screen.findByTestId('similar-empty')).textContent).toContain('No similar products read yet')
    expect(presses(calls)).toBe(0)
    await user.click(screen.getByRole('button', { name: 'Read from Amazon' }))
    expect((await screen.findByTestId('similar-running')).textContent).toContain('Nothing is changed on Amazon, and you can leave this page.')
    expect(screen.queryByTestId('similar-empty')).toBeNull()
    // The pressed button is gone: focus is where the answer comes.
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Similar products' }))
    expect(await screen.findByTestId('similar-products', {}, { timeout: 8_000 })).toBeTruthy()
    expect(screen.queryByTestId('similar-running')).toBeNull()
    expect(screen.getByTestId('similar-said').textContent).toBe(`The read finished. ${found}.`)
    expect(presses(calls)).toBe(1)
    // It ended, so nobody asks again.
    const n = reads(calls)
    await new Promise((r) => setTimeout(r, 2_500))
    expect(reads(calls)).toBe(n)
  }, 20_000)

  it('a reload while reading still says reading', async () => {
    const { page } = setup({ [READ]: () => json(200, { ...none, last_refresh: last('running') }) })
    expect(await screen.findByTestId('similar-running')).toBeTruthy()
    cleanup()
    queryClient.clear()
    page()
    expect(await screen.findByTestId('similar-running')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Read from Amazon' })).toBeNull()
  })

  it('the products of the read before stay while a new one runs', async () => {
    setup({ [READ]: () => json(200, { ...example, last_refresh: last('queued') }) })
    expect(await screen.findByTestId('similar-running')).toBeTruthy()
    expect(screen.getAllByTestId('comparable')).toHaveLength(COUNT)
    expect((screen.getByTestId('read-again') as HTMLButtonElement).disabled).toBe(true)
  })

  it('failed: said plainly, with another try; with products from before, they stay', async () => {
    setup({ [READ]: () => json(200, { ...none, last_refresh: last('failed') }) })
    expect((await screen.findByTestId('similar-empty')).textContent).toContain('The read did not finish')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    cleanup()
    queryClient.clear()
    setup({ [READ]: () => json(200, { ...example, last_refresh: last('dead_letter') }) })
    expect((await screen.findByTestId('similar-failed')).textContent).toContain('The last read did not finish')
    expect(screen.getAllByTestId('comparable')).toHaveLength(COUNT)
  })

  it('nothing found: the words that were searched, and the way to better ones', async () => {
    setup({ [READ]: () => json(200, withSet({ items: [], price_range: null, price_position: null })) })
    const card = await screen.findByTestId('similar-nothing')
    expect(card.textContent).toContain('Amazon showed no similar products')
    expect(card.textContent).toContain('Kuinn searched for men oversized cotton t-shirts, men black t-shirts.')
    expect(within(card).getByRole('link', { name: 'Edit the product' }).getAttribute('href')).toBe('/products/p1?edit=title')
  })

  it('a search that was cut short is never "nothing found"', async () => {
    setup({ [READ]: () => json(200, withSet({ items: [], partial: true, price_range: null, price_position: null })) })
    expect((await screen.findByTestId('similar-unfinished')).textContent).toContain('Amazon did not answer in full.')
    expect(screen.queryByTestId('similar-nothing')).toBeNull()
  })
})

describe('similar products of a product: what stops a read', () => {
  it.each([
    ['no account', [], 'owner', 'Connect Amazon to see similar products', 'Connect Amazon'],
    ['a connection to renew', ['needs_reconnect'], 'owner', 'Connect Amazon again to see similar products', 'Reconnect Amazon'],
    ['no account', [], 'operator', 'No Amazon account is connected', null],
  ] as const)('%s, as %s %s', async (_, status, role, title, button) => {
    setup({ [READ]: () => json(200, none), ...accounts(...status) }, { role })
    const empty = await screen.findByTestId('similar-empty')
    expect(empty.textContent).toContain(title)
    expect(within(empty).queryByRole('link')?.textContent ?? null).toBe(button)
    expect(screen.queryByRole('button', { name: 'Read from Amazon' })).toBeNull()
  })

  it('accounts that could not be read are never "no account"', async () => {
    setup({ [READ]: () => json(200, none), 'GET /marketplaces/accounts': () => envelope(403, 'PERMISSION_DENIED') })
    expect(await screen.findByRole('button', { name: 'Read from Amazon' })).toBeTruthy()
  })

  it.each([
    [null, 'Choose a category first'],
    ['other_clothing', 'Choose a more exact category'],
  ])('category %s: %s, before Amazon is asked for', async (category, title) => {
    setup({ [READ]: () => json(200, { ...none, cannot_measure: ['product_type'] }), 'GET /products/p1': () => json(200, product({ category }), { ETag: 'W/"1"' }), ...accounts() })
    const empty = await screen.findByTestId('similar-empty')
    await waitFor(() => expect(empty.textContent).toContain(title))
    expect(within(empty).getByRole('link', { name: 'Choose a category' }).getAttribute('href')).toBe('/products/p1?edit=category')
    expect(screen.queryByRole('button', { name: 'Read from Amazon' })).toBeNull()
  })

  it('a reviewer reads the page and is told who can start it', async () => {
    setup({ [READ]: () => json(200, none) }, { role: 'reviewer' })
    expect((await screen.findByTestId('similar-empty')).textContent).toContain('An owner or operator can read them from Amazon.')
    expect(screen.queryByRole('button', { name: 'Read from Amazon' })).toBeNull()
  })

  it('too soon: when to try again, and the products stay', async () => {
    const limited = () => json(429, { error: { type: 'RATE_LIMITED', message: 'm', status: 429, correlation_id: 'r', details: null, error_report: null } }, { 'Retry-After': '20000' })
    const { user } = setup({ [START]: slow(limited) })
    await user.click(await screen.findByRole('button', { name: 'Read again' }))
    expect((await screen.findByTestId('similar-refused')).textContent).toContain('Try again in about 6 hours.')
    expect(screen.getAllByTestId('comparable')).toHaveLength(COUNT)
    expect(screen.queryByRole('alert')).toBeNull()
    // Nothing was read, so no end of a read is said.
    expect(screen.getByTestId('similar-said').textContent).toBe('')
  })

  it('a press that is refused after a read that finished does not say again that it finished', async () => {
    const limited = () => json(429, { error: { type: 'RATE_LIMITED', message: 'm', status: 429, correlation_id: 'r', details: null, error_report: null } }, { 'Retry-After': '20000' })
    const { user } = setup({ [READ]: [() => json(200, { ...example, last_refresh: last('running') }), () => json(200, example)], [START]: slow(limited) })
    await waitFor(() => expect(screen.getByTestId('similar-said').textContent).toBe(`The read finished. ${found}.`), { timeout: 8_000 })
    await user.click(screen.getByRole('button', { name: 'Read again' }))
    await screen.findByTestId('similar-refused')
    expect(screen.getByTestId('similar-said').textContent).toBe('')
  }, 15_000)

  it('a press that failed on the server says nothing was read', async () => {
    const { user } = setup({ [START]: slow(() => envelope(500, 'INTERNAL_ERROR')) })
    await user.click(await screen.findByRole('button', { name: 'Read again' }))
    expect((await screen.findByRole('alert')).textContent).toContain('could not start')
    expect(screen.getByTestId('similar-said').textContent).toBe('')
  })

  it('a refused account is read again, so the page asks for the connection', async () => {
    let status = 'active'
    const { user } = setup({
      [READ]: () => json(200, none),
      'GET /marketplaces/accounts': () => accounts(status)['GET /marketplaces/accounts'](),
      [START]: () => {
        status = 'needs_reconnect'
        return envelope(409, 'AUTH_EXPIRED', 'm', [{ loc: ['marketplace_account', 'reconnect'], msg: 'm' }])
      },
    })
    await user.click(await screen.findByRole('button', { name: 'Read from Amazon' }))
    await waitFor(() => expect(screen.getByTestId('similar-empty').textContent).toContain('Connect Amazon again to see similar products'))
    expect(screen.queryByTestId('similar-refused')).toBeNull()
  })

  it('a lost answer is said, and the next press is the same request', async () => {
    const { user, fetchMock } = setup({ [READ]: () => json(200, none), [START]: [() => { throw new TypeError('lost') }, () => json(202, { job_id: 'j1', poll_url: 'x', status: 'queued', estimated_duration_seconds: 30 })] })
    await user.click(await screen.findByRole('button', { name: 'Read from Amazon' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Can\'t reach the server')
    await user.click(screen.getByRole('button', { name: 'Read from Amazon' }))
    await screen.findByTestId('similar-running')
    const keys = fetchMock.mock.calls.flatMap(([i, init]) => {
      const r = i instanceof Request ? i : new Request(i, init)
      return r.method === 'POST' ? [r.headers.get('Idempotency-Key')] : []
    })
    expect(keys).toHaveLength(2)
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBe(keys[0])
  })
})

describe('similar products of a product: not there', () => {
  it('a server without these reads answers 404 like a missing product: the page says "not available yet", with nothing to press', async () => {
    const { calls } = setup({ [READ]: () => envelope(404, 'NOT_FOUND', 'Not found.') })
    expect((await screen.findByTestId('similar-not-available')).textContent).toContain('Similar products are not available yet')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(presses(calls)).toBe(0)
  })

  it('a 501 says the same', async () => {
    setup({ [READ]: () => envelope(501, 'NOT_IMPLEMENTED') })
    expect(await screen.findByTestId('similar-not-available')).toBeTruthy()
  })

  it('no such product', async () => {
    setup({ [READ]: () => envelope(404, 'NOT_FOUND'), 'GET /products/p1': () => envelope(404, 'NOT_FOUND') })
    expect(await screen.findByText('Product not found')).toBeTruthy()
  })

  it('off for the brand: said so, and nothing is read', async () => {
    const { calls } = setup({}, { on: false })
    expect(await screen.findByText('Similar products are not on for this brand')).toBeTruthy()
    expect(reads(calls)).toBe(0)
  })

  it('a read that failed offers another try', async () => {
    const { user } = setup({ [READ]: [() => envelope(403, 'PERMISSION_DENIED'), () => json(200, example)] })
    expect((await screen.findByRole('alert')).textContent).toContain('Couldn’t load the similar products')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('similar-products')).toBeTruthy()
  })
})
