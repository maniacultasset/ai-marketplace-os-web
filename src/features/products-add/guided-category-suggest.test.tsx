import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUILT } from '@/api/capabilities'
import { TooltipProvider } from '@/components/ui/tooltip'
import { CATALOG_OFF, CATALOG_OLD, CATALOG_ON, NEVER_SHOWN } from '@/test/other-clothing'
import { forgetPage } from '@/test/forget-page'
import { signInAs } from '@/test/forget-page'
import { emptyGuided, type GuidedValues } from './guided-model'

// cmdk (the category search) measures its list; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver


vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/auth', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth')>()),
  useSession: () => ({ tenantId: 't1', userId: 'u1' }),
  useMe: () => ({ data: undefined }),
}))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => () => true }))
let aiPaused = false
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => aiPaused }))
vi.mock('@/features/marketplaces/api', async (orig) => ({
  ...(await orig<object>()),
  useCurrentMarketplaceAccounts: () => ({ data: { live: { amazon: null, flipkart: null } }, error: null }),
}))
let suggestOn = false
let lampsOn = false
vi.mock('@/features/assist/flags', async (orig) => ({
  ...(await orig<object>()),
  useCategorySuggestEnabled: () => suggestOn,
  useLampsEnabled: () => ({ enabled: lampsOn, pending: false }),
}))
let requestsOn = false
vi.mock('@/features/category-requests/api', async (orig) => ({
  ...(await orig<object>()),
  useCategoryRequestsEnabled: () => requestsOn,
}))
let amazonPaused = false
vi.mock('@/features/brand/api', async (orig) => ({
  ...(await orig<object>()),
  useAmazonPublishing: () => ({ paused: amazonPaused, known: true }),
}))
const get = vi.fn((_path: string, _init?: unknown): Promise<unknown> => new Promise(() => {}))
const post = vi.fn((_path: string): Promise<unknown> => new Promise(() => {}))
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { GET: (path: string, init?: unknown) => get(path, init), POST: (path: string) => post(path) },
}))

/** The backend's answer for a category nobody chose yet: facts and extras, no template levels. */
const UNCATEGORIZED = {
  category: 'uncategorized',
  amazon: ['brand_name', 'country_of_origin', 'identifier', 'manufacturer', 'mrp', 'package_dimensions', 'package_weight', 'selling_price'],
  flipkart: ['country_of_origin', 'hsn_code', 'manufacturer', 'mrp', 'package_dimensions', 'package_weight', 'selling_price'],
  photo_views: [],
  levels: { amazon: {}, flipkart: {} },
}
const ok = (data: unknown) => Promise.resolve({ data, error: undefined, response: new Response(null, { status: 200 }) })
const requirementsAsked = () =>
  get.mock.calls.filter(([path]) => path === '/catalog/requirements').map(([, init]) => (init as { params: { query: { category: string } } }).params.query.category)

const { GuidedForm } = await import('./guided-form')
const { QUIET_MS } = await import('./use-late-press')
// No person is this fast: guided-press.test.tsx has the real times.
Object.assign(QUIET_MS, { pressed: 0, moved: 0, last: 0 })

const draft = (values: Partial<GuidedValues>) => localStorage.setItem('la.guided-draft.t1.u1', JSON.stringify({ values: { ...emptyGuided(), title: 'Tee', sku: 'T-1', ...values }, savedAt: '2026-12-24T10:00:00Z' }))

