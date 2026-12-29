import path from 'node:path'
import type { Page } from '@playwright/test'
import { SHOTS_DIR } from './env'
import { expect, goOn, loginAs, pressWhenSettled, test, USERS } from './fixtures'
import { body, connectAmazon, disconnectAmazon, fakeControl, keyed, LIVE_SKU_PREFIX, noLiveListingReason, publishListing, READY_FACTS, readyProduct } from './v2-live'
import { auth, expectNoAlert, expectNoSidewaysScroll, makeListing, PHONE, RUN, session, V2, waitForJob } from './v2-support'

/**
 * V2 research, what it says beside the products: the facts most of them show, the usual number of photos, the
 * words, the gaps, the advice and the brief, for a product and for an existing listing. Live backend and the fake
 * marketplace. Every sentence on the page is checked against the API's own answer. Only an old research is made
 * up in the browser (its date): the fake answers now.
 *
 * The first test is the client's own example from the add form to the brief. It fails when the products come
 * without attributes or pictures, when one of the five kinds of advice is missing, or a source or a time.
 *
 * Switch, tenant and needs: as v2-similar-products.spec.ts. One product is read once per 6 hours, so each part makes its own.
 */

const OWNER = USERS.acme.owner
const PLACE = { marketplaceId: 'A21TJRUUN4KGV' }
const SOURCE = /, read (today|yesterday|\d).*\d\d:\d\d/

type Said = { source: string; at: string }
type Insights = {
  facts: { name: string; label: string; products: string[]; of: number; state: string; source: Said }[]
  usual_images: { count: number; products: string[]; of: number; source: Said } | null
  words: { text: string; products: string[]; of: number; in_facts: boolean; source: Said }[]
  text_note: string | null
  gaps: { name: string; result: string; text: string; source: Said }[]
  advice: { kind: string; text: string; products: string[]; action: string | null; sources: Said[] }[]
  brief: { facts_first: { name: string; value: string | null; source: Said; value_source: Said | null }[]; price_source: Said | null; special: { name: string; value: string; source: Said }[] } | null
  brief_refused: { name: string; text: string } | null
}
type Read = { comparables: { query: string[]; fetched_at: string; items: { asin: string; title: string; attributes: { name: string; value: string }[] }[]; insights?: Insights | null; cannot_measure: string[] } | null }

interface Similar {
  title: string
  brand: string
  price?: string
  photos?: number
  attributes?: Record<string, string>
}
const asinOf = (tag: string, i: number) => `B0${tag}${String(i).padStart(8 - tag.length, '0')}`

/** The words of a search that this file primed, so the end can make the fake forget them. */
const primed = new Set<string>()
/** What the fake Amazon answers for these words, in the shapes of Amazon's own samples. */
async function market(page: Page, words: readonly string[], tag: string, products: readonly Similar[], kind: readonly [string, string, string] = ['SHIRT', '1968120031', 'T-Shirts']) {
  for (const w of words) primed.add(w)
  const items = products.map((p, i) => ({
    asin: asinOf(tag, i),
    summaries: [{ ...PLACE, itemName: p.title, brand: p.brand }],
    productTypes: [{ ...PLACE, productType: kind[0] }],
    classifications: [{ ...PLACE, classifications: [{ classificationId: kind[1], displayName: kind[2] }] }],
    salesRanks: [{ ...PLACE, classificationRanks: [{ classificationId: kind[1], title: kind[2], rank: i + 1 }] }],
    ...(p.attributes ? { attributes: Object.fromEntries(Object.entries(p.attributes).map(([k, value]) => [k, [{ value, language_tag: 'en_IN', marketplace_id: PLACE.marketplaceId }]])) } : {}),
    ...(p.photos
      ? {
          images: [
            {
              ...PLACE,
              // Each picture in two sizes, and the small colour picture that is no photo.
              images: [...Array.from({ length: p.photos }, (_, n) => (n ? `PT0${n}` : 'MAIN')), 'SWCH'].flatMap((variant) => [2560, 500].map((side) => ({ variant, link: `https://m.media-amazon.com/images/I/${variant}-${side}.jpg`, height: side, width: side }))),
            },
          ],
        }
      : {}),
  }))
  await fakeControl(page.request, {
    spapi_catalog_keywords: Object.fromEntries(words.map((w) => [w, items])),
    spapi_pricing: Object.fromEntries(products.flatMap((p, i) => (p.price ? [[asinOf(tag, i), { amount: p.price, currency: 'INR' }]] : []))),
  })
}

