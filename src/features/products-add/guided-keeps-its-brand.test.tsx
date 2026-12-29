/** A save of the add form stays with the brand and person it started with, through the real API client. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
import { clearSession, getSession } from '@/api/session'
import { TooltipProvider } from '@/components/ui/tooltip'
import { envelope, json } from '@/test/fake-api'
import { installBrands, signInTo, tokensFor, type Sent } from '@/test/two-brands'
import { forgetPage } from '@/test/forget-page'
import { api } from '@/api/client'
import { logout } from '@/lib/auth'
import { readUnfinished, writeDraft } from './guided-draft'
import { emptyGuided, type GuidedValues } from './guided-model'
import type { StepId } from './guided-steps'

const { navigate, toast } = vi.hoisted(() => ({ navigate: vi.fn(), toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
  useNavigate: () => navigate,
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/toast', async (orig) => ({ ...(await orig<object>()), toast }))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), useMe: () => ({ data: undefined }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => () => true }))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => false }))
vi.mock('@/features/assist/flags', async (orig) => ({
  ...(await orig<object>()),
  useCategorySuggestEnabled: () => false,
  useLampsEnabled: () => ({ enabled: false, pending: false }),
}))

const { GuidedForm } = await import('./guided-form')

const DRAFT = 'la.guided-draft.t1.u1'
const jpg = (name: string) => new File([name], name, { type: 'image/jpeg', lastModified: 1 })
const product = { id: 'p1', sku: 'BK-1', title: 'Blue kurta', category: 'ethnic_wear_kurta_sets', created_at: '2026-12-26T10:01:00Z', attributes: {}, image_details: [{ compliance_status: 'passed' }] }

/** What the API answers; a test can take over one path. */
const usual = ({ method, path }: Sent) => {
  if (path === '/brand-profile') return json(200, { default_manufacturer: null, updated_at: null })
  if (path === '/skus/availability') return json(200, { available: true })
  if (path === '/images/upload-url') return json(200, { product_id: 'p1', storage_key: 'k', upload_url: 'http://store.test/k', headers: {} })
  if (path === '/images/upload') return json(202, { image_id: 'i1', job_id: null, status: 'queued' })
  if (path === '/products/p1') return json(200, product)
  if (method === 'POST' && path === '/products') return json(201, product)
  if (path === '/listings/generate') return json(202, { job_id: 'j1', listing_id: 'l1', status: 'queued' })
  return envelope(404, 'NOT_FOUND')
}

/** The store takes the front photo only when `arrive` is called. */
function holdFront(answer: (r: Sent) => Response | Promise<Response> | undefined = () => undefined) {
  let arrive = () => {}
  const held = new Promise<Response>((resolve) => (arrive = () => resolve(new Response(null, { status: 200 }))))
  const log = installBrands((r, req) => (req.url.startsWith('http://store.test') ? held : (answer(r) ?? usual(r))))
  return { ...log, arrive: () => act(async () => arrive()) }
}

/** The form with its screen in the address, as the page has it. */
function form() {
  let open: (step: StepId | null) => void = () => {}
  const Page = () => {
    const [step, setStep] = useState<StepId | null>('photos')
    open = setStep
    return <GuidedForm listOn={['amazon']} step={step ?? undefined} onStep={setStep} />
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <Page />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return { at: (step: StepId) => act(async () => open(step)) }
}
const add = (label: string, name: string) => userEvent.upload(screen.getByLabelText(`${label} photo file`), jpg(name))
/** A kurta with a front photo on its way and a back photo, and "Save and write listing" pressed. */
async function saveWithPhotos(log: ReturnType<typeof holdFront>) {
  const page = form()
  await add('Front', 'front.jpg')
  await add('Back', 'back.jpg')
  await waitFor(() => expect(log.lines()).toEqual(['/images/upload-url as t1/u1']))
  await page.at('check')
  await settled()
  await userEvent.click(screen.getByTestId('guided-send'))
  await waitFor(() => expect(screen.getByText('Saving product…')).toBeTruthy())
  return page
}
/** A press counts once the screen has stood still for a moment (./use-late-press.ts). */
const settled = () => waitFor(() => expect(screen.getByTestId('guided-card').dataset.settled).toBe('true'), { timeout: 2500 })
/** The save has ended, and the form says so. */
const ended = () => screen.findByTestId('saved-status')
/** Long enough for every step that could still go out. */
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 100)))
const draftTitle = () => (JSON.parse(localStorage.getItem(DRAFT) ?? 'null') as { values: { title: string } } | null)?.values.title
const saysNothing = () => {
  expect(navigate).not.toHaveBeenCalled()
  expect(toast.success).not.toHaveBeenCalled()
  expect(toast.error).not.toHaveBeenCalled()
  expect(screen.queryByTestId('saved-status')).toBeNull()
}

