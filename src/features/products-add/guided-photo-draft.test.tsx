import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { forgetPage, signInAs } from '@/test/forget-page'
import { CATALOG_ON } from '@/test/other-clothing'
import { writeDraft } from './guided-draft'
import { emptyGuided, type GuidedValues } from './guided-model'
import type { StepId } from './guided-steps'

// cmdk (the category search) measures its list; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

/** The front photo is checked before the product is saved: once the type and the colour are left, and never on a key. */

const s = vi.hoisted(() => ({ navigate: vi.fn() }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/x">{children}</a>,
  useNavigate: () => s.navigate,
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<object>()), useSession: () => ({ tenantId: 't1', userId: 'u1' }), useMe: () => ({ data: undefined }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<object>()), useCan: () => () => true }))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => false }))
const upload = vi.hoisted(() => ({ stage: vi.fn<(file: File, slot: string) => Promise<{ productId: string; storageKey: string }>>() }))
vi.mock('@/features/analytics-images/images/upload', async (orig) => ({ ...(await orig<object>()), stageImageForNewProduct: upload.stage, uploadImage: () => Promise.resolve({}) }))
vi.mock('@/features/analytics-images/images/report', async (orig) => ({ ...(await orig<object>()), checkImageReadable: (f: File) => Promise.resolve(f.name.includes('bad') ? 'This file is not a photo.' : null) }))

type Body = Record<string, unknown>
type Init = { body?: Body; params?: { path?: Record<string, string> } }
type Call = (path: string, init: Init) => Promise<unknown>
const [get, post] = [vi.fn<Call>(), vi.fn<Call>()]
vi.mock('@/api/client', async (orig) => ({ ...(await orig<object>()), api: { GET: (p: string, i: Init) => get(p, i), POST: (p: string, i: Init) => post(p, i), PATCH: vi.fn(), DELETE: vi.fn() } }))
vi.mock('./photo-draft', async (orig) => ({ ...(await orig<object>()), CHECK_POLL_MS: 20, WRITE_WAIT_MS: 150 }))

const { GuidedForm } = await import('./guided-form')
const { QUIET_MS } = await import('./use-late-press')
Object.assign(QUIET_MS, { pressed: 0, moved: 0, last: 0 })

/* ---------------------------------------------------------------- A small server: the photo shows blue jeans */

const CHECKS = '/catalog/photo-checks'
const reply = (data: unknown) => Promise.resolve({ data, error: undefined, response: new Response(null, { status: 200 }) })
const refuse = (status: number, type: string) => Promise.resolve({ data: undefined, error: { error: { type, status, message: type, details: [] } }, response: new Response(null, { status }) })
const never = () => new Promise<never>(() => {})
const judge = ({ colour: typed, title, category, product_type }: Body) => {
  // As the server: with no colour sent, the one the name says.
  const colour = typed ?? /blue|red/i.exec(String(title))?.[0]?.toLowerCase() ?? null
  const blue = colour === null || String(colour).toLowerCase() === 'blue'
  const product = String(product_type ?? category).endsWith('jeans') ? 0.95 : 0.05
  return { status: blue && product > 0.5 ? 'match' : 'mismatch', colour, product_match: product, colour_match: colour === null ? null : blue ? 0.95 : 0.04, seen_colour: 'blue', reason: 'The photo shows blue jeans.', question: null, checked_at: '2026-12-28T10:00:00Z', kept: false, kept_at: null, kept_by_user_id: null }
}
/** What each check was asked, by its id. */
let asked: Body[] = []
/** How a read of a check ends. */
let answer: (body: Body) => object | null
let made: Body | null = null
const bodies = (path: string) => post.mock.calls.filter(([p]) => p === path).map(([, i]) => i.body!)

