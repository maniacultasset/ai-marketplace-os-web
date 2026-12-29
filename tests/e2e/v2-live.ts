import { randomUUID } from 'node:crypto'
import { crc32, deflateSync } from 'node:zlib'
import type { APIRequestContext, APIResponse } from '@playwright/test'
import { API_URL, FAKE_MARKETPLACE_URL, resetRateLimits } from './env'
import { apiLogin, expect, USERS } from './fixtures'
import { auth, RUN, waitForJob, type PageBody } from './v2-support'

/**
 * A live Amazon listing for the V2 specs that need one (competitors, a monitoring alert), and the
 * parts the journey spec builds its own from: the
 * brand's Amazon account on the backend's fake marketplace, and a product drafted, approved by a
 * second member, published to the fake and synced, so it has its ASIN. Made over HTTP only, step
 * for step as the backend's own scripts/e2e/competitors.sh and v2_acceptance.sh do it.
 *
 * Needs E2E_FAKE_MARKETPLACE_URL (a backend whose Amazon settings point at that fake, as `make dev`
 * sets them), the job worker and the stub AI engine. Tenant: Acme Apparel. It replaces the brand's
 * Amazon connection, as journey.spec.ts does: call `disconnectAmazon` in afterAll.
 */

const FAKE = FAKE_MARKETPLACE_URL
/** The backend's test SKU prefix: never a real SKU. */
export const LIVE_SKU_PREFIX = 'KTEST-PW-'

const isLocal = (url: string) => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)

/** Why no live listing can be made here, in words for test.skip; null when it can. */
export function noLiveListingReason(): string | null {
  if (!FAKE) return 'E2E_FAKE_MARKETPLACE_URL is not set'
  // It connects, publishes and revokes: only ever against a local stack and the local fake.
  if (!isLocal(API_URL) || !isLocal(FAKE)) return 'the backend or the fake marketplace is not on this machine'
  return null
}

/** POST /__control on the fake marketplace (its keys are listed at the top of fake_marketplace.py). */
export async function fakeControl(request: APIRequestContext, body: Record<string, unknown>) {
  const res = await request.post(`${FAKE}/__control`, { data: body })
  expect(res.status(), 'the fake marketplace refused a control call').toBe(200)
}

/** The writes of one SKU the fake marketplace took, in order, each with the attributes it named. */
export async function writesOf(request: APIRequestContext, sku: string): Promise<string[][]> {
  const calls = (await (await request.get(`${FAKE}/__calls`)).json()) as { method: string; path: string; body?: string; query?: string }[]
  return calls
    .filter((c) => (c.method === 'PUT' || c.method === 'PATCH') && decodeURIComponent(c.path).endsWith(`/${sku}`) && !c.query?.includes('VALIDATION_PREVIEW'))
    .map((c) => {
      const sent = JSON.parse(c.body ?? '{}') as { attributes?: Record<string, unknown>; patches?: { path: string }[] }
      return (sent.patches?.map((p) => p.path.replace('/attributes/', '')) ?? Object.keys(sent.attributes ?? {})).sort()
    })
}

export async function body<T>(res: APIResponse, status: number, step: string): Promise<T> {
  expect(res.status(), `${step}: ${await res.text()}`).toBe(status)
  return (await res.json()) as T
}

export const keyed = (token: string) => ({ ...auth(token), 'Idempotency-Key': randomUUID() })
const tokenOf = async (request: APIRequestContext, email: string) => (await apiLogin(request, email)).access_token

type Account = { id: string; marketplace: string; status: string }

async function revokeLiveAmazon(request: APIRequestContext, owner: string) {
  const list = await body<PageBody<Account>>(await request.get('/api/v1/marketplaces/accounts?limit=200', { headers: auth(owner) }), 200, 'read the accounts')
  for (const a of list.data) {
    if (a.marketplace !== 'amazon' || a.status === 'revoked') continue
    await body(await request.post(`/api/v1/marketplaces/accounts/${a.id}/revoke`, { headers: auth(owner) }), 200, 'revoke an Amazon account')
  }
}

/** Only what this file connected is taken down again. */
let connected = false

