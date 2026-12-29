/**
 * Facts, gaps, advice and the brief on both pages of similar products, against the real client and a fake fetch.
 * Every sentence of the server is taken from the example of the API documents, so a new wording there needs no change here.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import openapi from '@/api/openapi.json'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { installFetch, json, jwt, type Handler } from '@/test/fake-api'
import type { AdviceLine, Insights } from './insights'
import type { CompetitorsRead } from './model'
import type { ResearchRead } from './research'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, search, hash, ...rest }: { children: ReactNode; to: string; params?: Record<string, string>; search?: Record<string, string>; hash?: string }) => (
    <a href={to.replace(/\$(\w+)/g, (_, k: string) => params?.[k] ?? '') + (search ? `?${new URLSearchParams(search)}` : '') + (hash ? `#${hash}` : '')} {...rest}>
      {children}
    </a>
  ),
}))

const { SimilarProductsPage } = await import('./similar-products-page')
const { CompetitorsPage } = await import('./competitors-page')

type Spec = { paths: Record<string, Record<string, { responses: Record<string, { content: Record<string, { example: unknown }> }> }>> }
const exampleOf = <T,>(path: string) => (openapi as unknown as Spec).paths[path]!.get!.responses['200']!.content['application/json']!.example as T
const product = { ...exampleOf<ResearchRead>('/api/v1/competitors/products/{product_id}'), product_id: 'p1' }
const listing = exampleOf<CompetitorsRead>('/api/v1/competitors/listings/{listing_id}')
const insights = product.comparables!.insights!
const items = product.comparables!.items!
const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const page = (rows: unknown[]) => ({ data: rows, page: { has_more: false, next_cursor: null, limit: 100 } })

/** The same research on the product's page or on the page of its listing. */
type Where = 'product' | 'listing'
function setup(where: Where, over: Partial<Insights> | null = {}, opts: { role?: string; routes?: Record<string, Handler | Handler[]>; fetchedAt?: string } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const set = { ...product.comparables!, fetched_at: opts.fetchedAt ?? new Date().toISOString(), insights: over && { ...insights, ...over } }
  const api = installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: opts.role ?? 'owner', memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { listing_health_enabled: true, competitors_enabled: true } }, { ETag: 'W/"1"' }),
    'GET /products/p1': () => json(200, { id: 'p1', sku: 'S-1', title: 'Black oversized T-shirt', category: 'tshirts', selling_price: '699.00', parent_product_id: null }, { ETag: 'W/"1"' }),
    'GET /marketplaces/accounts': () => json(200, page([{ id: 'a1', marketplace: 'amazon', marketplace_id: 'A21TJRUUN4KGV', region: 'India', seller_id: 'A1', status: 'active', created_at: '2026-12-09T09:00:00Z' }])),
    'GET /listings/l1': () => json(200, { id: 'l1', product_id: 'p1', marketplace: 'amazon', status: 'live', current_version_id: 'v1', content: { content: { title: 'T-shirt', bullets: [], description: '' }, attributes: {} } }, { ETag: 'W/"1"' }),
    'GET /listings': () => json(200, page([{ id: 'f1', product_id: 'p1', marketplace: 'flipkart', status: 'live' }, { id: 'l1', product_id: 'p1', marketplace: 'amazon', status: 'live' }])),
    'GET /competitors/products/p1': () => json(200, { ...product, comparables: set }),
    'GET /competitors/listings/l1': () => json(200, { ...listing, comparables: { ...listing.comparables!, ...set } }),
    ...opts.routes,
  })
  render(<QueryClientProvider client={queryClient}>{where === 'product' ? <SimilarProductsPage productId="p1" /> : <CompetitorsPage listingId="l1" />}</QueryClientProvider>)
  return { ...api, user: userEvent.setup() }
}
const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByTestId('research-more'))
  return screen.getByTestId('research-brief')
}
const gap = (over: Partial<NonNullable<Insights['gaps']>[number]>) => ({ ...insights.gaps![0]!, ...over })
const line = (over: Partial<AdviceLine>): AdviceLine => ({ ...insights.advice![0]!, ...over })
const hrefs = (el: HTMLElement) => within(el).getAllByRole('link').map((a) => a.getAttribute('href'))

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe.each<Where>(['product', 'listing'])('what a research says, on the %s page', (where) => {
  it('what to do next is first, as the server wrote it, each with its button, its products, its source and its time', async () => {
    setup(where)
    const card = await screen.findByTestId('research-next')
    const todo = insights.advice!.filter((a) => a.action)
    const rows = within(card).getAllByTestId('advice')
    expect(rows.map((r) => within(r).getByTestId('advice-text').textContent)).toEqual(todo.map((a) => a.text))
    for (const r of rows) expect(within(r).getByTestId('advice-source').textContent).toMatch(/^5 products · from Amazon’s catalog, read .*\d\d:\d\d/)
    await waitFor(() => expect(hrefs(card)).toEqual(['/products/p1?edit=sleeve_length', '/products/p1?tab=media']))
    expect(within(card).getAllByRole('link').map((a) => a.textContent)).toEqual(['Edit product', 'Open photos'])
    // The button says what it is for.
    const first = within(card).getAllByRole('link')[0]!
    expect(document.getElementById(first.getAttribute('aria-describedby')!)?.textContent).toBe(todo[0]!.text)
    // Before the products, also for a screen reader.
    const list = screen.getByTestId(where === 'product' ? 'similar-products' : 'comparables')
    expect(card.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('what most of them show: "4 of 5", how it is with yours, the usual number of photos, and that Amazon gives no ratings', async () => {
    setup(where)
    const card = await screen.findByTestId('research-facts')
    expect(within(card).getAllByTestId('fact').map((r) => [r.getAttribute('data-name'), within(r).getByTestId('fact-count').textContent])).toEqual(insights.facts!.map((f) => [f.name, `${f.products.length} of ${f.of}`]))
    expect(card.textContent).toContain('Sleeve lengthKuinn is not sure of yours yet4 of 5')
    expect(within(card).getByTestId('usual-photos').textContent).toBe('Usual number of photos6')
    expect(card.textContent).toMatch(/From Amazon’s catalog, read .*\d\d:\d\d/)
    expect(screen.getAllByText(/Amazon does not give ratings\./)).toHaveLength(1)
    expect(document.body.textContent).not.toContain('never read')
  })

  it('nothing known: said so, and no number is made up', async () => {
    const { user } = setup(where, { facts: [], usual_images: null, words: [], gaps: [], brief: { products: 5, price_range: null, usual_images: null, facts_first: [], allowed_words: [], special: [], gaps: [], photo_advice: null } })
    const card = await screen.findByTestId('research-facts')
    expect(within(card).queryAllByTestId('fact')).toHaveLength(0)
    expect(card.textContent).toContain('No detail is shown by most of these products')
    expect(within(card).getByTestId('usual-photos').textContent).toBe('Usual number of photosNot known')
    const brief = await open(user)
    expect(within(brief).getByTestId('brief-price').textContent).toBe('Not known')
    expect(within(brief).getByTestId('brief-photos').textContent).toBe('Not known')
    expect(document.body.textContent).not.toMatch(/\b0 of \d|₹\s?0\b|NaN|undefined|null/)
  })

  it('a link to each product on Amazon in a new tab, and none for a number that is no ASIN; no picture of another seller', async () => {
    setup(where, {}, { routes: where === 'product' ? { 'GET /competitors/products/p1': () => json(200, { ...product, comparables: { ...product.comparables!, items: [items[0], { ...items[1], asin: '../../gp/x' }] } }) } : { 'GET /competitors/listings/l1': () => json(200, { ...listing, comparables: { ...listing.comparables!, insights, items: [items[0], { ...items[1], asin: '../../gp/x' }] } }) } })
    const rows = within(await screen.findByTestId(where === 'product' ? 'similar-products' : 'comparables')).getAllByTestId('comparable')
    const a = within(rows[0]!).getByRole('link')
    expect([a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')]).toEqual(['https://www.amazon.in/dp/B0SHIRT001', '_blank', 'noreferrer noopener'])
    expect(a.getAttribute('aria-label')).toBe(`See on Amazon: ${items[0]!.title} (opens in a new tab)`)
    expect(within(rows[1]!).queryByRole('link')).toBeNull()
    expect(document.querySelector('img')).toBeNull()
  })

  it('one closed line over the rest: the other advice, the gaps with their fields, the words and the brief', async () => {
    const { user } = setup(where)
    const trigger = await screen.findByTestId('research-more')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('research-brief')).toBeNull()
    const brief = await open(user)
    // All five kinds are on the page once, none is lost.
    expect(screen.getAllByTestId('advice').map((r) => r.getAttribute('data-kind')).sort()).toEqual(insights.advice!.map((a) => a.kind).sort())
    expect(within(screen.getByTestId('research-advice')).getAllByTestId('advice-text').map((t) => t.textContent)).toEqual(insights.advice!.filter((a) => !a.action).map((a) => a.text))

    const gaps = screen.getByTestId('research-gaps')
    expect(within(gaps).getAllByTestId('gap-text').map((t) => t.textContent)).toEqual(insights.gaps!.map((g) => g.text))
    expect(hrefs(gaps)).toEqual(['/products/p1?edit=sleeve_length', '/products/p1?edit=pattern'])
    // With details missing below, "nothing can be missing" above them would be false.
    expect(screen.queryByText(insights.text_note!)).toBeNull()

    const words = screen.getByTestId('research-words')
    expect(within(words).getByTestId('words-true').textContent).toContain('cotton3 of 5')
    expect(within(words).getByTestId('words-other').textContent).toContain('premium2 of 5')
    expect(within(words).getByTestId('words-other').textContent).toMatch(/^Not in your facts/)
    expect(within(words).queryByRole('link')).toBeNull()

    expect(within(brief).getByTestId('brief-price').textContent).toBe('₹499 to ₹899, middle ₹649')
    expect(within(brief).getByTestId('brief-photos').textContent).toBe('6')
    const first = within(brief).getAllByTestId('brief-fact').map((r) => r.textContent)
    expect(first).toEqual(['FitOversized4 of 5', 'FabricCotton4 of 5', 'Sleeve lengthKuinn is not sure of yours yet4 of 5', 'PatternKuinn is not sure of yours yet4 of 5'])
    expect(within(brief).getByTestId('brief-words').textContent).toBe('men, cotton, oversized, t-shirt, tee')
    expect(within(brief).getByTestId('brief-special').textContent).toBe('GSM240 GSMColourBlack')
    expect(brief.textContent).toContain(insights.brief!.photo_advice!.text)
    expect(brief.textContent).toMatch(/from Amazon, read .*\d\d:\d\d/)
    expect(brief.textContent).toMatch(/saved in Kuinn .*\d\d:\d\d/)
  })

  it('a refused brief says why, with the way to the field', async () => {
    const text = 'The brief is not shown. Your text for the fabric holds the name of another brand. Change it on the product to see the brief.'
    const { user } = setup(where, { brief: null, brief_refused: { field: 'facts_first', name: 'fabric', why: 'another_brand', text } })
    // The closed line does not promise a brief.
    expect((await screen.findByTestId('research-more')).textContent).toMatch(/and why there is no brief$/)
    const brief = await open(user)
    expect(within(brief).getByTestId('brief-refused').textContent).toBe(text)
    await waitFor(() => expect(hrefs(brief)).toEqual(['/products/p1?edit=fabric_type']))
    expect(within(brief).queryByTestId('brief-price')).toBeNull()
  })

  it('no listing text and no gap: the note about the text is shown once', async () => {
    const { user } = setup(where, { gaps: [] })
    await open(user)
    expect(within(screen.getByTestId('research-gaps')).getAllByText(insights.text_note!)).toHaveLength(1)
  })

  it('what is missing from the text opens the listing', async () => {
    const { user } = setup(where, { text_note: null, gaps: [gap({ result: 'not_in_text', text: 'Not in the text.' })], advice: [line({ kind: 'words', action: 'listing_text', text: 'Use these words.' })] })
    const card = await screen.findByTestId('research-next')
    await waitFor(() => expect(hrefs(card)).toEqual(['/listings/l1/review#section-title']))
    expect(within(card).getByRole('link').textContent).toBe('Edit listing')
    await open(user)
    expect(hrefs(screen.getByTestId('research-gaps'))).toEqual(['/listings/l1/review#section-title'])
  })

  it('the price that Kuinn does not know opens the price', async () => {
    setup(where, { advice: [line({ kind: 'price', action: 'product_facts' }), line({ kind: 'stand_out', action: 'product_facts' })] })
    const card = await screen.findByTestId('research-next')
    await waitFor(() => expect(hrefs(card)).toEqual(['/products/p1?edit=selling_price', '/products/p1?edit=fabric_type']))
  })

  it('a detail that Kuinn read from a photo opens it where it can be confirmed; one that was not told opens its field', async () => {
    const photo = (key: string, confirmed: boolean) => ({ key, value: 'Regular', confidence: 0.9, image_id: 'i1', confirmed, confirmed_at: null })
    const { user } = setup(
      where,
      {
        gaps: [gap({ name: 'fit', label: 'fit', result: 'not_told', text: 'Check the fit.' }), gap({ name: 'pattern', label: 'pattern', result: 'not_told', text: 'Add the pattern.' }), gap({ name: 'neck', label: 'neckline', result: 'not_told', text: 'Add the neckline.' })],
        advice: [line({ kind: 'facts', action: 'product_facts', text: 'Check the product.' }), line({ kind: 'stand_out', action: 'product_facts', text: 'Tell more.' })],
      },
      { routes: { 'GET /products/p1': () => json(200, { id: 'p1', sku: 'S-1', title: 'T-shirt', category: 'tshirts', parent_product_id: null, photo_facts: [photo('fit', false), photo('neckline', true)] }, { ETag: 'W/"1"' }) } },
    )
    const card = await screen.findByTestId('research-next')
    const links = (el: HTMLElement) => within(el).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])
    await waitFor(() => expect(links(card)).toEqual([['Check product', '/products/p1?check=fit'], ['Edit product', '/products/p1?edit=fabric_type']]))
    await open(user)
    expect(links(screen.getByTestId('research-gaps'))).toEqual([['Check fit', '/products/p1?check=fit'], ['Edit pattern', '/products/p1?edit=pattern'], ['Edit neckline', '/products/p1?edit=neckline']])
  })

  it('sizes that have prices: it does not say that Kuinn knows no price, and nothing is lost of the rest', async () => {
    const size = (id: string, selling_price: string | null) => ({ id, sku: id, title: id, parent_product_id: 'p1', selling_price })
    const style = { id: 'p1', sku: 'S-1', title: 'T-shirt', parent_product_id: null, selling_price: null }
    const lines = [line({ kind: 'price', action: 'product_facts', text: 'No price yet.' }), line({ kind: 'photos', action: 'photos', text: 'Add photos.' }), line({ kind: 'words', action: null, text: 'Words.' })]
    const { user } = setup(where, { advice: lines }, { routes: { 'GET /products': () => json(200, page([style, size('s', '599.00'), size('m', '699.00')])) } })
    const card = await screen.findByTestId('research-next')
    expect(within(card).getAllByTestId('advice-text').map((t) => t.textContent)).toEqual(['Add photos.'])
    await open(user)
    expect(screen.getAllByTestId('advice-text').map((t) => t.textContent)).toEqual(['Add photos.', 'Words.'])
    expect(document.body.textContent).not.toContain('No price yet.')
    cleanup()
    queryClient.clear()
    // One size has none: a price for the style still helps.
    setup(where, { advice: lines }, { routes: { 'GET /products': () => json(200, page([style, size('s', '599.00'), size('m', null)])) } })
    const again = await screen.findByTestId('research-next')
    expect(within(again).getAllByTestId('advice-text').map((t) => t.textContent)).toEqual(['No price yet.', 'Add photos.'])
  })

  it('says nothing about the price before the sizes have answered', async () => {
    let answer!: (r: Response) => void
    setup(where, { advice: [line({ kind: 'price', action: 'product_facts', text: 'No price yet.' })] }, { routes: { 'GET /products': () => new Promise<Response>((r) => (answer = r)) } })
    await screen.findByTestId('research-facts')
    await waitFor(() => expect(answer).toBeTypeOf('function'))
    expect(document.body.textContent).not.toContain('No price yet.')
    answer(json(200, page([])))
    expect((await screen.findByTestId('research-next')).textContent).toContain('No price yet.')
  })

  it('a kind, state, result, reason or source of a later server is shown without a word of its own, and nothing breaks', async () => {
    const source = { source: 'amazon_reviews', at: '2026-12-18T09:30:00Z' }
    const { user } = setup(where, {
      facts: [{ ...insights.facts![0]!, name: 'collar', label: 'collar', state: 'half_told' }],
      gaps: [gap({ name: 'collar', result: 'half_told', text: 'A later gap.' }), gap({ result: 'not_applicable', text: 'Nothing to do.' })],
      advice: [line({ kind: 'season', action: 'calendar', text: 'A later advice.', sources: [source] })],
      brief: null,
      brief_refused: { field: 'x', name: 'collar', why: 'too_long', text: 'A later reason.' },
    })
    const card = await screen.findByTestId('research-next')
    expect(within(card).getByTestId('advice').textContent).toMatch(/^A later advice\.5 products · from another source, read/)
    expect(within(card).queryByRole('link')).toBeNull()
    // With nothing to press it does not promise a thing to do.
    expect(within(card).getByRole('heading').textContent).toBe('Advice')
    expect(screen.getByTestId('fact').textContent).toBe('Collar4 of 5')
    const brief = await open(user)
    expect(brief.textContent).toContain('A later reason.')
    expect(within(screen.getByTestId('research-gaps')).queryByRole('link')).toBeNull()
    expect(document.body.textContent).not.toMatch(/half_told|season|calendar|too_long|amazon_reviews/)
  })

  it('a fact of a later server that was not told opens the product, and the button does not name a field that is not there', async () => {
    const { user } = setup(where, { gaps: [gap({ name: 'collar', label: 'collar', result: 'not_told', text: 'Add your collar.' })] })
    await open(user)
    const a = within(screen.getByTestId('research-gaps')).getByRole('link')
    expect([a.textContent, a.getAttribute('href')]).toEqual(['Edit product', '/products/p1?edit=fabric_type'])
  })

  it('an old research says so with its date; a fresh one does not', async () => {
    setup(where, {}, { fetchedAt: '2025-12-18T09:30:00Z' })
    expect((await screen.findByTestId('research-old')).textContent).toBe('From 18 Dec 2025. Prices and products may have changed since.')
    cleanup()
    queryClient.clear()
    setup(where)
    await screen.findByTestId('research-next')
    expect(screen.queryByTestId('research-old')).toBeNull()
  })

  it('a reviewer reads all of it, without a button that only ends in a refusal, and is told who can act', async () => {
    const { user } = setup(where, {}, { role: 'reviewer' })
    const card = await screen.findByTestId('research-next')
    expect(within(card).queryByRole('link')).toBeNull()
    expect(card.textContent).toContain('An owner or operator can do this.')
    await open(user)
    expect(within(screen.getByTestId('research-gaps')).queryByRole('link')).toBeNull()
  })

  it.each([['null', null], ['not there, on an older server', undefined]])('insights %s: today’s page only', async (_, value) => {
    const read = where === 'product' ? { ...product, comparables: { ...product.comparables!, insights: value } } : { ...listing, comparables: { ...listing.comparables!, items, insights: value } }
    setup(where, {}, { routes: { [where === 'product' ? 'GET /competitors/products/p1' : 'GET /competitors/listings/l1']: () => json(200, read) } })
    const list = await screen.findByTestId(where === 'product' ? 'similar-products' : 'comparables')
    expect(within(list).getAllByTestId('comparable')).toHaveLength(5)
    expect(within(list).queryByRole('link')).toBeNull()
    expect(document.querySelector('[data-testid^="research-"]')).toBeNull()
    expect(document.body.textContent).toContain('Reviews and ratings are never read.')
  })
})

describe('the listing of a product', () => {
  it('without an Amazon listing there is no button to it', async () => {
    setup('product', { advice: [line({ kind: 'words', action: 'listing_text', text: 'Use these words.' })] }, { routes: { 'GET /listings': () => json(200, page([{ id: 'f1', product_id: 'p1', marketplace: 'flipkart', status: 'live' }])) } })
    const card = await screen.findByTestId('research-next')
    await new Promise((r) => setTimeout(r, 100))
    expect(within(card).queryByRole('link')).toBeNull()
    expect(card.textContent).toContain('Use these words.')
  })

  it('is asked for only when something opens it', async () => {
    const { calls } = setup('product')
    await screen.findByTestId('research-next')
    expect(calls.some((c) => c.path.startsWith('/listings'))).toBe(false)
  })

  it('the page of a listing reads again each time it opens: the advice is worked out from the product as it is now', async () => {
    const { calls } = setup('listing')
    await screen.findByTestId('research-next')
    const reads = () => calls.filter((c) => c.path === '/competitors/listings/l1').length
    expect(reads()).toBe(1)
    cleanup()
    render(<QueryClientProvider client={queryClient}><CompetitorsPage listingId="l1" /></QueryClientProvider>)
    await waitFor(() => expect(reads()).toBe(2))
  })
})