/** The client's example: five T-shirts from ₹499 to ₹899, six photos as the usual number. */
const TEES: readonly Similar[] = [
  { title: 'RiverTee Men’s Oversized Cotton T-Shirt Half Sleeve Solid', brand: 'RiverTee', price: '649.00', photos: 6, attributes: { fit_type: 'Oversized', fabric_type: '100% Cotton', sleeve_length_description: 'Half Sleeve', pattern: 'Solid' } },
  { title: 'Northlane Oversized Fit Printed Tee for Men', brand: 'Northlane', price: '499.00', photos: 6, attributes: { fit_type: 'Oversized', fabric_type: 'Cotton', pattern: 'Printed' } },
  { title: 'Bluefinch Men Cotton T Shirt with Half Sleeves', brand: 'Bluefinch', price: '599.00', photos: 5, attributes: { fabric_type: 'Cotton', sleeve_length_description: 'Half Sleeve', pattern: 'Solid' } },
  { title: 'Oakmark Premium Oversized Tshirt for Men', brand: 'Oakmark', price: '749.00', photos: 7, attributes: { fit_type: 'Oversized', sleeve_length_description: 'Short Sleeve', pattern: 'Solid' } },
  { title: 'Saltroad Premium Heavy Cotton Tee', brand: 'Saltroad', price: '899.00', photos: 8, attributes: { fit_type: 'Relaxed Fit', fabric_type: 'Cotton', sleeve_length_description: 'Half Sleeve', color: 'White' } },
]
const TEE_FACTS = { gender: 'men', mrp: '999.00', selling_price: '699.00', attributes: { fit: 'Oversized', fabric_type: 'Cotton', gsm: 240, color: 'Black' } }
const TEE_WORDS = ['men oversized cotton t-shirts', 'men black t-shirts']

const KURTAS: readonly Similar[] = Array.from({ length: 5 }, (_, n) => ({ title: `Women Cotton Kurta Set with Dupatta design ${n + 1}`, brand: `Other Brand ${n + 1}`, price: `${599 + 100 * n}.00`, photos: 5 + (n % 2), attributes: { fabric_type: 'Cotton', sleeve_length_description: '3/4 Sleeve', pattern: 'Printed', fit_type: 'Regular Fit' } }))

