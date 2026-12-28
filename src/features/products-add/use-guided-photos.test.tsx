import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/errors'
import { startWork } from '@/api/work'
import type { UploadInput } from '@/features/analytics-images/images/upload'
import { forgetPage, signInAs } from '@/test/forget-page'

vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<object>()), useSession: () => ({ tenantId: 't1', userId: 'u1' }) }))
const upload = vi.hoisted(() => ({
  stage: vi.fn<(file: File, slot: string) => Promise<{ productId: string; storageKey: string }>>(),
  send: vi.fn<(input: UploadInput) => Promise<unknown>>(),
}))
vi.mock('@/features/analytics-images/images/upload', async (orig) => ({ ...(await orig<object>()), stageImageForNewProduct: upload.stage, uploadImage: upload.send }))

const { PHOTO_READY_LIMIT_MS, PHOTO_SEND_LIMIT_MS, useGuidedPhotos } = await import('./use-guided-photos')
const { photoErrorText } = await import('./new-images-model')

const jpg = (name: string, body = name) => new File([body], name, { type: 'image/jpeg', lastModified: 1 })
/** The form on screen. Rendered again after `unmount`, it is the same person coming back to it. */
const form = () =>
  renderHook(() => useGuidedPhotos({ tenantId: 't1', userId: 'u1', draft: null }), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>,
  })
const setup = () => form().result
const names = (r: ReturnType<typeof setup>) => r.current.images.map((i) => `${i.file.name}:${i.stage.kind}`)

