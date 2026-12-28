import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { signInTo } from '@/test/two-brands'
import { signInAs } from '@/test/forget-page'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
}))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), useSession: () => ({ tenantId: 't1', userId: 'u1' }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => () => true }))
let photosOn = false
vi.mock('@/hooks/use-capabilities', async (orig) => ({ ...(await orig<object>()), useCapability: () => photosOn }))

const chart = (...sizes: string[]) => ({ unit: 'cm', basis: 'garment', rows: sizes.map((size) => ({ size, chest: 40 })) })
const STYLE: Record<string, unknown> = { id: 'style-1', sku: 'KS-1', title: 'Kurta set', category: 'ethnic_wear_kurta_sets', parent_product_id: null, colourways: [], size_chart: chart('S', 'M', 'L', 'XL') }
vi.mock('@/features/products/api', async (orig) => ({ ...(await orig<object>()), useProduct: () => ({ data: STYLE, isPending: false, error: null }) }))
vi.mock('./catalog', async (orig) => ({ ...(await orig<object>()), useAllProducts: () => ({ data: { rows: [STYLE] } }) }))
vi.mock('./list-on', async (orig) => ({ ...(await orig<object>()), useConnectedMarketplaces: () => ({ connected: [], error: null }) }))

const uploadImage = vi.fn()
vi.mock('@/features/analytics-images/images/upload', async (orig) => ({ ...(await orig<object>()), uploadImage: (...a: unknown[]) => uploadImage(...a) }))

const get = vi.fn()
const post = vi.fn()
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { GET: (...a: unknown[]) => get(...a), POST: (...a: unknown[]) => post(...a) },
}))

const { VariantsPage } = await import('./variants-page')
const { readUnfinished, writeUnfinished } = await import('./guided-draft')
const { emptyGuided } = await import('./guided-model')

const ok = (body: unknown, status = 200) => Promise.resolve({ data: body, error: undefined, response: new Response(JSON.stringify(body), { status }) })
const held = (sku: string, product_id: string, title: string) => ({ sku, available: false, product_id, title, is_variant: true, deleted: false })

function open() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <VariantsPage productId="style-1" />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

const bulk = () => post.mock.calls.filter((c) => c[0] === '/products/bulk')