function setup(listOn: ('amazon' | 'flipkart')[] = [], step?: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <GuidedForm listOn={listOn} step={step} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  signInAs('t1')
  suggestOn = false
  aiPaused = false
  lampsOn = false
  requestsOn = false
  amazonPaused = false
  BUILT['listings.publish'] = true
  get.mockReset()
  post.mockReset()
  post.mockImplementation(() => new Promise(() => {}))
  get.mockImplementation(() => new Promise(() => {}))
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(() => {
  cleanup()
  // A save that a test leaves without its answer would go on into the next one.
  forgetPage()
})

describe('Guided form category (SI14)', () => {
  const notSure = () => screen.getByTestId('g-not-sure')

  it('offers no lamps while their switch is off', async () => {
    setup()
    await userEvent.click(screen.getByTestId('g-category-trigger'))
    expect(screen.queryByRole('option', { name: 'Lamps' })).toBeNull()
    expect(screen.getByRole('option', { name: 'T-shirts' })).toBeTruthy()
  })

  it('"I am not sure" lets Kuinn suggest a type after the save, says what follows, and can be taken back', async () => {
    suggestOn = true
    lampsOn = true
    setup()
    await userEvent.click(notSure())
    expect(notSure().getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('g-category-trigger').textContent).toContain('I am not sure')
    expect(document.body.textContent).toContain('Kuinn suggests a type after you save. Writing starts once you choose it.')
    await userEvent.click(notSure())
    expect(notSure().getAttribute('aria-pressed')).toBe('false')
    await userEvent.click(screen.getByTestId('g-category-trigger'))
    await userEvent.click(screen.getByRole('option', { name: 'Lamps' }))
    expect(screen.queryByTestId('g-not-sure')).toBeNull()
  })

  it('"I am not sure" still saves without a type while Kuinn cannot suggest one, and asks for no request', async () => {
    requestsOn = true
    setup()
    await userEvent.click(notSure())
    expect(notSure().getAttribute('aria-pressed')).toBe('true')
    expect(document.body.textContent).toContain('You can save it now. Writing starts once a type is chosen.')
    expect(screen.queryByLabelText(/Tell us your category/)).toBeNull()
  })

  it('client item 4: with "I am not sure" on, reads the needs known without a category before save', async () => {
    suggestOn = true
    get.mockImplementation((path: string) => (path === '/catalog/requirements' ? ok(UNCATEGORIZED) : new Promise(() => {})))
    setup(['amazon', 'flipkart'])
    expect(requirementsAsked()).toEqual([])
    await userEvent.click(notSure())
    expect(requirementsAsked()).toEqual(['uncategorized'])
    // choosing a category asks again, for that category's own needs
    await userEvent.click(screen.getByTestId('g-category-trigger'))
    await userEvent.click(screen.getByRole('option', { name: 'T-shirts' }))
    expect(requirementsAsked()).toEqual(['uncategorized', 'tshirts'])
    cleanup()
    draft({ kuinnSuggests: true })
    setup(['amazon', 'flipkart'], 'check')
    expect(await screen.findByRole('button', { name: 'Add: Made in' })).toBeTruthy()
  })
})

describe('Guided form: ticked before it is connected', () => {
  const line = () => screen.getByTestId('guided-connect-later-amazon').textContent

  it('says a draft can be written now only while one can start', () => {
    suggestOn = true
    draft({ category: 'tshirts' })
    setup(['amazon'], 'check')
    expect(line()).toMatch(/^You can add products before you connect Amazon\. Sending needs a connection\./)
    // The product then saves with no category, so no draft starts until one is chosen.
    for (const unknown of [{ kuinnSuggests: true }, { notListed: true }]) {
      cleanup()
      draft(unknown)
      setup(['amazon'], 'check')
      expect(line()).toMatch(/^Amazon is ticked\. Choose a category after you save, then ask for the listing\. You connect Amazon before it is sent\./)
      expect(screen.getByTestId('guided-send').textContent).toBe('Save product')
      expect(screen.getByTestId('cannot-write').textContent).toBe('Kuinn writes once the product has a type.')
    }
  })

  it('says AI drafting is paused, as the button does', () => {
    aiPaused = true
    draft({ category: 'tshirts' })
    setup(['amazon'], 'check')
    expect(line()).toMatch(/^Amazon is ticked\. AI is paused, so ask for the listing once it is back\./)
    expect(screen.getByTestId('guided-send').textContent).toBe('Save product')
  })
})

describe('W3C-43: "My category isn’t here" request input', () => {
  const pickNotListed = async () => {
    await userEvent.click(await screen.findByTestId('g-category-trigger'))
    await userEvent.click(await screen.findByTestId('category-not-listed'))
  }

  it('offers the request input once the seller says the category isn’t here, while requests are on', async () => {
    requestsOn = true
    setup()
    expect(screen.queryByLabelText(/Tell us your category/)).toBeNull()
    await pickNotListed()
    expect(await screen.findByLabelText(/Tell us your category/)).toBeTruthy()
    expect(screen.getByTestId('g-category-not-listed-note')).toBeTruthy()
  })

  it('puts the input away once a category is picked', async () => {
    requestsOn = true
    setup()
    await pickNotListed()
    expect(await screen.findByTestId('g-category-request')).toBeTruthy()
    await userEvent.click(screen.getByTestId('g-category-trigger'))
    await userEvent.click(await screen.findByRole('option', { name: 'T-shirts' }))
    expect(screen.queryByTestId('g-category-request')).toBeNull()
    expect(screen.queryByLabelText(/Tell us your category/)).toBeNull()
  })

  it('shows no input while requests are off', async () => {
    setup()
    await pickNotListed()
    expect(screen.getByTestId('g-category-not-listed-note')).toBeTruthy()
    expect(screen.queryByLabelText(/Tell us your category/)).toBeNull()
  })
})

describe('W3C-42: the category\'s publish label in the guided form', () => {
  const amazon = (support_level: string, publishable: boolean) => [{ marketplace: 'amazon', product_type: 'X', product_type_name: 'X', template_version: 3, support_level, publishable }]
  const CATALOG = {
    suggest_enabled: false,
    items: [
      { category: 'tshirts', label: 'T-shirts', enabled: true, group: 'topwear', availability: 'draft', marketplaces: amazon('api_validated', false) },
      { category: 'ethnic_wear_kurta_sets', label: 'Kurta sets', enabled: true, group: 'ethnic', availability: 'draft', marketplaces: amazon('api_validated', false) },
      { category: 'jeans', label: 'Jeans', enabled: true, group: 'bottomwear', availability: 'available', marketplaces: amazon('live_tested', true) },
    ],
  }
  const pick = async (name: string) => {
    await userEvent.click(await screen.findByTestId('g-category-trigger'))
    // An available category reads its quiet word too ("Jeans Detailed checks").
    await userEvent.click(await screen.findByRole('option', { name: new RegExp(`^${name}`) }))
  }
  beforeEach(() => {
    get.mockImplementation((path: string) => (path === '/catalog/categories' ? ok(CATALOG) : new Promise(() => {})))
  })

  it.each([
    ['open', false],
    ['paused', true],
  ])('shows no label for Amazon T-shirts or kurta while Amazon publishing is %s', async (_, paused) => {
    amazonPaused = paused
    setup(['amazon'])
    for (const name of ['T-shirts', 'Kurta sets', 'Jeans']) {
      await pick(name)
      expect(screen.queryByTestId('g-category-publish')).toBeNull()
    }
  })

  it('shows "Draft and score only" for a not-publishable category only where publishing is not built', async () => {
    BUILT['listings.publish'] = false
    setup(['amazon'])
    await pick('T-shirts')
    expect((await screen.findByTestId('g-category-publish')).textContent).toBe('Draft and score only on Amazon for now')
    await pick('Jeans')
    expect(screen.queryByTestId('g-category-publish')).toBeNull()
  })
})

describe('the seller’s own words in the add form', () => {
  const withCatalog = (items: unknown) => get.mockImplementation((path: string) => (path === '/catalog/categories' ? ok({ items }) : new Promise(() => {})))
  const search = () => screen.getByRole('combobox', { name: 'Categories' })

  it('takes them as the category, and replaces the request box', async () => {
    requestsOn = true
    withCatalog(CATALOG_ON)
    setup()
    await userEvent.click(screen.getByTestId('g-category-trigger'))
    await screen.findByTestId('category-own-words-hint')
    expect(screen.queryByTestId('category-not-listed')).toBeNull()
    await userEvent.type(search(), 'tank tops')
    await userEvent.click(screen.getByTestId('category-own-words'))
    expect(screen.getByTestId('g-category-trigger').textContent).toBe('Tank tops')
    expect(screen.queryByLabelText(/Tell us your category/)).toBeNull()
    expect(document.body.textContent).not.toMatch(NEVER_SHOWN)
    // Another category drops the words.
    await userEvent.click(screen.getByTestId('g-category-trigger'))
    await userEvent.click(screen.getByRole('option', { name: 'Jeans' }))
    expect(screen.getByTestId('g-category-trigger').textContent).toBe('Jeans')
  })

  it.each([['off', CATALOG_OFF], ['older server', CATALOG_OLD]])('keeps "My category isn’t here" and its request box (%s)', async (_, items) => {
    requestsOn = true
    withCatalog(items)
    setup()
    await waitFor(() => expect(get.mock.calls.some(([p]) => p === '/catalog/categories')).toBe(true))
    await userEvent.click(screen.getByTestId('g-category-trigger'))
    await userEvent.type(search(), 'tank tops')
    expect(screen.queryByTestId('category-own-words')).toBeNull()
    await userEvent.click(screen.getByTestId('category-not-listed'))
    expect(await screen.findByLabelText(/Tell us your category/)).toBeTruthy()
  })

  it.each([
    ['on', CATALOG_ON, 'None of our categories fit this yet. Type your own words in the category box.', false],
    ['off', CATALOG_OFF, 'None of our categories fit this yet. Pick the closest, or leave the category empty for now.', true],
  ])('Suggest finds no category: says what to do next (%s)', async (_, items, words, notListedButton) => {
    suggestOn = true
    withCatalog(items)
    post.mockImplementation((path: string) =>
      path === '/catalog/category-suggestions'
        ? ok({ suggestion_id: 's1', status: 'suggested', not_listed: true, looks_like: null, candidates: [{ category: 'tshirts', label: 'T-shirts', confidence: 0.4, rationale: 'Cotton top.', unsure: true }] })
        : new Promise(() => {}),
    )
    localStorage.setItem('la.guided-draft.t1.u1', JSON.stringify({ values: { sku: 'TT-1', title: 'Ribbed tank top' }, savedAt: '2026-12-01T09:00:00Z' }))
    setup()
    await userEvent.click(screen.getByTestId('category-suggest-ask'))
    const doubt = await screen.findByTestId('category-suggest-doubt')
    await waitFor(() => expect(doubt.querySelector('p')!.textContent).toBe(words))
    expect(!!screen.queryByTestId('category-suggest-not-listed')).toBe(notListedButton)
  })

  it.each([
    ['on', CATALOG_ON],
    ['off', CATALOG_OFF],
  ])('a kept draft with "My category isn’t here" (%s)', async (state, items) => {
    withCatalog(items)
    localStorage.setItem('la.guided-draft.t1.u1', JSON.stringify({ values: { sku: 'TT-1', title: 'Ribbed tank top', category: '', notListed: true }, savedAt: '2026-12-01T09:00:00Z' }))
    setup()
    const trigger = screen.getByTestId('g-category-trigger')
    await userEvent.click(trigger)
    if (state === 'on') {
      // Own words took that choice's place: the category is asked for again.
      await screen.findByTestId('category-own-words-hint')
      expect(trigger.textContent).toBe('Choose a type')
      expect(screen.queryByTestId('g-category-not-listed-note')).toBeNull()
      // Nothing suggests a type here, so "I am not sure" would lead nowhere.
      expect(screen.queryByTestId('g-not-sure')).toBeNull()
    } else {
      await waitFor(() => expect(get.mock.calls.some(([p]) => p === '/catalog/categories')).toBe(true))
      expect(trigger.textContent).toBe('My category isn’t here')
      expect(screen.getByTestId('g-category-not-listed-note')).toBeTruthy()
    }
  })
})
