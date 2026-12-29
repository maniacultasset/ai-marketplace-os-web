import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/errors'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { UploadInput } from '@/features/analytics-images/images/upload'
import { fakeLocks } from '@/test/fake-locks'
import { forgetPage } from '@/test/forget-page'
import { signInAs } from '@/test/forget-page'
import { readDraft, readUnfinished, writeDraft, writeUnfinished, type SaveAttempt, type UnfinishedSave } from './guided-draft'
import { emptyGuided, type GuidedValues } from './guided-model'
import type { StepId } from './guided-steps'

/** The add form from the first word to the listing: what is kept, what is sent, and that nothing is sent twice. */

const s = vi.hoisted(() => ({ tenant: 't1', aiPaused: false, navigate: vi.fn() }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, children, ...rest }: { to: string; params?: { productId: string }; children: ReactNode }) => (
    <a href={params ? to.replace('$productId', params.productId) : to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => s.navigate,
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<object>()), useSession: () => ({ tenantId: s.tenant, userId: 'u1' }), useMe: () => ({ data: undefined }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<object>()), useCan: () => () => true }))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => s.aiPaused }))
const upload = vi.hoisted(() => ({
  stage: vi.fn<(file: File, slot: string) => Promise<{ productId: string; storageKey: string }>>(),
  send: vi.fn<(input: UploadInput) => Promise<unknown>>(),
}))
vi.mock('@/features/analytics-images/images/upload', async (orig) => ({ ...(await orig<object>()), stageImageForNewProduct: upload.stage, uploadImage: upload.send }))

type Init = { body?: Record<string, unknown>; params?: { header?: Record<string, string>; query?: Record<string, string>; path?: Record<string, string> } }
const get = vi.fn<(path: string, init?: Init) => Promise<unknown>>()
const post = vi.fn<(path: string, init: Init) => Promise<unknown>>()
vi.mock('@/api/client', async (orig) => ({ ...(await orig<object>()), api: { GET: (p: string, i?: Init) => get(p, i), POST: (p: string, i: Init) => post(p, i) } }))

const { GuidedForm } = await import('./guided-form')
const { QUIET_MS } = await import('./use-late-press')
// No person is this fast: guided-press.test.tsx has the real times.
Object.assign(QUIET_MS, { pressed: 0, moved: 0, last: 0 })
const { PHOTO_CHECK_LIMIT_MS, waitForImageChecks } = await import('./use-guided-save')

/* ---------------------------------------------------------------- A small server */

interface Row {
  id: string
  sku: string
  title: string
  category: string | null
  created_at: string
  parent_product_id: null
  image_details: { slot: string; role: string | null; compliance_status: string }[]
}
let rows: Row[] = []
let listings: { marketplace: string; status: string }[] = []
const ok = (data: unknown) => Promise.resolve({ data, error: undefined, response: new Response(null, { status: 200 }) })
const refuse = (status: number, type: string, details: unknown[] = []) => {
  const error = { error: { type, status, message: type, details } }
  return Promise.resolve({ data: undefined, error, response: new Response(null, { status }) })
}
const lostAnswer = () => Promise.reject(new TypeError('Failed to fetch'))
const never = () => new Promise(() => {})
const row = (over: Partial<Row> = {}): Row => ({ id: 'p1', sku: 'KS-1', title: 'Blue jeans', category: 'tshirts', created_at: new Date().toISOString(), parent_product_id: null, image_details: [], ...over })
const makeProduct = (init: Init) => {
  const b = init.body as { id?: string; sku: string; title: string; category?: string }
  const taken = rows.find((r) => r.sku === b.sku)
  if (taken) return refuse(409, 'SKU_CONFLICT', [{ loc: ['body', 'sku'], msg: 'taken', type: 'conflict' }])
  rows.push(row({ id: b.id ?? 'p1', sku: b.sku, title: b.title, category: b.category ?? null }))
  return ok(rows.at(-1))
}
const accept = () => ok({ job_id: 'j1', listing_id: 'l1', poll_url: '/x', status: 'queued', estimated_duration_seconds: 30, waiting_for_slot: false })

const sent = (path: string) => post.mock.calls.filter(([p]) => p === path).map(([, i]) => i)
const keysSent = () => sent('/listings/generate').map((i) => i.params!.header!['Idempotency-Key'])