beforeEach(() => {
  STYLE['size_chart'] = chart('S', 'M', 'L', 'XL')
  STYLE['category'] = 'ethnic_wear_kurta_sets'
  delete STYLE['identifier_exemption']
  get.mockReset()
  post.mockReset()
  get.mockImplementation(() => new Promise(() => {}))
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(cleanup)

describe('Variants grid duplicate SKU check (client feedback 11 Nov, item 3)', () => {
  it('says each variant SKU goes as its seller SKU, flags one another product holds, and does not save', async () => {
    post.mockImplementation((path: string) => {
      if (path === '/skus/availability-check') return ok({ checked: 4, taken: [held('KS-1-M', 'other', 'Linen shirt')] })
      return ok({ import_id: 'i1', job_id: 'j1', status: 'queued' }, 202)
    })
    open()
    expect(screen.getByTestId('variant-sku-hint').textContent).toContain('Sent as that variant’s seller SKU.')
    // Another product's SKU is shown on its row at once, before any save.
    expect(await screen.findByText('KS-1-M is already used by a size or colour of “Linen shirt”. Give this variant another SKU.')).toBeTruthy()
    expect(post.mock.calls.find((c) => c[0] === '/skus/availability-check')![1].body).toEqual({ skus: ['KS-1-S', 'KS-1-M', 'KS-1-L', 'KS-1-XL'] })
    expect(screen.queryByText(/KS-1-S is already used/)).toBeNull()
    expect(screen.getByText(/Each is checked against your other products/)).toBeTruthy()
    await userEvent.click(screen.getByTestId('variants-save'))
    await waitFor(() => expect((screen.getByTestId('variants-save') as HTMLButtonElement).disabled).toBe(false))
    expect(bulk()).toHaveLength(0)
  })

  it('saves once every SKU is free in the brand', async () => {
    post.mockImplementation((path: string) => (path === '/skus/availability-check' ? ok({ checked: 4, taken: [] }) : ok({ import_id: 'i1', job_id: 'j1', status: 'queued' }, 202)))
    open()
    await userEvent.click(screen.getByTestId('variants-save'))
    await waitFor(() => expect(bulk()).toHaveLength(1))
  })

  it('still saves when the check cannot answer: the import checks each row', async () => {
    const error = { error: { type: 'INTERNAL_ERROR', message: 'm', status: 500, correlation_id: 'req-1', details: null, error_report: null } }
    post.mockImplementation((path: string) =>
      path === '/skus/availability-check'
        ? Promise.resolve({ data: undefined, error, response: new Response(JSON.stringify(error), { status: 500 }) })
        : ok({ import_id: 'i1', job_id: 'j1', status: 'queued' }, 202),
    )
    open()
    await userEvent.click(screen.getByTestId('variants-save'))
    await waitFor(() => expect(bulk()).toHaveLength(1))
  })
})

describe('Sizes ticked on the add form (F09)', () => {
  const keep = (id: string) =>
    writeUnfinished('t1', {
      product: { id, sku: 'KS-1', title: 'Kurta set', category: 'ethnic_wear_kurta_sets', created_at: '2026-12-26T10:00:00Z', parent_product_id: null },
      values: { ...emptyGuided(), title: 'Kurta set', sku: 'KS-1', sizes: { picked: ['M', '3XL'], barcodes: { M: '4006381333931' }, again: [] } },
      photos: [],
      asked: false,
      writes: [],
      sizes: { left: ['M', '3XL'], file: null, job: null, why: {}, reason: null, closed: false },
    })
  beforeEach(() => {
    localStorage.clear()
    signInAs('t1')
    post.mockImplementation((path: string) => (path === '/skus/availability-check' ? ok({ checked: 2, taken: [] }) : ok({ import_id: 'i1', job_id: 'j1', status: 'queued' }, 202)))
  })

  it('are filled in with their barcodes, and are done once this page has saved them', async () => {
    keep('style-1')
    open()
    await userEvent.click(screen.getByTestId('variants-save'))
    await waitFor(() => expect(bulk()).toHaveLength(1))
    const file = await ((bulk()[0]![1] as { body: FormData }).body.get('file') as File).text()
    expect(file.trimEnd().split('\r\n').slice(2)).toEqual(['KS-1-M,KS-1,Kurta set,ethnic_wear_kurta_sets,,M,,,,gtin,4006381333931,', 'KS-1-3XL,KS-1,Kurta set,ethnic_wear_kurta_sets,,3XL,,,,,,'])
    await waitFor(() => expect(readUnfinished('t1')).toBeNull())
  })

  it('a type chosen after the ticks gives the size system: waist sizes are numbers', async () => {
    STYLE['category'] = 'jeans'
    writeUnfinished('t1', {
      product: { id: 'style-1', sku: 'KS-1', title: 'Blue jeans', category: null, created_at: '2026-12-26T10:00:00Z', parent_product_id: null },
      values: { ...emptyGuided(), title: 'Blue jeans', sku: 'KS-1', sizes: { picked: ['30', '32'], barcodes: {}, again: [] } },
      photos: [],
      asked: false,
      writes: [],
      sizes: { left: ['30', '32'], file: null, job: null, why: {}, reason: null, closed: false },
    })
    open()
    await userEvent.click(screen.getByTestId('variants-save'))
    await waitFor(() => expect(bulk()).toHaveLength(1))
    const file = await ((bulk()[0]![1] as { body: FormData }).body.get('file') as File).text()
    expect(file.split('\r\n')[1]).toContain(',numeric,')
  })

  it('of another product stay with that product', async () => {
    keep('style-2')
    open()
    await userEvent.click(screen.getByTestId('variants-save'))
    await waitFor(() => expect(bulk()).toHaveLength(1))
    expect(await ((bulk()[0]![1] as { body: FormData }).body.get('file') as File).text()).toContain('KS-1-XL')
    expect(readUnfinished('t1')?.sizes?.left).toEqual(['M', '3XL'])
  })
})

describe('the brand changes in the middle', () => {
  it('during the SKU check: the sizes are not sent for the next brand', async () => {
    let answer = () => {}
    const checked = new Promise<void>((resolve) => (answer = resolve))
    post.mockImplementation(async (path: string) => {
      if (path !== '/skus/availability-check') return ok({ import_id: 'i1', job_id: 'j1', status: 'queued' }, 202)
      await checked
      return ok({ checked: 4, taken: [] })
    })
    open()
    await userEvent.click(screen.getByTestId('variants-save'))
    expect(bulk()).toHaveLength(0)
    signInTo('t2')
    answer()
    await new Promise((r) => setTimeout(r, 50))
    expect(bulk()).toHaveLength(0)
  })

  it('while a photo is read: it is not sent for the next brand', async () => {
    photosOn = true
    uploadImage.mockReset()
    URL.createObjectURL ??= () => 'blob:x'
    URL.revokeObjectURL ??= () => {}
    vi.stubGlobal('createImageBitmap', async () => {
      signInTo('t3')
      return { width: 10, height: 10, close: () => {} }
    })
    post.mockImplementation(() => ok({ checked: 4, taken: [] }))
    open()
    const card = screen.getByRole('heading', { name: 'Size chart' }).parentElement!
    fireEvent.change(card.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'chart', { type: 'image/jpeg' })] } })
    await new Promise((r) => setTimeout(r, 50))
    vi.unstubAllGlobals()
    photosOn = false
    expect(uploadImage).not.toHaveBeenCalled()
  })
})

