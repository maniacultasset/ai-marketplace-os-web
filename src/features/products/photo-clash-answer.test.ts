import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/errors'
import type { ProductDetail } from './api'

const [fetchProduct, patchProduct, keepPhoto] = [vi.fn(), vi.fn(), vi.fn()]
vi.mock('./api', async (orig) => ({ ...(await orig<object>()), fetchProduct, patchProduct, keepPhoto }))
const { sendClashAnswer } = await import('./photo-clash-answer')
const { openClash } = await import('./photo-clash')

const product = (kept = false, etag = '"1"', image = 'i1') =>
  ({
    id: 'p1',
    etag,
    colourways: [],
    attributes: { color: 'Magenta' },
    image_details: [{ image_id: image, slot: 'main', role: null, colourway_id: null, photo_match: { status: 'mismatch', kept, colour: 'Magenta', seen_colour: 'blue', product_match: 0.9, colour_match: 0.05, reason: 'r', checked_at: 'T1' } }],
  }) as unknown as ProductDetail
const clash = openClash(product())!
const send = <T,>(step: () => Promise<T>) => step()
const answer = (a: Parameters<typeof sendClashAnswer>[2]) => sendClashAnswer('p1', clash, a, { send, key: 'k1' })
const err = (status: number, type: string) => new ApiError({ type: type as never, status, message: 'm' })

beforeEach(() => {
  fetchProduct.mockReset().mockImplementation(() => Promise.resolve(product()))
  patchProduct.mockReset().mockResolvedValue(product(false, '"2"'))
  keepPhoto.mockReset().mockResolvedValue({})
})

describe('sendClashAnswer', () => {
  it('keeps the photo under the key it was given', async () => {
    await answer({ kind: 'keep' })
    expect(keepPhoto).toHaveBeenCalledWith('i1', 'k1')
    expect(patchProduct).not.toHaveBeenCalled()
  })

  it('sends nothing when it is answered already, or the photo was replaced', async () => {
    fetchProduct.mockResolvedValueOnce(product(true)).mockResolvedValueOnce(product(false, '"1"', 'i2'))
    await answer({ kind: 'keep' })
    await answer({ kind: 'colour', colour: 'Blue' })
    expect(keepPhoto).not.toHaveBeenCalled()
    expect(patchProduct).not.toHaveBeenCalled()
  })

  it.each([
    [404, 'NOT_FOUND'],
    [409, 'INVALID_STATUS_TRANSITION'],
  ])('a keep of a photo that asks nothing any more is an answer (%i %s); any other refusal is not', async (status, type) => {
    keepPhoto.mockRejectedValueOnce(err(status, type)).mockRejectedValueOnce(err(403, 'FORBIDDEN'))
    await expect(answer({ kind: 'keep' })).resolves.toBeTruthy()
    await expect(answer({ kind: 'keep' })).rejects.toMatchObject({ status: 403 })
  })

  it('reads again once for a newer version, and not for ever', async () => {
    fetchProduct.mockResolvedValueOnce(product(false, '"1"')).mockResolvedValueOnce(product(false, '"2"'))
    patchProduct.mockRejectedValueOnce(err(409, 'STALE_VERSION'))
    await answer({ kind: 'colour', colour: 'Blue' })
    expect(patchProduct.mock.calls.map((c) => [c[1], c[2]])).toEqual([
      [{ attributes: { color: 'Blue' } }, '"1"'],
      [{ attributes: { color: 'Blue' } }, '"2"'],
    ])
    patchProduct.mockClear().mockRejectedValue(err(409, 'STALE_VERSION'))
    await expect(answer({ kind: 'colour', colour: 'Blue' })).rejects.toMatchObject({ type: 'STALE_VERSION' })
    expect(patchProduct).toHaveBeenCalledTimes(2)
  })
})