const newSku = (label: string) => `${LIVE_SKU_PREFIX}${RUN}-${label}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
const makeTee = async (page: Page, token: string, label: string, facts: Record<string, unknown> = {}) =>
  (await body<{ id: string }>(await page.request.post('/api/v1/products', { headers: auth(token), data: { sku: newSku(label), title: `E2E ${label} T-shirt`, category: 'tshirts', identifier_exemption: true, ...TEE_FACTS, ...facts } }), 201, 'create the product')).id
const read = async (page: Page, token: string, kind: 'products' | 'listings', id: string) => body<Read>(await page.request.get(`/api/v1/competitors/${kind}/${id}`, { headers: auth(token) }), 200, 'read the research')

/** Press the button of the page that reads, wait for the job, and give the API's answer. */
async function research(page: Page, token: string, kind: 'products' | 'listings', id: string) {
  const answer = page.waitForResponse((r) => r.url().endsWith(`/api/v1/competitors/${kind}/${id}/refresh`) && r.request().method() === 'POST')
  await page.getByTestId(kind === 'products' ? 'read-similar' : 'refresh-competitors').click()
  const accepted = await answer
  expect(accepted.status()).toBe(202)
  expect(await waitForJob(page.request, token, ((await accepted.json()) as { job_id: string }).job_id)).toBe('succeeded')
  const set = (await read(page, token, kind, id)).comparables!
  test.skip(set.cannot_measure.includes('marketplace_access_pending'), 'the backend has no marketplace capabilities loaded (python -m app.cli capabilities load)')
  return set
}
async function openSimilar(page: Page, token: string, id: string) {
  await page.goto(`/products/${id}/similar`)
  return research(page, token, 'products', id)
}
const openMore = async (page: Page) => {
  const more = page.getByTestId('research-more')
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click()
  await expect(page.getByTestId('research-gaps')).toBeVisible()
}

/** Every link and button takes a press of 44 by 44 px. */
async function expectTaps(page: Page) {
  const small = await page
    .getByRole('main')
    .locator('a:visible, button:visible')
    .evaluateAll((els) =>
      els.flatMap((e) => {
        const r = e.getBoundingClientRect()
        return r.height < 43.5 || r.width < 43.5 ? [`${e.textContent?.trim()} ${Math.round(r.width)}x${Math.round(r.height)}`] : []
      }),
    )
  expect(small).toEqual([])
}

/** No sideways scroll and no text cut at the widths a seller has; with E2E_SHOTS_DIR photographed from top to bottom. */
async function look(page: Page, name: string) {
  const before = page.viewportSize()!
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(() => expectNoSidewaysScroll(page)).toPass({ timeout: 5_000 })
    await expectTaps(page)
    const cut = await page.getByRole('main').locator('p:visible, li:visible, dd:visible').evaluateAll((els) => els.filter((e) => !e.classList.contains('sr-only') && e.clientWidth > 1 && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent?.slice(0, 60)))
    expect(cut, `text wider than its place at ${width}`).toEqual([])
    if (!SHOTS_DIR) continue
    // The page scrolls inside the frame: make the frame as tall as the page.
    const tall = await page.evaluate(() => Math.max(...[...document.querySelectorAll('*')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) || e === document.documentElement).map((e) => e.scrollHeight + (e === document.documentElement ? 0 : 160))))
    await page.setViewportSize({ width, height: Math.min(Math.max(tall, 700), 7000) })
    await page.screenshot({ path: path.join(SHOTS_DIR, `${name}-${width}.png`), animations: 'disabled' })
  }
  await page.setViewportSize(before)
}

/** The page says what the API says, line by line. */
async function expectSaid(page: Page, i: Insights) {
  const facts = page.getByTestId('research-facts')
  await expect(facts.getByTestId('fact')).toHaveCount(i.facts.length)
  expect(await facts.getByTestId('fact').evaluateAll((els) => els.map((e) => [e.getAttribute('data-name'), e.querySelector('[data-testid="fact-count"]')?.textContent]))).toEqual(i.facts.map((f) => [f.name, `${f.products.length} of ${f.of}`]))
  await expect(facts.getByTestId('usual-photos')).toContainText(i.usual_images ? String(i.usual_images.count) : 'Not known')
  await openMore(page)
  const lines = await page.getByTestId('advice').evaluateAll((els) => els.map((e) => [e.getAttribute('data-kind'), e.querySelector('[data-testid="advice-text"]')?.textContent]))
  expect(lines.sort()).toEqual(i.advice.map((a) => [a.kind, a.text]).sort())
  await expect(page.getByTestId('advice-source')).toHaveCount(i.advice.length)
  for (const t of await page.getByTestId('advice-source').allTextContents()) expect(t).toMatch(SOURCE)
  expect(await page.getByTestId('gap-text').allTextContents()).toEqual(i.gaps.map((g) => g.text))
  await expect(page.getByRole('main')).not.toContainText(/\b0 of \d|undefined|NaN/)
}

test.describe('V2 what a research says', V2, () => {
  test.beforeEach(async ({ page }) => {
    const { caps } = await session(page.request, OWNER)
    test.skip(caps.competitors_enabled !== true, 'competitors_enabled is off for this brand')
    const blocked = noLiveListingReason()
    test.skip(!!blocked, blocked ?? '')
    await connectAmazon(page.request)
  })
  test.afterAll(async ({ request }) => {
    // The words are shared with the other specs, and no reset forgets them.
    if (primed.size) await fakeControl(request, { spapi_catalog_keywords: Object.fromEntries([...primed].map((t) => [t, []])) })
    await disconnectAmazon(request)
  })

  test('the client’s example, from the add form to the brief: a men’s oversized cotton T-shirt, 240 GSM, black, ₹699', async ({ page }) => {
    test.setTimeout(300_000)
    await page.setViewportSize(PHONE)
    const { access_token: token } = await loginAs(page, OWNER, '/add/guided?on=amazon')
    await page.getByLabel('Name', { exact: true }).fill('Oversized T-shirt')
    await page.getByTestId('g-category-trigger').click()
    await page.getByRole('option', { name: 'T-shirts' }).first().click()
    await page.getByTestId('sku-change').click()
    await page.getByRole('textbox', { name: 'SKU', exact: true }).fill(newSku('TEE'))
    await goOn(page)
    await goOn(page, 'guided-skip-rest')
    const created = page.waitForResponse((r) => r.url().endsWith('/api/v1/products') && r.request().method() === 'POST' && r.status() !== 401)
    await pressWhenSettled(page, 'guided-save-only')
    const { id } = (await (await created).json()) as { id: string }
    const now = await page.request.get(`/api/v1/products/${id}`, { headers: auth(token) })
    await body(await page.request.patch(`/api/v1/products/${id}`, { headers: { ...auth(token), 'If-Match': now.headers().etag! }, data: TEE_FACTS }), 200, 'add the facts')

    await market(page, TEE_WORDS, 'TEE', TEES)
    await page.getByTestId('see-similar').click()
    await expect(page).toHaveURL(new RegExp(`/products/${id}/similar$`))
    const set = await research(page, token, 'products', id)
    expect(set.query).toEqual(TEE_WORDS)
    expect(set.items).toHaveLength(5)
    const i = set.insights!

    // Part B: the attributes and the pictures came through.
    // Asked of each product, because Kuinn also reads facts from a title: a fact alone does not show that the attributes came.
    for (const [n, item] of set.items.entries()) {
      const said = Object.fromEntries(item.attributes.map((a) => [a.name, a.value]))
      const { image_count: pictures, ...attributes } = said
      expect(Object.keys(attributes).length, `attributes of product ${n + 1}`).toBeGreaterThanOrEqual(3)
      expect(pictures, `pictures of product ${n + 1}`).toBe(String(TEES.find((t) => t.title === item.title)!.photos))
    }
    expect(i.facts.map((f) => [f.name, f.products.length, f.of])).toEqual([['fit', 4, 5], ['fabric', 4, 5], ['sleeve', 4, 5], ['pattern', 4, 5]])
    expect(i.usual_images).toMatchObject({ count: 6, of: 5 })
    expect(i.usual_images!.products).toHaveLength(5)
    expect(i.words.length).toBeGreaterThan(0)

    // Part C: the five kinds, and a source and a time for every line.
    expect([...new Set(i.advice.map((a) => a.kind))].sort()).toEqual(['facts', 'photos', 'price', 'stand_out', 'words'])
    expect(i.brief).not.toBeNull()
    const said: Said[] = [
      ...i.facts.map((f) => f.source),
      i.usual_images!.source,
      ...i.words.map((w) => w.source),
      ...i.gaps.map((g) => g.source),
      ...i.advice.flatMap((a) => (a.sources.length ? a.sources : [{ source: '', at: '' }])),
      ...i.brief!.facts_first.flatMap((f) => (f.value ? [f.source, f.value_source!] : [f.source])),
      ...i.brief!.special.map((s) => s.source),
      i.brief!.price_source!,
    ]
    expect(said.filter((s) => !s?.source || Number.isNaN(Date.parse(s.at)))).toEqual([])

    // And all of it on the page.
    await expect(page.getByTestId('similar-products').getByTestId('comparable')).toHaveCount(5, { timeout: 30_000 })
    await expectSaid(page, i)
    const brief = page.getByTestId('research-brief')
    await expect(brief.getByTestId('brief-price')).toHaveText('₹499 to ₹899, middle ₹649')
    await expect(brief.getByTestId('brief-photos')).toHaveText('6')
    await expect(brief.getByTestId('brief-special')).toContainText('240')
    await expect(brief.getByTestId('brief-special')).toContainText('Black')
    for (const line of await brief.getByTestId('brief-sources').locator('p').all()) await expect(line).toHaveText(/\d\d:\d\d/)
    await expect(brief.getByTestId('brief-sources').locator('p')).toHaveCount(3)
    await expect(page.getByTestId('similar-sources')).toContainText('Amazon does not give ratings.')
    await expect(page.getByRole('main').locator('img')).toHaveCount(0)
    const links = page.getByTestId('comparable').getByRole('link')
    expect(await links.evaluateAll((els) => els.map((e) => [e.getAttribute('href'), e.getAttribute('target'), e.getAttribute('rel')]))).toEqual(set.items.map((x) => [`https://www.amazon.in/dp/${x.asin}`, '_blank', 'noreferrer noopener']))
    await expectNoAlert(page)
    await look(page, 'insights-full')

    // Each action opens its place on this product, and what was done there is gone from the page after.
    const todo = page.getByTestId('research-next')
    await expect(todo.getByRole('link', { name: 'Edit product' }).first()).toBeVisible()
    await todo.getByRole('link', { name: 'Edit product' }).first().click()
    await expect(page.locator('#e-attr-sleeve_length')).toBeFocused()
    await expect(page.locator('#e-attr-sleeve_length')).toBeInViewport()
    const after = await page.request.get(`/api/v1/products/${id}`, { headers: auth(token) })
    await body(await page.request.patch(`/api/v1/products/${id}`, { headers: { ...auth(token), 'If-Match': after.headers().etag! }, data: { attributes: { sleeve_length: 'Half sleeve' } } }), 200, 'add the sleeve')
    await page.goto(`/products/${id}/similar`)
    await openMore(page)
    await expect(page.locator('[data-testid="gap"][data-name="sleeve"]')).toHaveCount(0)
    await expect(page.locator('[data-testid="gap"][data-name="pattern"]')).toHaveCount(1)
    await page.locator('[data-testid="gap"][data-name="pattern"]').getByRole('link', { name: 'Edit pattern' }).click()
    await expect(page.locator('#e-attr-pattern')).toBeFocused()
    await page.goto(`/products/${id}/similar`)
    await todo.getByRole('link', { name: 'Open photos' }).click()
    await expect(page).toHaveURL(new RegExp(`/products/${id}\\?.*tab=media`))
    await expect(page.getByRole('tab', { name: 'Photos' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('tabpanel', { name: 'Photos' })).toBeVisible()
  })

  test('a weight that most of them show opens its field, and it is saved there', async ({ page }) => {
    test.setTimeout(120_000)
    const { access_token: token } = await loginAs(page, OWNER, '/products')
    await market(page, TEE_WORDS, 'GSM', TEES.map((t) => ({ ...t, attributes: { ...t.attributes, fabric_type: 'Cotton, 240 GSM' }, title: `${t.title} 240 GSM` })))
    const id = await makeTee(page, token, 'GSM', { attributes: { fit: 'Oversized', fabric_type: 'Cotton', color: 'Black' } })
    const set = await openSimilar(page, token, id)
    expect(set.insights!.gaps.map((g) => g.name)).toContain('gsm')
    await openMore(page)
    await page.locator('[data-testid="gap"][data-name="gsm"]').getByRole('link', { name: 'Edit GSM' }).click()
    await expect(page.locator('#e-attr-gsm')).toBeFocused()
    await page.locator('#e-attr-gsm').fill('240')
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/v1/products/${id}`) && r.request().method() === 'PATCH')
    await page.getByRole('button', { name: /^Save/ }).first().click()
    expect((await saved).status()).toBe(200)
    await page.goto(`/products/${id}/similar`)
    await openMore(page)
    await expect(page.locator('[data-testid="gap"][data-name="gsm"]')).toHaveCount(0)
  })

  test('details that Kuinn read from the photos: each opens its Confirm, and a confirmed one is gone from the page', async ({ page }) => {
    test.setTimeout(240_000)
    await page.setViewportSize({ width: 390, height: 844 })
    const { access_token: token } = await loginAs(page, OWNER, '/products')
    // The HSN code is told: without one the editor has a suggestion to save, which hides that it cannot confirm.
    const id = await readyProduct(page.request, token, newSku('PHOTO'), 'E2E PHOTO Kurta Set', { hsn_code: '62114299' })
    await market(page, ['women cotton kurta sets', 'women blue kurta sets'], 'PHOT', KURTAS, ['KURTA', '1968255031', 'Kurtas'])
    const before = (await openSimilar(page, token, id)).insights!
    const open = before.gaps.filter((g) => /from a photo/.test(g.text)).map((g) => g.name)
    expect(open).toEqual(expect.arrayContaining(['fit', 'sleeve']))

    const todo = page.getByTestId('research-next')
    const first = todo.getByRole('link', { name: 'Check product' })
    await expect(first).toBeVisible({ timeout: 30_000 })
    await openMore(page)
    await expect(page.getByTestId('research-gaps').getByRole('link', { name: /^Edit/ })).toHaveCount(before.gaps.filter((g) => g.result === 'not_told').length - open.length)
    await look(page, 'insights-photo')

    // By keyboard, from the advice to the Confirm of the first of them.
    await first.focus()
    await page.keyboard.press('Enter')
    const facts = page.getByTestId('photo-facts')
    const key = { fit: 'fit', sleeve: 'sleeve_length', pattern: 'pattern', neck: 'neckline' }[open[0]!]!
    await expect(facts.locator(`[data-fact-key="${key}"]`).getByTestId('photo-fact-confirm')).toBeFocused()
    await expect(page).toHaveURL(new RegExp(`/products/${id}$`))
    // The page is settled, and what to press is still in view.
    await page.waitForLoadState('networkidle')
    await expect(page.locator(':focus')).toBeInViewport({ ratio: 1 })
    await expect(page.getByTestId('header-edit')).toBeVisible()
    await expectNoSidewaysScroll(page)
    for (const b of await facts.getByRole('button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    if (SHOTS_DIR) await page.screenshot({ path: path.join(SHOTS_DIR, 'insights-photo-confirm-390.png') })
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/v1/products/${id}`) && r.request().method() === 'PATCH')
    await page.keyboard.press('Enter')
    expect((await saved).status()).toBe(200)
    await expect(facts.locator(`[data-fact-key="${key}"]`)).toHaveAttribute('data-fact-status', 'confirmed')

    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`/products/${id}/similar$`))
    await openMore(page)
    await expect(page.locator(`[data-testid="gap"][data-name="${open[0]}"]`).filter({ hasText: 'from a photo' })).toHaveCount(0)
    const next = page.locator(`[data-testid="gap"][data-name="${open[1]}"]`).getByRole('link', { name: /^Check / })
    await next.click()
    await expect(facts.getByTestId('photo-fact-confirm').and(page.locator(':focus'))).toHaveCount(1)
    await page.setViewportSize({ width: 320, height: 700 })
    await expectNoSidewaysScroll(page)
    if (SHOTS_DIR) await page.screenshot({ path: path.join(SHOTS_DIR, 'insights-photo-confirm-320.png') })
  })

  test('sizes with different prices: no step that says Kuinn knows no price, and no button to one that changes nothing', async ({ page }) => {
    test.setTimeout(180_000)
    await page.setViewportSize({ width: 390, height: 844 })
    const { access_token: token } = await loginAs(page, OWNER, '/products')
    const sku = newSku('SIZES')
    const csv = ['seller_sku,parent_sku,product_name,category,color_name,size_name,gender,fit,fabric_type,mrp,selling_price', ...[['S', '599'], ['M', '699']].map(([size, price]) => `${sku}-${size},${sku},E2E SIZES T-shirt,tshirts,Black,${size},men,Oversized,Cotton,999,${price}`)].join('\n')
    const { job_id } = await body<{ job_id: string }>(await page.request.post('/api/v1/products/bulk', { headers: keyed(token), multipart: { file: { name: 'sizes.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) } } }), 202, 'add the sizes')
    expect(await waitForJob(page.request, token, job_id)).toBe('succeeded')
    const rows = (await body<{ data: { id: string; sku: string; parent_product_id: string | null; selling_price: string | null }[] }>(await page.request.get('/api/v1/products?limit=200', { headers: auth(token) }), 200, 'read the products')).data.filter((p) => p.sku.startsWith(sku))
    const id = rows.find((p) => p.sku === `${sku}-S`)!.parent_product_id!
    expect(rows.filter((p) => p.parent_product_id === id).map((p) => p.selling_price).sort()).toEqual(['599.00', '699.00'])
    // The style itself has no facts: they are on its sizes.
    await market(page, ['men t-shirts'], 'SIZE', TEES)
    const set = await openSimilar(page, token, id)
    expect(set.items.length).toBeGreaterThan(0)
    const todo = page.getByTestId('research-next')
    await expect(todo).toBeVisible({ timeout: 30_000 })
    await openMore(page)
    await expect(page.locator('[data-testid="advice"][data-kind="price"]')).toHaveCount(0)
    await expect(page.getByTestId('advice')).toHaveCount(set.insights!.advice.filter((a) => a.kind !== 'price').length)
    await expect(page.getByTestId('no-own-price')).toHaveText('This product has no single selling price, so Kuinn can’t say where yours sits.')
    await expect(page.locator('a[href*="edit=selling_price"]')).toHaveCount(0)
    await look(page, 'insights-sizes')
  })

  test('half the data, no attributes at all, a refused brief, very long words, nothing found, and an old research', async ({ page }) => {
    test.setTimeout(300_000)
    const { access_token: token } = await loginAs(page, OWNER, '/products')

    // Half: three products with facts, photos of two, prices of three.
    await market(page, TEE_WORDS, 'HALF', TEES.map((t, n) => (n < 3 ? { ...t, photos: n < 2 ? t.photos : undefined } : { title: t.title, brand: t.brand })))
    const half = await makeTee(page, token, 'HALF', { selling_price: undefined, mrp: undefined })
    const some = (await openSimilar(page, token, half)).insights!
    await expect(page.getByTestId('research-facts')).toBeVisible({ timeout: 30_000 })
    await expectSaid(page, some)
    await page.getByTestId('research-next').getByRole('link', { name: 'Edit product' }).first().waitFor()
    await look(page, 'insights-half')
    await page.getByTestId('research-next').getByRole('link', { name: 'Edit product' }).first().click()
    await expect(page.locator('#e-selling_price')).toBeFocused()

    // Titles that say nothing and no attributes, photos or prices.
    await market(page, TEE_WORDS, 'BARE', Array.from({ length: 5 }, (_, n) => ({ title: `Item ${n + 1}`, brand: `Maker ${n + 1}` })))
    const bare = await makeTee(page, token, 'BARE', { attributes: { fabric_type: 'Cotton', fit: 'Oversized', color: 'Black' } })
    const none = (await openSimilar(page, token, bare)).insights
    expect(none?.facts).toEqual([])
    expect(none?.usual_images).toBeNull()
    await expect(page.getByTestId('research-facts')).toContainText('No detail is shown by most of these products', { timeout: 30_000 })
    await expectSaid(page, none!)
    await look(page, 'insights-no-attributes')

    // The seller's own words hold the name of a brand of the research.
    const FABRIC = 'RiverTee cotton'
    await market(page, ['men oversized rivertee cotton t-shirts', 'men black t-shirts'], 'REFU', TEES)
    const refused = await makeTee(page, token, 'REFUSED', { attributes: { ...TEE_FACTS.attributes, fabric_type: FABRIC } })
    const no = (await openSimilar(page, token, refused)).insights!
    expect(no.brief).toBeNull()
    expect(no.brief_refused).not.toBeNull()
    await expect(page.getByTestId('research-facts')).toBeVisible({ timeout: 30_000 })
    await expectSaid(page, no)
    await expect(page.getByTestId('brief-refused')).toHaveText(no.brief_refused!.text)
    await look(page, 'insights-refused')
    await page.getByTestId('research-brief').getByRole('link').click()
    await expect(page.locator('#e-attr-fabric_type')).toBeFocused()

    // Words with no place to break.
    const long = 'Superultramegaoversizedcottontshirtwear'
    await market(page, ['men oversized cotton t-shirts', `men black t-shirts`], 'LONG', TEES.map((t) => ({ ...t, title: `${t.title} ${long} ${'Handcraftedpremiumquality'.repeat(4)}`, brand: `${t.brand}${'verylongbrandname'.repeat(3)}` })))
    const wide = await makeTee(page, token, 'LONG', { title: `E2E ${long} ${long}`, attributes: { ...TEE_FACTS.attributes, color: `Black${'verylongcolourname'.repeat(4)}` } })
    await market(page, TEE_WORDS, 'LONG', TEES.map((t) => ({ ...t, title: `${t.title} ${long} ${'Handcraftedpremiumquality'.repeat(4)}`, brand: `${t.brand}${'verylongbrandname'.repeat(3)}` })))
    const words = (await openSimilar(page, token, wide)).insights!
    await expect(page.getByTestId('research-facts')).toBeVisible({ timeout: 30_000 })
    await expectSaid(page, words)
    await look(page, 'insights-long')

    await fakeControl(page.request, { spapi_catalog_keywords: Object.fromEntries(TEE_WORDS.map((t) => [t, []])) })
    const nothing = await makeTee(page, token, 'NOTHING')
    await openSimilar(page, token, nothing)
    await expect(page.getByTestId('similar-nothing')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('research-next')).toHaveCount(0)
    await expect(page.getByTestId('research-facts')).toHaveCount(0)
    await look(page, 'insights-nothing-found')

    await page.route(`**/api/v1/competitors/products/${half}`, async (route) => {
      const res = await route.fetch()
      const b = (await res.json()) as Read
      await route.fulfill({ response: res, json: { ...b, comparables: { ...b.comparables, fetched_at: '2026-12-03T09:30:00Z' } } })
    })
    await page.goto(`/products/${half}/similar`)
    await expect(page.getByTestId('research-old')).toHaveText('From 3 Dec 2026. Prices and products may have changed since.')
    await look(page, 'insights-old')
  })

  test('for an existing listing the same parts, and the way to its text', async ({ page }) => {
    test.setTimeout(420_000)
    const { token } = await session(page.request, OWNER)
    const live = await publishListing(page.request, 'V2I')
    const { product_id: productId } = await body<{ product_id: string }>(await page.request.get(`/api/v1/listings/${live.listingId}`, { headers: auth(token) }), 200, 'read the listing')
    const now = await page.request.get(`/api/v1/products/${productId}`, { headers: auth(token) })
    await body(await page.request.patch(`/api/v1/products/${productId}`, { headers: { ...auth(token), 'If-Match': now.headers().etag! }, data: { attributes: { pattern: 'Printed' } } }), 200, 'tell the pattern')
    await market(page, ['women cotton kurta sets', 'women blue kurta sets'], 'KURT', KURTAS, ['KURTA', '1968255031', 'Kurtas'])
    await fakeControl(page.request, { spapi_catalog_item: { [live.asin]: { summaries: [{ ...PLACE, itemName: 'E2E Kurta Set', brand: 'Acme' }], productTypes: [{ ...PLACE, productType: 'KURTA' }] } } })
    await loginAs(page, OWNER, `/listings/${live.listingId}/competitors`)
    const i = (await research(page, token, 'listings', live.listingId)).insights!
    expect(i.facts.length).toBeGreaterThan(0)
    expect(i.usual_images).not.toBeNull()
    expect(i.gaps.map((g) => [g.name, g.result])).toContainEqual(['pattern', 'not_in_text'])
    await expect(page.getByTestId('research-next')).toBeVisible({ timeout: 30_000 })
    await expectSaid(page, i)
    await expectNoAlert(page)
    await look(page, 'insights-listing')
    // The fit was read from its photo: the button leads to its Confirm, not to the editor.
    await expect(page.getByTestId('research-next').getByRole('link', { name: 'Check product' })).toHaveAttribute('href', new RegExp(`^/products/${productId}\\?check=`))
    // The pattern was told after the text was written.
    await page.getByRole('link', { name: 'Edit listing' }).first().click()
    await expect(page).toHaveURL(new RegExp(`/listings/${live.listingId}/review#section-title$`))
    await expect(page.locator('#section-title')).toBeInViewport()
  })

  test('for a product with a draft, the words that its text does not use open that text', async ({ page }) => {
    test.setTimeout(180_000)
    const { access_token: token } = await loginAs(page, OWNER, '/products')
    const made = await makeListing(page.request, token, 'V2IW', { ...READY_FACTS, attributes: { ...READY_FACTS.attributes, pattern: 'Printed', fit: 'Regular Fit', sleeve_length: '3/4 Sleeve' } })
    const kurtas = Array.from({ length: 5 }, (_, n) => ({ title: `Women Printed Cotton Kurta Set Regular Fit ${n + 1}`, brand: `Other Brand ${n + 1}`, price: `${599 + 100 * n}.00`, photos: 5, attributes: { fabric_type: 'Cotton', sleeve_length_description: '3/4 Sleeve', pattern: 'Printed', fit_type: 'Regular Fit' } }))
    await market(page, ['women regular cotton kurta sets', 'women regular fit cotton kurta sets', 'women cotton kurta sets', 'women blue kurta sets'], 'DRAF', kurtas, ['KURTA', '1968255031', 'Kurtas'])
    const set = await openSimilar(page, token, made.productId)
    const i = set.insights!
    expect(i.advice.some((a) => a.action === 'listing_text') || i.gaps.some((g) => g.result === 'not_in_text')).toBe(true)
    await expect(page.getByTestId('research-next')).toBeVisible({ timeout: 30_000 })
    await expectSaid(page, i)
    await look(page, 'insights-draft')
    await page.getByRole('link', { name: 'Edit listing' }).first().click()
    await expect(page).toHaveURL(new RegExp(`/listings/${made.listingId}/review#section-title$`))
    await expect(page.locator('#section-title')).toBeInViewport()
  })
})