describe('Size chart photo: why it was not taken', () => {
  beforeEach(() => {
    photosOn = true
  })
  afterEach(() => {
    photosOn = false
  })
  const add = (type: string) => {
    URL.createObjectURL ??= () => 'blob:x'
    URL.revokeObjectURL ??= () => {}
    post.mockImplementation(() => ok({ checked: 4, taken: [] }))
    open()
    const card = screen.getByRole('heading', { name: 'Size chart' }).parentElement!
    fireEvent.change(card.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'chart', { type })] } })
    return card
  }
  /** The chip is one line by default, which a long reason would push out of the card. */
  const wraps = (chip: Element) => {
    expect(chip.classList.contains('whitespace-normal')).toBe(true)
    expect(chip.classList.contains('h-auto')).toBe(true)
    expect(chip.classList.contains('whitespace-nowrap')).toBe(false)
  }

  it('wraps the reason a photo is refused', () => {
    const card = add('image/webp')
    const chip = card.querySelector('[data-status=error]')!
    expect(chip.textContent).toContain('WebP photos cannot be checked. Save the photo as JPG or PNG and add it again.')
    wraps(chip)
  })

  it('wraps the reason an upload failed, and leaves room for Retry', async () => {
    uploadImage.mockRejectedValue(new Error('down'))
    const card = add('image/jpeg')
    await waitFor(() => expect(card.querySelector('[data-status=error]')).toBeTruthy())
    const chip = card.querySelector('[data-status=error]')!
    wraps(chip)
    expect(chip.classList.contains('shrink')).toBe(true)
    expect(chip.parentElement!.classList.contains('max-w-full')).toBe(true)
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
  })
})

describe('Variants grid starting sizes (KTEST-E2E-01: chart S, M, L showed S, M, L, XL)', () => {
  const sizeTags = () => [...screen.getAllByText('variants will be created. Kuinn never adds one you did not list.', { exact: false })].map((n) => n.textContent)
  it('starts with exactly the size chart’s sizes', async () => {
    post.mockImplementation(() => ok({ checked: 3, taken: [] }))
    STYLE['size_chart'] = chart('S', 'M', 'L')
    open()
    expect(sizeTags()[0]).toContain('3 variants will be created')
    await waitFor(() => expect(post.mock.calls.find((c) => c[0] === '/skus/availability-check')![1].body).toEqual({ skus: ['KS-1-S', 'KS-1-M', 'KS-1-L'] }))
  })
  it('starts with no sizes when the style has no size chart', () => {
    STYLE['size_chart'] = null
    open()
    expect(sizeTags()[0]).toContain('0 variants will be created')
    expect(screen.getByText('Add colours or sizes above to build the matrix.')).toBeTruthy()
  })
})

describe('What a new matrix starts with', () => {
  const sent = async () => {
    post.mockImplementation((path: string) =>
      path === '/skus/availability-check' ? ok({ checked: 1, taken: [] }) : ok({ import_id: 'i1', job_id: 'j1', status: 'queued' }, 202),
    )
    open()
    await userEvent.click(screen.getByTestId('variants-save'))
    await waitFor(() => expect(bulk()).toHaveLength(1))
    const text = await ((bulk()[0]![1].body as FormData).get('file') as File).text()
    const [head, style] = text.split(/\r?\n/).map((l) => l.split(','))
    return Object.fromEntries(head!.map((h, i) => [h.replace(/^\uFEFF/, ''), style![i]]))
  }
  it('saves jeans as numeric and keeps the exemption confirmed on the product', async () => {
    Object.assign(STYLE, { category: 'jeans', size_chart: chart('32'), identifier_exemption: true })
    expect(await sent()).toMatchObject({ size_system: 'numeric', identifier_exemption: 'yes' })
  })
  it('saves a kurta set as alpha with no exemption', async () => {
    expect(await sent()).toMatchObject({ size_system: 'alpha', identifier_exemption: '' })
  })
})
