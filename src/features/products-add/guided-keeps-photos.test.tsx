/** Leaving the add form and coming back, and setting the brand's manufacturer without leaving it. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { TooltipProvider } from '@/components/ui/tooltip'
import { emptyGuided } from './guided-model'

const navigate = vi.fn()
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, hash: _hash, params: _params, search: _search, children, ...rest }: { to: string; hash?: string; params?: object; search?: object; children: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => navigate,
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), useMe: () => ({ data: undefined }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => () => true }))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => false }))
vi.mock('@/features/assist/flags', async (orig) => ({
  ...(await orig<object>()),
  useCategorySuggestEnabled: () => false,
  useLampsEnabled: () => ({ enabled: false, pending: false }),
}))
const { get, post, patch, stage, send } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), stage: vi.fn(), send: vi.fn() }))
vi.mock('@/api/client', async (orig) => ({ ...(await orig<object>()), api: { GET: get, POST: post, PATCH: patch } }))
vi.mock('@/features/analytics-images/images/upload', async (orig) => ({ ...(await orig<object>()), stageImageForNewProduct: stage, uploadImage: send }))

const { GuidedForm } = await import('./guided-form')

const reply = (body: unknown, status = 200, etag = '"v1"') => {
  const response = new Response(JSON.stringify(body), { status, headers: { ETag: etag } })
  return Promise.resolve(status < 400 ? { data: body, error: undefined, response } : { data: undefined, error: body, response })
}
const never = () => new Promise<never>(() => {})
const jpg = (name: string) => new File([name], name, { type: 'image/jpeg', lastModified: 1 })

/** A signed-in session of one person in one brand, as the sign-in and the brand switch store it. */
function signIn(tid: string, sub = 'u1') {
  const part = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600, tid, sub }))
  act(() => storeTokens({ access_token: `h.${part}.s`, refresh_token: 'r', token_type: 'bearer', expires_in: 3600 } as never))
}

const MAKER = { legal_name: 'Sample Textiles', address_line1: '12 Mill Road', address_line2: null, city: 'Surat', state_code: 'GJ', postal_code: '395002', country_code: 'IN', gstin: null }
let maker: typeof MAKER | null = null
const urls = new Set<string>()

/** Open the form as the route does. The returned function leaves it, like any link would. */
function open(startAt: 'identity' | 'media' | 'care' = 'media') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <GuidedForm listOn={['amazon']} startAt={startAt} />
      </TooltipProvider>
    </QueryClientProvider>,
  ).unmount
}
const go = (name: RegExp) => userEvent.click(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name }))
const add = (label: string, name: string) => userEvent.upload(screen.getByLabelText(`${label} photo file`), jpg(name))
const tile = (id: string) => screen.getByTestId(`photo-slot-${id}`)
const preview = (id: string) => tile(id).querySelector('img')?.getAttribute('src') ?? null
const asksToLeave = () => {
  const e = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(e)
  return e.defaultPrevented
}

beforeEach(() => {
  localStorage.clear()
  navigate.mockClear()
  maker = null
  urls.clear()
  let n = 0
  URL.createObjectURL = () => {
    const url = `blob:${++n}`
    urls.add(url)
    return url
  }
  URL.revokeObjectURL = (url) => void urls.delete(url)
  get.mockReset().mockImplementation((path: string) => {
    if (path === '/brand-profile') return reply({ default_manufacturer: maker, updated_at: null })
    if (path === '/skus/availability') return reply({ available: true })
    return never()
  })
  post.mockReset().mockImplementation(never)
  patch.mockReset().mockImplementation((_path: string, { body }: { body: { default_manufacturer: typeof MAKER } }) => {
    maker = body.default_manufacturer
    return reply({ default_manufacturer: maker, updated_at: null }, 200, '"v2"')
  })
  stage.mockReset().mockResolvedValue({ productId: 'minted', storageKey: 'k' })
  send.mockReset().mockResolvedValue({})
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
  signIn('t1')
})
afterEach(() => {
  cleanup()
  act(() => clearSession('logout'))
})

