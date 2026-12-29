import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { UploadInput } from '@/features/analytics-images/images/upload'
import { forgetPage, signInAs } from '@/test/forget-page'
import { readUnfinished, writeDraft } from './guided-draft'
import { emptyGuided, type GuidedValues } from './guided-model'
import type { StepId } from './guided-steps'

/** The photo and the answers do not agree: the add form asks before anything is written, and goes on by itself after. */

const s = vi.hoisted(() => ({ tenant: 't1', navigate: vi.fn() }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, children, search: _search, ...rest }: { to: string; params?: { productId: string }; search?: unknown; children: ReactNode }) => (
    <a href={params ? to.replace('$productId', params.productId) : to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => s.navigate,
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<object>()), useSession: () => ({ tenantId: s.tenant, userId: 'u1' }), useMe: () => ({ data: undefined }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<object>()), useCan: () => () => true }))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => false }))
const upload = vi.hoisted(() => ({ stage: vi.fn<(file: File, slot: string) => Promise<{ productId: string; storageKey: string }>>(), send: vi.fn<(input: UploadInput) => Promise<unknown>>() }))
vi.mock('@/features/analytics-images/images/upload', async (orig) => ({ ...(await orig<object>()), stageImageForNewProduct: upload.stage, uploadImage: upload.send }))
vi.mock('@/features/analytics-images/images/report', async (orig) => ({ ...(await orig<object>()), checkImageReadable: (f: File) => Promise.resolve(f.name.includes('bad') ? 'This file is not a photo.' : null) }))

type Init = { body?: Record<string, unknown>; params?: { header?: Record<string, string>; query?: Record<string, string>; path?: Record<string, string> } }
type Call = (path: string, init: Init) => Promise<unknown>
const [get, post, patch, del] = [vi.fn<Call>(), vi.fn<Call>(), vi.fn<Call>(), vi.fn<Call>()]
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<object>()),
  api: { GET: (p: string, i: Init) => get(p, i), POST: (p: string, i: Init) => post(p, i), PATCH: (p: string, i: Init) => patch(p, i), DELETE: (p: string, i: Init) => del(p, i) },
}))

const { GuidedForm } = await import('./guided-form')
const { QUIET_MS } = await import('./use-late-press')
Object.assign(QUIET_MS, { pressed: 0, moved: 0, last: 0 })

/* ---------------------------------------------------------------- A small server */

const match = (over: object = {}) => ({ status: 'mismatch', colour: 'Magenta', product_match: 0.9, colour_match: 0.05, seen_colour: 'blue', reason: 'The photo shows blue jeans.', question: null, checked_at: '2026-12-28T10:00:00Z', kept: false, ...over })
const photo = (over: object = {}) => ({ image_id: 'i1', slot: 'main', role: null, colourway_id: null, compliance_status: 'passed', photo_match: match() as object | null, ...over })
const jeans = () => ({ id: 'p1', sku: 'KS-1', title: 'Slim jeans', category: 'tshirts', created_at: new Date().toISOString(), parent_product_id: null, colourways: [], attributes: { color: 'Magenta' }, image_details: [photo()] })
let product: ReturnType<typeof jeans>
let made = false
let version = 1
let listings: { marketplace: string; status: string }[] = []