beforeEach(() => {
  localStorage.clear()
  signInAs('t1')
  Object.assign(s, { tenant: 't1', aiPaused: false })
  s.navigate.mockReset()
  rows = []
  listings = []
  get.mockReset().mockImplementation((path, init) => {
    if (path === '/products') return ok({ data: rows, page: { has_more: false, next_cursor: null } })
    if (path === '/listings') return ok({ data: listings, page: { has_more: false, next_cursor: null } })
    if (path === '/skus/availability') {
      const sku = init!.params!.query!.sku!
      const by = rows.find((r) => r.sku === sku)
      return ok({ sku, available: !by, product_id: by?.id ?? null, title: by?.title ?? null, is_variant: false, deleted: false })
    }
    if (path === '/products/{product_id}') {
      const found = rows.find((r) => r.id === init!.params!.path!.product_id)
      if (!found) return refuse(404, 'NOT_FOUND')
      return Promise.resolve({ data: JSON.stringify(found), error: undefined, response: new Response(null, { status: 200, headers: { ETag: '"1"' } }) })
    }
    return never()
  })
  post.mockReset().mockImplementation((path, init) => (path === '/products' ? makeProduct(init) : path === '/listings/generate' ? accept() : never()))
  upload.stage.mockReset().mockResolvedValue({ productId: 'minted', storageKey: 'k' })
  upload.send.mockReset().mockResolvedValue({})
  URL.createObjectURL = () => 'blob:x'
  URL.revokeObjectURL = () => {}
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(() => {
  cleanup()
  forgetPage()
  Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true })
})

const JEANS: Partial<GuidedValues> = { title: 'Blue jeans', sku: 'KS-1', category: 'tshirts' }
const keepDraft = (values: Partial<GuidedValues>, attempts: SaveAttempt[] = []) => writeDraft(s.tenant, { values: { ...emptyGuided(), ...values }, photos: [], attempts, id: 'd1' })
const ui = (step?: StepId, listOn: ('amazon' | 'flipkart')[] = ['amazon']) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <TooltipProvider>
      <GuidedForm listOn={listOn} step={step} />
    </TooltipProvider>
  </QueryClientProvider>
)
const open = (...a: Parameters<typeof ui>) => render(ui(...a))
/** The page goes away and comes back: nothing in memory is left. */
const reload = (...a: Parameters<typeof ui>) => {
  window.dispatchEvent(new Event('pagehide'))
  cleanup()
  forgetPage()
  return open(...a)
}
const jpg = (name: string) => new File([name], name, { type: 'image/jpeg', lastModified: 1 })
const addPhoto = async (tile: 'Front' | 'Back', name = `${tile}.jpg`) => {
  await userEvent.upload(screen.getByLabelText(`${tile} photo file`), jpg(name))
  await waitFor(() => expect(within(screen.getByTestId(`photo-slot-${tile.toLowerCase()}`)).getByText(tile === 'Front' ? 'Ready' : 'Uploads when you save')).toBeTruthy())
}
const send = () => screen.getByTestId('guided-send') as HTMLButtonElement
const nameBox = () => screen.getByRole('textbox', { name: 'Name' }) as HTMLInputElement
const next = () => userEvent.click(screen.getByTestId('guided-step'))
const title = () => screen.getByRole('heading', { level: 1 })
const status = () => screen.findByTestId('saved-status')

/* ---------------------------------------------------------------- The draft */