beforeEach(() => {
  URL.createObjectURL = () => 'blob:x'
  URL.revokeObjectURL = () => {}
  upload.stage.mockReset().mockResolvedValue({ productId: 'minted', storageKey: 'k' })
  upload.send.mockReset().mockResolvedValue({})
  // The browser reads every file but one that is not a photo.
  vi.stubGlobal('createImageBitmap', async (f: File) => {
    if (f.name.startsWith('bad')) throw new Error('no')
    return f.name.startsWith('huge') ? { width: 9000, height: 5000, close() {} } : { width: 1000, height: 1000, close() {} }
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  forgetPage()
})

describe('photos of the add form', () => {
  it('a bad file on a tile that holds a good photo leaves the good photo, and is named', async () => {
    const r = setup()
    await act(() => r.current.add([jpg('front.jpg')], 'main'))
    await waitFor(() => expect(names(r)).toEqual(['front.jpg:staged']))
    // It passes the type and size check, so only reading it shows that it is not a photo.
    await act(() => r.current.add([jpg('bad.jpg')], 'main'))
    expect(names(r)).toEqual(['front.jpg:staged'])
    expect(r.current.leftOut).toEqual([{ slot: 'main', role: null, name: 'bad.jpg', reason: 'This file is not a readable image. Choose a JPG or PNG photo.' }])
    // The next good photo clears the line and takes the place.
    await act(() => r.current.add([jpg('new.jpg')], 'main'))
    await waitFor(() => expect(names(r)).toEqual(['new.jpg:staged']))
    expect(r.current.leftOut).toEqual([])
  })

  it('a photo over 40 million pixels is refused before it is sent', async () => {
    const r = setup()
    await act(() => r.current.add([jpg('huge.jpg')], 'main'))
    expect(r.current.images).toEqual([])
    expect(r.current.leftOut[0]!.reason).toBe('The photo is 9,000 x 5,000 pixels, too large to check. Make it smaller, for example 3,000 pixels on the long side.')
    expect(upload.stage).not.toHaveBeenCalled()
  })

  it('two quick picks for one tile: the last one stays, however long each takes to read', async () => {
    let slow: () => void = () => {}
    vi.stubGlobal('createImageBitmap', (f: File) =>
      f.name === 'slow.jpg' ? new Promise((res) => (slow = () => res({ width: 10, height: 10, close() {} }))) : Promise.resolve({ width: 10, height: 10, close() {} }),
    )
    const r = setup()
    await act(async () => {
      const a = r.current.add([jpg('slow.jpg')], 'secondary', 'back')
      const b = r.current.add([jpg('quick.jpg')], 'secondary', 'back')
      await Promise.resolve()
      slow()
      await Promise.all([a, b])
    })
    expect(names(r)).toEqual(['quick.jpg:queued'])
  })

  it('a store that never answers does not hold the save: the front goes up after it', async () => {
    let late: (v: { productId: string; storageKey: string }) => void = () => {}
    upload.stage.mockReturnValue(new Promise((res) => (late = res)))
    const r = setup()
    await act(() => r.current.add([jpg('front.jpg')], 'main'))
    vi.useFakeTimers()
    let waited = false
    await act(async () => {
      void r.current.ready().then(() => (waited = true))
      await vi.advanceTimersByTimeAsync(PHOTO_READY_LIMIT_MS - 1)
    })
    expect(waited).toBe(false)
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(waited).toBe(true)
    expect(names(r)).toEqual(['front.jpg:queued'])
    expect(r.current.staged()).toBeUndefined()
    // The late answer names another product id, so it is ignored.
    await act(async () => late({ productId: 'other', storageKey: 'k' }))
    expect(names(r)).toEqual(['front.jpg:queued'])
  })

  it('after the save it sends what the create did not attach, and keeps what failed with a retry', async () => {
    const r = setup()
    await act(() => r.current.add([jpg('front.jpg')], 'main'))
    await act(() => r.current.add([jpg('back.jpg')], 'secondary', 'back'))
    await waitFor(() => expect(names(r)).toEqual(['front.jpg:staged', 'back.jpg:queued']))
    upload.send.mockRejectedValueOnce(new ApiError({ status: 429, type: 'RATE_LIMITED' as never, message: 'x' }))
    let failed = 0
    await act(async () => void (failed = await r.current.join('minted', startWork())))
    expect(failed).toBe(1)
    expect(names(r)).toEqual(['front.jpg:done', 'back.jpg:failed'])
    const back = r.current.images[1]!
    expect(back.stage.kind === 'failed' && photoErrorText(back.stage.error)).toBe('Kuinn is still checking other photos. Try again in a minute.')
    await act(async () => r.current.retry(back.localId))
    await waitFor(() => expect(names(r)).toEqual(['front.jpg:done', 'back.jpg:done']))
    // The same try, so the same key.
    expect(upload.send.mock.calls.map(([i]) => i.multipartKey)).toEqual([back.multipartKey, back.multipartKey])
  })

  it('a photo that takes too long is stopped, says so, and the next one still goes up', async () => {
    upload.send.mockImplementationOnce(({ signal }) => new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')))))
    const r = setup()
    await act(() => r.current.add([jpg('back.jpg')], 'secondary', 'back'))
    await act(() => r.current.add([jpg('extra.jpg')], 'secondary'))
    vi.useFakeTimers()
    await act(async () => {
      void r.current.join('p1', startWork())
      await vi.advanceTimersByTimeAsync(PHOTO_SEND_LIMIT_MS)
    })
    expect(names(r)).toEqual(['back.jpg:failed', 'extra.jpg:done'])
    const back = r.current.images[0]!
    expect(back.stage.kind === 'failed' && photoErrorText(back.stage.error)).toContain('took too long')
  })

  it('a product that has a front keeps it', async () => {
    const r = setup()
    await act(() => r.current.add([jpg('front.jpg')], 'main'))
    await act(() => r.current.add([jpg('back.jpg')], 'secondary', 'back'))
    await act(async () => void (await r.current.join('p1', startWork(), { keepFront: true })))
    expect(upload.send.mock.calls.map(([i]) => i.role)).toEqual(['back'])
  })

  it('a form closed while a photo is read: the photo is kept, waits for the save, and the save waits for it', async () => {
    let read: () => void = () => {}
    vi.stubGlobal('createImageBitmap', () => new Promise((res) => (read = () => res({ width: 10, height: 10, close() {} }))))
    const first = form()
    act(() => void first.result.current.add([jpg('front.jpg')], 'main'))
    await waitFor(() => expect(first.result.current.reading).toBe(true))
    first.unmount()
    const again = setup()
    let ready = false
    void again.current.ready().then(() => (ready = true))
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(ready).toBe(false)
    await act(async () => read())
    await waitFor(() => expect(ready).toBe(true))
    expect(names(again)).toEqual(['front.jpg:staged'])
    expect(upload.stage).toHaveBeenCalledTimes(1)
  })

  it('nothing is sent to the store for a form that is closed: the brand or the person may be another by then', async () => {
    let read: () => void = () => {}
    vi.stubGlobal('createImageBitmap', () => new Promise((res) => (read = () => res({ width: 10, height: 10, close() {} }))))
    const first = form()
    act(() => void first.result.current.add([jpg('front.jpg')], 'main'))
    await waitFor(() => expect(first.result.current.reading).toBe(true))
    first.unmount()
    await act(async () => read())
    expect(upload.stage).not.toHaveBeenCalled()
    const again = setup()
    expect(names(again)).toEqual(['front.jpg:queued'])
    await act(async () => void (await again.current.join('p1', startWork())))
    expect(upload.send.mock.calls.map(([i]) => i.file.name)).toEqual(['front.jpg'])
  })

  it('a brand switch while a photo is read: it is not sent to the store there, and waits for the save', async () => {
    let read: () => void = () => {}
    vi.stubGlobal('createImageBitmap', () => new Promise((res) => (read = () => res({ width: 10, height: 10, close() {} }))))
    const r = setup()
    act(() => void r.current.add([jpg('front.jpg')], 'main'))
    await waitFor(() => expect(r.current.reading).toBe(true))
    // The form is still on screen for a moment after the session changed.
    signInAs('t2')
    await act(async () => read())
    expect(upload.stage).not.toHaveBeenCalled()
    expect(names(r)).toEqual(['front.jpg:queued'])
  })

  it('a sign out while a photo is read holds on to nothing', async () => {
    let read: () => void = () => {}
    const made = vi.fn(() => 'blob:x')
    URL.createObjectURL = made
    vi.stubGlobal('createImageBitmap', () => new Promise((res) => (read = () => res({ width: 10, height: 10, close() {} }))))
    const first = form()
    act(() => void first.result.current.add([jpg('back.jpg')], 'secondary', 'back'))
    await waitFor(() => expect(first.result.current.reading).toBe(true))
    first.unmount()
    forgetPage()
    await act(async () => read())
    expect(made).not.toHaveBeenCalled()
    expect(names(setup())).toEqual([])
  })
})