const reply = (data: unknown, headers: Record<string, string> = {}) => Promise.resolve({ data, error: undefined, response: new Response(null, { status: 200, headers }) })
const asText = () => reply(JSON.stringify(product), { ETag: `"${version}"` })
const refuse = (status: number, type: string) => Promise.resolve({ data: undefined, error: { error: { type, status, message: type, details: [] } }, response: new Response(null, { status }) })
const lost = () => Promise.reject(new TypeError('Failed to fetch'))
const page = (data: unknown[]) => reply({ data, page: { has_more: false, next_cursor: null } })
/** The check runs again, and the next read has its answer. */
const checkAgain = (then: object) => {
  product.image_details[0]!.photo_match = match({ status: 'checking' })
  const answer = get.getMockImplementation()!
  let reads = 0
  get.mockImplementation((path, init) => {
    if (path === '/products/{product_id}' && ++reads > 1) product.image_details[0]!.photo_match = match(then)
    return answer(path, init)
  })
}
const accept = () => reply({ job_id: 'j1', listing_id: 'l1', poll_url: '/x', status: 'queued', estimated_duration_seconds: 30, waiting_for_slot: false })
const keep = () => {
  product.image_details[0]!.photo_match = match({ kept: true })
  return reply({ image_id: 'i1', photo_match: match({ kept: true }) })
}
const recolour = (init: Init) => {
  if (init.params!.header!['If-Match'] !== `"${version}"`) return refuse(409, 'STALE_VERSION')
  version++
  product.attributes = (init.body as { attributes: { color: string } }).attributes
  checkAgain({ status: 'match', colour: 'Blue' })
  return asText()
}

const KEEP = '/images/{image_id}/photo-match/keep'
const posts = (path: string) => post.mock.calls.filter(([p]) => p === path).map(([, i]) => i)
const written = () => posts('/listings/generate').map((i) => [i.body!.marketplace, i.params!.header!['Idempotency-Key']])
const notedKeys = () => readUnfinished('t1')!.writes.map((w) => [w.marketplace, w.key])

beforeEach(() => {
  localStorage.clear()
  signInAs('t1')
  s.tenant = 't1'
  s.navigate.mockReset()
  product = jeans()
  made = false
  version = 1
  listings = []
  get.mockReset().mockImplementation((path) => {
    if (path === '/products') return page(made && s.tenant === 't1' ? [product] : [])
    if (path === '/listings') return page(listings)
    if (path === '/skus/availability') return reply({ sku: 'KS-1', available: true, product_id: null, title: null, is_variant: false, deleted: false })
    if (path === '/products/{product_id}') return made ? asText() : refuse(404, 'NOT_FOUND')
    return new Promise(() => {})
  })
  post.mockReset().mockImplementation((path) => {
    // No check before the save here (./guided-photo-draft.test.tsx has it): these are about the one before the writing.
    if (path === '/catalog/photo-checks') return reply({ check_id: null, status: 'unavailable', photo_match: null })
    if (path === '/products') made = true
    return path === '/products' ? reply(product) : path === '/listings/generate' ? accept() : path === KEEP ? keep() : new Promise(() => {})
  })
  patch.mockReset().mockImplementation((_path, init) => recolour(init))
  del.mockReset().mockImplementation(() => reply(null))
  upload.stage.mockReset().mockResolvedValue({ productId: 'p1', storageKey: 'k' })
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
})

const ANSWERS: Partial<GuidedValues> = { title: 'Slim jeans', sku: 'KS-1', category: 'tshirts', attrs: { ...emptyGuided().attrs, color: 'Magenta' } }
const ui = (step: StepId, listOn: ('amazon' | 'flipkart')[] = ['amazon']) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <TooltipProvider>
      <GuidedForm listOn={listOn} step={step} />
    </TooltipProvider>
  </QueryClientProvider>
)
const start = (values: Partial<GuidedValues> = {}) => writeDraft('t1', { values: { ...emptyGuided(), ...ANSWERS, ...values }, photos: [], attempts: [], id: 'd1' })
const jpg = (name: string) => new File([name], name, { type: 'image/jpeg', lastModified: 1 })
const send = () => screen.getByTestId('guided-send') as HTMLButtonElement
/** The product with its front photo is saved, and the button that writes was pressed. */
const pressWrite = async (listOn?: ('amazon' | 'flipkart')[], values?: Partial<GuidedValues>) => {
  start(values)
  const view = render(ui('photos', listOn))
  await userEvent.upload(screen.getByLabelText('Front photo file'), jpg('front.jpg'))
  await waitFor(() => expect(within(screen.getByTestId('photo-slot-front')).getByText('Ready')).toBeTruthy())
  await userEvent.click(screen.getByTestId('guided-step'))
  await userEvent.click(send())
  return view
}
const card = () => screen.findByTestId('photo-clash', {}, { timeout: 5000 })
const press = (id: string) => userEvent.click(screen.getByTestId(id))
const isWriting = () => waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/^Kuinn is writing/), { timeout: 6000 })
const reload = () => {
  window.dispatchEvent(new Event('pagehide'))
  cleanup()
  forgetPage()
  return render(ui('check'))
}

