/** Work of several requests: when the brand changes after the first one, the rest is not sent. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
import { clearSession } from '@/api/session'
import { api, unwrap } from '@/api/client'
import { json } from '@/test/fake-api'
import { installBrands, signInTo } from '@/test/two-brands'
import { uploadImage } from './analytics-images/images/upload'
import { useFixSelected } from './bulk-review/fix-api'
import { redraftMany, useAnswerGroup, useRecheck } from './inbox-groups/api'
import { approveThenPublish } from './listing-flow/resend'
import { usePhotoFactActions } from './photo-facts/api'
import { generateMany, planGenerate } from './products-add/generate'
import { useProductEditSession } from './products-add/product-edit-session'
import { useDeleteProducts } from './products/delete'
import { keysFor } from '@/lib/query-keys'

const ids = (n: number) => Array.from({ length: n }, (_, i) => `id-${i}`)
const jpg = new File(['x'], 'x.jpg', { type: 'image/jpeg' })

/** `use` as a page of brand t1 has it. */
function inPage<T>(use: () => T, qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  return renderHook(use, { wrapper })
}

beforeEach(() => signInTo('t1'))
afterEach(() => {
  cleanup()
  act(() => clearSession('logout'))
  vi.unstubAllGlobals()
})

/** Every write answers with `body`, and the brand changes just before the answer to write number `at`. */
function switchAt(at: number, body: (path: string) => unknown, status = 200) {
  const api = installBrands(({ method, path }) => {
    if (method !== 'GET' && api.sent.length === at) act(() => signInTo('t2'))
    return json(status, body(path), { ETag: '"v2"' })
  })
  return api
}