describe('"Set for the brand" on Care and legal', () => {
  const dialog = () => screen.getByRole('dialog', { name: 'Brand manufacturer' })
  const openDialog = async () => {
    open('media')
    await add('Front', 'front.jpg')
    await go(/^Identity/)
    await userEvent.type(screen.getByRole('textbox', { name: 'Product name' }), 'Blue kurta')
    await go(/^Care and legal/)
    await userEvent.click(await screen.findByText('Set for the brand'))
    return dialog()
  }
  const fill = async (box: HTMLElement) => {
    const type = (name: string, value: string) => fireEvent.change(within(box).getByRole('textbox', { name }), { target: { value } })
    type('Legal name', MAKER.legal_name)
    type('Address', MAKER.address_line1)
    type('City', MAKER.city)
    await userEvent.click(within(box).getByRole('combobox', { name: 'State' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Gujarat' }))
    type('PIN code', MAKER.postal_code)
  }
  const formIsUnchanged = async () => {
    expect(screen.getByRole('heading', { level: 2, name: 'Care and legal' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Blue kurta')
    expect(navigate).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalledWith('/products', expect.anything())
    await go(/^Photos/)
    expect(preview('front')).toBeTruthy()
    expect(stage).toHaveBeenCalledTimes(1)
  }

  it('saves it to the brand on the spot, and the form uses it at once with nothing lost', async () => {
    const box = await openDialog()
    await fill(box)
    await userEvent.click(within(box).getByTestId('manufacturer-save'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(patch).toHaveBeenCalledTimes(1)
    expect(patch.mock.calls[0]![1].params.header).toEqual({ 'If-Match': '"v1"' })
    expect(patch.mock.calls[0]![1].body.default_manufacturer).toMatchObject({ legal_name: MAKER.legal_name, state_code: 'GJ', postal_code: MAKER.postal_code })
    expect(screen.getByTestId('brand-manufacturer').textContent).toContain('Uses your brand manufacturer.')
    // The keyboard stays at the place it was, not at the top of the page.
    expect(document.activeElement?.textContent).toMatch(/^Manufacturer/)
    await formIsUnchanged()
  })

  it('Enter in a field saves nothing: not the product, not the brand', async () => {
    const box = await openDialog()
    await userEvent.type(within(box).getByRole('textbox', { name: 'Legal name' }), 'Sample{Enter}')
    expect(patch).not.toHaveBeenCalled()
    expect(dialog()).toBeTruthy()
    expect(post).not.toHaveBeenCalledWith('/products', expect.anything())
  })

  it('Cancel with nothing typed closes it at once', async () => {
    const box = await openDialog()
    await userEvent.click(within(box).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await formIsUnchanged()
  })

  it.each(['Escape', 'Cancel'])('%s asks before typed text is dropped', async (way) => {
    const box = await openDialog()
    await userEvent.type(within(box).getByRole('textbox', { name: 'Legal name' }), 'Sample')
    const close = () => (way === 'Escape' ? userEvent.keyboard('{Escape}') : userEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' })))
    await close()
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Keep editing' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(within(dialog()).getByRole<HTMLInputElement>('textbox', { name: 'Legal name' }).value).toBe('Sample')
    await close()
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(patch).not.toHaveBeenCalled()
    await formIsUnchanged()
  })

  it('someone else set it meanwhile: the typed text stays, and saving again uses it', async () => {
    const box = await openDialog()
    await fill(box)
    maker = { ...MAKER, legal_name: 'Other Maker' }
    patch.mockImplementationOnce(() => reply({ error: { type: 'STALE_VERSION', status: 409, message: 'Changed', details: [], correlation_id: 'c1' } }, 409))
    await userEvent.click(within(box).getByTestId('manufacturer-save'))
    expect(await within(dialog()).findByText('Someone changed this while you were editing')).toBeTruthy()
    expect(within(dialog()).getByRole<HTMLInputElement>('textbox', { name: 'Legal name' }).value).toBe(MAKER.legal_name)
    expect(within(dialog()).queryByRole('button', { name: 'Remove' })).toBeNull()
    await userEvent.click(within(dialog()).getByTestId('manufacturer-save'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByTestId('brand-manufacturer').textContent).toContain(MAKER.legal_name)
  })
})

describe('leaving the add form and coming back in the same tab', () => {
  it('has every photo in its place once, and the last words typed', async () => {
    const leave = open()
    await add('Front', 'front.jpg')
    await add('Back', 'back.jpg')
    await userEvent.click(screen.getByTestId('more-photos-toggle'))
    await userEvent.upload(screen.getByLabelText('Photo files'), [jpg('one.jpg'), jpg('two.jpg')])
    const before = [preview('front'), preview('back')]
    await go(/^Identity/)
    await userEvent.type(screen.getByRole('textbox', { name: 'Product name' }), 'Blue kurta')
    leave()
    open()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Blue kurta')
    expect([preview('front'), preview('back')]).toEqual(before)
    expect(before.every((url) => url && urls.has(url))).toBe(true)
    expect(preview('close_up')).toBeNull()
    expect(within(screen.getByTestId('new-images')).getAllByRole('listitem').map((li) => li.querySelector('p')!.textContent)).toEqual(['one.jpg', 'two.jpg'])
    expect(screen.queryByTestId('photos-again')).toBeNull()
    expect(urls.size).toBe(4)
  })

  it('a photo on its way when the form closed is sent once, and reads Ready after', async () => {
    let arrive: (v: object) => void = () => {}
    stage.mockImplementation(() => new Promise((resolve) => (arrive = resolve)))
    const leave = open()
    await add('Front', 'front.jpg')
    await waitFor(() => expect(stage).toHaveBeenCalledTimes(1))
    leave()
    open()
    expect(within(tile('front')).getByText('Uploading…')).toBeTruthy()
    await act(async () => arrive({ productId: 'minted', storageKey: 'k' }))
    expect(await within(tile('front')).findByText('Ready')).toBeTruthy()
    expect(stage).toHaveBeenCalledTimes(1)
  })

  it('another brand never sees them, and the first brand still has them', async () => {
    const leave = open()
    await add('Front', 'front.jpg')
    // A switch while the form is open: the next brand gets a form of its own.
    signIn('t2')
    expect(preview('front')).toBeNull()
    expect(localStorage.getItem('la.guided-draft.t2')).toBeNull()
    leave()
    signIn('t1')
    open()
    expect(preview('front')).toBeTruthy()
  })

  it('after a sign out, or for another person, they are gone', async () => {
    const leave = open()
    await add('Front', 'front.jpg')
    leave()
    act(() => clearSession('logout'))
    expect(urls.size).toBe(0)
    expect(asksToLeave()).toBe(false)
    signIn('t1')
    const again = open()
    expect(preview('front')).toBeNull()
    // It says so, because the answers are still there.
    expect(screen.getByTestId('photos-again').textContent).toContain('Front')
    await add('Front', 'front.jpg')
    again()
    act(() => clearSession('expired'))
    signIn('t1', 'u2')
    open()
    expect(preview('front')).toBeNull()
    expect(urls.size).toBe(0)
  })

  it('a session that ran out keeps them for the same person', async () => {
    const leave = open()
    await add('Front', 'front.jpg')
    leave()
    act(() => clearSession('expired'))
    signIn('t1')
    open()
    expect(preview('front')).toBeTruthy()
  })

  it('they belong to one draft: when another tab saved or replaced it, they do not join the next product', async () => {
    const leave = open()
    await add('Front', 'front.jpg')
    leave()
    localStorage.removeItem('la.guided-draft.t1')
    const again = open()
    expect(preview('front')).toBeNull()
    expect(urls.size).toBe(0)
    await add('Front', 'front.jpg')
    again()
    localStorage.setItem('la.guided-draft.t1', JSON.stringify({ values: { ...emptyGuided(), title: 'Another' }, savedAt: '2026-12-26T10:00:00Z' }))
    open()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Another')
    expect(preview('front')).toBeNull()
  })

  it('a saved product takes all of them, and the next product starts with none', async () => {
    localStorage.setItem('la.guided-draft.t1', JSON.stringify({ values: { ...emptyGuided(), title: 'Blue kurta', sku: 'BK-1', category: 'ethnic_wear_kurta_sets' }, savedAt: '2026-12-26T10:00:00Z' }))
    const first = open()
    await add('Front', 'front.jpg')
    await add('Back', 'back.jpg')
    first()
    const second = open('identity')
    post.mockImplementation((path: string) => (path === '/products' ? reply({ id: 'minted', sku: 'BK-1', title: 'Blue kurta', category: 'ethnic_wear_kurta_sets', created_at: '2026-12-26T10:01:00Z' }, 201) : never()))
    await go(/^Variants/)
    await userEvent.click(screen.getByTestId('guided-next'))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ to: '/add/variants' })))
    expect(post.mock.calls.find(([path]) => path === '/products')![1].body.image_uploads).toEqual([{ storage_key: 'k', slot: 'main' }])
    expect(stage).toHaveBeenCalledTimes(1)
    expect(send.mock.calls.map(([i]) => [i.file.name, i.slot, i.role, i.productId])).toEqual([['back.jpg', 'secondary', 'back', 'minted']])
    expect(asksToLeave()).toBe(false)
    second()
    expect(urls.size).toBe(0)
    open()
    expect(preview('front')).toBeNull()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('New product')
    expect(screen.queryByTestId('photos-again')).toBeNull()
  })
})

describe('a reload or a closed tab', () => {
  it('the browser asks while photos are not saved, on any page of the app, and never without them', async () => {
    const leave = open()
    expect(asksToLeave()).toBe(false)
    await add('Front', 'front.jpg')
    expect(asksToLeave()).toBe(true)
    leave()
    expect(asksToLeave()).toBe(true)
    open()
    await userEvent.click(within(tile('front')).getByRole('button', { name: /^Remove front photo/i }))
    expect(asksToLeave()).toBe(false)
    expect(urls.size).toBe(0)
  })

  it('files past the 20 the form holds are let go', async () => {
    open()
    await userEvent.click(screen.getByTestId('more-photos-toggle'))
    await userEvent.upload(screen.getByLabelText('Photo files'), Array.from({ length: 23 }, (_, i) => jpg(`${i}.jpg`)))
    expect(within(screen.getByTestId('new-images')).getAllByRole('listitem')).toHaveLength(20)
    expect(urls.size).toBe(20)
  })

  it('a file that was refused is not worth a question', async () => {
    open()
    await userEvent.upload(screen.getByLabelText('Front photo file'), new File(['x'], 'notes.pdf', { type: 'application/pdf' }), { applyAccept: false })
    expect(asksToLeave()).toBe(false)
  })

  it('after a reload the form names the photos to add again, until they are back', async () => {
    const leave = open()
    await add('Front', 'front.jpg')
    await add('Back', 'back.jpg')
    leave()
    const kept = localStorage.getItem('la.guided-draft.t1')!
    // What a reload leaves behind: the draft of this browser, and none of the files.
    act(() => clearSession('logout'))
    localStorage.setItem('la.guided-draft.t1', kept)
    signIn('t1')
    const reloaded = open('identity')
    const note = screen.getByTestId('photos-again')
    expect(note.textContent).toContain('Add your photos again')
    expect(note.textContent).toContain('Front, Back')
    await userEvent.click(within(note).getByRole('button', { name: 'Go to photos' }))
    await add('Front', 'front.jpg')
    expect(screen.getByTestId('photos-again').textContent).not.toContain('Front,')
    // Said again on the next visit, but only for what is still missing.
    reloaded()
    open()
    expect(screen.getByTestId('photos-again').textContent).toContain('You had chosen: Back.')
    await userEvent.click(within(screen.getByTestId('photos-again')).getByRole('button', { name: 'I don’t need them' }))
    expect(screen.queryByTestId('photos-again')).toBeNull()
  })
})