describe('a photo of another colour', () => {
  it('is asked about and nothing is written; the new colour is saved, checked, and every listing is written once under its kept key', async () => {
    // The photo may have failed the marketplace's own image rules too.
    product.image_details[0]!.compliance_status = 'failed'
    await pressWrite(['amazon', 'flipkart'])
    const asked = await card()
    expect(within(asked).getByTestId('photo-clash-title').textContent).toBe('Your photo looks blue. You wrote Magenta.')
    await waitFor(() => expect(document.activeElement).toBe(asked))
    expect(written()).toEqual([])
    expect(screen.getByTestId('saved-status').textContent).toContain('Kuinn writes once you answer the question about the photo.')
    // The question is what is left to press, not "Try again".
    expect(send().textContent).toBe('See it')
    const keys = notedKeys()
    expect(keys.map(([m]) => m)).toEqual(['amazon', 'flipkart'])
    await press('photo-clash-colour')
    await isWriting()
    expect(patch.mock.calls.map(([, i]) => [i.body, i.params!.header])).toEqual([[{ attributes: { color: 'Blue' } }, { 'If-Match': '"1"' }]])
    expect(written()).toEqual(keys)
    expect(screen.queryByTestId('photo-clash')).toBeNull()
    expect(screen.getByTestId('check-rows').textContent).toContain('Blue')
    expect(posts('/products')).toHaveLength(1)
    expect(readUnfinished('t1')).toBeNull()
  })

  it('a double press on Keep keeps it once and writes once', async () => {
    await pressWrite()
    await card()
    act(() => {
      screen.getByTestId('photo-clash-keep').click()
      screen.getByTestId('photo-clash-keep').click()
    })
    await isWriting()
    expect(posts(KEEP)).toHaveLength(1)
    expect(posts(KEEP)[0]!.params!.path).toEqual({ image_id: 'i1' })
    expect(patch).not.toHaveBeenCalled()
    expect(written()).toHaveLength(1)
  })

  it('a photo read changed the product meanwhile: the colour goes in on the newer version', async () => {
    await pressWrite()
    await card()
    patch.mockImplementationOnce(() => {
      version++
      return refuse(409, 'STALE_VERSION')
    })
    await press('photo-clash-colour')
    await isWriting()
    expect(patch.mock.calls.map(([, i]) => i.params!.header!['If-Match'])).toEqual(['"1"', '"2"'])
  })

  it('another photo takes its place, and is checked before anything is written', async () => {
    await pressWrite()
    await card()
    const input = screen.getByLabelText('Another photo file')
    await userEvent.upload(input, jpg('bad.jpg'))
    expect((await screen.findByTestId('photo-clash-error')).textContent).toBe('This file is not a photo.')
    expect(upload.send).not.toHaveBeenCalled()
    upload.send.mockImplementation(() => {
      product.image_details = [photo({ image_id: 'i2' })]
      checkAgain({ status: 'match' })
      return Promise.resolve({})
    })
    await userEvent.upload(input, jpg('magenta.jpg'))
    await isWriting()
    expect(upload.send.mock.calls.map(([i]) => [i.productId, i.slot, i.file.name])).toEqual([['p1', 'main', 'magenta.jpg']])
    // The server replaces a front by itself.
    expect(del).not.toHaveBeenCalled()
    expect(written()).toHaveLength(1)
  })

  it('a new photo that does not go up is named, and nothing is written', async () => {
    await pressWrite()
    await card()
    upload.send.mockRejectedValue(new Error('x'))
    await userEvent.upload(screen.getByLabelText('Another photo file'), jpg('magenta.jpg'))
    await waitFor(() => expect(screen.getByTestId('saved-status').textContent).toContain('This photo is not added yet: Front.'))
    expect(send().textContent).toBe('Try again')
    expect(written()).toEqual([])
  })

  it('the only photo is a back: the new one goes up, then the old one is removed', async () => {
    product.image_details = [photo({ slot: 'secondary', role: 'back' })]
    await pressWrite()
    await card()
    upload.send.mockImplementation(() => {
      product.image_details.push(photo({ image_id: 'i2', slot: 'secondary', role: 'back', photo_match: match({ status: 'match' }) }))
      return Promise.resolve({})
    })
    del.mockImplementation((_p, i) => {
      product.image_details = product.image_details.filter((d) => d.image_id !== i.params!.path!.image_id)
      return reply(null)
    })
    await userEvent.upload(screen.getByLabelText('Another photo file'), jpg('back.jpg'))
    await isWriting()
    expect(del.mock.calls.map(([, i]) => i.params!.path)).toEqual([{ image_id: 'i1' }])
  })
})