/** Connect Amazon on the fake as a new seller (consent -> callback -> confirm); the account id. */
export async function connectAmazon(request: APIRequestContext) {
  const owner = await tokenOf(request, USERS.acme.owner)
  await revokeLiveAmazon(request, owner)
  const seller = `E2EPW${RUN}${Math.random().toString(36).slice(2, 6).toUpperCase()}`
  const { authorize_url } = await body<{ authorize_url: string }>(
    await request.post('/api/v1/marketplaces/connect', { headers: auth(owner), data: { marketplace: 'amazon' } }),
    200,
    'start the Amazon connection',
  )
  expect(authorize_url.startsWith(`${FAKE}/`), 'the backend does not connect to this fake marketplace').toBe(true)
  const consent = await request.get(`${authorize_url}&seller=${seller}`, { maxRedirects: 0 })
  expect(consent.status()).toBe(302)
  // The redirect names the backend's configured port; the callback goes to the API under test.
  const to = new URL(consent.headers()['location']!)
  const callback = await request.get(`${API_URL}${to.pathname}${to.search}`, { maxRedirects: 0 })
  expect(callback.status()).toBe(303)
  const pending = new URL(callback.headers()['location']!).searchParams.get('pending')
  const account = await body<Account>(
    await request.post('/api/v1/marketplaces/connect/confirm', { headers: auth(owner), data: { pending } }),
    200,
    'confirm the Amazon connection',
  )
  connected = true
  return account.id
}

/** Undo `connectAmazon` and make the fake forget this run's SKUs. The Kuinn listings stay. */
export async function disconnectAmazon(request: APIRequestContext) {
  if (!connected) return
  connected = false
  await revokeLiveAmazon(request, await tokenOf(request, USERS.acme.owner))
  await fakeControl(request, { spapi_catalog_listings: { rows: [] } })
  const res = await request.post(`${FAKE}/__control/reset`, { data: { prefix: `${LIVE_SKU_PREFIX}${RUN}`, market: true } })
  expect(res.status()).toBe(200)
}

/** A 1000 x 1000 white PNG with a dark square filling 94 % of the side: no image check warns. */
function photo(): Buffer {
  const size = 1000
  const from = 30
  const row = (dark: boolean) => {
    const line = Buffer.alloc(1 + size * 3, 0xff)
    line[0] = 0 // PNG filter: none
    if (dark) for (let x = from; x < size - from; x++) line.set([40, 60, 90], 1 + x * 3)
    return line
  }
  const [light, dark] = [row(false), row(true)]
  const pixels = Buffer.concat(Array.from({ length: size }, (_, y) => (y >= from && y < size - from ? dark : light)))
  const chunk = (type: string, data: Buffer) => {
    const named = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const out = Buffer.alloc(named.length + 8)
    out.writeUInt32BE(data.length, 0)
    named.copy(out, 4)
    out.writeUInt32BE(crc32(named), named.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(size, 0)
  head.writeUInt32BE(size, 4)
  head.set([8, 2, 0, 0, 0], 8) // 8 bits, RGB
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))])
}

/**
 * Every fact and the size chart an Amazon kurta set needs before its draft can be approved. Kuinn
 * never guesses one: a missing fact opens a question and blocks the draft.
 */
export const READY_FACTS = {
  category: 'ethnic_wear_kurta_sets',
  mrp: '1499.00',
  selling_price: '999.00',
  gender: 'women',
  identifier_exemption: true,
  attributes: { color: 'blue', fabric_type: 'cotton', style: 'Straight' },
  size_chart: { unit: 'cm', basis: 'garment', rows: [{ size: 'M', chest: 100 }] },
}

type ProductPhotos = { image_details?: { slot: string; compliance_status: string }[]; photo_reading: boolean }

let photoFile: Buffer | null = null

