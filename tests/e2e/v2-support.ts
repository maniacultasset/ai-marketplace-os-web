import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import { SHOTS_DIR } from './env'
import { apiLogin, expect, loginAs } from './fixtures'

/**
 * Shared helpers for the V2 specs (tests/e2e/v2-*.spec.ts). Run them alone with
 * `pnpm e2e --grep @v2`.
 *
 * Every V2 area sits behind a switch in GET /tenants/me `capabilities`. The specs read that
 * switch first and test what the brand should see: the feature when it is on, the off state
 * (hidden, or a calm "not on" page, and 501 from the API) when it is off. So a run tests
 * something whatever the backend's switches are; README "End-to-end tests" lists the switch set
 * that covers the on paths.
 */

/** Tag for every V2 describe block: `pnpm e2e --grep @v2`. */
export const V2 = { tag: '@v2' } as const

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` })
export const NIL = '00000000-0000-4000-8000-000000000000'
export const RUN = Date.now().toString(36).toUpperCase()

export type Capabilities = Record<string, boolean>
export type PageBody<T> = { data: T[]; page: { has_more: boolean; next_cursor?: string | null } }

/** The brand's V2 switches, as the app reads them (GET /tenants/me `capabilities`). */
export async function capabilities(request: APIRequestContext, token: string): Promise<Capabilities> {
  const res = await request.get('/api/v1/tenants/me', { headers: auth(token) })
  expect(res.status()).toBe(200)
  return ((await res.json()) as { capabilities?: Capabilities }).capabilities ?? {}
}

/** Log in through the API and read the switches in one go. */
export async function session(request: APIRequestContext, email: string) {
  const { access_token } = await apiLogin(request, email)
  return { token: access_token, caps: await capabilities(request, access_token) }
}

export interface Listing {
  id: string
  product_id: string
  marketplace: string
  status: string
  marketplace_state: string
  current_version_id?: string | null
}

/**
 * A fresh product and its Amazon draft (stub AI), made through the API as listing-flow.spec does.
 * Kurta sets, as the backend's listing_health.sh: the seeded category with a current Amazon
 * template and evaluation definitions (other categories end a scan `failed`). No price is sent.
 * `facts` replaces product fields (undefined leaves one out). `beforeDraft` runs on the product before
 * Kuinn writes it (its photos): without any, the draft is blocked and refuses an edit.
 */
export async function makeListing(
  request: APIRequestContext,
  token: string,
  label = 'V2',
  facts: Record<string, unknown> = {},
  beforeDraft?: (productId: string) => Promise<void>,
) {
  const sku = `E2E-${label}-${RUN}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
  const title = `E2E ${label} ${sku}`
  const p = await request.post('/api/v1/products', {
    headers: auth(token),
    data: {
      sku,
      title,
      category: 'ethnic_wear_kurta_sets',
      gender: 'women',
      identifier_exemption: true,
      attributes: { color: 'blue', fabric_type: 'cotton', style: 'Straight' },
      ...facts,
    },
  })
  expect(p.status(), await p.text()).toBe(201)
  const product = (await p.json()) as { id: string }
  await beforeDraft?.(product.id)
  const g = await request.post('/api/v1/listings/generate', {
    headers: { ...auth(token), 'Idempotency-Key': randomUUID() },
    data: { product_id: product.id, marketplace: 'amazon', force_regenerate: false },
  })
  expect(g.status(), await g.text()).toBe(202)
  const { job_id, listing_id } = (await g.json()) as { job_id: string; listing_id: string }
  await waitForJob(request, token, job_id)
  return { listingId: listing_id, productId: product.id, title, sku }
}

/** Wait until a job ends (any end state); returns it. */
export async function waitForJob(request: APIRequestContext, token: string, jobId: string, timeout = 90_000) {
  let status = ''
  await expect(async () => {
    const res = await request.get(`/api/v1/jobs/${jobId}`, { headers: auth(token) })
    status = ((await res.json()) as { status: string }).status
    expect(['succeeded', 'partial', 'failed', 'cancelled', 'dead_letter']).toContain(status)
  }).toPass({ timeout, intervals: [1_000, 2_000, 5_000] })
  return status
}

export interface Scan {
  id: string
  status: 'queued' | 'running' | 'succeeded' | 'unavailable' | 'failed'
  listing_version_id?: string | null
  report?: unknown
}

/** GET /listing-health/scans/{id} until it is succeeded, unavailable or failed. */
export async function waitForScan(request: APIRequestContext, token: string, scanId: string, timeout = 120_000) {
  let scan: Scan | null = null
  await expect(async () => {
    const res = await request.get(`/api/v1/listing-health/scans/${scanId}`, { headers: auth(token) })
    expect(res.status()).toBe(200)
    scan = (await res.json()) as Scan
    expect(['succeeded', 'unavailable', 'failed']).toContain(scan.status)
  }).toPass({ timeout, intervals: [1_000, 2_000, 5_000] })
  return scan! as Scan
}

/** Every request the page makes from now on whose path matches `re` (under /api/v1). */
export function watchApi(page: Page, re: RegExp) {
  const hits: string[] = []
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname.replace(/^\/api\/v1/, '')
    if (re.test(path)) hits.push(`${r.method()} ${path}`)
  })
  return hits
}

/** An off or not-yet state is calm: no red alert in the page body. */
export async function expectNoAlert(page: Page) {
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0)
}

/** A small phone, the narrowest screen every page must fit. */
export const PHONE = { width: 360, height: 800 }

export async function expectNoSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
}

const DESKTOP = { width: 1280, height: 1600 } // tall: the page scrolls inside the frame, and a picture should show it all

/** The step fits a phone; with E2E_SHOTS_DIR it is also photographed at both widths. */
export async function look(page: Page, name: string) {
  const before = page.viewportSize()!
  for (const size of [PHONE, DESKTOP]) {
    await page.setViewportSize(size)
    await expect(() => expectNoSidewaysScroll(page)).toPass({ timeout: 5_000 })
    if (SHOTS_DIR) await page.screenshot({ path: path.join(SHOTS_DIR, `${name}-${size.width}.png`), fullPage: true })
  }
  await page.setViewportSize(before)
}

/** Another member looks at `path` on a small phone, in a browser session of their own. */
export async function onPhoneAs(browser: Browser, email: string, path: string, check: (page: Page) => Promise<void>) {
  const other = await browser.newContext({ viewport: PHONE })
  try {
    const page = await other.newPage()
    await loginAs(page, email, path)
    await check(page)
    await expectNoSidewaysScroll(page)
  } finally {
    await other.close()
  }
}