const keepDraft = (over: Partial<GuidedValues> = {}) =>
  writeDraft('t1', { values: { ...emptyGuided(), title: 'Blue kurta', sku: 'BK-1', category: product.category, ...over }, photos: [], attempts: [], id: 'd1' })

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  signInTo('t1')
  keepDraft()
  let n = 0
  URL.createObjectURL = () => `blob:${++n}`
  URL.revokeObjectURL = () => {}
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(() => {
  cleanup()
  act(() => forgetPage())
  vi.unstubAllGlobals()
})

describe('a save that waits for the front photo', () => {
  it('sends everything for its brand when nothing changes', async () => {
    const log = holdFront()
    await saveWithPhotos(log)
    await log.arrive()
    await ended()
    expect(log.lines()).toEqual(['/images/upload-url', '/catalog/photo-checks', '/products', '/images/upload-url', '/images/upload', '/listings/generate'].map((p) => `${p} as t1/u1`))
    expect(draftTitle()).toBeUndefined()
  })

  it('a brand switch: nothing is sent for the next brand, and the first brand keeps its answers and photos', async () => {
    const log = holdFront()
    const page = await saveWithPhotos(log)
    act(() => signInTo('t2'))
    await log.arrive()
    await settle()
    expect(log.lines()).toEqual(['/images/upload-url as t1/u1'])
    saysNothing()
    expect(localStorage.getItem('la.guided-draft.t2.u1')).toBeNull()
    expect(draftTitle()).toBe('Blue kurta')
    act(() => signInTo('t1'))
    await page.at('photos')
    expect(within(screen.getByTestId('photo-slot-front')).getByText('Ready')).toBeTruthy()
    // Saved again from there, it goes out whole.
    await page.at('check')
    await settled()
    await userEvent.click(screen.getByTestId('guided-send'))
    await ended()
    expect(log.lines().slice(1)).toEqual(['/catalog/photo-checks', '/products', '/images/upload-url', '/images/upload', '/listings/generate'].map((p) => `${p} as t1/u1`))
  })

  it('a sign out and another person: nothing is sent for them', async () => {
    const log = holdFront()
    await saveWithPhotos(log)
    act(() => clearSession('logout'))
    act(() => signInTo('t9', 'u2'))
    await log.arrive()
    await settle()
    expect(log.lines()).toEqual(['/images/upload-url as t1/u1'])
    saysNothing()
    expect(draftTitle()).toBe('Blue kurta')
  })

  it('another tab switched the brand: the product is not made there', async () => {
    // The refresh answers for another brand.
    const log = holdFront(({ method, path, as }) => {
      if (path === '/auth/refresh') return json(200, tokensFor('t2'))
      return method === 'POST' && path === '/products' && as === 't1/u1' ? envelope(401, 'UNAUTHENTICATED') : undefined
    })
    await saveWithPhotos(log)
    localStorage.setItem('mkos.rt', 'rt-t2-u1')
    await log.arrive()
    await settle()
    expect(log.lines()).toEqual(['/images/upload-url as t1/u1', '/catalog/photo-checks as t1/u1', '/products as t1/u1'])
    saysNothing()
    expect(draftTitle()).toBe('Blue kurta')
  })

  it('a new token for the same person in the middle: the save goes on', async () => {
    let refused = 0
    const log = holdFront(({ method, path }) => {
      if (path === '/auth/refresh') return json(200, tokensFor('t1', 'u1', { jti: `fresh-${refused}` }))
      return method === 'POST' && (path === '/products' || path === '/listings/generate') && refused++ % 2 === 0 ? envelope(401, 'UNAUTHENTICATED') : undefined
    })
    await saveWithPhotos(log)
    await log.arrive()
    await ended()
    expect(log.lines()).toEqual(
      ['/images/upload-url', '/catalog/photo-checks', '/products', '/products', '/images/upload-url', '/images/upload', '/listings/generate', '/listings/generate'].map((p) => `${p} as t1/u1`),
    )
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe('the front photo is refused, so the product is saved without it first', () => {
  const refuseOnce = (then: () => void) => {
    let asked = 0
    return holdFront(({ method, path }) => {
      if (method !== 'POST' || path !== '/products' || asked++) return undefined
      then()
      return envelope(404, 'NOT_FOUND')
    })
  }

  it('in the same brand it is saved, and the photo goes up after', async () => {
    const log = refuseOnce(() => {})
    await saveWithPhotos(log)
    await log.arrive()
    await ended()
    expect(log.lines().filter((l) => l === '/products as t1/u1')).toHaveLength(2)
    expect(log.lines().filter((l) => l === '/images/upload as t1/u1')).toHaveLength(2)
  })

  it('after a switch it is not made in the next brand', async () => {
    const log = refuseOnce(() => act(() => signInTo('t2')))
    await saveWithPhotos(log)
    await log.arrive()
    await settle()
    expect(log.lines()).toEqual(['/images/upload-url as t1/u1', '/catalog/photo-checks as t1/u1', '/products as t1/u1'])
    saysNothing()
    expect(draftTitle()).toBe('Blue kurta')
  })
})

it('a switch while the photos go up after the save: the rest and the listing stay out of the next brand', async () => {
  let minted = 0
  const log = holdFront(({ path }) => {
    if (path === '/images/upload-url' && ++minted === 2) act(() => signInTo('t2'))
    return undefined
  })
  await saveWithPhotos(log)
  await log.arrive()
  await settle()
  expect(log.lines()).toEqual(['/images/upload-url', '/catalog/photo-checks', '/products', '/images/upload-url'].map((p) => `${p} as t1/u1`))
  saysNothing()
  // The product is made, so its answers are not a draft any more. What is left waits in its own brand.
  expect(draftTitle()).toBeUndefined()
  expect(readUnfinished('t1')).toMatchObject({ product: { id: 'p1' }, photos: [{ slot: 'secondary', role: 'back', name: 'back.jpg' }], writes: [{ marketplace: 'amazon' }] })
  expect(readUnfinished('t2')).toBeNull()
})

it('a switch while the product is being made: its photos and listing stay out of the next brand', async () => {
  let made = () => {}
  const held = new Promise<Response>((resolve) => (made = () => resolve(json(201, product))))
  const log = holdFront(({ method, path }) => (method === 'POST' && path === '/products' ? held : undefined))
  await saveWithPhotos(log)
  await log.arrive()
  await waitFor(() => expect(log.lines()).toContain('/products as t1/u1'))
  act(() => signInTo('t2'))
  await act(async () => made())
  await settle()
  expect(log.lines()).toEqual(['/images/upload-url', '/catalog/photo-checks', '/products'].map((p) => `${p} as t1/u1`))
  saysNothing()
})

describe('a photo added to a saved product', () => {
  /** A finished save, then a size chart whose file is read only when `read` is called. */
  async function addSizeChart() {
    const log = holdFront()
    const page = await saveWithPhotos(log)
    await log.arrive()
    await ended()
    const before = log.lines().length
    await page.at('photos')
    let read = () => {}
    const held = new Promise<object>((resolve) => (read = () => resolve({ width: 1200, height: 1200, close: () => {} })))
    const reading = vi.fn(() => held)
    vi.stubGlobal('createImageBitmap', reading)
    await add('Size chart', 'size-chart.jpg')
    await waitFor(() => expect(reading).toHaveBeenCalled())
    return { added: () => log.lines().slice(before), read: () => act(async () => read()) }
  }

  it('goes up in the same brand', async () => {
    const photo = await addSizeChart()
    await photo.read()
    await waitFor(() => expect(photo.added()).toEqual(['/images/upload-url as t1/u1', '/images/upload as t1/u1']))
  })

  it('is not sent to the next brand after a switch', async () => {
    const photo = await addSizeChart()
    act(() => signInTo('t2'))
    await photo.read()
    await settle()
    expect(photo.added()).toEqual([])
  })
})

describe('what follows the save is not asked for in the next brand', () => {
  it('a switch while the photos are checked: no more looks, no listing, and both wait in the first brand under the same key', async () => {
    const looks: string[] = []
    const log = holdFront(({ method, path, as }) => {
      if (method !== 'GET' || path !== '/products/p1') return undefined
      looks.push(as)
      return json(200, { ...product, image_details: [{ compliance_status: 'pending' }] })
    })
    await saveWithPhotos(log)
    await log.arrive()
    await waitFor(() => expect(looks).toEqual(['t1/u1']))
    const key = readUnfinished('t1')!.writes[0]!.key
    act(() => signInTo('t2'))
    await act(() => new Promise<void>((r) => setTimeout(r, 1700)))
    expect(looks).toEqual(['t1/u1'])
    expect(log.lines().filter((l) => l.startsWith('/listings'))).toEqual([])
    saysNothing()
    expect(readUnfinished('t1')!.writes).toEqual([{ marketplace: 'amazon', key }])
  })

  it('a switch while the sizes are added: their job is not looked up there, and stays noted', async () => {
    keepDraft({ category: 'tshirts', sizes: { picked: ['M'], barcodes: {}, again: [] } })
    const jobs: string[] = []
    const log = holdFront(({ method, path, as }) => {
      if (method === 'POST' && path === '/products/bulk') return json(202, { import_id: 'i1', job_id: 'j1', status: 'queued' })
      if (path !== '/jobs/j1') return undefined
      jobs.push(as)
      return as === 't1/u1' ? json(200, { id: 'j1', status: 'running' }) : envelope(404, 'NOT_FOUND')
    })
    await saveWithPhotos(log)
    await log.arrive()
    await waitFor(() => expect(jobs).toEqual(['t1/u1']))
    act(() => signInTo('t2'))
    await act(() => new Promise<void>((r) => setTimeout(r, 1200)))
    expect(jobs).toEqual(['t1/u1'])
    expect(readUnfinished('t1')!.sizes).toMatchObject({ left: ['M'], job: { importId: 'i1', jobId: 'j1' } })
    // Back at once: the form goes on from the job, and sends no second file.
    act(() => signInTo('t1'))
    await waitFor(() => expect(jobs.length).toBeGreaterThan(1))
    expect(log.lines().filter((l) => l.startsWith('/products/bulk'))).toEqual(['/products/bulk as t1/u1'])
  })
  it('a switch while "Try again" sends a photo: the product is not looked up there for its sizes', async () => {
    keepDraft({ category: 'tshirts', sizes: { picked: ['M'], barcodes: {}, again: [] } })
    let refusals = 2
    let hold: Promise<Response> | null = null
    let release = () => {}
    const looks: string[] = []
    const log = holdFront(({ method, path, as }) => {
      if (method === 'GET' && path === '/products/p1') looks.push(as)
      if (method === 'POST' && path === '/products/bulk') return envelope(429, 'RATE_LIMITED')
      if (path !== '/images/upload') return undefined
      if (refusals-- > 1) return envelope(429, 'RATE_LIMITED')
      hold ??= new Promise((resolve) => (release = () => resolve(json(202, { image_id: 'i1', job_id: null, status: 'queued' }))))
      return hold
    })
    await saveWithPhotos(log)
    await log.arrive()
    await ended()
    const before = log.lines().length
    await userEvent.click(screen.getByTestId('guided-send'))
    await waitFor(() => expect(log.lines().slice(before)).toContain('/images/upload as t1/u1'))
    looks.length = 0
    act(() => signInTo('t2'))
    await act(async () => release())
    await settle()
    expect(looks).toEqual([])
    expect(log.lines().filter((l) => l.includes('t2'))).toEqual([])
    expect(readUnfinished('t1')!.sizes!.left).toEqual(['M'])
  })

  it('a taken SKU answered after a switch: the products are not read there', async () => {
    let answer = () => {}
    const held = new Promise<Response>((resolve) => (answer = () => resolve(envelope(409, 'SKU_CONFLICT'))))
    const lists: string[] = []
    const log = holdFront(({ method, path, as }) => {
      if (method === 'POST' && path === '/products') return held
      if (path === '/products') lists.push(as)
      return undefined
    })
    await saveWithPhotos(log)
    await log.arrive()
    await waitFor(() => expect(log.lines()).toContain('/products as t1/u1'))
    act(() => signInTo('t2'))
    await settle()
    lists.length = 0
    await act(async () => answer())
    await settle()
    expect(lists).toEqual([])
    expect(draftTitle()).toBe('Blue kurta')
  })

  it('a switch while the SKU is checked: the SKUs of the sizes are not checked there', async () => {
    keepDraft({ category: 'tshirts', sizes: { picked: ['M'], barcodes: {}, again: [] } })
    let answer = () => {}
    const held = new Promise<Response>((resolve) => (answer = () => resolve(json(200, { available: true }))))
    let hold = false
    const log = holdFront(({ path }) => (hold && path === '/skus/availability' ? held : undefined))
    const page = form()
    await page.at('check')
    await settled()
    hold = true
    await userEvent.click(screen.getByTestId('guided-send'))
    await waitFor(() => expect(screen.getByText('Saving product…')).toBeTruthy())
    act(() => signInTo('t2'))
    await act(async () => answer())
    await settle()
    expect(log.lines()).toEqual([])
    expect(draftTitle()).toBe('Blue kurta')
  })
})

it('a switch and straight back while the product is being made: the old save stops, and one press sends the rest once', async () => {
  keepDraft({ category: 'tshirts', sizes: { picked: ['M'], barcodes: {}, again: [] } })
  let made = () => {}
  const held = new Promise<Response>((resolve) => (made = () => resolve(json(201, { ...product, category: 'tshirts' }))))
  const log = holdFront(({ method, path }) => {
    if (method === 'POST' && path === '/products') return held
    if (method === 'POST' && path === '/products/bulk') return json(202, { import_id: 'i1', job_id: 'j1', status: 'queued' })
    if (path === '/jobs/j1') return json(200, { id: 'j1', status: 'succeeded' })
    if (path === '/imports/i1/rows') return json(200, { data: [{ sku: 'BK-1-M', status: 'imported', errors: [] }], page: { has_more: false, next_cursor: null } })
    if (method === 'GET' && path === '/products') return json(200, { data: [], page: { has_more: false, next_cursor: null } })
    if (method === 'GET' && path === '/listings') return json(200, { data: [], page: { has_more: false, next_cursor: null } })
    return undefined
  })
  const page = await saveWithPhotos(log)
  await log.arrive()
  await waitFor(() => expect(log.lines()).toContain('/products as t1/u1'))
  act(() => signInTo('t2'))
  act(() => signInTo('t1'))
  await act(async () => made())
  await ended()
  expect(log.lines()).toEqual(['/images/upload-url', '/skus/availability-check', '/catalog/photo-checks', '/products'].map((p) => `${p} as t1/u1`))
  await page.at('check')
  await settled()
  await userEvent.click(screen.getByTestId('guided-send'))
  await waitFor(() => expect(log.lines().at(-1)).toBe('/listings/generate as t1/u1'))
  expect(log.lines().slice(4)).toEqual(['/images/upload-url', '/images/upload', '/products/bulk', '/listings/generate'].map((p) => `${p} as t1/u1`))
})

it('a sign-out in the middle of typing or saving leaves nothing of the product in this browser', async () => {
  const kept = () => Object.keys({ ...localStorage }).filter((k) => k.startsWith('la.guided'))
  let made = () => {}
  const held = new Promise<Response>((resolve) => (made = () => resolve(json(201, product))))
  const log = holdFront(({ method, path }) => (method === 'POST' && path === '/products' ? held : path === '/auth/logout' ? new Response(null, { status: 204 }) : undefined))
  await saveWithPhotos(log)
  await log.arrive()
  await waitFor(() => expect(log.lines()).toContain('/products as t1/u1'))
  expect(kept()).not.toEqual([])
  await act(() => logout())
  // The save is answered, and the form closes, after the sign-out.
  await act(async () => made())
  cleanup()
  await settle()
  expect(kept()).toEqual([])
})

it('a session that is found over while the sign-out waits for the server still leaves nothing', async () => {
  let done = () => {}
  const held = new Promise<Response>((resolve) => (done = () => resolve(new Response(null, { status: 204 }))))
  installBrands((r) => (r.path === '/auth/logout' ? held : envelope(401, 'UNAUTHENTICATED')))
  const out = logout()
  await api.GET('/auth/me').catch(() => undefined)
  expect(getSession().endReason).toBe('expired')
  done()
  await act(() => out)
  expect(Object.keys({ ...localStorage }).filter((k) => k.startsWith('la.guided'))).toEqual([])
})

it('a session another tab finds expired keeps the last words typed, and the token of a newer sign-in', async () => {
  installBrands((r) => usual(r))
  const page = form()
  await page.at('what')
  const box = screen.getAllByRole('textbox').find((b) => (b as HTMLInputElement).value === 'Blue kurta')!
  await userEvent.type(box, ' with long sleeves')
  localStorage.setItem('mkos.rt', 'newer')
  const otherTab = new BroadcastChannel('mkos-auth')
  await act(async () => {
    otherTab.postMessage({ type: 'logout', expired: true })
    await vi.waitFor(() => expect(getSession().endReason).toBe('expired'))
  })
  otherTab.close()
  cleanup()
  expect(draftTitle()).toBe('Blue kurta with long sleeves')
  expect(localStorage.getItem('mkos.rt')).toBe('newer')
})