describe('the colour came from the name', () => {
  const blueByName = async () => {
    product = { ...jeans(), title: 'Blue slim jeans', attributes: {} as { color: string }, image_details: [photo({ photo_match: match({ colour: 'blue', seen_colour: 'magenta' }) })] }
    await pressWrite(undefined, { title: 'Blue slim jeans', attrs: emptyGuided().attrs })
    expect(within(await card()).getByTestId('photo-clash-title').textContent).toBe('Your photo looks magenta. You wrote blue.')
  }
  const rename = () => {
    version++
    product.title = 'Magenta slim jeans'
  }

  /** The product was read again, and the listing only waits for a press. */
  const nothingAsked = async () => {
    await waitFor(() => expect(screen.getByTestId('saved-status').textContent).toContain('Writing did not start for Amazon.'))
    expect(send().textContent).toBe('Try again')
  }

  it.each(['back from the product page', 'changed in another tab'])('the name is corrected (%s): the photo is checked again, and written under the kept key', async (how) => {
    await blueByName()
    const keys = notedKeys()
    if (how === 'changed in another tab') {
      rename()
      act(() => void window.dispatchEvent(new Event('focus')))
    } else {
      await press('photo-clash-details')
      expect(s.navigate).toHaveBeenLastCalledWith({ to: '/products/$productId', params: { productId: 'p1' }, search: { edit: 'title' } })
      rename()
      reload()
    }
    await nothingAsked()
    expect(screen.queryByTestId('photo-clash')).toBeNull()
    expect(written()).toEqual([])
    // The server queues the check of the new colour with the request, before it judges the photo.
    const answer = post.getMockImplementation()!
    post.mockImplementation((path, init) => {
      if (path === '/listings/generate') product.image_details[0]!.photo_match = match({ status: 'checking', colour: 'magenta' })
      return answer(path, init)
    })
    await userEvent.click(send())
    await isWriting()
    expect(written()).toEqual(keys)
    expect(product.image_details[0]!.photo_match).toMatchObject({ status: 'checking', colour: 'magenta' })
    expect(posts(KEEP)).toHaveLength(0)
    expect(posts('/products')).toHaveLength(1)
  })

  it('the server could not start the new check and refuses: its question shows, and can be answered', async () => {
    await blueByName()
    const keys = notedKeys()
    rename()
    reload()
    await nothingAsked()
    const answer = post.getMockImplementation()!
    post.mockImplementation((path, init) => (path === '/listings/generate' && !posts(KEEP).length ? refuse(409, 'IMAGE_NON_COMPLIANT') : answer(path, init)))
    await userEvent.click(send())
    await card()
    await press('photo-clash-keep')
    await isWriting()
    expect(posts(KEEP)).toHaveLength(1)
    expect(written()).toEqual([...keys, ...keys])
  })
})

