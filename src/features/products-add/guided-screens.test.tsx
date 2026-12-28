import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Requirements } from '@/features/products/needs'
import { forgetPage } from '@/test/forget-page'
import { signInAs } from '@/test/forget-page'
import type { Marketplace } from './catalog-model'
import { emptyGuided, toProductCreate, type GuidedValues } from './guided-model'
import { MOVE_ON_MS } from './use-move-on'

// cmdk (the category search) measures its list; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

/** The add form, one screen at a time: what each asks, when it goes on, and that nothing is lost on the way. */

const s = vi.hoisted(() => ({ navigate: vi.fn(), mayWrite: true, aiPaused: false, suggestOn: false, requestsOn: false }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => s.navigate,
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<object>()), useSession: () => ({ tenantId: 't1', userId: 'u1' }), useMe: () => ({ data: undefined }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<object>()), useCan: () => (perm: string) => perm !== 'listing:generate' || s.mayWrite }))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => s.aiPaused }))
vi.mock('@/features/assist/flags', async (orig) => ({ ...(await orig<object>()), useCategorySuggestEnabled: () => s.suggestOn, useLampsEnabled: () => ({ enabled: true, pending: false }) }))
vi.mock('@/features/marketplaces/api', async (orig) => ({ ...(await orig<object>()), useCurrentMarketplaceAccounts: () => ({ data: { live: { amazon: { status: 'active' }, flipkart: { status: 'active' } } }, error: null }) }))
vi.mock('@/features/category-requests/api', async (orig) => ({ ...(await orig<object>()), useCategoryRequestsEnabled: () => s.requestsOn }))
/** How long reading a photo takes. */
const photo = vi.hoisted(() => ({ ms: 0 }))
vi.mock('@/features/analytics-images/images/report', async (orig) => ({ ...(await orig<object>()), checkImageReadable: () => new Promise((r) => setTimeout(r, photo.ms, null)) }))
vi.mock('@/features/analytics-images/images/upload', async (orig) => ({
  ...(await orig<object>()),
  stageImageForNewProduct: () => Promise.resolve({ productId: 'minted', storageKey: 'k' }),
  uploadImage: () => Promise.resolve({}),
}))

type Init = { body?: Record<string, unknown> }
let requirements: Requirements | 'fail' | null = null
let maker: object | 'fail' | null = null
let sku: () => Promise<unknown>
let catalog: object[] | null = null
/** What the SKU check answers. */
let lookup: ((sku: string) => Promise<unknown>) | null = null
const ok = (data: unknown) => Promise.resolve({ data, error: undefined, response: new Response(null, { status: 200, headers: { ETag: '"1"' } }) })
const refuse = (status: number) => Promise.resolve({ data: undefined, error: { error: { type: 'INTERNAL', status, message: 'x', details: [] } }, response: new Response(null, { status }) })
const never = () => new Promise(() => {})
const post = vi.fn<(path: string, init: Init) => Promise<unknown>>()
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<object>()),
  api: {
    GET: (path: string, init?: { params?: { query?: { sku?: string } } }) => {
      if (path === '/catalog/requirements' && requirements) return requirements === 'fail' ? refuse(500) : ok(requirements)
      if (path === '/catalog/categories' && catalog) return ok({ suggest_enabled: false, items: catalog })
      if (path === '/brand-profile' && maker) return maker === 'fail' ? refuse(500) : ok({ default_manufacturer: maker })
      if (path === '/skus/availability' && lookup) return lookup(init!.params!.query!.sku!)
      if (path === '/skus/availability') return ok({ sku: 'x', available: true, product_id: null, title: null, is_variant: false, deleted: false })
      if (path === '/products') return ok({ data: [], page: { has_more: false, next_cursor: null } })
      return never()
    },
    POST: (path: string, init: Init) => post(path, init),
  },
}))

const { GuidedForm } = await import('./guided-form')
const { QUIET_MS } = await import('./use-late-press')
// No person is this fast: guided-press.test.tsx has the real times.
Object.assign(QUIET_MS, { pressed: 0, moved: 0, last: 0 })

const req = (over: Partial<Requirements> = {}) => ({ category: 'tshirts', amazon: [], flipkart: [], photo_views: [], levels: { amazon: {}, flipkart: {} }, ...over }) as unknown as Requirements
const KEPT: Partial<GuidedValues> = { title: 'Blue tee', sku: 'T-1', category: 'tshirts' }
const keep = (values: Partial<GuidedValues>) => localStorage.setItem('la.guided-draft.t1.u1', JSON.stringify({ values: { ...emptyGuided(), ...values }, savedAt: '2026-12-24T10:00:00Z' }))

