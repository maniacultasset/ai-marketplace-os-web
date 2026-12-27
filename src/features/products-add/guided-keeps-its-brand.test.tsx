/** A save of the add form stays with the brand and person it started with, through the real API client. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
import { clearSession } from '@/api/session'
import { TooltipProvider } from '@/components/ui/tooltip'
import { envelope, json } from '@/test/fake-api'
import { installBrands, signInTo, tokensFor, type Sent } from '@/test/two-brands'
import { emptyGuided } from './guided-model'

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

const DRAFT = 'la.guided-draft.t1'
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

function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <GuidedForm listOn={['amazon']} startAt="media" />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}
const add = (label: string, name: string) => userEvent.upload(screen.getByLabelText(`${label} photo file`), jpg(name))
/** A kurta with a front photo on its way and a back photo, and "Save and write listing" pressed. */
async function saveWithPhotos(log: ReturnType<typeof holdFront>) {
  open()
  await add('Front', 'front.jpg')
  await add('Back', 'back.jpg')
  await waitFor(() => expect(log.lines()).toEqual(['/images/upload-url as t1/u1']))
  await userEvent.click(screen.getByTestId('guided-send'))
  await waitFor(() => expect(screen.getByTestId('guided-send').textContent).toContain('Saving product'))
}
/** Long enough for every step that could still go out. */
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 100)))
const draftTitle = () => (JSON.parse(localStorage.getItem(DRAFT) ?? 'null') as { values: { title: string } } | null)?.values.title
const saysNothing = () => {
  expect(navigate).not.toHaveBeenCalled()
  expect(toast.success).not.toHaveBeenCalled()
  expect(toast.error).not.toHaveBeenCalled()
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  localStorage.setItem(DRAFT, JSON.stringify({ values: { ...emptyGuided(), title: 'Blue kurta', sku: 'BK-1', category: product.category }, savedAt: '2026-12-26T10:00:00Z' }))
  let n = 0
  URL.createObjectURL = () => `blob:${++n}`
  URL.revokeObjectURL = () => {}
  Element.prototype.scrollIntoView ??= () => {}
  signInTo('t1')
})
afterEach(() => {
  cleanup()
  act(() => clearSession('logout'))
  vi.unstubAllGlobals()
})

describe('a save that waits for the front photo', () => {
  it('sends everything for its brand when nothing changes', async () => {
    const log = holdFront()
    await saveWithPhotos(log)
    await log.arrive()
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: '/products/$productId', params: { productId: 'p1' } }))
    expect(log.lines()).toEqual(['/images/upload-url', '/products', '/images/upload-url', '/images/upload', '/listings/generate'].map((p) => `${p} as t1/u1`))
    expect(draftTitle()).toBeUndefined()
  })

  it('a brand switch: nothing is sent for the next brand, and the first brand keeps its answers and photos', async () => {
    const log = holdFront()
    await saveWithPhotos(log)
    act(() => signInTo('t2'))
    await log.arrive()
    await settle()
    expect(log.lines()).toEqual(['/images/upload-url as t1/u1'])
    saysNothing()
    expect(localStorage.getItem('la.guided-draft.t2')).toBeNull()
    expect(draftTitle()).toBe('Blue kurta')
    act(() => signInTo('t1'))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Blue kurta')
    expect(within(screen.getByTestId('photo-slot-front')).getByText('Ready')).toBeTruthy()
    // Saved again from there, it goes out whole.
    await userEvent.click(screen.getByTestId('guided-send'))
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(log.lines().slice(1)).toEqual(['/products', '/images/upload-url', '/images/upload', '/listings/generate'].map((p) => `${p} as t1/u1`))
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
    // The old token is refused, and the stored refresh token is the other tab's by now.
    const log = holdFront(({ method, path, as }) => {
      if (path === '/auth/refresh') return json(200, tokensFor('t2'))
      return method === 'POST' && path === '/products' && as === 't1/u1' ? envelope(401, 'UNAUTHENTICATED') : undefined
    })
    await saveWithPhotos(log)
    localStorage.setItem('mkos.rt', 'rt-t2-u1')
    await log.arrive()
    await settle()
    expect(log.lines()).toEqual(['/images/upload-url as t1/u1', '/products as t1/u1'])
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
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(log.lines()).toEqual(
      ['/images/upload-url', '/products', '/products', '/images/upload-url', '/images/upload', '/listings/generate', '/listings/generate'].map((p) => `${p} as t1/u1`),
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
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(log.lines().filter((l) => l === '/products as t1/u1')).toHaveLength(2)
    expect(log.lines().filter((l) => l === '/images/upload as t1/u1')).toHaveLength(2)
  })

  it('after a switch it is not made in the next brand', async () => {
    const log = refuseOnce(() => act(() => signInTo('t2')))
    await saveWithPhotos(log)
    await log.arrive()
    await settle()
    expect(log.lines()).toEqual(['/images/upload-url as t1/u1', '/products as t1/u1'])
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
  expect(log.lines()).toEqual(['/images/upload-url', '/products', '/images/upload-url'].map((p) => `${p} as t1/u1`))
  saysNothing()
  // The product is made, so its answers are not a draft any more.
  expect(draftTitle()).toBeUndefined()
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
  expect(log.lines()).toEqual(['/images/upload-url', '/products'].map((p) => `${p} as t1/u1`))
  saysNothing()
})

describe('a photo added to a saved product', () => {
  /** A finished save, then a size chart whose file is read only when `read` is called. */
  async function addSizeChart() {
    const log = holdFront()
    await saveWithPhotos(log)
    await log.arrive()
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    const before = log.lines().length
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
