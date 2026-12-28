/**
 * Each product read signs a new address for the same photo, and the browser downloads a photo again
 * for each new address. A re-read keeps the address on screen while it is the same photo with time
 * left; a changed photo, an address about to end, one that failed, and another brand take the new one.
 */
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SavedPhoto } from '@/components/la/saved-photo'

const server = {
  reads: 0,
  /** Seconds each signed address is good for. */
  life: 570,
  /** The stored file of the main photo: another image id is another file. */
  main: 'img-1',
}
const sign = (file: string) => ({ url: `https://s.test/b/${file}/vision.jpg?sig=${server.reads}`, at: new Date(Date.now() + server.life * 1000).toISOString() })
const product = (id: string) => {
  const main = sign(server.main)
  const back = sign('img-back')
  return {
    id,
    sku: 'K-1',
    title: `Read ${server.reads}`,
    attributes: {},
    images: [],
    thumbnail_url: main.url,
    thumbnail_expires_at: main.at,
    image_details: [
      { image_id: server.main, slot: 'main', view_url: main.url, view_expires_at: main.at },
      { image_id: 'img-back', slot: 'secondary', view_url: back.url, view_expires_at: back.at },
    ],
  }
}
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<object>()),
  api: {
    GET: (path: string, init?: { parseAs?: string }) => {
      server.reads++
      const body = path === '/products' ? { data: [product('p1'), product('p2')], page: { has_more: false, next_cursor: null, limit: 200 } } : product('p1')
      return Promise.resolve({ data: init?.parseAs === 'text' ? JSON.stringify(body) : body, response: new Response() })
    },
  },
}))
let tenantId = 't1'
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<object>()), useSession: () => ({ tenantId }) }))

const { createQueryClient } = await import('@/lib/query-client')
const { keysFor } = await import('@/lib/query-keys')
const { useProduct } = await import('./api')
const { useAllProducts } = await import('@/features/products-add/catalog')
const { mainView, useRefreshListViews, useRefreshProductViews, viewsById } = await import('./image-views')

function ProductPhotos() {
  const p = useProduct('p1').data
  const refresh = useRefreshProductViews('p1')
  if (!p) return null
  return (
    <>
      <p data-testid="title">{p.title}</p>
      <SavedPhoto src={mainView(p)} alt="main" onError={refresh} />
      <SavedPhoto src={viewsById(p).get('img-back')} alt="back" onError={refresh} />
    </>
  )
}
function ListPhotos() {
  const p = useAllProducts().data?.rows[0]
  const refresh = useRefreshListViews()
  if (!p) return null
  return (
    <>
      <p data-testid="title">{p.title}</p>
      <SavedPhoto src={p.thumbnail_url} alt="main" onError={refresh} />
    </>
  )
}

let qc: QueryClient
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-28T09:00:00Z') })
  Object.assign(server, { reads: 0, life: 570, main: 'img-1' })
  tenantId = 't1'
  qc = createQueryClient()
})
afterEach(() => {
  cleanup()
  qc.clear()
  vi.useRealTimers()
})

const app = (what: 'product' | 'list') => <QueryClientProvider client={qc}>{what === 'product' ? <ProductPhotos /> : <ListPhotos />}</QueryClientProvider>
const src = (alt = 'main') => screen.getByAltText(alt).getAttribute('src')
const read = async (n: number) => waitFor(() => expect(screen.getByTestId('title').textContent).toBe(`Read ${n}`))
const readAgain = async (n: number) => {
  await act(() => qc.invalidateQueries({ queryKey: keysFor(tenantId).products.all() }))
  await read(n)
}

describe.each(['product', 'list'] as const)('photo addresses of a %s read', (what) => {
  it('ten re-reads keep the first address: the browser downloads the photo once', async () => {
    render(app(what))
    await read(1)
    const first = src()
    expect(first).toContain('sig=1')
    for (let n = 2; n <= 11; n++) {
      vi.setSystemTime(Date.now() + 3000)
      await readAgain(n)
      expect(src()).toBe(first)
    }
  })

  it('takes the new address once the kept one has two minutes left', async () => {
    render(app(what))
    await read(1)
    vi.setSystemTime(Date.now() + 449_000)
    await readAgain(2)
    expect(src()).toContain('sig=1')
    vi.setSystemTime(Date.now() + 1_000)
    await readAgain(3)
    expect(src()).toContain('sig=3')
  })

  it('a changed photo shows at once', async () => {
    render(app(what))
    await read(1)
    server.main = 'img-2'
    await readAgain(2)
    expect(src()).toBe('https://s.test/b/img-2/vision.jpg?sig=2')
  })

  it('an address that failed is always replaced, also while the extra read is held back', async () => {
    // Past any wait another test left behind.
    vi.setSystemTime(Date.now() + 3_600_000)
    render(app(what))
    await read(1)
    fireEvent.error(screen.getByAltText('main'))
    await read(2)
    expect(src()).toContain('sig=2')
    // Fails again within 30 s: no read of its own, but the next one brings a new address.
    fireEvent.error(screen.getByAltText('main'))
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(server.reads).toBe(2)
    await readAgain(3)
    expect(src()).toContain('sig=3')
  })

  it('a failed address is still replaced when the screen changes the cached read in between', async () => {
    // Past any wait another test left behind.
    vi.setSystemTime(Date.now() + 5_400_000)
    render(app(what))
    await read(1)
    fireEvent.error(screen.getByAltText('main'))
    await read(2)
    fireEvent.error(screen.getByAltText('main'))
    // A deleted product leaves the list, a size chart lands on the product: no read, a new object.
    const keys = keysFor(tenantId)
    act(() => {
      if (what === 'list') qc.setQueriesData<{ rows: { id: string }[] }>({ queryKey: keys.products.list() }, (old) => old && { ...old, rows: old.rows.filter((p) => p.id !== 'p2') })
      else qc.setQueriesData<object>({ queryKey: keys.products.detail('p1') }, (old) => old && { ...old, size_chart_suggestion: { status: 'read' } })
    })
    expect(server.reads).toBe(2)
    await readAgain(3)
    expect(src()).toContain('sig=3')
  })

  it('another brand gets its own address', async () => {
    const { rerender } = render(app(what))
    await read(1)
    tenantId = 't2'
    rerender(app(what))
    await read(2)
    expect(src()).toContain('sig=2')
  })
})

it('photos seen at different times are renewed together, so the timed re-reads do not multiply', async () => {
  render(app('product'))
  await read(1)
  // A new main photo five minutes in: its address ends five minutes after the other one.
  vi.setSystemTime(Date.now() + 300_000)
  server.main = 'img-2'
  await readAgain(2)
  expect(src('back')).toContain('sig=1')
  expect(src('main')).toContain('sig=2')
  // The timed re-read, a minute before the first one ends, brings both.
  vi.setSystemTime(Date.now() + 210_000)
  await readAgain(3)
  expect(src('back')).toContain('sig=3')
  expect(src('main')).toContain('sig=3')
})

it('one failed photo leaves the address of the others', async () => {
  vi.setSystemTime(Date.now() + 7_200_000)
  render(app('product'))
  await read(1)
  fireEvent.error(screen.getByAltText('back'))
  await read(2)
  expect(src('back')).toContain('sig=2')
  expect(src('main')).toContain('sig=1')
})