/** The address, as the route keeps it. */
let address: (string | undefined)[] = []
let goTo: (step: string | undefined) => void
type Open = { step?: string; photosFirst?: boolean; listOn?: ('amazon' | 'flipkart')[]; pending?: boolean }
function Page({ step: first, photosFirst, listOn: ticked = ['amazon'], pending }: Open) {
  const [step, setStep] = useState(first)
  const [listOn, setListOn] = useState<Marketplace[]>(ticked)
  useEffect(() => {
    goTo = setStep
  }, [])
  return (
    <GuidedForm
      listOn={listOn}
      listOnPending={pending}
      onListOn={setListOn}
      photosFirst={photosFirst}
      step={step}
      onStep={(next, { replace }) => {
        address = replace ? [...address.slice(0, -1), next ?? undefined] : [...address, next ?? undefined]
        setStep(next ?? undefined)
      }}
    />
  )
}
function open(props: Open = {}) {
  address = [props.step]
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <Page {...props} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

const title = () => screen.getByRole('heading', { level: 1 }).textContent
const box = (id: string) => document.getElementById(id) as HTMLInputElement
const press = (id: string) => userEvent.click(screen.getByTestId(id))
const next = () => press('guided-step')
const back = () => press('guided-back')
const calls = (path: string) => post.mock.calls.filter(([p]) => p === path)
/** Longer than the pause before a screen goes on by itself. */
const pause = () => act(() => new Promise((r) => setTimeout(r, MOVE_ON_MS + 80)))
const pick = async (trigger: string, option: string) => {
  await userEvent.click(box(trigger))
  await userEvent.click(await screen.findByRole('option', { name: option }))
}
const chooseType = async (name = 'T-shirts') => {
  await press('g-category-trigger')
  await userEvent.click(await screen.findByRole('option', { name: new RegExp(`^${name}`) }))
}
const jpg = (name: string) => new File([name], name, { type: 'image/jpeg', lastModified: 1 })

beforeEach(() => {
  localStorage.clear()
  signInAs('t1')
  Object.assign(s, { mayWrite: true, aiPaused: false, suggestOn: false, requestsOn: false })
  s.navigate.mockReset()
  requirements = null
  maker = null
  catalog = null
  lookup = null
  photo.ms = 0
  sku = () => ok({ sku: 'TS-0001' })
  post.mockReset().mockImplementation((path, init) => {
    if (path === '/skus/suggestion') return sku()
    if (path === '/products') return ok({ id: 'p1', created_at: new Date().toISOString(), image_details: [], parent_product_id: null, ...init.body })
    if (path === '/listings/generate') return ok({ job_id: 'j1', listing_id: 'l1', poll_url: '/x', status: 'queued', estimated_duration_seconds: 30, waiting_for_slot: false })
    return never()
  })
  URL.createObjectURL = () => 'blob:x'
  URL.revokeObjectURL = () => {}
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(() => {
  cleanup()
  forgetPage()
})

const FULL: GuidedValues = {
  ...emptyGuided(),
  title: 'Relaxed cargo jeans',
  sku: 'CJ-1',
  category: 'jeans',
  styleNumber: 'ST-9',
  gender: 'men',
  ownBrand: true,
  brandName: 'North Row',
  attrs: { color: 'Blue', style: 'Cargo', fit: 'Relaxed', rise: 'Mid', fabric_type: 'Denim', wash_care: 'Machine wash cold', iron_care: 'Warm iron', neckline: 'kept from another type' },
  composition: [
    { fibre: 'Cotton', percent: '98' },
    { fibre: 'Elastane', percent: '2' },
  ],
  extra: [{ key: 'Occasion', value: 'Casual' }],
  mrp: '2499',
  sellingPrice: '1799',
  hsn: '620342',
  country: 'IN',
  barcode: { ...emptyGuided().barcode, value: '4006381333931' },
  pkg: { ...emptyGuided().pkg, length: '30', breadth: '25', height: '4', weight: '650' },
  item: { ...emptyGuided().item, length: '100', breadth: '40', height: '2', weight: '600' },
}

describe('the screens', () => {
  const WAYS = {
    photos: ['Add your photos', 'What is it?', 'What does it cost?', 'What is on the label?', 'Which sizes do you sell?', 'How is it packed?', 'Check and finish'],
    'by hand': ['What is it?', 'What does it look like?', 'What does it cost?', 'What is on the label?', 'Which sizes do you sell?', 'How is it packed?', 'Do you have photos yet?', 'Check and finish'],
  }

  it.each(Object.entries(WAYS))('%s: one title at a time, no list of sections and no side panel', async (way, titles) => {
    keep(KEPT)
    open({ photosFirst: way === 'photos' })
    const seen = [title()]
    for (let i = 0; i < 8 && title() !== 'Check and finish'; i++) {
      expect(screen.queryByRole('navigation')).toBeNull()
      expect(screen.queryByRole('complementary')).toBeNull()
      expect(document.body.textContent).not.toMatch(/Before you save|Section \d|Needed to save|Needed for/)
      expect(document.getElementById('g-progress')!.textContent).toBe(`Step ${seen.length} of ${titles.length - 1}`)
      await next()
      seen.push(title())
    }
    expect(seen).toEqual(titles)
    expect(calls('/products')).toHaveLength(0)
  })

  it.each([true, false])('a full draft of the form before goes through every screen and is sent whole (photos first: %s)', async (photosFirst) => {
    keep(FULL)
    open({ photosFirst })
    for (let i = 0; i < 8 && title() !== 'Check and finish'; i++) await next()
    expect(title()).toBe('Check and finish')
    window.dispatchEvent(new Event('pagehide'))
    expect(JSON.parse(localStorage.getItem('la.guided-draft.t1.u1')!).values).toEqual(FULL)
    await press('guided-send')
    await waitFor(() => expect(calls('/products')).toHaveLength(1))
    const { id: _id, ...body } = calls('/products')[0]![1].body as Record<string, unknown> & { id?: string }
    expect(body).toEqual(toProductCreate(FULL))
  })

  it('"Skip" is on every screen but the name and the last; "Skip the rest" goes to the last one', async () => {
    open()
    expect(screen.queryByTestId('guided-skip')).toBeNull()
    expect(screen.queryByTestId('guided-skip-rest')).toBeNull()
    cleanup()
    keep(KEPT)
    open({ step: 'look' })
    await press('guided-skip')
    expect(title()).toBe('What does it cost?')
    await press('guided-skip-rest')
    expect(title()).toBe('Check and finish')
    expect(screen.queryByTestId('guided-skip')).toBeNull()
  })

  it('"Made in" starts empty, and the brand’s maker and the tax code of the type wait on one line each', async () => {
    maker = { legal_name: 'Asha Mills', address_line1: '4 Mill Road', city: 'Surat', state: 'GJ', pincode: '395001', country: 'IN' }
    open({ step: 'what' })
    await userEvent.type(box('g-title'), 'Blue tee')
    await chooseType()
    await next()
    await waitFor(() => expect(title()).toBe('What does it look like?'))
    act(() => goTo('pack'))
    expect(box('g-country').textContent).not.toContain('India')
    await waitFor(() => expect(screen.getByTestId('maker').textContent).toBe('Maker Asha Mills, from your brand'))
    expect(screen.getByTestId('maker').getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByTestId('tax-code').textContent).toMatch(/^Tax code \d+, from the type$/)
    await press('maker')
    await userEvent.click(screen.getByRole('button', { name: 'Change' }))
    expect(box('g-mfr-legal_name')).toBeTruthy()
  })

  it('a brand with no maker, or one that did not load, is filled in here: no link leaves the form', async () => {
    maker = 'fail'
    keep(KEPT)
    open({ step: 'pack' })
    expect(await screen.findByText('Couldn’t load your brand’s maker. Try again, or enter it here.')).toBeTruthy()
    expect(document.body.textContent).not.toContain('has no maker')
    expect(screen.queryByRole('link')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Enter it here' }))
    expect(box('g-mfr-legal_name')).toBeTruthy()
  })
})

describe('Next', () => {
  it('stays on an empty name, and on no type, each with one line; leaving a box never turns it red', async () => {
    open()
    await userEvent.click(box('g-title'))
    await userEvent.tab()
    expect(box('g-title').getAttribute('aria-invalid')).toBeNull()
    expect(screen.queryAllByRole('alert').map((a) => a.textContent).join('')).toBe('')
    await next()
    expect(title()).toBe('What is it?')
    expect(document.activeElement).toBe(box('g-title'))
    expect(box('g-title').getAttribute('aria-invalid')).toBe('true')
    await userEvent.type(box('g-title'), 'Blue tee')
    await next()
    expect(title()).toBe('What is it?')
    expect(screen.getByText('Pick a type, or tap I am not sure.')).toBeTruthy()
    expect(calls('/skus/suggestion')).toHaveLength(0)
  })

  it('makes the SKU once, also when pressed twice, and says so when the person comes back', async () => {
    open()
    await userEvent.type(box('g-title'), 'Blue tee')
    await chooseType()
    act(() => {
      screen.getByTestId('guided-step').click()
      screen.getByTestId('guided-step').click()
    })
    await waitFor(() => expect(title()).toBe('What does it look like?'))
    expect(calls('/skus/suggestion')).toHaveLength(1)
    await back()
    expect(screen.getByTestId('sku-line').textContent).toBe('SKU made for you: TS-0001 Change')
    await next()
    expect(calls('/skus/suggestion')).toHaveLength(1)
  })

  it('a SKU that cannot be made opens its box, and the person types one', async () => {
    sku = () => refuse(500)
    open()
    await userEvent.type(box('g-title'), 'Blue tee')
    await chooseType()
    await next()
    await waitFor(() => expect(document.activeElement).toBe(box('g-sku')))
    expect(title()).toBe('What is it?')
    await userEvent.type(box('g-sku'), 'MY-1')
    await next()
    expect(title()).toBe('What does it look like?')
  })

  it.each([
    ['label', { composition: [{ fibre: 'Cotton', percent: '60' }] }],
    ['price', { mrp: '100', sellingPrice: '200' }],
    ['pack', { pkg: { ...emptyGuided().pkg, length: '30' } }],
    ['sizes', { barcode: { ...emptyGuided().barcode, value: '123' } }],
  ])('Skip and "Skip the rest" stay on a wrong or half filled %s screen too', async (step, wrong) => {
    keep({ ...KEPT, ...wrong })
    open({ step })
    const here = title()
    for (const way of ['guided-skip', 'guided-skip-rest', 'guided-step']) {
      if (!screen.queryByTestId(way)) continue
      await press(way)
      expect(title()).toBe(here)
      expect(screen.getAllByRole('alert').length).toBeGreaterThan(0)
    }
  })

  it('stops once on words for a missing type that nobody sent', async () => {
    s.requestsOn = true
    open()
    await userEvent.type(box('g-title'), 'Blue tee')
    await press('g-category-trigger')
    await press('category-not-listed')
    await userEvent.type(await screen.findByLabelText(/Tell us your category/), 'Tank tops')
    await next()
    expect(title()).toBe('What is it?')
    expect(screen.getByTestId('unsent-words').textContent).toContain('Send these words, or leave them out?')
    await next()
    await waitFor(() => expect(title()).toBe('What does it look like?'))
  })

  it('Back keeps every answer, and leaves from the first screen', async () => {
    keep(KEPT)
    open()
    await next()
    await userEvent.type(box('g-attr-fit'), 'Slim')
    await back()
    expect(box('g-title').value).toBe('Blue tee')
    await next()
    expect(box('g-attr-fit').value).toBe('Slim')
    await back()
    await back()
    expect(s.navigate).toHaveBeenCalledWith({ to: '/add' })
  })

  it('moves focus to the new title, which says where the person is', async () => {
    keep(KEPT)
    open()
    await next()
    const h = screen.getByRole('heading', { level: 1 })
    expect(document.activeElement).toBe(h)
    expect(document.getElementById(h.getAttribute('aria-describedby')!)!.textContent).toBe('Step 2 of 7')
  })
})

describe('the type', () => {
  const row = (category: string, label: string, enabled = true) => ({ category, label, enabled, group: 'bottomwear', availability: 'available', marketplaces: [] })

  it('a kept type that is no longer offered is asked again, and the other answers stay', async () => {
    catalog = [row('jeans', 'Jeans'), row('tshirts', 'T-shirts', false)]
    keep({ ...KEPT, mrp: '999' })
    open()
    await next()
    await waitFor(() => expect(box('g-category').getAttribute('aria-invalid')).toBe('true'))
    expect(title()).toBe('What is it?')
    await chooseType('Jeans')
    await next()
    await next()
    expect(box('g-mrp').value).toBe('999')
  })

  it('changed later: a suggested tax code follows it; typed tax code, care and SKU stay', async () => {
    keep({ ...KEPT, attrs: { wash_care: 'Cold wash' } })
    open()
    await chooseType('Jeans')
    window.dispatchEvent(new Event('pagehide'))
    const kept = () => JSON.parse(localStorage.getItem('la.guided-draft.t1.u1')!).values as GuidedValues
    expect(kept()).toMatchObject({ hsn: '6203', hsnSuggested: true, sku: 'T-1', attrs: { wash_care: 'Cold wash' } })
    cleanup()
    keep({ ...KEPT, hsn: '620342' })
    open()
    await chooseType('Jeans')
    window.dispatchEvent(new Event('pagehide'))
    expect(kept()).toMatchObject({ hsn: '620342', hsnSuggested: false, sku: 'T-1' })
  })
})

describe('the name and the other way', () => {
  it.each([['a Hindi name', 'नीली सूती जींस'], ['a very long name', 'Relaxed jeans '.repeat(35).trim()]])('%s goes on, and is shown whole at the end', async (_, name) => {
    keep({ ...KEPT, title: name })
    open()
    await next()
    expect(title()).toBe('What does it look like?')
    await press('guided-skip-rest')
    expect(screen.getByTestId('check-rows').textContent).toContain(name)
  })

  it('going back to the start and picking the other way keeps the answers', async () => {
    keep(KEPT)
    open()
    await next()
    await userEvent.type(box('g-attr-fit'), 'Slim')
    window.dispatchEvent(new Event('pagehide'))
    cleanup()
    open({ photosFirst: true })
    expect(title()).toBe('Add your photos')
    await next()
    expect(box('g-title').value).toBe('Blue tee')
    // Fit has a value, so its closed line is open here.
    expect(box('g-attr-fit').value).toBe('Slim')
  })

  it('only a photo of the size chart: the last screen says its sizes must be saved', async () => {
    requirements = req({ photo_views: ['front', 'size_chart'].map((view) => ({ view, label: view, slot: view === 'front' ? 'main' : view, role: null, requirement: 'required', why: '', amazon: 'required', flipkart: 'required' })) } as never)
    keep(KEPT)
    open({ step: 'photos' })
    await userEvent.upload(await screen.findByLabelText('Size chart photo file'), jpg('chart.jpg'))
    await waitFor(() => expect(within(screen.getByTestId('photo-slot-size_chart')).getByRole('img')).toBeTruthy())
    await next()
    expect(screen.getByRole('button', { name: 'Add: Size chart (save the sizes)' })).toBeTruthy()
  })
})

describe('the address', () => {
  it('each screen is one step back in the browser, and keeps the chosen photo', async () => {
    keep(KEPT)
    open({ photosFirst: true })
    await userEvent.upload(screen.getByLabelText('Front photo file'), jpg('front.jpg'))
    await screen.findByText('Ready')
    await next()
    expect(address).toEqual([undefined, 'what'])
    act(() => goTo(undefined))
    expect(title()).toBe('Add your photos')
    expect(screen.getByText('Ready')).toBeTruthy()
  })

  it.each([
    ['a screen that does not exist', 'nowhere', {}, 'What is it?'],
    ['a later screen with no draft', 'pack', {}, 'What is it?'],
    ['the label screen of a lamp', 'label', { ...KEPT, category: 'home_decor_lamps' }, 'What does it look like?'],
  ])('%s opens the first screen that needs an answer', async (_, step, kept, expected) => {
    keep(kept)
    open({ step })
    expect(title()).toBe(expected)
    await waitFor(() => expect(address).toHaveLength(1))
    expect(address[0]).not.toBe(step)
  })
})

describe('moving on by itself', () => {
  it('goes on after the last open question is answered by choosing, and makes the SKU on the way', async () => {
    requirements = req({ amazon: ['gender'] } as never)
    open()
    await userEvent.type(box('g-title'), 'Blue tee')
    await chooseType()
    await pause()
    // "Who is it for" is still open.
    expect(title()).toBe('What is it?')
    await pick('g-gender', 'Men')
    expect(title()).toBe('What is it?')
    await waitFor(() => expect(title()).toBe('What does it look like?'), { timeout: 1500 })
    expect(calls('/skus/suggestion')).toHaveLength(1)
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }))
  })

  it('never while typing: only Enter or Tab in the last box goes on', async () => {
    keep(KEPT)
    open()
    await next()
    await next()
    expect(title()).toBe('What does it cost?')
    await userEvent.type(box('g-mrp'), '999')
    await userEvent.type(box('g-selling_price'), '799')
    await pause()
    expect(title()).toBe('What does it cost?')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(title()).toBe('What is on the label?'), { timeout: 1500 })
  })

  it('not with an empty or a wrong answer on the screen', async () => {
    keep(KEPT)
    open()
    await next()
    await next()
    await userEvent.type(box('g-selling_price'), '799{Enter}')
    await pause()
    expect(title()).toBe('What does it cost?')
    await userEvent.type(box('g-mrp'), '100')
    await userEvent.type(box('g-selling_price'), '{Enter}')
    await pause()
    expect(title()).toBe('What does it cost?')
  })

  it('any key, tap or step into a box stops it', async () => {
    keep(KEPT)
    open()
    await next()
    await next()
    await userEvent.type(box('g-mrp'), '999')
    await userEvent.type(box('g-selling_price'), '799')
    for (const stop of [() => fireEvent.keyDown(document.body, { key: 'a' }), () => fireEvent.pointerDown(document.body), () => box('g-mrp').focus()]) {
      act(() => box('g-selling_price').focus())
      await userEvent.keyboard('{Enter}')
      await act(() => new Promise((r) => setTimeout(r, 60)))
      act(() => void stop())
      await pause()
      expect(title()).toBe('What does it cost?')
    }
  })

  it('never on a screen the person came back to, with Back or with Change', async () => {
    keep({ ...KEPT, mrp: '999', sellingPrice: '799' })
    open()
    await next()
    await next()
    await next()
    await back()
    act(() => box('g-selling_price').focus())
    await userEvent.keyboard('{Enter}')
    await pause()
    expect(title()).toBe('What does it cost?')
    cleanup()
    open({ step: 'check' })
    await userEvent.click(screen.getByRole('button', { name: 'Change Price' }))
    act(() => box('g-selling_price').focus())
    await userEvent.keyboard('{Enter}')
    await pause()
    expect(title()).toBe('What does it cost?')
    // "Done" goes back to the last screen.
    expect(screen.getByTestId('guided-step').textContent).toBe('Done')
    await next()
    expect(title()).toBe('Check and finish')
  })

  it('Enter on a wrong answer says what is wrong, as Next does, and stays', async () => {
    keep(KEPT)
    open()
    await next()
    await next()
    await userEvent.type(box('g-mrp'), '100')
    await userEvent.type(box('g-selling_price'), '200')
    expect(box('g-selling_price').getAttribute('aria-invalid')).toBeNull()
    await userEvent.keyboard('{Enter}')
    expect(box('g-selling_price').getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(box('g-selling_price'))
    await pause()
    expect(title()).toBe('What does it cost?')
  })

  it('the browser’s Back in the pause wins', async () => {
    keep(KEPT)
    open()
    await next()
    await next()
    await userEvent.type(box('g-mrp'), '999')
    await userEvent.type(box('g-selling_price'), '799{Enter}')
    await act(() => new Promise((r) => setTimeout(r, 100)))
    act(() => goTo('look'))
    await pause()
    expect(title()).toBe('What does it look like?')
  })

  it('a front photo that is read late does not move the screen opened meanwhile', async () => {
    photo.ms = 300
    keep({ ...KEPT, gender: 'women', attrs: { color: 'Blue', style: 'Casual' } })
    open({ photosFirst: true })
    await userEvent.upload(screen.getByLabelText('Front photo file'), jpg('front.jpg'))
    await next()
    expect(title()).toBe('What is it?')
    await act(() => new Promise((r) => setTimeout(r, 400)))
    await pause()
    expect(title()).toBe('What is it?')
  })

  it('leaving the page while the SKU is made opens nothing afterwards', async () => {
    let made = (_: unknown) => {}
    sku = () => new Promise((resolve) => (made = resolve))
    open()
    await userEvent.type(box('g-title'), 'Blue tee')
    await chooseType()
    await next()
    expect(calls('/skus/suggestion')).toHaveLength(1)
    cleanup()
    made(await ok({ sku: 'TS-0001' }))
    await new Promise((r) => setTimeout(r, 50))
    expect(address).toEqual([undefined])
  })

  it.each(['Tab', 'guided-step'])('a SKU another product has keeps the person here (%s)', async (way) => {
    lookup = (sku) => ok({ sku, available: false, product_id: 'p9', title: 'Old tee', is_variant: false, deleted: false })
    keep({ title: 'Blue tee', category: 'tshirts', gender: 'women' })
    open()
    await press('sku-change')
    await userEvent.type(box('g-sku'), 'KS-1')
    await screen.findByText(/KS-1 is already used by/)
    act(() => box('g-sku').focus())
    if (way === 'Tab') await userEvent.keyboard('{Tab}')
    else await press(way)
    await pause()
    expect(title()).toBe('What is it?')
  })

  it('a SKU still being looked up does not go on by itself; a free one does', async () => {
    lookup = never
    keep({ title: 'Blue tee', category: 'tshirts', gender: 'women' })
    open()
    await press('sku-change')
    await userEvent.type(box('g-sku'), 'KS-2{Enter}')
    await pause()
    expect(title()).toBe('What is it?')
    lookup = (sku) => ok({ sku, available: true, product_id: null, title: null, is_variant: false, deleted: false })
    await userEvent.type(box('g-sku'), '2')
    await screen.findByText('Free to use in this brand')
    await userEvent.type(box('g-sku'), '{Enter}')
    await waitFor(() => expect(title()).toBe('What does it look like?'), { timeout: 1500 })
  })

  it('from the last box the keyboard reaches Back, Skip and Next before "Skip the rest"', async () => {
    keep(KEPT)
    open({ step: 'price' })
    act(() => box('g-selling_price').focus())
    const stops: (string | null)[] = []
    for (let i = 0; i < 4; i++) {
      await userEvent.tab()
      stops.push(document.activeElement!.getAttribute('data-testid'))
    }
    expect(stops).toEqual(['guided-back', 'guided-skip', 'guided-step', 'guided-skip-rest'])
  })

  it('sizes wait for Next', async () => {
    keep(KEPT)
    open({ step: 'pack' })
    act(() => goTo('sizes'))
    await userEvent.click(screen.getByRole('radio', { name: 'Yes' }))
    await userEvent.type(screen.getByRole('textbox', { name: /barcode/i }), '4006381333931{Enter}')
    await pause()
    expect(title()).toBe('Which sizes do you sell?')
    expect(screen.queryAllByRole('alert').map((x) => x.textContent).join('')).toBe('')
  })

  it('goes from the last question to the last screen, and saves and writes nothing there', async () => {
    maker = { legal_name: 'Asha Mills', address_line1: '4 Mill Road', city: 'Surat', state: 'GJ', pincode: '395001', country: 'IN' }
    keep({ ...KEPT, pkg: FULL.pkg })
    open({ photosFirst: true, step: 'sizes' })
    await next()
    expect(title()).toBe('How is it packed?')
    await waitFor(() => expect(screen.getByTestId('maker').textContent).toContain('Asha Mills'))
    await pick('g-country', 'India')
    await waitFor(() => expect(title()).toBe('Check and finish'), { timeout: 1500 })
    await pause()
    expect(post).not.toHaveBeenCalled()
  })

  it('the photo screen goes on once the front photo fills the last tile; the other photos never do', async () => {
    keep(KEPT)
    open({ photosFirst: true })
    const add = async (tile: string) => {
      await userEvent.upload(screen.getByLabelText(`${tile} photo file`), jpg(`${tile}.jpg`))
      await waitFor(() => expect(within(screen.getByTestId(`photo-slot-${tile.toLowerCase().replace(' ', '_').replace('-', '_')}`)).getByRole('img')).toBeTruthy())
    }
    const others = screen.getAllByLabelText(/ photo file$/).map((i) => i.getAttribute('aria-label')!.replace(' photo file', '')).filter((l) => l !== 'Front')
    for (const tile of others) await add(tile)
    await pause()
    expect(title()).toBe('Add your photos')
    await userEvent.upload(screen.getByLabelText('Front photo file'), jpg('front.jpg'))
    await waitFor(() => expect(title()).toBe('What is it?'), { timeout: 2000 })
  })
})

describe('Check and finish', () => {
  const needed = () => screen.getByTestId('still-needed')

  it('lists the answers with Change, and says apart what the approval and the marketplace wait for', () => {
    keep({ ...KEPT, mrp: '999', sellingPrice: '799' })
    open({ step: 'check' })
    expect(screen.getByTestId('check-rows').textContent).toContain('NameBlue teeChange')
    const [approve, send] = [...needed().querySelectorAll('section')].map((x) => x.textContent)
    expect(approve).toMatch(/^Needed before you approve.*Front photo/)
    expect(send).toMatch(/^Needed before it goes to Amazon.*Barcode/)
    expect(send).not.toContain('MRP')
  })

  it('two marketplaces: says which of them asks for what, each thing once', async () => {
    requirements = req({ amazon: ['mrp', 'gender', 'identifier'], flipkart: ['mrp', 'hsn_code'] } as never)
    keep({ ...KEPT, mrp: '', sellingPrice: '799', country: 'IN', hsn: '' })
    open({ step: 'check', listOn: ['amazon', 'flipkart'] })
    const groups = () => [...needed().querySelectorAll('section')].slice(1).map((x) => [x.querySelector('h2')!.textContent, [...x.querySelectorAll('li')].map((l) => l.textContent)] as const)
    await waitFor(() => expect(groups()).toHaveLength(3))
    const [both, amazon, flipkart] = groups()
    expect(both![0]).toBe('Needed before it goes to Amazon and Flipkart')
    expect(both![1]).toContain('MRP')
    expect(amazon).toEqual(['Only for Amazon', ['Who is it for', 'Style', 'Barcode', 'Box size', 'Packed weight']])
    expect(flipkart).toEqual(['Only for Flipkart', ['Tax code']])
    const all = groups().flatMap(([, items]) => items)
    expect(new Set(all).size).toBe(all.length)
    // One marketplace: one list, under its name.
    await userEvent.click(screen.getByRole('button', { name: 'Change marketplaces' }))
    await userEvent.click(within(screen.getByTestId('writes-for')).getByRole('checkbox', { name: /Flipkart/ }))
    expect(groups().map(([title]) => title)).toEqual(['Needed before it goes to Amazon'])
    expect(needed().textContent).not.toContain('Tax code')
  })

  it('two marketplaces and nothing that both need: each has its own title', async () => {
    requirements = req({ flipkart: ['hsn_code'] } as never)
    keep({ ...FULL, hsn: '', barcode: { ...emptyGuided().barcode } })
    open({ step: 'check', listOn: ['amazon', 'flipkart'] })
    await waitFor(() => expect(needed().textContent).toContain('Tax code'))
    const titles = [...needed().querySelectorAll('h2')].map((h) => h.textContent)
    expect(titles.filter((t) => /Amazon|Flipkart/.test(t!))).toEqual(['Needed before it goes to Amazon', 'Needed before it goes to Flipkart'])
  })

  it('opens the screen, and the line, of what is needed, and comes back', async () => {
    keep(KEPT)
    open({ step: 'check' })
    await userEvent.click(screen.getByRole('button', { name: 'Add: MRP' }))
    expect(title()).toBe('What does it cost?')
    await back()
    expect(title()).toBe('Check and finish')
  })

  it('says when the list of needs did not load, and never that all is filled', async () => {
    requirements = 'fail'
    keep(FULL)
    open({ step: 'check' })
    expect((await screen.findByTestId('needs-error', {}, { timeout: 4000 })).textContent).toContain('did not load')
    expect(screen.queryByTestId('needs-done')).toBeNull()
    requirements = req()
    await userEvent.click(within(screen.getByTestId('needs-error')).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByTestId('needs-error')).toBeNull())
  })

  it('changes the marketplaces in place, and counts again', async () => {
    keep(KEPT)
    open({ step: 'check' })
    expect(needed().textContent).toContain('Needed before it goes to Amazon')
    await userEvent.click(screen.getByRole('button', { name: 'Change marketplaces' }))
    await userEvent.click(within(screen.getByTestId('writes-for')).getByRole('checkbox', { name: /Flipkart/ }))
    expect(needed().textContent).toContain('Needed before it goes to Amazon and Flipkart')
    expect(screen.getByTestId('guided-send').textContent).toBe('Write my listings')
  })

  it.each([
    ['no marketplace is ticked', () => open({ step: 'check', listOn: [] }), 'No marketplace is chosen, so Kuinn writes nothing.'],
    ['AI is paused', () => ((s.aiPaused = true), open({ step: 'check' })), 'AI is paused. Ask for the listing once it is back.'],
    ['the role may not ask for a listing', () => ((s.mayWrite = false), open({ step: 'check' })), 'Your role can’t ask for a listing. An owner or operator can.'],
  ])('the button says "Save product", with the reason, when %s', (_when, start, reason) => {
    keep(KEPT)
    start()
    expect(screen.getByTestId('guided-send').textContent).toBe('Save product')
    expect(screen.getByTestId('cannot-write').textContent).toBe(reason)
    expect(screen.queryByTestId('guided-save-only')).toBeNull()
  })

  it('waits for the marketplaces before it can save, so a product is never saved without its listing', () => {
    keep(KEPT)
    open({ step: 'check', listOn: [], pending: true })
    const send = screen.getByTestId('guided-send') as HTMLButtonElement
    expect(send.disabled).toBe(true)
    expect(send.textContent).toBe('Write my listing')
    expect(screen.getByText('Loading marketplaces…')).toBeTruthy()
    expect(screen.queryByText(/No marketplace is chosen/)).toBeNull()
  })

  it('once saved, the answers can be read again but not changed, and "Add another" starts empty', async () => {
    keep({ ...KEPT, mrp: '999' })
    open({ step: 'check' })
    await press('guided-send')
    await waitFor(() => expect(screen.getByTestId('guided-send').textContent).toBe('See it'))
    expect(screen.queryByRole('button', { name: /^Change/ })).toBeNull()
    act(() => goTo('price'))
    expect(box('g-mrp').closest('fieldset')!.disabled).toBe(true)
    act(() => goTo('check'))
    await press('start-new-product')
    expect(title()).toBe('What is it?')
    expect(box('g-title').value).toBe('')
    expect(calls('/products')).toHaveLength(1)
  })
})