describe('the answers are kept while they are typed', () => {
  it('a reload brings back every word, also one typed just before it, and asks for photos only if there were some', async () => {
    open()
    await userEvent.type(nameBox(), 'Blue jeans')
    reload()
    expect(nameBox().value).toBe('Blue jeans')
    expect(screen.queryByTestId('photos-again')).toBeNull()
    cleanup()
    keepDraft(JEANS)
    open('photos')
    await addPhoto('Front')
    reload('photos')
    expect(screen.getByTestId('photos-again').textContent).toContain('You had chosen: Front.')
    // Added again: nothing more to say.
    await addPhoto('Front')
    expect(screen.queryByTestId('photos-again')).toBeNull()
  })

  it('opening a draft changes nothing in it', async () => {
    localStorage.setItem('la.guided-draft.t1.u1', JSON.stringify({ values: { ...emptyGuided(), title: 'Old one', kuinnSuggests: true }, savedAt: '2026-12-24T10:00:00Z' }))
    const before = localStorage.getItem('la.guided-draft.t1.u1')
    open()
    expect(nameBox().value).toBe('Old one')
    window.dispatchEvent(new Event('pagehide'))
    expect(localStorage.getItem('la.guided-draft.t1.u1')).toBe(before)
  })

  it('a brand switch with the form open keeps each brand’s draft its own', async () => {
    const view = open()
    await userEvent.type(nameBox(), 'Brand one jeans')
    s.tenant = 't2'
    view.rerender(ui())
    expect(nameBox().value).toBe('')
    await userEvent.type(nameBox(), 'Brand two lamp')
    window.dispatchEvent(new Event('pagehide'))
    expect(readDraft('t1')!.values.title).toBe('Brand one jeans')
    expect(readDraft('t2')!.values.title).toBe('Brand two lamp')
  })

  it('a second tab says so, and writes over the first only after the person chose it', async () => {
    Object.defineProperty(navigator, 'locks', { value: fakeLocks(), configurable: true })
    keepDraft({ sku: 'KS-1', category: 'tshirts' })
    const first = open()
    const inFirst = within(first.container)
    await userEvent.type(await inFirst.findByRole('textbox', { name: 'Name' }), 'First tab')
    window.dispatchEvent(new Event('pagehide'))
    const second = open('check')
    const inSecond = within(second.container)
    expect((await inSecond.findByTestId('other-tab')).textContent).toContain('What you type here is not kept or saved until you use this tab.')
    await userEvent.click(inSecond.getByRole('button', { name: 'Change Name' }))
    // Both tabs are in one document here, so the label finds only the first box.
    const box = second.container.querySelector<HTMLInputElement>('#g-title')!
    await userEvent.type(box, ' and second')
    window.dispatchEvent(new Event('pagehide'))
    expect(readDraft('t1')!.values.title).toBe('First tab')
    // It cannot save either: what is left after a save would be kept nowhere.
    await userEvent.click(inSecond.getByTestId('guided-step'))
    expect((inSecond.getByTestId('guided-send') as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(inSecond.getByRole('button', { name: 'Use this tab' }))
    await waitFor(() => expect((inSecond.getByTestId('guided-send') as HTMLButtonElement).disabled).toBe(false))
    await waitFor(() => expect(inSecond.queryByTestId('other-tab')).toBeNull())
    window.dispatchEvent(new Event('pagehide'))
    expect(readDraft('t1')!.values.title).toBe('First tab and second')
    expect(await inFirst.findByTestId('other-tab')).toBeTruthy()
  })

  it('a tab that takes the product back keeps what it shows, also when nothing was changed there since', async () => {
    Object.defineProperty(navigator, 'locks', { value: fakeLocks(), configurable: true })
    const first = open()
    const inFirst = within(first.container)
    await userEvent.type(await inFirst.findByRole('textbox', { name: 'Name' }), 'First tab')
    window.dispatchEvent(new Event('pagehide'))
    const second = open()
    const inSecond = within(second.container)
    await userEvent.click(await inSecond.findByRole('button', { name: 'Use this tab' }))
    await inFirst.findByTestId('other-tab')
    // What the other tab does with the one draft of this brand: here it empties it.
    localStorage.removeItem('la.guided-draft.t1.u1')
    await userEvent.click(inFirst.getByRole('button', { name: 'Use this tab' }))
    await waitFor(() => expect(inFirst.queryByTestId('other-tab')).toBeNull())
    await waitFor(() => expect(readDraft('t1')?.values.title).toBe('First tab'), { timeout: 2000 })
  })
})

/* ---------------------------------------------------------------- The save */

describe('one product, whatever happens', () => {
  it('two presses in one moment make one product and ask for one listing', async () => {
    keepDraft(JEANS)
    open('check')
    act(() => {
      send().click()
      send().click()
    })
    await waitFor(() => expect(send().textContent).toBe('See it'))
    // The result is the title, so a screen reader hears it first.
    expect(title().textContent).toBe('Kuinn is writing your listing')
    expect(document.activeElement).toBe(title())
    expect((await status()).textContent).toContain('Blue jeans is saved')
    expect(sent('/products')).toHaveLength(1)
    expect(sent('/listings/generate')).toHaveLength(1)
    // The person says where to go next.
    expect(s.navigate).not.toHaveBeenCalled()
    await userEvent.click(send())
    expect(s.navigate).toHaveBeenCalledWith({ to: '/products/$productId', params: { productId: 'p1' } })
    // Done: neither a draft nor anything left to do.
    expect(readDraft('t1')).toBeNull()
    expect(readUnfinished('t1')).toBeNull()
  })

  it('saving without the button that writes asks for no listing', async () => {
    keepDraft(JEANS)
    open('sizes')
    await userEvent.click(screen.getByTestId('more-sizes'))
    await waitFor(() => expect(s.navigate).toHaveBeenCalledWith({ to: '/add/variants', search: { product: 'p1', on: 'amazon' } }))
    expect(sent('/listings/generate')).toHaveLength(0)
    cleanup()
    // "Save, write later" on the last screen: saved, and the writing waits for its own button.
    rows = []
    post.mockClear()
    keepDraft(JEANS)
    open('check')
    await userEvent.click(screen.getByTestId('guided-save-only'))
    expect((await status()).textContent).toContain('No listing is written yet.')
    expect(sent('/products')).toHaveLength(1)
    expect(sent('/listings/generate')).toHaveLength(0)
    expect(send().textContent).toBe('Write my listing')
  })

  it('a photo that fails keeps the page, with its name and Try again; the product is not made again', async () => {
    upload.send.mockRejectedValueOnce(new ApiError({ status: 429, type: 'RATE_LIMITED' as never, message: 'x' }))
    keepDraft({ ...JEANS, mrp: '999' })
    open('photos')
    await addPhoto('Back')
    await next()
    await userEvent.click(send())
    const said = await status()
    await waitFor(() => expect(said.textContent).toContain('This photo is not added yet: Back. Kuinn is still checking other photos. Try again in a minute.'))
    expect(said.textContent).toContain('Blue jeans')
    expect(title().textContent).toBe('Your product is saved')
    // The listing was started as today, and is said.
    expect(said.textContent).toContain('Kuinn is writing the listing.')
    expect(s.navigate).not.toHaveBeenCalled()
    expect(send().textContent).toBe('Try again')
    await userEvent.click(send())
    await waitFor(() => expect(send().textContent).toBe('See it'))
    expect(sent('/products')).toHaveLength(1)
    expect(sent('/listings/generate')).toHaveLength(1)
    expect(upload.send).toHaveBeenCalledTimes(2)
  })

  it('after a reload it still says which photo to add, keeps the answers in view but locked, and links to the product', async () => {
    upload.send.mockRejectedValueOnce(new ApiError({ status: 500, type: 'INTERNAL' as never, message: 'x' }))
    keepDraft({ ...JEANS, mrp: '999' })
    open('photos')
    await addPhoto('Back')
    await next()
    await userEvent.click(send())
    await waitFor(() => expect(readUnfinished('t1')?.photos.map((p) => p.role)).toEqual(['back']))
    await waitFor(() => expect(send().disabled).toBe(false))
    reload('price')
    await waitFor(() => expect(screen.getByTestId('saved-status').textContent).toContain('Add this photo again: Back.'))
    const mrp = document.getElementById('g-mrp') as HTMLInputElement
    expect(mrp.value).toBe('999')
    expect(mrp.closest('fieldset')!.disabled).toBe(true)
    expect(screen.getByRole('link', { name: 'Open the product to change them' }).getAttribute('href')).toBe('/products/p1')
    // The saved answers never come back as a new draft.
    window.dispatchEvent(new Event('pagehide'))
    expect(readDraft('t1')).toBeNull()
    // Added again, it goes straight to the product, and nothing is left.
    await userEvent.click(screen.getByRole('button', { name: 'Go to photos' }))
    await userEvent.upload(screen.getByLabelText('Back photo file'), jpg('again.jpg'))
    await waitFor(() => expect(readUnfinished('t1')).toBeNull())
    expect(upload.send.mock.calls.at(-1)![0]).toMatchObject({ productId: 'p1', role: 'back' })
    expect(sent('/products')).toHaveLength(1)
    expect(sent('/listings/generate')).toHaveLength(1)
  })

  it('a reload in the middle of sending photos goes on with the saved product', async () => {
    upload.send.mockImplementation(never)
    keepDraft(JEANS)
    open('photos')
    await addPhoto('Back')
    await next()
    await userEvent.click(send())
    await waitFor(() => expect(upload.send).toHaveBeenCalled())
    reload()
    const said = await status()
    await waitFor(() => expect(said.textContent).toContain('Add this photo again: Back.'))
    expect(said.textContent).toContain('Writing did not start for Amazon.')
    await userEvent.click(send())
    await waitFor(() => expect(sent('/listings/generate')).toHaveLength(1))
    expect(sent('/products')).toHaveLength(1)
  })

  it('"See it" ends it: the next visit starts with an empty form', async () => {
    upload.send.mockRejectedValueOnce(new ApiError({ status: 500, type: 'INTERNAL' as never, message: 'x' }))
    keepDraft(JEANS)
    open('photos')
    await addPhoto('Back')
    await next()
    await userEvent.click(send())
    await waitFor(() => expect(readUnfinished('t1')?.writes).toEqual([]))
    await waitFor(() => expect(send().disabled).toBe(false))
    reload()
    await waitFor(() => expect(send().disabled).toBe(false))
    expect(send().textContent).toBe('See it')
    await userEvent.click(send())
    expect(s.navigate).toHaveBeenCalledWith({ to: '/products/$productId', params: { productId: 'p1' } })
    reload()
    expect(screen.queryByTestId('saved-status')).toBeNull()
    expect(nameBox().value).toBe('')
  })

  it('"Add another" starts empty', async () => {
    upload.send.mockRejectedValueOnce(new ApiError({ status: 500, type: 'INTERNAL' as never, message: 'x' }))
    keepDraft(JEANS)
    open('photos')
    await addPhoto('Back')
    await next()
    await userEvent.click(send())
    await waitFor(() => expect(screen.getByTestId('saved-status').textContent).toContain('not added yet'))
    await userEvent.click(screen.getByTestId('start-new-product'))
    expect(screen.queryByTestId('saved-status')).toBeNull()
    expect(nameBox().value).toBe('')
    expect(readUnfinished('t1')).toBeNull()
  })
})

describe('while it is saved', () => {
  /** The listing request that the test answers. */
  const holdListing = () => {
    let answer = (_: Promise<unknown>) => {}
    const held = new Promise<unknown>((resolve) => (answer = resolve))
    post.mockImplementation((path, init) => (path === '/products' ? makeProduct(init) : path === '/listings/generate' ? held : never()))
    return (with_: Promise<unknown>) => answer(with_)
  }

  it('one calm line says what is done, never that something did not start, and the button keeps its words', async () => {
    const answer = holdListing()
    keepDraft(JEANS)
    open('check')
    await userEvent.click(send())
    await waitFor(() => expect(sent('/listings/generate')).toHaveLength(1))
    expect(screen.getByTestId('guided-status').textContent).toBe('Saved. Starting the listing…')
    expect(document.body.textContent).not.toMatch(/did not start|not added/)
    expect(send().textContent).toBe('Write my listing')
    expect(send().disabled).toBe(true)
    expect(title().textContent).toBe('Check and finish')
    answer(refuse(429, 'RATE_LIMITED'))
    // Only once it has ended.
    await waitFor(() => expect(send().textContent).toBe('Try again'))
    expect((await status()).textContent).toContain('Writing did not start for Amazon.')
  })

  it('"Try again" says so until it has ended too', async () => {
    writeUnfinished('t1', { product: { ...row(), category: 'tshirts' }, values: { ...emptyGuided(), ...JEANS }, photos: [], asked: true, writes: [{ marketplace: 'amazon', key: 'k1' }], sizes: null })
    rows = [row()]
    const answer = holdListing()
    open()
    await waitFor(() => expect(send().disabled).toBe(false))
    await userEvent.click(send())
    await waitFor(() => expect(sent('/listings/generate')).toHaveLength(1))
    expect(send().textContent).toBe('Try again')
    expect(document.body.textContent).not.toContain('did not start')
    answer(accept())
    await waitFor(() => expect(title().textContent).toBe('Kuinn is writing your listing'))
  })

  it('"Save and add them" with a photo that failed goes on at the second press', async () => {
    upload.send.mockRejectedValue(new ApiError({ status: 500, type: 'INTERNAL' as never, message: 'x' }))
    keepDraft(JEANS)
    open('photos')
    await addPhoto('Back')
    // By hand the photos come after the packing and the sizes.
    for (let i = 0; i < 2; i++) await userEvent.click(screen.getByTestId('guided-back'))
    expect(title().textContent).toBe('Which sizes do you sell?')
    await userEvent.click(screen.getByTestId('more-sizes'))
    await waitFor(() => expect(screen.getByTestId('saved-status').textContent).toContain('This photo is not added yet: Back.'))
    expect(s.navigate).not.toHaveBeenCalled()
    await userEvent.click(await screen.findByRole('button', { name: 'Add sizes and colours' }))
    await waitFor(() => expect(s.navigate).toHaveBeenCalledWith({ to: '/add/variants', search: { product: 'p1', on: 'amazon' } }))
    expect(sent('/products')).toHaveLength(1)
  })
})

describe('an unfinished product from before', () => {
  const asks = () => screen.queryByTestId('unfinished-draft')
  const old = () => localStorage.setItem('la.guided-draft.t1.u1', JSON.stringify({ values: { ...emptyGuided(), ...JEANS, mrp: '999' }, savedAt: '2026-12-24T10:00:00Z' }))

  it('is asked about on the first screen, by name and day; "Continue" keeps every answer', async () => {
    old()
    open()
    expect(asks()!.textContent).toContain('Blue jeans, from 24 Dec. Continue, or start new?')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(asks()).toBeNull()
    expect(nameBox().value).toBe('Blue jeans')
    expect(readDraft('t1')!.values.mrp).toBe('999')
  })

  it('"Start new" opens an empty form, and the old answers are gone', async () => {
    old()
    open()
    await userEvent.click(screen.getByRole('button', { name: 'Start new' }))
    expect(nameBox().value).toBe('')
    expect(asks()).toBeNull()
    window.dispatchEvent(new Event('pagehide'))
    expect(readDraft('t1')).toBeNull()
  })

  it('is not asked about with no draft, or on a screen the address names', () => {
    open()
    expect(asks()).toBeNull()
    cleanup()
    old()
    open('price')
    expect(asks()).toBeNull()
  })
})

/* ---------------------------------------------------------------- A lost answer */

describe('the answer to the save is lost', () => {
  const makeThenLose = () =>
    post.mockImplementationOnce((_, init) => {
      void makeProduct(init)
      return lostAnswer()
    })

  it('with no type and a wrong clock, also after a reload: the product is shown, not a taken SKU', async () => {
    makeThenLose()
    keepDraft({ ...JEANS, category: '', notListed: true })
    open('check')
    await userEvent.click(send())
    expect(await screen.findByText(/Can’t reach the server\. Your draft is kept/)).toBeTruthy()
    // The server's clock is a day behind this computer's.
    rows[0]!.created_at = new Date(Date.now() - 86_400_000).toISOString()
    reload()
    const found = await screen.findByTestId('sku-conflict')
    expect(found.textContent).toContain('Blue jeans is already saved')
    expect(found.textContent).toContain('The connection dropped, but the save went through.')
    expect(document.body.textContent).not.toMatch(/already used by|already exists/)
    await userEvent.click(screen.getByRole('button', { name: 'Continue with it' }))
    expect((await status()).textContent).toContain('Blue jeans')
    expect(title().textContent).toBe('Your product is saved')
    expect(sent('/products')).toHaveLength(1)
  })

  it('says when answers were changed after it, and asks for the listing only on the button that says so', async () => {
    makeThenLose()
    keepDraft(JEANS)
    open('check')
    await userEvent.click(send())
    await screen.findByText(/Can’t reach the server/)
    await userEvent.click(screen.getByRole('button', { name: 'Add: MRP' }))
    await userEvent.type(document.getElementById('g-mrp')!, '999')
    await next()
    await userEvent.click(send())
    const found = await screen.findByTestId('sku-conflict')
    expect(found.textContent).toContain('What you changed after that is not in it')
    await userEvent.click(screen.getByRole('button', { name: 'Continue with it' }))
    await status()
    expect(sent('/listings/generate')).toHaveLength(0)
    await waitFor(() => expect(send().textContent).toBe('Write my listing'))
    await userEvent.click(send())
    await waitFor(() => expect(sent('/listings/generate')).toHaveLength(1))
  })

  describe('it never comes', () => {
    beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }))
    afterEach(() => void vi.useRealTimers())
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

    it('the form left and opened again is free after the time limit, with the answers, and finds the product that was made', async () => {
      post.mockImplementationOnce((_, init) => {
        void makeProduct(init)
        return never()
      })
      keepDraft(JEANS)
      open('check')
      fireEvent.click(send())
      await waitFor(() => expect(sent('/products')).toHaveLength(1))
      cleanup()
      open('check')
      expect(screen.getByTestId('guided-status').textContent).toBe('Saving product…')
      await wait(25_000)
      expect(send().disabled).toBe(true)
      await wait(10_000)
      expect(send().disabled).toBe(false)
      expect(screen.getByTestId('check-rows').textContent).toContain('Blue jeans')
      expect(readDraft('t1')!.values.title).toBe('Blue jeans')
      // It looks for the product by itself, and does not say that it was not saved once it is found.
      const go = await screen.findByRole('button', { name: 'Continue with it' })
      expect(document.body.textContent).not.toMatch(/Couldn’t save|Can’t reach/)
      fireEvent.click(go)
      await waitFor(() => expect(title().textContent).toBe('Your product is saved'))
      expect(rows).toHaveLength(1)
      expect(sent('/products')).toHaveLength(1)
    })

    it('it was not made: the form says so, and keeps the draft', async () => {
      post.mockImplementationOnce(never)
      keepDraft(JEANS)
      open('check')
      fireEvent.click(send())
      await waitFor(() => expect(sent('/products')).toHaveLength(1))
      cleanup()
      open('check')
      await wait(35_000)
      expect(screen.getByText(/Can’t reach the server\. Your draft is kept/)).toBeTruthy()
      expect(screen.queryByTestId('sku-conflict')).toBeNull()
      fireEvent.click(send())
      await waitFor(() => expect(title().textContent).toBe('Kuinn is writing your listing'))
      expect(rows).toHaveLength(1)
    })

    it('a create that has not gone out when the time is up never goes out', async () => {
      post.mockImplementationOnce(never)
      keepDraft(JEANS)
      open('check')
      fireEvent.click(send())
      await waitFor(() => expect(sent('/products')).toHaveLength(1))
      const { signal } = sent('/products')[0] as { signal?: AbortSignal }
      expect(signal?.aborted).toBe(false)
      await wait(35_000)
      expect(signal?.aborted).toBe(true)
    })

    it('for the listing: it can be asked for again, under the same key', async () => {
      post.mockImplementation((path, init) => (path === '/products' ? makeProduct(init) : never()))
      keepDraft(JEANS)
      open('check')
      fireEvent.click(send())
      await waitFor(() => expect(keysSent()).toHaveLength(1))
      await wait(35_000)
      expect(screen.getByTestId('saved-status').textContent).toContain('Writing did not start for Amazon.')
      post.mockImplementation(() => accept())
      fireEvent.click(send())
      await waitFor(() => expect(send().textContent).toBe('See it'))
      expect(new Set(keysSent()).size).toBe(1)
    })

    it('for the reading of an unfinished save: the form does not stay on "Checking what is left"', async () => {
      get.mockImplementation(never)
      writeUnfinished('t1', { product: { ...row(), category: 'tshirts' }, values: { ...emptyGuided(), ...JEANS }, photos: [], asked: true, writes: [{ marketplace: 'amazon', key: 'k1' }], sizes: null })
      open()
      expect(screen.getByTestId('saved-status').textContent).toContain('Checking what is left to do.')
      await wait(35_000)
      expect(send().textContent).toBe('Try again')
      expect(send().disabled).toBe(false)
    })
  })

  it('someone else’s product with the same SKU is still refused', async () => {
    post.mockImplementationOnce(lostAnswer)
    keepDraft(JEANS)
    open('check')
    await userEvent.click(send())
    await screen.findByText(/Can’t reach the server/)
    rows.push(row({ id: 'p9', title: 'Old kurta' }))
    await userEvent.click(send())
    expect((await screen.findByTestId('sku-conflict')).textContent).toContain('KS-1 is already in your catalog')
    expect(screen.queryByRole('button', { name: 'Continue with it' })).toBeNull()
    expect(screen.getAllByText('This SKU already exists in this brand.').length).toBeGreaterThan(0)
  })

  it('a refused save leaves no try behind, so a taken SKU is still caught before the next one', async () => {
    post.mockImplementationOnce(() => refuse(422, 'VALIDATION_FAILED', [{ loc: ['body', 'title'], msg: 'No', type: 'x' }]))
    keepDraft(JEANS)
    open('check')
    await userEvent.click(send())
    await waitFor(() => expect(sent('/products')).toHaveLength(1))
    await waitFor(() => expect(readDraft('t1')!.attempts).toEqual([]))
  })
})