describe('nothing goes out for the next brand', () => {
  it('starting listings', async () => {
    const log = switchAt(1, () => ({ job_id: 'j', status: 'queued' }), 202)
    const plan = planGenerate(ids(5).map((id) => ({ id, sku: id, title: id, parent_product_id: null })), ['amazon'], () => ({}))
    const out = await generateMany(plan.send, undefined, undefined, 1)
    expect(log.lines()).toEqual(['/listings/generate as t1/u1'])
    expect(out.map((o) => o.kind)).toEqual(['accepted', 'failed', 'failed', 'failed', 'failed'])
  })

  it('a photo: the step after the file is in the store', async () => {
    const log = switchAt(1, () => ({ product_id: 'p1', storage_key: 'k', upload_url: 'http://store.test/k', headers: {} }))
    await expect(uploadImage({ file: jpg, productId: 'p1', slot: 'main', multipartKey: 'k1' })).rejects.toMatchObject({ type: 'SESSION_CHANGED' })
    expect(log.lines()).toEqual(['/images/upload-url as t1/u1'])
  })

  it('writing listings again', async () => {
    const log = switchAt(1, () => ({ job_id: 'j', status: 'queued' }), 202)
    const send = (id: string) => unwrap(api.POST('/listings/{listing_id}/regenerate', { params: { path: { listing_id: id }, header: { 'Idempotency-Key': id } }, body: {} as never }))
    await redraftMany(ids(4).map((listingId) => ({ listingId, sections: [] })), (id) => id, send, undefined)
    // Three run side by side: the first three left before the switch.
    expect(log.lines()).not.toContain('/listings/id-3/regenerate as t2/u1')
    expect(log.sent.every((r) => r.as === 't1/u1')).toBe(true)
  })

  it('checking listings again', async () => {
    const log = switchAt(3, () => ({ issues: [] }))
    const { result } = inPage(useRecheck)
    await act(async () => void (await result.current.run(ids(8))))
    expect(log.sent).toHaveLength(3)
    expect(log.sent.every((r) => r.as === 't1/u1')).toBe(true)
  })

  it('one answer for many products', async () => {
    const log = switchAt(1, () => ({ applied: [], skipped: [], listings: [] }))
    const { result } = inPage(useAnswerGroup)
    await act(async () => void (await result.current.mutateAsync({ group: 'g', taskIds: ids(250), value: 'x' })))
    expect(log.lines()).toEqual(['/inbox/groups/answer as t1/u1'])
  })

  it('fixing many listings', async () => {
    const log = switchAt(1, () => ({ data: [] }))
    const { result } = inPage(() => useFixSelected<{ id: string }>())
    const scans = installScans(log)
    await act(async () => void (await result.current.run(ids(450).map((id) => ({ id })))))
    expect(scans()).toBe(450)
    expect(log.lines()).toEqual(['/listing-health/fixes as t1/u1'])
    expect(result.current.running).toBeNull()
  })

  it('deleting many products', async () => {
    const log = switchAt(1, () => ({ items: ids(100).map((product_id) => ({ product_id, http_status: 204 })) }))
    const { result } = inPage(useDeleteProducts)
    const out = await act(() => result.current.mutateAsync(ids(250)))
    expect(log.lines()).toEqual(['/products/bulk-delete as t1/u1'])
    expect([out.deleted.length, out.refused.size]).toEqual([100, 150])
  })

  it('approve, then send', async () => {
    const log = switchAt(1, () => ({ items: [{ listing_id: 'l1', http_status: 200, status: 'approved' }] }))
    const post = (path: '/listings/approve' | '/listings/publish') => (items: unknown) =>
      unwrap(api.POST(path, { params: { header: { 'Idempotency-Key': 'k' } }, body: { items } as never })) as never
    const row = { id: 'l1', status: 'validated', status_reason: null, current_version_id: 'v1', approved_version_id: null } as const
    const out = await approveThenPublish(row, { approve: post('/listings/approve'), publish: post('/listings/publish') })
    expect(log.lines()).toEqual(['/listings/approve as t1/u1'])
    expect(out.step).toBe('publish_failed')
  })

  it('photo values confirmed one after another', async () => {
    const facts = ['color', 'pattern'].map((key) => ({ key, value: 'x', confirmed: false }))
    const product = { id: 'p1', sku: 'S', attributes: {}, photo_facts: facts, etag: '"v1"' }
    const log = switchAt(1, () => product)
    const qc = new QueryClient()
    qc.setQueryData([...keysFor('t1').products.detail('p1'), 'exact'], product)
    const { result } = inPage(() => usePhotoFactActions(product as never), qc)
    const confirm = result.current.confirm
    await act(async () => {
      confirm(facts[0] as never)
      confirm(facts[1] as never)
      await waitFor(() => expect(log.sent.length).toBeGreaterThan(0))
      await new Promise((r) => setTimeout(r, 30))
    })
    expect(log.lines()).toEqual(['/products/p1 as t1/u1'])
  })

  it('a product edit that reads the product first', async () => {
    const product = { id: 'p1', sku: 'S', title: 'Kurta', status: 'active', category: 'kurtas', attributes: {}, updated_at: 'x', attribute_literals: {}, etag: null }
    const log = installBrands(() => {
      act(() => signInTo('t2'))
      return json(200, product, { ETag: '"v1"' })
    })
    const { result } = inPage(() => useProductEditSession(product as never, false, 'none'))
    act(() => result.current.start())
    act(() => result.current.patch({ title: 'Mine' }))
    let out: string | undefined
    await act(async () => void (out = await result.current.save()))
    expect(log.sent).toEqual([])
    expect(out).toBe('failed')
    expect(result.current.d.title).toBe('Mine')
  })
})

/** Each listing has one finished scan; the writes keep answering as before. */
function installScans(_log: ReturnType<typeof installBrands>) {
  const before = globalThis.fetch
  let reads = 0
  vi.stubGlobal('fetch', (input: Request) => {
    if (input.method !== 'GET') return before(input)
    reads++
    const id = new URL(input.url).searchParams.get('listing_id')
    return Promise.resolve(json(200, { data: [{ id: `scan-${id}`, status: 'succeeded' }], page: { has_more: false, next_cursor: null, limit: 1 } }))
  })
  return () => reads
}