/** As newer browsers do: it answers with a promise, which must not end up as the clean-up of an effect. */
const intoView = vi.fn(() => Promise.resolve())
beforeEach(() => {
  localStorage.clear()
  intoView.mockClear()
  Element.prototype.scrollIntoView = intoView as unknown as Element['scrollIntoView']
  signInAs('t1')
  asked = []
  made = null
  answer = (body) => ({ status: 'checked', photo_match: judge(body) })
  let files = 0
  upload.stage.mockReset().mockImplementation(() => Promise.resolve({ productId: `p${++files}`, storageKey: `k${files}` }))
  get.mockReset().mockImplementation((path, init) => {
    if (path === '/products' || path === '/listings') return reply({ data: [], page: { has_more: false, next_cursor: null } })
    if (path === '/catalog/categories') return reply({ items: CATALOG_ON })
    if (path === '/skus/availability') return reply({ sku: 'KS-1', available: true })
    if (path === `${CHECKS}/{check_id}`) {
      const id = init.params!.path!.check_id!
      const out = answer(asked[Number(id)]!)
      return out ? reply({ check_id: id, photo_match: null, ...out }) : never()
    }
    if (path === '/products/{product_id}') return reply(JSON.stringify({ id: 'p1', sku: 'KS-1', title: 'x', category: 'jeans', attributes: {}, colourways: [], created_at: new Date().toISOString(), image_details: [{ image_id: 'i1', slot: 'main', compliance_status: 'passed', photo_match: { status: 'match' } }] }))
    return never()
  })
  post.mockReset().mockImplementation((path, init) => {
    if (path === CHECKS) return reply({ check_id: String(asked.push(init.body!) - 1), status: 'queued', photo_match: null })
    if (path === '/products') {
      made = init.body!
      return reply({ id: 'p1', sku: 'KS-1', title: made.title, category: made.category, created_at: new Date().toISOString(), parent_product_id: null, attributes: made.attributes })
    }
    if (path === '/listings/generate') return reply({ job_id: 'j1', listing_id: 'l1', poll_url: '/x', status: 'queued', estimated_duration_seconds: 30, waiting_for_slot: false })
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

const ID = '3f1f9d1e-6d0c-4b53-9d53-0c5a4d1f0a11'
const jpg = (name: string) => new File([name], name, { type: 'image/jpeg', lastModified: 1 })
/** Photos first, as "From photos": the front photo is in the store, and the person is on "What is it?". */
const open = async (values: Partial<GuidedValues> = {}, props: { step?: StepId; photosFirst?: boolean } = {}) => {
  writeDraft('t1', { values: { ...emptyGuided(), title: 'Slim jeans', sku: 'KS-1', category: 'jeans', attrs: { ...emptyGuided().attrs, color: 'Magenta' }, ...values }, photos: [], attempts: [], id: ID })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <GuidedForm listOn={['amazon']} step={props.step ?? 'photos'} photosFirst={props.photosFirst ?? true} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  await userEvent.upload(screen.getByLabelText('Front photo file'), jpg('front.jpg'))
  await waitFor(() => expect(within(screen.getByTestId('photo-slot-front')).getByText('Ready')).toBeTruthy())
}
const noColour = { attrs: emptyGuided().attrs }
const at = () => screen.getByTestId('guided-card').dataset.step
const press = (id: string) => userEvent.click(screen.getByTestId(id))
const next = () => press('guided-step')
/** With no colour yet, Colour is a list. */
const choose = async (colour: string) => {
  await userEvent.click(screen.getByRole('combobox', { name: 'Colour' }))
  await userEvent.click(await screen.findByRole('option', { name: colour }))
}
const line = () => screen.findByTestId('photo-clash-line')
const toCheck = async () => {
  await next()
  await next()
  expect(at()).toBe('price')
  await press('guided-skip-rest')
  expect(at()).toBe('check')
}
const quiet = () => act(() => new Promise((r) => setTimeout(r, 120)))
const isWriting = () => waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/^Kuinn is writing/), { timeout: 6000 })

describe('when it is asked', () => {
  it('once the person leaves the step with the type and the colour: never while they type, and once for one answer', async () => {
    await open()
    await next()
    expect(at()).toBe('what')
    await userEvent.type(screen.getByLabelText('Name'), ' wide')
    await quiet()
    expect(asked).toEqual([])
    await next()
    expect(await line()).toBeTruthy()
    expect(asked).toEqual([{ form_id: ID, storage_key: 'k1', title: 'Slim jeans wide', category: 'jeans', colour: 'Magenta' }])
    // Back and on again, with nothing changed: the same answer.
    await press('guided-back')
    await next()
    await line()
    expect(asked).toHaveLength(1)
  })

  it('by hand too: the photo comes last, and the check runs on the last screen', async () => {
    await open({}, { photosFirst: false })
    expect(asked).toEqual([])
    await next()
    expect(at()).toBe('check')
    await screen.findByTestId('photo-clash')
    expect(asked).toHaveLength(1)
  })

  it('with no colour too: the colour is left out, and only the product is asked about', async () => {
    await open({ ...noColour, title: 'Denim one', category: 'tshirts' })
    await next()
    await quiet()
    expect(asked).toEqual([])
    await next()
    expect((await line()).textContent).toContain('This photo may not show your product.')
    expect(asked).toEqual([{ form_id: ID, storage_key: 'k1', title: 'Denim one', category: 'tshirts' }])
    await press('photo-clash-open')
    expect(at()).toBe('what')
    const card = await screen.findByTestId('photo-clash')
    expect(card.closest('.min-w-0')!.querySelector('#g-category-trigger, [data-testid="g-category-trigger"]')).toBeTruthy()
    expect(within(card).getAllByRole('button').map((b) => b.textContent)).toEqual(['Keep this photo', 'Change the details', 'Change the photo'])
  })

  it('with no colour and the right product: nothing is said', async () => {
    await open(noColour)
    await next()
    await next()
    await waitFor(() => expect(asked).toHaveLength(1))
    await quiet()
    expect(screen.queryByTestId('photo-clash-line')).toBeNull()
  })

  it('not with no type', async () => {
    await open({ category: '', notListed: true })
    await next()
    await next()
    await quiet()
    expect(asked).toEqual([])
  })
})

describe('a product kept before a colour was chosen', () => {
  const kept = async () => {
    await open({ ...noColour, title: 'Denim one', category: 'tshirts' })
    await next()
    await next()
    await line()
    await press('photo-clash-open')
    await press('photo-clash-keep')
    expect(screen.queryByTestId('photo-clash')).toBeNull()
  }

  it('is not asked about again in a colour that fits: one check of that colour, and the keep goes with the save', async () => {
    await kept()
    await choose('Blue')
    await next()
    await waitFor(() => expect(asked.map((a) => a.colour)).toEqual([undefined, 'Blue']))
    await quiet()
    expect(screen.queryByTestId('photo-clash-line')).toBeNull()
    await press('guided-skip-rest')
    await press('guided-send')
    await isWriting()
    expect(asked).toHaveLength(2)
    expect(made).toMatchObject({ attributes: { color: 'Blue' }, kept_photo_check: '0' })
  })

  it('a colour that does not fit is asked about, as a colour, once', async () => {
    await kept()
    await choose('Red')
    await next()
    expect((await line()).textContent).toContain('Your photo looks blue. You wrote Red.')
    await press('photo-clash-open')
    await press('photo-clash-keep')
    await next()
    await quiet()
    expect(screen.queryByTestId('photo-clash-line')).toBeNull()
    expect(asked).toHaveLength(2)
    await press('guided-skip-rest')
    await press('guided-send')
    await isWriting()
    expect(made).toMatchObject({ kept_photo_check: '1' })
  })

  it('a colour the name says counts as one: a kept colour question is not taken for a kept product', async () => {
    await open({ ...noColour, title: 'Red jeans' })
    await next()
    await next()
    expect((await line()).textContent).toContain('Your photo looks blue. You wrote red.')
    await press('photo-clash-open')
    await press('photo-clash-keep')
    // The same colour, now chosen: kept, and nothing more is asked.
    await choose('Red')
    await next()
    await quiet()
    expect(asked).toHaveLength(1)
    await press('guided-back')
    await choose('Green')
    await next()
    expect((await line()).textContent).toContain('You wrote Green.')
  })
})

describe('a clash', () => {
  it('blue jeans typed as another product, in magenta: it is said, the person can go on, and nothing is created on Write until they answer', async () => {
    await open({ title: 'Denim jacket', category: 'tshirts' })
    await next()
    await next()
    expect((await line()).textContent).toContain('This photo may not show your product.')
    expect(at()).toBe('price')
    await press('guided-skip-rest')
    const card = await screen.findByTestId('photo-clash')
    expect(card.textContent).toContain('The photo shows blue jeans.')
    expect(within(card).getAllByRole('button').map((b) => b.textContent)).toEqual(['Keep this photo', 'Change the details', 'Change the photo'])
    await press('guided-send')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('photo-clash')))
    expect(screen.getByTestId('photo-clash').textContent).toContain('Kuinn writes after you answer.')
    await quiet()
    expect(made).toBeNull()
    await press('photo-clash-keep')
    await isWriting()
    expect(bodies('/products')).toHaveLength(1)
    expect(made).toMatchObject({ id: 'p1', image_uploads: [{ storage_key: 'k1', slot: 'main' }], kept_photo_check: '0' })
    expect(asked).toHaveLength(1)
  })

  it('is marked at the colour, in the words of the card; one press changes it and only that is checked again', async () => {
    await open()
    await next()
    await next()
    await line()
    await press('photo-clash-open')
    expect(at()).toBe('what')
    const card = await screen.findByTestId('photo-clash')
    await waitFor(() => expect(document.activeElement).toBe(card))
    expect(intoView.mock.contexts).toEqual([card])
    expect(card.closest('.min-w-0')!.querySelector('#g-attr-color')).toBeTruthy()
    expect(within(card).getByTestId('photo-clash-title').textContent).toBe('Your photo looks blue. You wrote Magenta.')
    await userEvent.click(within(card).getByRole('button', { name: 'Change colour to Blue' }))
    expect(screen.queryByTestId('photo-clash')).toBeNull()
    expect(document.activeElement?.id).toBe('g-attr-color')
    expect(asked).toHaveLength(1)
    await next()
    await waitFor(() => expect(asked.map((a) => a.colour)).toEqual(['Magenta', 'Blue']))
    await quiet()
    expect(screen.queryByTestId('photo-clash-line')).toBeNull()
    await press('guided-skip-rest')
    await press('guided-send')
    await isWriting()
    expect(made).toMatchObject({ attributes: { color: 'Blue' } })
    expect(made).not.toHaveProperty('kept_photo_check')
  })

  it('a kept photo stays kept under a new name, and is asked about again for another colour', async () => {
    await open()
    await next()
    await next()
    await line()
    await press('photo-clash-open')
    await press('photo-clash-keep')
    expect(screen.queryByTestId('photo-clash')).toBeNull()
    await userEvent.type(screen.getByLabelText('Name'), ' wide')
    await next()
    await quiet()
    expect(screen.queryByTestId('photo-clash-line')).toBeNull()
    // The keep is the answer: the new name is not asked about, so nothing more is paid.
    expect(asked).toHaveLength(1)
    await press('guided-back')
    await userEvent.clear(screen.getByLabelText('Colour'))
    await userEvent.type(screen.getByLabelText('Colour'), 'Rust')
    // Not while it is typed.
    expect(asked).toHaveLength(1)
    await next()
    expect((await line()).textContent).toContain('Your photo looks blue. You wrote Rust.')
    expect(asked.map((a) => a.colour).at(-1)).toBe('Rust')
  })

  it('a kept photo of another product stays kept under a new name: one check, and the keep goes with the save', async () => {
    await open({ title: 'Denim one', category: 'tshirts' })
    await next()
    await next()
    expect((await line()).textContent).toContain('This photo may not show your product.')
    await press('photo-clash-open')
    await press('photo-clash-keep')
    await userEvent.clear(screen.getByLabelText('Name'))
    await userEvent.type(screen.getByLabelText('Name'), 'Slim tee')
    await next()
    await press('guided-skip-rest')
    expect(at()).toBe('check')
    await quiet()
    await press('guided-send')
    await isWriting()
    expect(asked).toHaveLength(1)
    expect(made).toMatchObject({ title: 'Slim tee', kept_photo_check: '0' })
  })

  it('own words are the type: blue jeans typed as a jacket ask at the type, and other words are one new check', async () => {
    const own = { title: 'Classic denim', category: 'other_clothing', attrs: { ...emptyGuided().attrs, color: 'Blue' } }
    await open({ ...own, productType: 'Jacket' })
    await next()
    await next()
    expect((await line()).textContent).toContain('This photo may not show your product.')
    expect(asked).toEqual([{ form_id: ID, storage_key: 'k1', title: 'Classic denim', category: 'other_clothing', product_type: 'jacket', colour: 'Blue' }])
    await press('photo-clash-open')
    expect(at()).toBe('what')
    await screen.findByTestId('photo-clash')
    await press('g-category-trigger')
    await userEvent.type(screen.getByPlaceholderText('Search or type your own'), 'denim jeans')
    await press('category-own-words')
    expect(screen.queryByTestId('photo-clash')).toBeNull()
    await next()
    await waitFor(() => expect(asked.map((a) => a.product_type)).toEqual(['jacket', 'denim_jeans']))
    await quiet()
    expect(screen.queryByTestId('photo-clash-line')).toBeNull()
    expect(asked).toHaveLength(2)
  })

  it('another photo takes its place, is checked on its own, and the writing goes on by itself', async () => {
    await open()
    await toCheck()
    await screen.findByTestId('photo-clash')
    await press('guided-send')
    const input = screen.getByLabelText('Another photo file')
    await userEvent.upload(input, jpg('bad.jpg'))
    expect((await screen.findByTestId('photo-clash-error')).textContent).toBe('This file is not a photo.')
    answer = (body) => ({ status: 'checked', photo_match: { ...judge(body), status: 'match' } })
    await userEvent.upload(input, jpg('magenta.jpg'))
    await isWriting()
    expect(asked.map((a) => a.storage_key)).toEqual(['k1', 'k2'])
    expect(made).toMatchObject({ id: 'p2', image_uploads: [{ storage_key: 'k2' }] })
  })

  it('"Save, write later" saves without an answer, and claims none', async () => {
    await open()
    await toCheck()
    await screen.findByTestId('photo-clash')
    await press('guided-save-only')
    await waitFor(() => expect(made).not.toBeNull())
    expect(made).not.toHaveProperty('kept_photo_check')
    expect(bodies('/listings/generate')).toEqual([])
  })
})