/* ---------------------------------------------------------------- The listing */

describe('writing is asked for once', () => {
  it('when it did not start, the page stays, and asking again uses the same request key, also after a reload', async () => {
    post.mockImplementation((path, init) => (path === '/products' ? makeProduct(init) : lostAnswer()))
    keepDraft(JEANS)
    open('check')
    await userEvent.click(send())
    await waitFor(() => expect(screen.getByTestId('saved-status').textContent).toContain('Writing did not start for Amazon.'))
    expect(send().textContent).toBe('Try again')
    expect(s.navigate).not.toHaveBeenCalled()
    await userEvent.click(send())
    await waitFor(() => expect(keysSent()).toHaveLength(2))
    reload()
    await waitFor(() => expect(screen.getByTestId('saved-status').textContent).toContain('Writing did not start for Amazon.'))
    // Opening the page asks for nothing by itself.
    expect(keysSent()).toHaveLength(2)
    post.mockImplementation(() => accept())
    await userEvent.click(send())
    await waitFor(() => expect(send().textContent).toBe('See it'))
    expect(new Set(keysSent()).size).toBe(1)
    expect(sent('/products')).toHaveLength(1)
    expect(readUnfinished('t1')).toBeNull()
  })

  it('one marketplace that did not start is asked again alone', async () => {
    post.mockImplementation((path, init) => (path === '/products' ? makeProduct(init) : init.body!.marketplace === 'flipkart' ? refuse(429, 'RATE_LIMITED') : accept()))
    keepDraft(JEANS)
    open('check', ['amazon', 'flipkart'])
    await userEvent.click(send())
    await waitFor(() => expect(screen.getByTestId('saved-status').textContent).toContain('Writing did not start for Flipkart. The request limit was reached.'))
    post.mockClear()
    await userEvent.click(send())
    await waitFor(() => expect(sent('/listings/generate').map((i) => i.body!.marketplace)).toEqual(['flipkart']))
  })

  const unfinished: UnfinishedSave = {
    product: { id: 'p1', sku: 'KS-1', title: 'Blue jeans', category: 'tshirts', created_at: '2026-12-24T10:00:00Z', parent_product_id: null },
    values: { ...emptyGuided(), ...JEANS },
    photos: [],
    asked: true,
    writes: [{ marketplace: 'amazon', key: 'k1' }],
    sizes: null,
  }

  it('a request that went through without its answer is not left to do', async () => {
    rows = [row()]
    listings = [{ marketplace: 'amazon', status: 'generating' }]
    writeUnfinished('t1', unfinished)
    open()
    // Nothing is left, so the form opens for the next product.
    await waitFor(() => expect(screen.queryByTestId('saved-status')).toBeNull())
    expect(readUnfinished('t1')).toBeNull()
    expect(nameBox().value).toBe('')
  })

  it('a product deleted since is not offered again', async () => {
    writeUnfinished('t1', unfinished)
    open()
    await waitFor(() => expect(screen.queryByTestId('saved-status')).toBeNull())
    expect(readUnfinished('t1')).toBeNull()
  })

  it('while AI is paused nothing is asked for, and the reason is said', async () => {
    rows = [row()]
    s.aiPaused = true
    writeUnfinished('t1', unfinished)
    open()
    await waitFor(() => expect(screen.getByTestId('saved-status').textContent).toContain('Writing did not start for Amazon. AI is paused. Ask for the listing once it is back.'))
    expect(send().textContent).toBe('See it')
    await userEvent.click(send())
    expect(sent('/listings/generate')).toHaveLength(0)
    expect(s.navigate).toHaveBeenCalledWith({ to: '/products/$productId', params: { productId: 'p1' } })
    // Still to do once AI is back, under the same request key.
    expect(readUnfinished('t1')?.writes).toEqual([{ marketplace: 'amazon', key: 'k1' }])
  })
})

