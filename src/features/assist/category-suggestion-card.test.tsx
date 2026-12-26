import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProductDetail } from '@/features/products/api'
import { CATALOG_OFF, CATALOG_ON, NEVER_SHOWN } from '@/test/other-clothing'

// cmdk (the category search) measures its list; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

const post = vi.fn()
const get = vi.fn((_path: string): Promise<unknown> => new Promise(() => {}))
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { POST: (...a: unknown[]) => post(...a), GET: (path: string) => get(path) },
}))

const mapped = (marketplace: 'amazon' | 'flipkart', product_type: string, product_type_name: string) => ({
  marketplace,
  product_type,
  product_type_name,
  external_category_id: null,
  template_version: 1,
})
const CATALOG = {
  items: [
    { category: 'ethnic_wear_kurta_sets', label: 'Kurta sets', enabled: true, marketplaces: [mapped('amazon', 'KURTA', 'Kurta'), mapped('flipkart', 'kurta', 'Kurta')] },
    { category: 'tshirts', label: 'T-shirts', enabled: true, marketplaces: [mapped('amazon', 'SHIRT', 'Shirt'), mapped('flipkart', 't_shirt', 'T-shirt')] },
  ],
}
const mutate = vi.fn()
vi.mock('@/features/products/api', async (orig) => ({ ...(await orig<object>()), useUpdateProduct: () => ({ mutate, isPending: false }) }))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), useSession: () => ({ tenantId: 't1' }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => () => true }))
vi.mock('./flags', async (orig) => ({ ...(await orig<object>()), useLampsEnabled: () => ({ enabled: false, pending: false }) }))

const { CategorySuggestionCard } = await import('./category-suggestion-card')

const product = (over: Partial<ProductDetail> = {}): ProductDetail => ({
  id: 'p1',
  sku: 'KS-1',
  title: 'Cotton kurta set',
  category: null,
  status: 'draft',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  identifier_exemption: false,
  brand_name_inherited: false,
  size_chart_read_enabled: false,
  category_suggest_enabled: true, photo_reading: false, photo_links_pending: false,
  attribute_literals: {},
  etag: '"e1"',
  ...over,
})

const suggested = {
  category: {
    not_listed: false,
    status: 'suggested' as const,
    candidates: [
      { category: 'tshirts', confidence: 0.31, rationale: 'Short sleeves in one photo.' },
      { category: 'ethnic_wear_kurta_sets', confidence: 0.64, rationale: 'The title says kurta set and the photo shows a dupatta.' },
    ],
  },
}

function setup(p: ProductDetail) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <CategorySuggestionCard product={p} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  post.mockReset()
  mutate.mockReset()
  get.mockReset()
  get.mockImplementation(() => new Promise(() => {}))
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(cleanup)

describe('CategorySuggestionCard (SI14)', () => {
  it('renders nothing while the switch is off', () => {
    const { container } = setup(product({ category_suggest_enabled: false, photo_reading: false, suggestions: suggested }))
    expect(container.innerHTML).toBe('')
  })

  it('renders nothing for a product that already has a category', () => {
    const { container } = setup(product({ category: 'tshirts', suggestions: suggested }))
    expect(container.innerHTML).toBe('')
  })

  it('shows the candidates with confidence and reason, highest first, and saves only the seller’s pick', async () => {
    setup(product({ suggestions: suggested }))
    const rows = screen.getAllByTestId('category-candidate')
    expect(rows.map((r) => r.dataset.category)).toEqual(['ethnic_wear_kurta_sets', 'tshirts'])
    expect(rows[0]!.textContent).toContain('Possible · 64%')
    expect(rows[0]!.textContent).toContain('The title says kurta set')
    expect(mutate).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('radio', { name: /T-shirts/ }))
    await userEvent.click(screen.getByTestId('category-choose'))
    expect(screen.getByTestId('category-choose').textContent).toBe('Use T-shirts')
    expect(mutate.mock.calls[0]![0]).toEqual({ body: { category: 'tshirts' }, etag: '"e1"' })
  })

  it('client feedback 17 Nov: a forced pick is never preselected nor shown as confident', () => {
    setup(product({ suggestions: { category: { ...suggested.category, not_listed: true } } }))
    expect(screen.getByTestId('category-suggestion-doubt').textContent).toBe('None of our categories fit this yet. Pick the closest, or leave the category empty for now.')
    expect(screen.getAllByRole('radio').every((r) => !(r as HTMLInputElement).checked)).toBe(true)
    expect(screen.getAllByTestId('category-confidence').map((c) => c.textContent)).toEqual(['Closest, not a match', 'Closest, not a match'])
  })

  it('client feedback 17 Nov: with looks_like, only picks outside the named group read as forced', () => {
    const cands = [
      { category: 'tshirts', confidence: 0.7, rationale: 'Plain top.' },
      { category: 'jeans', confidence: 0.3, rationale: 'Denim.' },
    ]
    setup(product({ title: 'Blue slim jeans', suggestions: { category: { not_listed: false, status: 'suggested', candidates: cands, looks_like: 'bottomwear' } } }))
    expect(screen.getByTestId('category-suggestion-doubt').textContent).toBe('Your title says bottomwear. Check the category.')
    expect(screen.getAllByTestId('category-confidence').map((c) => c.textContent)).toEqual(['Closest, not a match', 'Unsure · 30%'])
  })

  it('client item 5: names the marketplace product type of each candidate and of another pick', async () => {
    get.mockImplementation((path: string) =>
      path === '/catalog/categories' ? Promise.resolve({ data: CATALOG, error: undefined, response: new Response(null, { status: 200 }) }) : new Promise(() => {}),
    )
    setup(product({ suggestions: suggested }))
    await waitFor(() => expect(screen.getAllByTestId('category-candidate-mapping')).toHaveLength(2))
    const [kurta, tees] = screen.getAllByTestId('category-candidate-mapping')
    expect(kurta!.textContent).toBe('On Amazon: Kurta (KURTA) · On Flipkart: Kurta')
    expect(tees!.textContent).toBe('On Amazon: Shirt (SHIRT) · On Flipkart: T-shirt')
    expect(screen.queryByTestId('category-other-mapping')).toBeNull()
    await userEvent.click(screen.getByTestId('suggest-other-p1-trigger'))
    await userEvent.click(screen.getByRole('option', { name: 'T-shirts' }))
    expect(screen.getByTestId('category-other-mapping').textContent).toBe('On Amazon: Shirt (SHIRT) · On Flipkart: T-shirt')
  })

  it('client item 5: shows no product type line while the catalog has not loaded', () => {
    setup(product({ suggestions: suggested }))
    expect(screen.queryByTestId('category-candidate-mapping')).toBeNull()
  })

  it('asks Kuinn on request and follows the product while it reads', async () => {
    post.mockResolvedValue({ data: { product_id: 'p1', status: 'queued', job_id: 'j1' }, error: undefined, response: new Response('{}', { status: 202 }) })
    setup(product())
    await userEvent.click(screen.getByTestId('category-ask'))
    expect(post.mock.calls[0]![0]).toBe('/products/{product_id}/category-suggestion')
    expect(post.mock.calls[0]![1].params.header['Idempotency-Key']).toBeTruthy()
    await waitFor(() => expect(screen.getByTestId('category-suggestion-waiting')).toBeTruthy())
  })

  it('says so when Kuinn has no confident answer, and offers a retry only after a failure', () => {
    setup(product({ suggestions: { category: { not_listed: false, status: 'failed' } } }))
    expect(screen.getByTestId('category-suggestion').dataset.view).toBe('none')
    expect(screen.getByTestId('category-ask').textContent).toBe('Try again')
    cleanup()
    setup(product({ suggestions: { category: { not_listed: false, status: 'unavailable' } } }))
    expect(screen.queryByTestId('category-ask')).toBeNull()
  })
})