describe('a photo of another product', () => {
  it('is asked about, with the way to the details; the listing stays noted', async () => {
    product.image_details[0]!.photo_match = match({ product_match: 0.1, reason: 'The photo shows trousers, not a jacket.' })
    await pressWrite()
    const asked = await card()
    expect(asked.textContent).toContain('This photo may not show your product.')
    expect(asked.textContent).toContain('The photo shows trousers, not a jacket.')
    expect(within(asked).getAllByRole('button').map((b) => b.textContent)).toEqual(['Keep this photo', 'Change the details', 'Change the photo'])
    const keys = notedKeys()
    await press('photo-clash-details')
    expect(s.navigate).toHaveBeenLastCalledWith({ to: '/products/$productId', params: { productId: 'p1' }, search: { edit: 'title' } })
    expect(notedKeys()).toEqual(keys)
    expect(written()).toEqual([])
  })
})

describe('the question is never lost, and never answered twice', () => {
  it('after a reload it is asked again, and the listing goes out under the same key', async () => {
    await pressWrite()
    await card()
    const keys = notedKeys()
    reload()
    await card()
    expect(written()).toEqual([])
    await press('photo-clash-keep')
    await isWriting()
    expect(written()).toEqual(keys)
    expect(posts('/products')).toHaveLength(1)
  })

  it('the answer went through but its reply was lost: it says so, and the next press sends no second one', async () => {
    await pressWrite()
    await card()
    post.mockImplementationOnce(() => {
      void keep()
      return lost()
    })
    await press('photo-clash-keep')
    expect((await screen.findByTestId('photo-clash-error')).textContent).toContain('Can\'t reach the server.')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('photo-clash')))
    expect(written()).toEqual([])
    await press('photo-clash-keep')
    await isWriting()
    expect(posts(KEEP)).toHaveLength(1)
    expect(written()).toHaveLength(1)
  })

  it('the colour went in but its reply was lost: the next press changes nothing, waits for the new check and writes', async () => {
    await pressWrite()
    await card()
    patch.mockImplementationOnce((_p, init) => {
      void recolour(init)
      return lost()
    })
    await press('photo-clash-colour')
    await screen.findByTestId('photo-clash-error')
    await press('photo-clash-colour')
    await isWriting()
    expect(patch).toHaveBeenCalledTimes(1)
    expect(written()).toHaveLength(1)
    expect(screen.getByTestId('check-rows').textContent).toContain('Blue')
  })

  it('the lost keep did not go through: it is sent again under the same key', async () => {
    await pressWrite()
    await card()
    post.mockImplementationOnce(lost)
    await press('photo-clash-keep')
    await screen.findByTestId('photo-clash-error')
    await press('photo-clash-keep')
    await isWriting()
    const keys = posts(KEEP).map((i) => i.params!.header!['Idempotency-Key'])
    expect(keys).toHaveLength(2)
    expect(new Set(keys).size).toBe(1)
  })

  it('answered in another tab: back here the question is gone, and writing waits for a press', async () => {
    await pressWrite()
    await card()
    void keep()
    act(() => void window.dispatchEvent(new Event('focus')))
    await waitFor(() => expect(screen.queryByTestId('photo-clash')).toBeNull())
    expect(written()).toEqual([])
    expect(send().textContent).toBe('Try again')
    await userEvent.click(send())
    await isWriting()
    expect(posts(KEEP)).toHaveLength(0)
  })

  it('the details were changed in another tab, so an old answer is not sent: the new question shows', async () => {
    await pressWrite()
    await card()
    product.attributes = { color: 'Red' }
    product.image_details[0]!.photo_match = match({ colour: 'Red', checked_at: '2026-12-28T11:00:00Z' })
    await press('photo-clash-keep')
    await waitFor(() => expect(screen.getByTestId('photo-clash-title').textContent).toBe('Your photo looks blue. You wrote Red.'))
    expect(posts(KEEP)).toHaveLength(0)
    expect(written()).toEqual([])
  })

  it('a brand switch while it is open: nothing is sent for the next brand, and it waits in the first', async () => {
    const view = await pressWrite()
    await card()
    const keys = notedKeys()
    act(() => signInAs('t2'))
    s.tenant = 't2'
    view.rerender(ui('check'))
    await waitFor(() => expect(screen.queryByTestId('photo-clash')).toBeNull())
    expect(written()).toEqual([])
    act(() => signInAs('t1'))
    s.tenant = 't1'
    view.rerender(ui('check'))
    await card()
    expect(notedKeys()).toEqual(keys)
    expect(posts(KEEP)).toHaveLength(0)
  })

  it('a brand switch while the answer is on its way: nothing is written for the next brand', async () => {
    await pressWrite()
    await card()
    let answer = () => {}
    post.mockImplementationOnce(() => new Promise((r) => (answer = () => void keep().then(r))))
    await press('photo-clash-keep')
    await waitFor(() => expect(posts(KEEP)).toHaveLength(1))
    act(() => signInAs('t2'))
    await act(async () => answer())
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(written()).toEqual([])
    act(() => signInAs('t1'))
    expect(readUnfinished('t1')!.writes).toHaveLength(1)
  })
})

