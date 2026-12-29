import path from 'node:path'
import type { Page } from '@playwright/test'
import { SHOTS_DIR } from './env'
import { amazonConnected, apiLogin, expect, goOn, loginAs, pressWhenSettled, test, USERS } from './fixtures'
import { body, connectAmazon, disconnectAmazon, fakeControl, LIVE_SKU_PREFIX, noLiveListingReason, READY_FACTS } from './v2-live'
import { auth, expectNoAlert, expectNoSidewaysScroll, makeListing, onPhoneAs, PHONE, RUN, session, V2, waitForJob, watchApi, type PageBody } from './v2-support'

/**
 * V2 research: similar products of a product that has no listing (/products/{id}/similar), from the add form to
 * the answer. Live backend and the fake marketplace: every number on the page is checked against the API's own
 * answer. Only a read that is still running, and one that failed, are made up in the browser (`last_refresh`):
 * the fake answers too fast for the first, and has no way to make the second.
 *
 * Switch: capabilities.competitors_enabled. Needs E2E_FAKE_MARKETPLACE_URL, the job worker and the marketplace
 * capabilities loaded, as v2-competitors.spec.ts. One product is read once per 6 hours, so each run makes its own.
 * Tenant: Acme Apparel. It replaces the brand's Amazon connection and revokes it at the end.
 */

const OWNER = USERS.acme.owner
const REVIEWER = USERS.acme.reviewer
/** What the facts of the products below make Kuinn search for. */
const TERMS = ['women cotton kurta sets', 'women blue kurta sets']
/** With no facts it is the first three words of the name. */
const NAME_WORDS = ['Skipped', 'indigo', 'kurta']
const FIRST_VIEW = 5