describe('the seller’s own words on the suggestion card', () => {
  const answer = (items: unknown) => get.mockImplementation((path: string) => (path === '/catalog/categories' ? Promise.resolve({ data: { items }, error: undefined, response: new Response(null, { status: 200 }) }) : new Promise(() => {})))
  const type = async (text: string) => {
    await userEvent.click(screen.getByRole('combobox', { name: /category/i }))
    await userEvent.type(screen.getByRole('combobox', { name: 'Categories' }), text)
  }

  it('saves them, and stops on words that can’t be saved', async () => {
    answer(CATALOG_ON)
    setup(product({ suggestions: suggested }))
    await screen.findByText('Or pick another category, or type your own.')
    await type('t')
    await userEvent.click(screen.getByTestId('category-own-words'))
    expect(document.body.textContent).toContain('Use at least 2 letters or numbers, for example tank tops.')
    expect((screen.getByTestId('category-choose') as HTMLButtonElement).disabled).toBe(true)
    await type('tank tops')
    await userEvent.click(screen.getByTestId('category-own-words'))
    expect(screen.getByTestId('category-choose').textContent).toBe('Save Tank tops')
    await userEvent.click(screen.getByTestId('category-choose'))
    expect(mutate.mock.calls[0]![0]).toEqual({ body: { category: 'other_clothing', product_type: 'tank_tops' }, etag: '"e1"' })
    expect(document.body.textContent).not.toMatch(NEVER_SHOWN)
  })

  it('offers nothing new while the switch is off', async () => {
    answer(CATALOG_OFF)
    setup(product({ suggestions: suggested }))
    await waitFor(() => expect(get).toHaveBeenCalled())
    await type('tank tops')
    expect(screen.queryByTestId('category-own-words')).toBeNull()
    expect(screen.getByText('Or pick another category.')).toBeTruthy()
  })

  it.each([
    ['on', CATALOG_ON, 'None of our categories fit this yet. Type your own words in the category box.'],
    ['off', CATALOG_OFF, 'None of our categories fit this yet. Pick the closest, or leave the category empty for now.'],
  ])('says what to do when no category fits (%s)', async (_, items, words) => {
    answer(items)
    setup(product({ suggestions: { category: { ...suggested.category, not_listed: true } } }))
    await waitFor(() => expect(screen.getByTestId('category-suggestion-doubt').textContent).toBe(words))
  })

  it('keeps long words inside the card: the button wraps them and the field may shrink', async () => {
    answer(CATALOG_ON)
    setup(product({ suggestions: suggested }))
    await screen.findByText('Or pick another category, or type your own.')
    await type('Womens ribbed cotton racerback tank tops with built in bra')
    await userEvent.click(screen.getByTestId('category-own-words'))
    const save = screen.getByTestId('category-choose')
    expect(save.textContent).toBe('Save Womens ribbed cotton racerback tank tops with built in bra')
    expect(save.className).toContain('whitespace-normal')
    expect(save.className).not.toMatch(/(^|\s)(whitespace-nowrap|h-9|max-sm:h-11)(\s|$)/)
    expect(screen.getByTestId('category-suggestion-field').className).toContain('min-w-0')
  })
})