describe('waiting for the photo check', () => {
  afterEach(() => vi.useRealTimers())
  const details = (compliance_status: string) => ({ image_details: [{ compliance_status }] }) as never

  it('one failed read does not end the wait', async () => {
    vi.useFakeTimers()
    const read = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce(details('pending')).mockResolvedValue(details('passed'))
    let done = false
    void waitForImageChecks('p1', read).then(() => (done = true))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(done).toBe(true)
    expect(read).toHaveBeenCalledTimes(3)
  })

  it('it never waits longer than the limit, not even for a read with no answer', async () => {
    vi.useFakeTimers()
    let done = false
    void waitForImageChecks('p1', () => new Promise<never>(() => {})).then(() => (done = true))
    await vi.advanceTimersByTimeAsync(PHOTO_CHECK_LIMIT_MS - 1_000)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(done).toBe(true)
  })
})

/* ---------------------------------------------------------------- Similar products, at the end */

describe('similar products are offered at the end, and nothing waits for them', () => {
  const seen = (competitors: () => Promise<unknown>) => {
    const before = get.getMockImplementation()!
    get.mockImplementation((path, init) =>
      path === '/tenants/me' ? ok({ capabilities: { competitors_enabled: true } }) : path === '/competitors/products/{product_id}' ? competitors() : before(path, init),
    )
  }
  const research = (over: object = {}) => ok({ product_id: 'p1', comparables: null, cannot_measure: [], last_refresh: null, ...over })
  const asked = () => get.mock.calls.filter(([p]) => p === '/competitors/products/{product_id}').length
  /** Saves without writing; what was sent, and what the end of the form offers. */
  const save = async () => {
    keepDraft(JEANS)
    open('check')
    await waitFor(() => expect((screen.getByTestId('guided-save-only') as HTMLButtonElement).disabled).toBe(false))
    expect(asked()).toBe(0)
    await userEvent.click(screen.getByTestId('guided-save-only'))
    await status()
    await waitFor(() => expect(send().disabled).toBe(false))
    return { sent: post.mock.calls.map(([p, i]) => [p, i.body]), title: title().textContent, button: send().textContent }
  }

  it('the saved product, the title and the next button are the same with the link, without it, and while its answer never comes', async () => {
    const plain = await save()
    expect(plain.sent.map(([p]) => p)).toEqual(['/products'])
    for (const [answer, there] of [[() => research(), true], [never, false], [() => refuse(404, 'NOT_FOUND'), false], [() => refuse(500, 'INTERNAL_ERROR'), false]] as const) {
      cleanup()
      forgetPage()
      localStorage.clear()
      rows = []
      post.mockClear()
      seen(answer)
      expect(await save()).toEqual(plain)
      if (there) expect((await screen.findByTestId('see-similar')).getAttribute('href')).toBe('/products/p1/similar')
      else {
        await waitFor(() => expect(asked()).toBeGreaterThan(0))
        expect(screen.queryByTestId('see-similar')).toBeNull()
      }
      get.mockClear()
    }
  })

  it('it is left out where the page could only ask for a category', async () => {
    seen(() => research({ cannot_measure: ['product_type'] }))
    await save()
    await waitFor(() => expect(asked()).toBeGreaterThan(0))
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(screen.queryByTestId('see-similar')).toBeNull()
  })

  it('what is left to do comes first', async () => {
    seen(() => research())
    post.mockImplementation((path, init) => (path === '/products' ? makeProduct(init) : refuse(500, 'INTERNAL_ERROR')))
    keepDraft(JEANS)
    open('check')
    await waitFor(() => expect(send().disabled).toBe(false))
    await userEvent.click(send())
    await waitFor(async () => expect((await status()).textContent).toContain('Writing did not start'))
    expect(screen.queryByTestId('see-similar')).toBeNull()
    expect(asked()).toBe(0)
  })
})