describe('the server sees the clash first', () => {
  it('its check ended after the wait here: the question shows, and the answer goes on under the same key', async () => {
    product.image_details[0]!.photo_match = match({ status: 'match' })
    const answer = post.getMockImplementation()!
    let refused = false
    post.mockImplementation((path, init) => {
      if (path !== '/listings/generate' || refused) return answer(path, init)
      refused = true
      product.image_details[0]!.photo_match = match()
      return refuse(409, 'IMAGE_NON_COMPLIANT')
    })
    await pressWrite()
    await card()
    expect(written()).toHaveLength(1)
    expect(screen.getByTestId('saved-status').textContent).not.toContain('Writing did not start')
    await press('photo-clash-keep')
    await isWriting()
    const keys = written().map(([, k]) => k)
    expect(keys).toHaveLength(2)
    expect(new Set(keys).size).toBe(1)
  })
})

describe('nothing is asked', () => {
  it('a right front with a wrong back is written', async () => {
    product.image_details = [photo({ photo_match: match({ status: 'match' }) }), photo({ image_id: 'i2', slot: 'secondary', role: 'back' })]
    await pressWrite()
    await isWriting()
    expect(screen.queryByTestId('photo-clash')).toBeNull()
  })

  it('the check failed: it is written, and the page says it was not checked', async () => {
    product.image_details[0]!.photo_match = match({ status: 'failed' })
    await pressWrite()
    await isWriting()
    expect(screen.getByTestId('saved-status').textContent).toContain('Kuinn could not check this photo against your details.')
  })

  it('the check is switched off: it is written after one more look', async () => {
    product.image_details[0]!.photo_match = null
    await pressWrite()
    await isWriting()
    expect(screen.getByTestId('saved-status').textContent).not.toContain('could not check')
    expect(written()).toHaveLength(1)
  })
})

describe('the name and the Colour answer differ', () => {
  it('is said on the last screen before the save, with the way to each, and locks nothing', async () => {
    start({ title: 'Blue slim jeans' })
    render(ui('check'))
    const line = screen.getByTestId('two-colours')
    expect(line.textContent).toContain('The name says Blue. Colour says Magenta.')
    expect(send().disabled).toBe(false)
    await userEvent.click(within(line).getByRole('button', { name: 'Change name' }))
    expect(screen.getByTestId('guided-card').dataset.step).toBe('what')
  })

  it('says nothing for two words of one kind, or a name with two colours', () => {
    start({ title: 'Violet and pink jeans' })
    render(ui('check'))
    expect(screen.queryByTestId('two-colours')).toBeNull()
  })
})
