import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/errors'
import type { ProductDetail } from '@/features/products/api'
import type { PriceField } from './price-on-amazon'

const mutateAsync = vi.fn()
const fetchProduct = vi.fn()
const toast = { success: vi.fn(), info: vi.fn() }

vi.mock('@/features/products/api', () => ({
  fetchProduct: (...a: unknown[]) => fetchProduct(...a),
  useUpdateProduct: () => ({ mutateAsync, isPending: false }),
}))
vi.mock('@/lib/toast', () => ({ toast }))

const { useProductEditSession } = await import('./product-edit-session')

const product = (over: Partial<ProductDetail> = {}): ProductDetail => ({
  id: 'p1',
  sku: 'KS-1',
  title: 'Cotton kurta',
  status: 'active',
  category: 'kurtas',
  created_at: '2026-11-07T10:00:00Z',
  identifier_exemption: false, brand_name_inherited: false, size_chart_read_enabled: false, category_suggest_enabled: false, photo_reading: false, photo_links_pending: false,
  updated_at: '2026-11-07T10:00:00Z',
  attributes: {},
  mrp: '1299.00',
  attribute_literals: {},
  etag: '"v1"',
  ...over,
})

const BOTH: PriceField[] = ['selling_price', 'mrp']
const ONLY_MRP: PriceField[] = ['mrp']

const stale = () => new ApiError({ type: 'STALE_VERSION', status: 409, message: 'stale' })

beforeEach(() => {
  mutateAsync.mockReset()
  fetchProduct.mockReset()
  toast.success.mockReset()
  toast.info.mockReset()
})

function setup(p = product()) {
  const r = renderHook(() => useProductEditSession(p, false, 'none'))
  act(() => r.result.current.start())
  return r
}

describe('product edit session', () => {
  it('409: keeps my change on top of theirs; the retry never reverts their MRP', async () => {
    const r = setup()
    act(() => r.result.current.patch({ title: 'My title' }))
    mutateAsync.mockRejectedValueOnce(stale())
    fetchProduct.mockResolvedValueOnce(product({ mrp: '999.00', updated_at: '2026-11-07T11:00:00Z', etag: '"v2"' }))
    let out: string | undefined
    await act(async () => {
      out = await r.result.current.save()
    })
    expect(out).toBe('stale')
    expect(r.result.current.stale).toBe(true)
    expect(r.result.current.d.mrp).toBe('999.00')
    expect(r.result.current.d.title).toBe('My title')
    mutateAsync.mockResolvedValueOnce(product({ title: 'My title', mrp: '999.00', etag: '"v3"' }))
    await act(async () => {
      await r.result.current.save()
    })
    expect(mutateAsync).toHaveBeenLastCalledWith({ body: { title: 'My title' }, etag: '"v2"' })
  })

  it('409 and the re-read fails: shows that error, no loop', async () => {
    const r = setup()
    act(() => r.result.current.patch({ title: 'My title' }))
    mutateAsync.mockRejectedValueOnce(stale())
    const readErr = new ApiError({ type: 'INTERNAL_ERROR', status: 500, message: 'down' })
    fetchProduct.mockRejectedValueOnce(readErr)
    let out: string | undefined
    await act(async () => {
      out = await r.result.current.save()
    })
    expect(out).toBe('failed')
    expect(r.result.current.error).toBe(readErr)
    expect(mutateAsync).toHaveBeenCalledTimes(1)
  })

  it('a product cached without an ETag is read before the PATCH', async () => {
    const r = setup(product({ etag: undefined }))
    act(() => r.result.current.patch({ title: 'My title' }))
    fetchProduct.mockResolvedValueOnce(product({ etag: '"v9"' }))
    mutateAsync.mockResolvedValueOnce(product({ title: 'My title', etag: '"v10"' }))
    await act(async () => {
      await r.result.current.save()
    })
    expect(mutateAsync).toHaveBeenCalledWith({ body: { title: 'My title' }, etag: '"v9"' })
    expect(toast.success).toHaveBeenCalled()
  })

  it('a save the server applied as a no-op is not reported as saved', async () => {
    const r = setup()
    act(() => r.result.current.patch({ title: 'My title' }))
    mutateAsync.mockResolvedValueOnce(product())
    await act(async () => {
      await r.result.current.save()
    })
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.info).toHaveBeenCalled()
  })

  it.each([
    ['a price', { sellingPrice: '899' }, { selling_price: '899.00' }, 'price'],
    ['an MRP', { mrp: '1199' }, { mrp: '1199.00' }, 'MRP'],
    ['both', { sellingPrice: '899', mrp: '1199' }, { selling_price: '899.00', mrp: '1199.00' }, 'price'],
  ])('%s changed while Amazon has the listing: says when Amazon gets it, true too for a price put back', async (_, mine, stored, word) => {
    const r = setup(product({ selling_price: '999.00' }))
    act(() => r.result.current.patch(mine))
    mutateAsync.mockResolvedValueOnce(product({ selling_price: '999.00', ...stored }))
    await act(async () => {
      await r.result.current.save(BOTH)
    })
    expect(toast.success).toHaveBeenCalledWith('Saved in Kuinn', {
      description: `Amazon gets a changed ${word} only when a new version is sent.`,
    })
  })

  it.each([
    ['another field', { title: 'My title' }, { title: 'My title' }, BOTH],
    ['a price Amazon does not have', { sellingPrice: '899' }, { selling_price: '899.00' }, []],
    ['a price its sizes do not take', { sellingPrice: '899' }, { selling_price: '899.00' }, ONLY_MRP],
    ['a price taken away', { sellingPrice: '' }, { selling_price: null }, BOTH],
  ])('%s: today’s words', async (_, mine, stored, onAmazon) => {
    const r = setup(product({ selling_price: '999.00' }))
    act(() => r.result.current.patch(mine))
    mutateAsync.mockResolvedValueOnce(product({ selling_price: '999.00', ...stored }))
    await act(async () => {
      await r.result.current.save(onAmazon)
    })
    expect(toast.success).toHaveBeenCalledWith('Product saved', { description: 'Listings made before this change are checked again before they are sent.' })
  })

  it('both changed, and the sizes take only the MRP: names the MRP', async () => {
    const r = setup(product({ selling_price: '999.00' }))
    act(() => r.result.current.patch({ sellingPrice: '899', mrp: '1199' }))
    mutateAsync.mockResolvedValueOnce(product({ selling_price: '899.00', mrp: '1199.00' }))
    await act(async () => {
      await r.result.current.save(ONLY_MRP)
    })
    expect(toast.success).toHaveBeenCalledWith('Saved in Kuinn', { description: 'Amazon gets a changed MRP only when a new version is sent.' })
  })

  it('cancel with unsaved changes asks first', () => {
    const r = setup()
    act(() => r.result.current.patch({ title: 'My title' }))
    act(() => r.result.current.cancel())
    expect(r.result.current.editing).toBe(true)
    expect(r.result.current.confirmCancel).toBe(true)
    act(() => r.result.current.discard())
    expect(r.result.current.editing).toBe(false)
  })
})