/** Put a front, back and close-up photo on a product and wait until each one is checked and read. */
export async function addPhotos(request: APIRequestContext, token: string, productId: string, timeout = 90_000) {
  const buffer = (photoFile ??= photo())
  // Front, back and a close-up: what the photo checklist asks of a kurta set before approval.
  const views: Record<string, string>[] = [{ slot: 'main' }, { slot: 'secondary', role: 'back' }, { slot: 'secondary', role: 'close_up' }]
  for (const view of views) {
    const res = await request.post('/api/v1/images/upload', {
      headers: keyed(token),
      multipart: { product_id: productId, ...view, file: { name: 'photo.png', mimeType: 'image/png', buffer } },
    })
    await body(res, 202, 'upload a photo')
  }
  await expect(async () => {
    const res = await request.get(`/api/v1/products/${productId}`, { headers: auth(token) })
    const p = (await res.json()) as ProductPhotos
    // The photo read on upload settles first, so the draft sees its values.
    expect([p.photo_reading, (p.image_details ?? []).map((d) => d.compliance_status)]).toEqual([false, ['passed', 'passed', 'passed']])
  }).toPass({ timeout, intervals: [1_000, 2_000] })
}

/** A product with everything its Amazon draft needs, photos included; `facts` replaces fields. */
export async function readyProduct(request: APIRequestContext, token: string, sku: string, title: string, facts: Record<string, unknown> = {}, photoTimeout?: number) {
  const product = await body<{ id: string }>(
    await request.post('/api/v1/products', { headers: auth(token), data: { sku, title, ...READY_FACTS, ...facts } }),
    201,
    'create the product',
  )
  await addPhotos(request, token, product.id, photoTimeout)
  return product.id
}

export interface LiveListing {
  listingId: string
  sku: string
  asin: string
  /** The published title and search terms: what a competitor search is made from. */
  title: string
  searchTerms: string[]
}

type Detail = {
  current_version_id: string | null
  external_id?: string | null
  content?: { content?: { title?: string | null } | null; keywords?: { search_terms?: string[] } | null } | null
}

/** One published, buyable listing on the connected fake account, read back once from the fake. `beforeRead`: what happens there between the send and that read. */
export async function publishListing(request: APIRequestContext, label: string, price = '499.00', beforeRead?: (sku: string) => Promise<void>): Promise<LiveListing> {
  resetRateLimits()
  const operator = await tokenOf(request, USERS.acme.operator)
  const reviewer = await tokenOf(request, USERS.acme.reviewer)
  const sku = `${LIVE_SKU_PREFIX}${RUN}-${label}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
  await fakeControl(request, { spapi_get: { [sku]: 'buyable' }, spapi_offer: { [sku]: price } })

  const productId = await readyProduct(request, operator, sku, `E2E ${label} Kurta Set`)

  const draft = await body<{ job_id: string; listing_id: string }>(
    await request.post('/api/v1/listings/generate', { headers: keyed(operator), data: { product_id: productId, marketplace: 'amazon' } }),
    202,
    'write the draft',
  )
  const id = draft.listing_id
  expect(await waitForJob(request, operator, draft.job_id), 'the draft job').toBe('succeeded')
  const read = async () => body<Detail>(await request.get(`/api/v1/listings/${id}`, { headers: auth(operator) }), 200, 'read the listing')
  const version = (await read()).current_version_id

  // Two people, as the product asks: the reviewer approves, the operator publishes.
  const approved = await body<{ items: { http_status: number }[] }>(
    await request.post('/api/v1/listings/approve', {
      headers: keyed(reviewer),
      data: { items: [{ listing_id: id, listing_version_id: version, decision: 'approve' }] },
    }),
    200,
    'approve the draft',
  )
  expect(approved.items[0]!.http_status, JSON.stringify(approved)).toBe(200)
  const sent = await body<{ items: { job_id: string }[] }>(
    await request.post('/api/v1/listings/publish', { headers: keyed(operator), data: { items: [{ listing_id: id, listing_version_id: version }] } }),
    202,
    'publish the listing',
  )
  expect(await waitForJob(request, operator, sent.items[0]!.job_id), 'the publish job').toBe('succeeded')
  await beforeRead?.(sku)
  const sync = await body<{ job_id: string }>(await request.post(`/api/v1/listings/${id}/refresh-status`, { headers: keyed(operator) }), 202, 'read its status')
  expect(await waitForJob(request, operator, sync.job_id), 'the status read').toBe('succeeded')

  const live = await read()
  expect(live.external_id, 'the published listing has no ASIN').toBeTruthy()
  return {
    listingId: id,
    sku,
    asin: live.external_id!,
    title: live.content?.content?.title ?? '',
    searchTerms: live.content?.keywords?.search_terms ?? [],
  }
}