describe('no answer', () => {
  it('an older server that needs a colour: nothing is said, and Write goes on', async () => {
    const usual = post.getMockImplementation()!
    post.mockImplementation((path, init) => (path === CHECKS && !init.body!.colour ? refuse(422, 'VALIDATION_FAILED') : usual(path, init)))
    await open({ ...noColour, title: 'Denim one', category: 'tshirts' })
    await toCheck()
    await quiet()
    expect(screen.queryByTestId('photo-clash')).toBeNull()
    expect(document.body.textContent).not.toMatch(/could not|check failed|VALIDATION/i)
    await press('guided-send')
    await isWriting()
    expect(bodies(CHECKS)).toHaveLength(1)
    expect(made).not.toHaveProperty('kept_photo_check')
  })

  it.each<[string, () => void]>([
    ['switched off', () => post.mockImplementation(off({ check_id: null, status: 'unavailable', photo_match: null }))],
    ['a failed check', () => (answer = () => ({ status: 'failed' }))],
    ['past the daily limit', () => post.mockImplementation(off(null))],
  ])('%s: nothing is said, and Write goes on', async (_why, arrange) => {
    arrange()
    await open()
    await toCheck()
    await quiet()
    expect(screen.queryByTestId('photo-clash')).toBeNull()
    expect(screen.getByTestId('guided-card').textContent).not.toMatch(/could not|check failed/i)
    await press('guided-send')
    await isWriting()
    expect(bodies('/products')).toHaveLength(1)
    expect(bodies(CHECKS)).toHaveLength(1)
  })

  it('a slow check: Write waits a moment, says why, and then goes on', async () => {
    answer = () => null
    await open()
    await toCheck()
    await waitFor(() => expect(asked).toHaveLength(1))
    await press('guided-send')
    expect(screen.getByTestId('guided-status').textContent).toBe('Checking the photo against your details…')
    // Above the bar, or a phone shows only a spinner for ten seconds.
    expect(screen.getByTestId('guided-status').parentElement!.className).toContain('sticky')
    expect(made).toBeNull()
    await isWriting()
    expect(bodies('/products')).toHaveLength(1)
  })
})

/** The small server, with another answer to the ask. */
function off(body: object | null) {
  const usual = post.getMockImplementation()!
  return (path: string, init: Init) => (path === CHECKS ? (body ? reply(body) : refuse(429, 'BUDGET_EXCEEDED')) : usual(path, init))
}