type Amount = { amount: string; currency: string }
type Read = {
  product_id: string
  cannot_measure: string[]
  last_refresh: { job_id: string; status: string } | null
  comparables: {
    query: string[]
    items: { asin: string; price?: Amount | null; facts_source?: { source: string; at: string } | null; price_source?: { source: string; at: string } | null }[]
    price_position: { min: Amount; median: Amount; max: Amount; own: string; own_price?: Amount | null; own_source?: { source: string; at: string } | null } | null
    cannot_measure: string[]
  } | null
}
const rupees = (a: Amount) => `₹${Number(a.amount).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const newSku = (label: string) => `${LIVE_SKU_PREFIX}${RUN}-${label}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`

let primed = false
/** Eight other kurta sets with their prices; `found` false: Amazon shows nothing for these words. */
async function market(page: Page, found = true, words = TERMS) {
  primed = true
  const place = { marketplaceId: 'A21TJRUUN4KGV' }
  const asins = Array.from({ length: 8 }, (_, i) => `B0SIML${String(i).padStart(4, '0')}`)
  const items = asins.map((asin, i) => ({
    asin,
    summaries: [{ ...place, itemName: `Women cotton kurta set, design ${i + 1}`, brand: `Other Brand ${i + 1}` }],
    productTypes: [{ ...place, productType: 'KURTA' }],
    classifications: [{ ...place, classifications: [{ classificationId: '1968255031', displayName: 'Kurtas' }] }],
    salesRanks: [{ ...place, classificationRanks: [{ classificationId: '1968255031', title: 'Kurtas', rank: i + 1 }] }],
  }))
  await fakeControl(page.request, {
    spapi_catalog_keywords: Object.fromEntries(words.map((t) => [t, found ? items : []])),
    spapi_pricing: Object.fromEntries(asins.map((asin, i) => [asin, { amount: `${499 + 100 * i}.00`, currency: 'INR' }])),
  })
}

async function read(page: Page, token: string, id: string) {
  const res = await page.request.get(`/api/v1/competitors/products/${id}`, { headers: auth(token) })
  return body<Read>(res, 200, 'read the similar products')
}
const makeProduct = async (page: Page, token: string, label: string, facts: Record<string, unknown> = {}) =>
  (await body<{ id: string }>(await page.request.post('/api/v1/products', { headers: auth(token), data: { sku: newSku(label), title: `E2E ${label} kurta set`, ...READY_FACTS, selling_price: '699.00', ...facts } }), 201, 'create the product')).id
const started = (page: Page, id: string) =>
  page.waitForResponse((r) => r.url().endsWith(`/api/v1/competitors/products/${id}/refresh`) && r.request().method() === 'POST')

/** Every control of the page is at least 44px high, or a link inside a sentence. */
async function expectTaps(page: Page) {
  const small = await page.getByRole('main').locator('a:visible, button:visible').evaluateAll((els) =>
    els.flatMap((e) => {
      const r = e.getBoundingClientRect()
      return r.height < 43.5 || r.width < 43.5 ? [`${e.textContent?.trim()} ${Math.round(r.width)}x${Math.round(r.height)}`] : []
    }),
  )
  expect(small).toEqual([])
}

/** No sideways scroll at the widths a seller has; with E2E_SHOTS_DIR each is also photographed. Tall: the page scrolls inside the frame. */
async function look(page: Page, name: string) {
  const before = page.viewportSize()!
  for (const [width, height] of [[320, 1500], [390, 1500], [768, 1400], [1440, 1100]] as const) {
    await page.setViewportSize({ width, height })
    await expect(() => expectNoSidewaysScroll(page)).toPass({ timeout: 5_000 })
    if (SHOTS_DIR) await page.screenshot({ path: path.join(SHOTS_DIR, `${name}-${width}.png`), animations: 'disabled' })
  }
  await page.setViewportSize(before)
}

/** The way in takes a press 22px above and below its middle, also where its box is smaller than that. */
async function expectWayInTaps(page: Page) {
  const link = page.getByTestId('see-similar')
  await link.scrollIntoViewIfNeeded()
  const hit = await link.evaluate((e) => {
    const r = e.getBoundingClientRect()
    const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]
    return [-21.5, 21.5].map((d) => e.contains(document.elementFromPoint(x, y + d)))
  })
  expect(hit).toEqual([true, true])
}

/** A read as the server would give it while it runs, or after it failed. */
async function pretend(page: Page, id: string, status: string) {
  await page.route(`**/api/v1/competitors/products/${id}`, async (route) => {
    const res = await route.fetch()
    const b = (await res.json()) as Read
    await route.fulfill({ response: res, json: { ...b, last_refresh: { job_id: '00000000-0000-4000-8000-000000000001', status, stopped: null, finished_at: null } } })
  })
}

test.describe('V2 similar products of a product with no listing', V2, () => {
  test.beforeEach(async ({ page }) => {
    const { caps } = await session(page.request, OWNER)
    test.skip(caps.competitors_enabled !== true, 'competitors_enabled is off for this brand')
    const blocked = noLiveListingReason()
    test.skip(!!blocked, blocked ?? '')
  })
  test.afterAll(async ({ request }) => {
    // Only when a test primed them: the words are shared with the other specs, and no reset forgets them.
    if (primed) await fakeControl(request, { spapi_catalog_keywords: Object.fromEntries([...TERMS, ...NAME_WORDS].map((t) => [t, []])) })
    await disconnectAmazon(request)
  })

  test('the whole path: add a product, look at similar ones, five first, and no listing is ever made', async ({ page, browser }) => {
    test.setTimeout(240_000)
    await connectAmazon(page.request)
    await disconnectAmazon(page.request)
    await page.setViewportSize(PHONE)
    const { access_token: token } = await loginAs(page, OWNER, '/add/guided?on=amazon')
    const sent = watchApi(page, /^\/(products|listings\/generate|competitors)/)
    const writes = () => sent.filter((s) => s.startsWith('POST'))

    const sku = newSku('SIM')
    await page.getByLabel('Name', { exact: true }).fill('E2E similar kurta set')
    await page.getByTestId('g-category-trigger').click()
    await page.getByRole('option', { name: 'Kurta sets' }).click()
    await page.getByTestId('sku-change').click()
    await page.getByRole('textbox', { name: 'SKU', exact: true }).fill(sku)
    await goOn(page)
    await goOn(page, 'guided-skip-rest')
    const created = page.waitForResponse((r) => r.url().endsWith('/api/v1/products') && r.request().method() === 'POST' && r.status() !== 401)
    await pressWhenSettled(page, 'guided-save-only')
    const product = (await (await created).json()) as { id: string }
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your product is saved')
    // The end of the form is as it was; the link is one line more.
    await expect(page.getByTestId('guided-send')).toBeEnabled()
    expect(writes()).toEqual(['POST /products'])
    const link = page.getByTestId('see-similar')
    await expect(link).toBeVisible()
    await expectWayInTaps(page)
    await look(page, 'similar-end-of-form')

    // The facts a search is made from, as the seller would add them on the product.
    const now = await page.request.get(`/api/v1/products/${product.id}`, { headers: auth(token) })
    const { mrp, gender, attributes } = READY_FACTS
    await body(await page.request.patch(`/api/v1/products/${product.id}`, { headers: { ...auth(token), 'If-Match': now.headers().etag! }, data: { mrp, selling_price: '699.00', gender, attributes } }), 200, 'add the facts')

    // No Amazon account: the page asks for it, and offers no read that can only fail.
    await link.click()
    await expect(page).toHaveURL(new RegExp(`/products/${product.id}/similar$`))
    expect(await amazonConnected(page.request, token)).toBe(false)
    await expect(page.getByTestId('similar-empty').getByRole('link', { name: /^(Connect|Reconnect) Amazon$/ })).toHaveAttribute('href', /^\/marketplaces/)
    await expect(page.getByTestId('read-similar')).toHaveCount(0)
    await expectTaps(page)
    await look(page, 'similar-no-account')

    await connectAmazon(page.request)
    await market(page)
    await page.reload()
    await expect(page.getByTestId('similar-empty')).toContainText('No similar products read yet')
    await expectTaps(page)
    await look(page, 'similar-start')
    const answer = started(page, product.id)
    await page.getByTestId('read-similar').click()
    const accepted = await answer
    expect(accepted.status()).toBe(202)
    expect(await waitForJob(page.request, token, ((await accepted.json()) as { job_id: string }).job_id)).toBe('succeeded')

    const got = await read(page, token, product.id)
    const set = got.comparables!
    test.skip(set.cannot_measure.includes('marketplace_access_pending'), 'the backend has no marketplace capabilities loaded (python -m app.cli capabilities load)')
    expect(set.query).toEqual(TERMS)
    expect(set.items).toHaveLength(8)
    const rows = page.getByTestId('similar-products').getByTestId('comparable')
    // Five at first, in the server's order; the rest on a press.
    await expect(rows).toHaveCount(FIRST_VIEW, { timeout: 30_000 })
    await expect(page.getByTestId('similar-running')).toHaveCount(0)
    await expectTaps(page)
    await look(page, 'similar-result')
    await page.getByRole('button', { name: 'Show all 8' }).click()
    await expect(rows).toHaveCount(8)
    expect(await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-asin')))).toEqual(set.items.map((i) => i.asin))
    await expect(rows.first().getByTestId('comparable-price')).toHaveText(rupees(set.items[0]!.price!))
    const pos = set.price_position!
    await expect(rows.first()).toContainText('Sales rank 1')
    await expect(page.getByTestId('own-price')).toHaveText('₹699')
    await expect(page.getByTestId('own-position')).toHaveAttribute('data-position', pos.own)
    await expect(page.getByTestId('position-min')).toHaveText(rupees(pos.min))
    await expect(page.getByTestId('position-median')).toHaveText(rupees(pos.median))
    await expect(page.getByTestId('position-max')).toHaveText(rupees(pos.max))
    // Every fact has its source and its time, on the page too.
    expect(set.items.every((i) => i.facts_source && (!i.price || i.price_source)) && !!pos.own_source).toBe(true)
    await expect(page.getByTestId('similar-sources')).toContainText(/from Amazon’s catalog, read today, \d\d:\d\d/)
    await expect(page.getByTestId('similar-sources')).toContainText(/Prices: from Amazon, read today, \d\d:\d\d/)
    await expect(page.getByTestId('own-source')).toContainText(/saved in Kuinn today, \d\d:\d\d/)

    // Again at once: said calmly with the wait, and the products stay.
    const again = started(page, product.id)
    await page.getByTestId('read-again').click()
    expect((await again).status()).toBe(429)
    await expect(page.getByTestId('similar-refused')).toContainText('Try again in about 6 hours.')
    await expect(page.getByTestId('similar-said')).toHaveText('')
    await expect(rows).toHaveCount(8)
    await expectNoAlert(page)

    // All of it with no listing.
    const listings = await body<PageBody<unknown>>(await page.request.get(`/api/v1/listings?product_id=${product.id}`, { headers: auth(token) }), 200, 'read the listings')
    expect(listings.data).toEqual([])
    expect(writes().filter((s) => s.includes('generate'))).toEqual([])

    // The product page has the way in as well, and another member sees the same without the button that reads.
    await page.goto(`/products/${product.id}`)
    await expect(page.getByTestId('see-similar')).toBeVisible()
    await expectWayInTaps(page)
    await look(page, 'similar-product-page')
    await page.getByRole('link', { name: 'See similar products' }).click()
    await expect(rows).toHaveCount(FIRST_VIEW)
    await onPhoneAs(browser, REVIEWER, `/products/${product.id}/similar`, async (p) => {
      await expect(p.getByTestId('similar-products').getByTestId('comparable')).toHaveCount(FIRST_VIEW)
      await expect(p.getByTestId('read-again')).toHaveCount(0)
    })
  })

  test('everything skipped: the same saved product and nothing asked of Amazon, then a search by its name alone', async ({ page }) => {
    test.setTimeout(120_000)
    await loginAs(page, OWNER, '/add/guided?on=amazon')
    const sent = watchApi(page, /^\/(products$|listings\/generate|competitors)/)
    await page.getByLabel('Name', { exact: true }).fill('Skipped indigo kurta set')
    await page.getByTestId('g-category-trigger').click()
    await page.getByRole('option', { name: 'Kurta sets' }).click()
    await page.getByTestId('sku-change').click()
    const sku = newSku('SKIP')
    await page.getByRole('textbox', { name: 'SKU', exact: true }).fill(sku)
    await goOn(page)
    await goOn(page, 'guided-skip-rest')
    const created = page.waitForResponse((r) => r.url().endsWith('/api/v1/products') && r.request().method() === 'POST' && r.status() !== 401)
    await pressWhenSettled(page, 'guided-save-only')
    const product = (await (await created).json()) as { id: string }
    await expect(page.getByTestId('see-similar')).toBeVisible()
    await page.getByRole('button', { name: 'See it' }).click()
    await expect(page).toHaveURL(new RegExp(`/products/${product.id}$`))
    expect(sent.filter((s) => s.startsWith('POST'))).toEqual(['POST /products'])
    const { access_token: token } = await apiLogin(page.request, OWNER)
    const stored = await body<{ sku: string; title: string; category: string; attributes: object }>(await page.request.get(`/api/v1/products/${product.id}`, { headers: auth(token) }), 200, 'read the product')
    expect(stored).toMatchObject({ sku, title: 'Skipped indigo kurta set', category: 'ethnic_wear_kurta_sets', attributes: {} })
    expect(await read(page, token, product.id)).toMatchObject({ comparables: null, last_refresh: null })

    // Later, from the product and still with no more facts: the words are the name's, and there is no price to place.
    await connectAmazon(page.request)
    await market(page, true, NAME_WORDS)
    await page.reload()
    await page.getByRole('link', { name: 'See similar products' }).click()
    const answer = started(page, product.id)
    await page.getByTestId('read-similar').click()
    const accepted = await answer
    expect(accepted.status()).toBe(202)
    expect(await waitForJob(page.request, token, ((await accepted.json()) as { job_id: string }).job_id)).toBe('succeeded')
    const set = (await read(page, token, product.id)).comparables!
    expect(set.query).toEqual(NAME_WORDS)
    await expect(page.getByTestId('similar-products').getByTestId('comparable')).toHaveCount(FIRST_VIEW, { timeout: 30_000 })
    await expect(page.getByTestId('no-own-price')).toBeVisible()
    await expect(page.getByTestId('own-price')).toHaveCount(0)
    await expectTaps(page)
    await expectNoAlert(page)
    await look(page, 'similar-name-only')
  })

  test('nothing found, no category, still reading over a reload, and a read that failed', async ({ page }) => {
    test.setTimeout(180_000)
    await connectAmazon(page.request)
    await market(page, false)
    const { access_token: token } = await loginAs(page, OWNER, '/products')

    const bare = await makeProduct(page, token, 'NOCAT', { category: undefined, attributes: {}, size_chart: undefined })
    await page.goto(`/products/${bare}/similar`)
    await expect(page.getByTestId('similar-empty')).toContainText('Choose a category first')
    await expect(page.getByTestId('read-similar')).toHaveCount(0)
    await expectTaps(page)
    await look(page, 'similar-no-category')
    await page.getByRole('link', { name: 'Choose a category' }).click()
    await expect(page.getByTestId('e-category')).toBeEnabled()
    await expect(page.getByTestId('e-category')).toBeInViewport()

    // The seller's own words for a category, with a draft that was not sent: the editor cannot change it, "Change" can.
    const { items } = await body<{ items: { category: string; enabled: boolean }[] }>(await page.request.get('/api/v1/catalog/categories', { headers: auth(token) }), 200, 'read the categories')
    if (items.some((c) => c.category === 'other_clothing' && c.enabled)) {
      const own = await makeListing(page.request, token, 'OWNCAT', { category: 'other_clothing', product_type: 'tank_tops' })
      const { width, height } = page.viewportSize()!
      await page.setViewportSize({ width: 320, height: 720 })
      await page.goto(`/products/${own.productId}`)
      await page.getByRole('link', { name: 'See similar products' }).click()
      await expect(page.getByTestId('similar-empty')).toContainText('Choose a more exact category')
      await page.getByRole('link', { name: 'Choose a category' }).click()
      const change = page.getByTestId('change-category')
      await expect(change).toBeFocused()
      await expect(change).toBeInViewport()
      await expect(page.getByTestId('e-category')).toHaveCount(0)
      await expect(page).toHaveURL(new RegExp(`/products/${own.productId}$`))
      if (SHOTS_DIR) await page.screenshot({ path: path.join(SHOTS_DIR, 'similar-change-category-320.png'), animations: 'disabled' })
      await change.click()
      await expect(page.getByTestId('change-category-dialog')).toBeVisible()
      await page.getByRole('button', { name: 'Cancel' }).click()
      await page.setViewportSize({ width, height })
    }

    const id = await makeProduct(page, token, 'NONE')
    await page.goto(`/products/${id}/similar`)
    const answer = started(page, id)
    await page.getByTestId('read-similar').click()
    expect(await waitForJob(page.request, token, ((await (await answer).json()) as { job_id: string }).job_id)).toBe('succeeded')
    await expect(page.getByTestId('similar-nothing')).toContainText('Amazon showed no similar products', { timeout: 30_000 })
    await expect(page.getByTestId('similar-nothing')).toContainText(TERMS[0]!)
    await expectTaps(page)
    await look(page, 'similar-nothing')

    const other = await makeProduct(page, token, 'WAIT')
    await pretend(page, other, 'running')
    await page.goto(`/products/${other}/similar`)
    await expect(page.getByTestId('similar-running')).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('similar-running')).toContainText('you can leave this page')
    await expect(page.getByTestId('read-similar')).toHaveCount(0)
    await look(page, 'similar-running')
    await page.unroute(`**/api/v1/competitors/products/${other}`)
    await pretend(page, other, 'failed')
    await expect(page.getByTestId('similar-empty')).toContainText('The read did not finish')
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expectTaps(page)
    await expectNoAlert(page)
    await look(page, 'similar-failed')
  })
})
