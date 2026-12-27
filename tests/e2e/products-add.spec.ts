/**
 * Products and Add products (hi-fi p07-p11, p17) against the live API: /products, /products/$id,
 * /add, /add/guided, /add/variants and /add/bulk. Every assertion reads the API too, so the
 * screen is proven to show real data, never invented numbers.
 */
import type { APIRequestContext, Page } from '@playwright/test'
import { apiLogin, expect, goOn, loginAs, pressWhenSettled, test, USERS } from './fixtures'
import { capabilities } from './v2-support'

const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`

interface ProductOut {
  id: string
  sku: string
  title: string
  category: string
  parent_product_id: string | null
}

async function walk<T>(request: APIRequestContext, token: string, path: string, query: Record<string, string> = {}) {
  const all: T[] = []
  let cursor: string | null = null
  do {
    const res = await request.get(`/api/v1${path}`, {
      params: { limit: 200, ...query, ...(cursor ? { cursor } : {}) },
      headers: { Authorization: `Bearer ${token}` },
    })
    expect(res.status()).toBe(200)
    const body = (await res.json()) as { data: T[]; page: { next_cursor: string | null; has_more: boolean } }
    all.push(...body.data)
    cursor = body.page.has_more ? body.page.next_cursor : null
  } while (cursor)
  return all
}

/** By role, not label text: the label also shows a "Required" mark that is not part of the field's name. */
const skuField = (page: Page) => page.getByRole('textbox', { name: 'SKU', exact: true })
const title = (page: Page) => page.getByRole('heading', { level: 1 })
/** "What is it?" of the add form, with a SKU of our own. */
async function whatIsIt(page: Page, { sku, name }: { sku: string; name: string }) {
  await page.getByLabel('Name', { exact: true }).fill(name)
  await page.getByTestId('g-category-trigger').click()
  await page.getByRole('option', { name: 'Kurta sets' }).click()
  await page.getByTestId('sku-change').click()
  await skuField(page).fill(sku)
}

/** A photo that Kuinn takes. */
async function jpegOf(page: Page) {
  const data = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 1200
    const g = c.getContext('2d')!
    g.fillStyle = '#fff'
    g.fillRect(0, 0, 1200, 1200)
    g.fillStyle = '#245'
    g.fillRect(300, 200, 600, 800)
    return c.toDataURL('image/jpeg').split(',')[1]!
  })
  return Buffer.from(data, 'base64')
}
/** A product saved with the sizes M and L ticked and no type yet, so the sizes wait. Skips where suggested types are off. */
async function savedWithWaitingSizes(page: Page, sku: string) {
  const types = page.waitForResponse('**/api/v1/catalog/categories*')
  const tokens = await loginAs(page, USERS.acme.operator, '/add/guided?on=amazon')
  const auth = { Authorization: `Bearer ${tokens.access_token}` }
  const suggests = page.getByTestId('g-not-sure')
  // Whether it is offered is known once the types are read.
  await types
  await page.waitForTimeout(300)
  test.skip(!(await suggests.isVisible()), 'the switch for suggested types is off here')
  await page.getByLabel('Name', { exact: true }).fill('PW waiting cotton kurta')
  await suggests.click()
  await page.getByTestId('sku-change').click()
  await skuField(page).fill(sku)
  await goOn(page)
  for (const next of ['What does it cost?', 'What is on the label?', 'Which sizes do you sell?']) {
    await goOn(page, 'guided-skip')
    await expect(title(page)).toHaveText(next)
  }
  for (const size of ['M', 'L']) await page.getByTestId('size-taps').getByRole('button', { name: size, exact: true }).click()
  await goOn(page, 'guided-skip-rest')
  await pressWhenSettled(page, 'guided-send')
  const said = page.getByTestId('saved-status')
  await expect(said).toContainText('2 sizes wait for a type: M and L. Choose the type on the product page, then come back here to add them.')
  await expect(said).not.toContainText('ask for the listing')
  return { tokens, auth }
}
/** The type of a saved product, chosen on the server: which one Kuinn suggests is not the point here. */
async function chooseType(page: Page, auth: Record<string, string>, id: string, category: string) {
  const now = await page.request.get(`/api/v1/products/${id}`, { headers: auth })
  const chosen = await page.request.patch(`/api/v1/products/${id}`, { headers: { ...auth, 'If-Match': now.headers().etag! }, data: { category } })
  expect(chosen.status(), await chosen.text()).toBe(200)
}

/** The bulk upload's file input, once the page has read the brand's switches: it takes Excel too with listing health on. */
const bulkFile = (page: Page, caps: Record<string, boolean>) =>
  page.getByLabel(caps.listing_health_enabled ? 'CSV or Excel file' : 'CSV file', { exact: true })

test('on a phone every field is 16 px, so iOS does not zoom, and the form does not scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await loginAs(page, USERS.acme.owner, '/add/guided')
  await expect(page.getByRole('textbox').first()).toBeVisible()
  const sizes = await page
    .locator('input:visible, select:visible, textarea:visible')
    .evaluateAll((els) => els.map((el) => Number.parseFloat(getComputedStyle(el).fontSize)))
  expect(sizes.length).toBeGreaterThan(0)
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(16)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
})

test('on a touch phone the filters and the menu rows are 44 px high', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  try {
    const page = await context.newPage()
    await loginAs(page, USERS.acme.owner, '/products')
    const filter = page.getByRole('radio').first()
    await expect(filter).toBeVisible()
    expect((await filter.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await page.getByRole('combobox').first().tap()
    const option = page.getByRole('option').first()
    await expect(option).toBeVisible()
    await expect.poll(async () => (await option.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  } finally {
    await context.close()
  }
})

test('on a phone the add form keeps its last field clear of the bottom bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await loginAs(page, USERS.acme.owner, '/add/guided')
  const bar = page.locator('[data-slot="footer-bar"]')
  await expect(bar).toBeVisible()
  const reserved = await page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom))
  expect(reserved).toBeGreaterThanOrEqual((await bar.boundingBox())!.height)
})

test('on a phone a long file name wraps inside the upload card', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { access_token } = await loginAs(page, USERS.acme.operator, '/add/bulk')
  const caps = await capabilities(page.request, access_token)
  await page.getByTestId('bulk-next').click()
  const name = `${'autumn_catalogue_final_version_'.repeat(4)}.csv`
  await bulkFile(page, caps).setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from('seller_sku,product_name,category\nPW-LONG,PW kurta,ethnic_wear_kurta_sets\n') })
  const zone = page.getByTestId('csv-dropzone')
  await expect(zone).toContainText(name)
  const box = (await zone.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('on a phone a long SKU leaves the size of a variant in view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { access_token } = await loginAs(page, USERS.acme.owner, '/products')
  const variant = (await walk<ProductOut>(page.request, access_token, '/products')).find((p) => p.parent_product_id)
  test.skip(!variant, 'no variant in the brand')
  // Layout only: every variant is read with a long SKU.
  await page.route(/\/api\/v1\/products\?/, async (route) => {
    const res = await route.fetch()
    const body = (await res.json()) as { data: ProductOut[] }
    await route.fulfill({ response: res, json: { ...body, data: body.data.map((p) => (p.parent_product_id ? { ...p, sku: `${p.sku}-${'LONGSKU'.repeat(6)}` } : p)) } })
  })
  await page.goto(`/products/${variant!.parent_product_id}?tab=variants`)
  const table = page.getByRole('table', { name: 'Variants' })
  await expect(table).toContainText('LONGSKU')
  const size = (await table.getByRole('columnheader', { name: 'Size' }).boundingBox())!
  expect(size.x + size.width).toBeLessThanOrEqual(390)
})

test('on a phone a row with no listing written shows its reason and next step stacked, not in five columns', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  // Layout only: the run and its failed rows are answered here.
  const batchId = '44444444-4444-4444-8444-444444444441'
  await page.route(`**/api/v1/batches/${batchId}`, (route) =>
    route.fulfill({
      json: {
        batch_id: batchId,
        kind: 'generate',
        item_count: 2,
        counts_by_state: {},
        created_at: '2026-12-09T10:00:00Z',
        items: { counts: { drafted: 1, failed: 1 }, outcome: 'partial', needs_attention: 1, cost_usd: '0', failed_items_url: 'x', failed_items_csv_url: 'y', retry_url: 'z' },
      },
    }),
  )
  const failed = {
    item_id: 'i1',
    position: 0,
    product_id: null,
    sku: `KS-${'LONGSKU'.repeat(6)}`,
    marketplace: 'amazon',
    error_code: 'TIMEOUT',
    retryable: true,
    reason: 'The AI model did not answer in time.',
    next_step: 'Retry the row.',
    attempts: 3,
    cost_usd: '0',
  }
  await page.route(/\/api\/v1\/batches\/[^/]+\/failed-items\?/, (route) => route.fulfill({ json: { data: [failed], page: { has_more: false, next_cursor: null, limit: 200 } } }))
  await loginAs(page, USERS.acme.owner, `/products?batch=${batchId}`)
  const row = page.getByTestId('failed-row-stacked')
  await expect(row).toBeVisible()
  await expect(row).toContainText('Item 1 · KS-')
  await expect(row).toContainText('Next step: Retry the row.')
  await expect(page.getByTestId('failed-row')).toBeHidden()
  const box = (await row.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(390)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('on a phone a photo that waits for its check keeps its name, with the badge and the buttons under it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const tokens = await loginAs(page, USERS.acme.owner, '/products')
  const product = (await walk<ProductOut>(page.request, tokens.access_token, '/products')).find((p) => !p.parent_product_id)!
  // Layout only: the product read carries one photo whose check has not started.
  const imageId = '33333333-3333-4333-8333-333333333331'
  await page.route(`**/api/v1/products/${product.id}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const res = await route.fetch()
    const image = { image_id: imageId, slot: 'main', position: 0, status: 'ready', origin: 'seller', compliance_status: 'pending' }
    await route.fulfill({ response: res, json: { ...(await res.json()), images: [`${imageId}/${product.id}/images/${imageId}`], image_details: [image] } })
  })
  await page.route(`**/api/v1/images/${imageId}/report`, (route) =>
    route.fulfill({ json: { image_id: imageId, product_id: product.id, compliance_status: 'pending', reports: null } }),
  )
  await page.goto(`/products/${product.id}?tab=media`)
  // A small tile keeps its whole name: the level goes under it.
  const cut = await page.getByTestId('photo-slot-name').evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent))
  expect(cut).toEqual([])
  const row = page.getByTestId('image-row').first()
  await expect(row.getByTestId('compliance-badge')).toContainText('Waiting to be checked')
  const name = (await row.getByTestId('image-title').boundingBox())!
  const badge = (await row.getByTestId('compliance-badge').boundingBox())!
  const card = (await row.boundingBox())!
  const remove = (await row.getByTestId('image-delete').boundingBox())!
  expect(name.width).toBeGreaterThan(150)
  expect(badge.y).toBeGreaterThan(name.y + name.height)
  expect(remove.x + remove.width).toBeLessThanOrEqual(card.x + card.width)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test.describe('products table (p07)', () => {
  test('counts come from the API and sum to All', async ({ page }) => {
    const tokens = await loginAs(page, USERS.acme.reviewer, '/products')
    const products = await walk<ProductOut>(page.request, tokens.access_token, '/products')
    const styles = products.filter((p) => !p.parent_product_id)
    await expect(page.getByTestId('products-count')).toContainText(`${styles.length} product`)
    const radios = page.getByRole('radiogroup', { name: 'Overall status' }).getByRole('radio')
    await expect(radios.first()).toContainText(String(styles.length))
    const counts = await radios.allTextContents()
    const sum = counts.slice(1).reduce((n, t) => n + Number(/(\d+)\s*$/.exec(t)?.[1] ?? 0), 0)
    expect(sum).toBe(styles.length)
  })

  test('at 1280 px every column is in view, Issues and Activity too, with no sideways scroll', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    // Layout only: long names and SKUs in every row.
    await page.route(/\/api\/v1\/products\?/, async (route) => {
      const res = await route.fetch()
      const body = (await res.json()) as { data: ProductOut[] }
      const data = body.data.map((p) => ({ ...p, sku: `KTEST-V2-17980159382541-${p.sku}`, title: `${p.title} with Straight Fit and Regular Sleeves for Women` }))
      await route.fulfill({ response: res, json: { ...body, data } })
    })
    await loginAs(page, USERS.acme.owner, '/products')
    const table = page.getByRole('table', { name: 'Products' })
    await expect(table).toContainText('KTEST-V2-17980159382541-')
    await expect.poll(() => table.evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth)).toBeLessThanOrEqual(0)
    for (const name of ['Issues', 'Activity']) await expect(table.getByRole('columnheader', { name })).toBeInViewport({ ratio: 1 })
  })

  test('search filters loaded rows by name or SKU', async ({ page }) => {
    const tokens = await loginAs(page, USERS.acme.reviewer, '/products')
    const [first] = (await walk<ProductOut>(page.request, tokens.access_token, '/products')).filter((p) => !p.parent_product_id)
    await page.getByTestId('products-filter').fill(first!.sku)
    const table = page.getByRole('table', { name: 'Products' })
    await expect(table.getByRole('link', { name: first!.sku, exact: true })).toBeVisible()
    await page.getByTestId('products-filter').fill(`no-such-${RUN}`)
    // The phone card list renders its own (hidden) copy of the empty state; read the table's.
    await expect(table.getByText('No products match')).toBeVisible()
  })

  test('marketplaces outside the API are shown as not supported, never as listed', async ({ page }) => {
    await loginAs(page, USERS.acme.reviewer, '/products')
    const table = page.getByRole('table', { name: 'Products' })
    // The table has no column for them, so nothing can read as listed, and no line under the filters names them.
    await expect(table.getByRole('columnheader', { name: /Amazon/ })).toBeVisible()
    await expect(page.getByText(/not available yet/)).toHaveCount(0)
    await expect(table.getByRole('columnheader', { name: /Myntra/ })).toHaveCount(0)
    await expect(table.getByRole('img', { name: /Myntra: Live/ })).toHaveCount(0)
  })

  test('bulk bar: no controls without an API; add marketplace needs listing:generate', async ({ page }) => {
    await loginAs(page, USERS.acme.reviewer, '/products')
    await page.getByRole('table', { name: 'Products' }).getByRole('checkbox', { name: 'Select row' }).first().click()
    const bar = page.getByRole('region', { name: 'Bulk actions' })
    for (const name of ['Pause', 'Resubmit', 'Archive']) await expect(bar.getByRole('button', { name })).toHaveCount(0)
    await expect(bar.getByRole('button', { name: 'Add marketplace' })).toHaveAttribute('aria-disabled', 'true')
    await loginAs(page, USERS.acme.operator, '/products')
    await page.getByRole('table', { name: 'Products' }).getByRole('checkbox', { name: 'Select row' }).first().click()
    await expect(page.getByTestId('bulk-add-marketplace')).toBeEnabled()
  })

  test('add marketplace starts one generate per product x marketplace with an Idempotency-Key', async ({ page }) => {
    // Read the JSON bodies in the page: branded Chrome leaves them out of Playwright's postData().
    await page.addInitScript(() => {
      const w = window as unknown as { __generateBodies?: string[] }
      const orig = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const req = new Request(input, init)
        if (req.method === 'POST' && req.url.endsWith('/api/v1/listings/generate')) (w.__generateBodies ??= []).push(await req.clone().text())
        return orig(req)
      }
    })
    await loginAs(page, USERS.acme.operator, '/products')
    await page.getByRole('table', { name: 'Products' }).getByRole('checkbox', { name: 'Select row' }).first().click()
    await page.getByTestId('bulk-add-marketplace').click()
    const dialog = page.getByRole('dialog', { name: 'Add marketplace' })
    await dialog.getByRole('checkbox', { name: /Amazon/ }).click()
    const start = dialog.getByTestId('start-generate')
    if (await start.isDisabled()) return // every selected product already has an Amazon listing
    const req = page.waitForRequest((r) => r.url().endsWith('/api/v1/listings/generate') && r.method() === 'POST')
    await start.click()
    const sent = await req
    expect(sent.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)
    await expect(dialog.getByTestId('generate-results')).toBeVisible()
    // One product x one marketplace: exactly one generate.
    const bodies = await page.evaluate(() => (window as unknown as { __generateBodies?: string[] }).__generateBodies ?? [])
    expect(bodies).toHaveLength(1)
    expect(JSON.parse(bodies[0]!)).toMatchObject({ marketplace: 'amazon', force_regenerate: false })
  })

  test('add marketplace for two products starts one server run and shows its progress, or says calmly why not', async ({ page }) => {
    const tokens = await apiLogin(page.request, USERS.acme.operator)
    const me = await page.request.get('/api/v1/tenants/me', { headers: { Authorization: `Bearer ${tokens.access_token}` } })
    const caps = ((await me.json()) as { capabilities?: Record<string, unknown> }).capabilities
    test.skip(caps?.listing_health_enabled !== true, 'listing_health_enabled is off for this brand')
    // Two new products, so neither has an Amazon listing and the run always starts.
    const skus = ['A', 'B'].map((x) => `KTEST-PW-2P-${Date.now().toString(36).toUpperCase()}-${x}`)
    for (const sku of skus) {
      const made = await page.request.post('/api/v1/products', {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
        data: {
          sku,
          title: `E2E two products ${sku}`,
          category: 'ethnic_wear_kurta_sets',
          mrp: '1499.00',
          selling_price: '999.00',
          gender: 'women',
          identifier_exemption: true,
          attributes: { color: 'blue', fabric_type: 'cotton', style: 'Straight' },
        },
      })
      expect(made.status(), await made.text()).toBe(201)
    }
    await loginAs(page, USERS.acme.operator, '/products')
    const table = page.getByRole('table', { name: 'Products' })
    await expect(table.getByRole('columnheader', { name: 'Health score' })).toBeVisible()
    for (const sku of skus) await table.getByRole('row').filter({ hasText: sku }).getByRole('checkbox', { name: 'Select row' }).click()
    await page.getByTestId('bulk-add-marketplace').click()
    const dialog = page.getByRole('dialog', { name: 'Add marketplace' })
    await dialog.getByRole('checkbox', { name: /Amazon/ }).click()
    const start = dialog.getByTestId('start-generate')
    await expect(start).toBeEnabled()
    const singles: string[] = []
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/api/v1/listings/generate')) singles.push(r.url())
    })
    const answered = page.waitForResponse((r) => r.url().endsWith('/api/v1/listings/generate/batch') && r.request().method() === 'POST')
    await start.click()
    const res = await answered
    expect(res.request().headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)
    if (res.status() === 202) {
      const { batch_id } = (await res.json()) as { batch_id: string }
      await expect(page).toHaveURL(new RegExp(`batch=${batch_id}`))
      await expect(page.getByTestId('batch-progress')).toBeVisible()
      // The run is found again after a reload.
      await page.reload()
      await expect(page.getByTestId('batch-progress')).toBeVisible()
    } else {
      await expect(dialog.getByTestId('run-refusal-calm')).toBeVisible()
    }
    expect(singles).toEqual([])
  })
})

test.describe('product detail (p17)', () => {
  test('marketplace cards follow the listings API; unsupported marketplaces offer a disabled waitlist', async ({ page }) => {
    const tokens = await apiLogin(page.request, USERS.acme.reviewer)
    const [style] = (await walk<ProductOut>(page.request, tokens.access_token, '/products')).filter((p) => !p.parent_product_id)
    const listings = await walk<{ marketplace: string }>(page.request, tokens.access_token, '/listings', { product_id: style!.id })
    await loginAs(page, USERS.acme.reviewer, `/products/${style!.id}`)
    await expect(page.getByTestId('product-sku')).toHaveText(style!.sku)
    for (const l of listings) await expect(page.getByTestId(`marketplace-card-${l.marketplace}`)).toBeVisible()
    // The four with no adapter wait in one closed line, on the Marketplaces tab only.
    const fold = page.getByRole('button', { name: /^4 more on the roadmap/ })
    await expect(fold).toHaveCount(0)
    await page.getByTestId('tab-marketplaces').click()
    await fold.click()
    const waitlist = page.getByRole('button', { name: 'Join waitlist' })
    await expect(waitlist).toHaveCount(4)
    await expect(waitlist.first()).toHaveAttribute('aria-disabled', 'true')
  })

  test('tabs are addressable and Edit opens the product editor', async ({ page }) => {
    const tokens = await apiLogin(page.request, USERS.acme.operator)
    const [style] = (await walk<ProductOut>(page.request, tokens.access_token, '/products')).filter((p) => !p.parent_product_id)
    await loginAs(page, USERS.acme.operator, `/products/${style!.id}?tab=activity`)
    await expect(page.getByTestId('tab-activity')).toHaveAttribute('data-state', 'active')
    await page.getByTestId('tab-validation').click()
    await expect(page).toHaveURL(/tab=validation/)
    // Edit is real (PATCH /products/{id}): it opens the editor on Overview.
    await page.getByTestId('header-edit').click()
    await expect(page.getByTestId('tab-overview')).toHaveAttribute('data-state', 'active')
    const editor = page.getByTestId('product-editor')
    await expect(editor).toBeVisible()
    const save = page.getByTestId('product-save')
    // Nothing to save, nothing to press. The one thing the editor fills in itself is the category's
    // HSN code: it says that saving confirms it, and without it Save is off again.
    const detail = await page.request.get(`/api/v1/products/${style!.id}`, { headers: { Authorization: `Bearer ${tokens.access_token}` } })
    const p = (await detail.json()) as { hsn_code?: string | null; suggestions?: { hsn_code?: { value?: string | null } | null } | null }
    const hsn = p.hsn_code ? null : p.suggestions?.hsn_code?.value
    if (hsn) {
      await expect(editor.getByLabel('HSN code')).toHaveValue(hsn)
      await expect(editor.getByText('Saving confirms the suggested HSN code')).toBeVisible()
      await expect(save).toBeEnabled()
      await editor.getByLabel('HSN code').fill('')
    }
    await expect(save).toBeDisabled()
    // The category is fixed once the product has a listing (PATCH refuses it), open before.
    const listings = await walk<{ id: string }>(page.request, tokens.access_token, '/listings', { product_id: style!.id })
    if (listings.length) await expect(page.getByTestId('e-category')).toBeDisabled()
    else await expect(page.getByTestId('e-category')).toBeEnabled()
    await page.getByLabel('Product name').fill(`${style!.title} edited`)
    await expect(save).toBeEnabled()
    // Cancel with a change asks first; discarding closes the editor without saving.
    let patched = 0
    page.on('request', (r) => {
      if (r.method() === 'PATCH' && r.url().includes('/api/v1/products/')) patched += 1
    })
    await editor.getByRole('button', { name: 'Cancel' }).click()
    await page.getByTestId('product-discard').click()
    await expect(editor).toBeHidden()
    await expect(page.getByTestId('product-details')).toBeVisible()
    expect(patched).toBe(0)
  })

  test('a reviewer sees no Edit button', async ({ page }) => {
    const tokens = await apiLogin(page.request, USERS.acme.reviewer)
    const [style] = (await walk<ProductOut>(page.request, tokens.access_token, '/products')).filter((p) => !p.parent_product_id)
    await loginAs(page, USERS.acme.reviewer, `/products/${style!.id}`)
    await expect(page.getByTestId('product-title')).toBeVisible()
    await expect(page.getByTestId('header-edit')).toHaveCount(0)
    await expect(page.getByTestId('product-edit')).toHaveCount(0)
  })
})

test.describe('add products (p08-p11)', () => {
  test('chooser: guided, bulk and photos are live; nothing without an API is shown', async ({ page }) => {
    await loginAs(page, USERS.acme.operator, '/add')
    for (const name of ['Catalog export', 'Product page URL', 'PIM or ERP']) await expect(page.getByText(name)).toHaveCount(0)
    await page.getByTestId('route-photos').click()
    await page.getByTestId('add-continue').click()
    await expect(page).toHaveURL(/\/add\/guided\?.*start=photos/)
    await expect(title(page)).toHaveText('Add your photos')
    await goOn(page)
    await expect(title(page)).toHaveText('What is it?')
    await page.goBack()
    await expect(title(page)).toHaveText('Add your photos')
    await page.goto('/add')
    await page.getByTestId('route-bulk').click()
    await page.getByTestId('add-continue').click()
    await expect(page).toHaveURL(/\/add\/bulk/)
    await expect(page.getByTestId('category-codes')).toContainText('tshirts')
  })

  test('the old single-product form is retired: /products/new opens the add form', async ({ page }) => {
    await loginAs(page, USERS.acme.operator, '/products/new')
    await expect(page).toHaveURL(/\/add\/guided$/)
    await expect(title(page)).toHaveText('What is it?')
  })

  test('reviewer cannot open the add screens', async ({ page }) => {
    await loginAs(page, USERS.acme.reviewer, '/add/guided')
    await expect(page.getByText("You don't have access to this page")).toBeVisible()
  })

  test('the add form creates the product with only the filled attributes, then opens variants', { tag: '@smoke' }, async ({ page }) => {
    const tokens = await loginAs(page, USERS.acme.operator, '/add/guided')
    const sku = `PW-G-${RUN}`
    await whatIsIt(page, { sku, name: 'PW guided kurta' })
    await goOn(page)
    for (const next of ['What does it look like?', 'What does it cost?']) {
      await expect(title(page)).toHaveText(next)
      await goOn(page, 'guided-skip')
    }
    await expect(title(page)).toHaveText('What is on the label?')
    await page.getByRole('combobox', { name: /Main fabric/ }).click()
    await page.getByRole('option', { name: 'Other…' }).click()
    await page.getByLabel('Main fabric, your own words').fill('organic cotton')
    await goOn(page)
    await expect(title(page)).toHaveText('Which sizes do you sell?')
    const created = page.waitForResponse((r) => r.url().endsWith('/api/v1/products') && r.request().method() === 'POST' && r.status() !== 401)
    await pressWhenSettled(page, 'more-sizes')
    const res = await created
    expect(res.status()).toBe(201)
    const body = (await res.json()) as ProductOut & { attributes: Record<string, unknown> }
    expect(body).toMatchObject({ sku, title: 'PW guided kurta', category: 'ethnic_wear_kurta_sets' })
    expect(body.attributes).toEqual({ fabric_type: 'organic cotton' })
    await expect(page).toHaveURL(new RegExp(`/add/variants\\?product=${body.id}`))
    const stored = await page.request.get(`/api/v1/products/${body.id}`, { headers: { Authorization: `Bearer ${tokens.access_token}` } })
    expect(stored.status()).toBe(200)
  })

  test('sizes tapped on the add form are saved before one listing is asked for', async ({ page }) => {
    const tokens = await loginAs(page, USERS.acme.operator, '/add/guided?on=amazon')
    const auth = { Authorization: `Bearer ${tokens.access_token}` }
    const sku = `PW-Z-${RUN}`
    const sent: string[] = []
    page.on('request', (r) => {
      const path = new URL(r.url()).pathname.replace('/api/v1', '')
      if (r.method() === 'POST' && ['/products', '/products/bulk', '/listings/generate'].includes(path)) sent.push(path)
    })
    await whatIsIt(page, { sku, name: 'PW sized kurta' })
    await goOn(page)
    await expect(title(page)).toHaveText('What does it look like?')
    for (const next of ['What does it cost?', 'What is on the label?', 'Which sizes do you sell?']) {
      await goOn(page, 'guided-skip')
      await expect(title(page)).toHaveText(next)
    }
    const sizes = page.getByTestId('size-taps')
    for (const size of ['L', 'S', 'M']) await sizes.getByRole('button', { name: size, exact: true }).click()
    await expect(page.getByTestId('one-size')).toHaveAttribute('aria-pressed', 'false')
    await goOn(page, 'guided-skip-rest')
    await expect(page.getByTestId('check-rows')).toContainText('S, M, L')
    expect(sent).toEqual([])
    const generated = page.waitForRequest((r) => r.url().endsWith('/api/v1/listings/generate'))
    await pressWhenSettled(page, 'guided-send')
    await generated
    // At the moment the listing is asked for, every size is a product of its own.
    const all = await walk<ProductOut>(page.request, tokens.access_token, '/products')
    const product_id = all.find((p) => p.sku === sku)?.id
    const kids = all.filter((p) => p.parent_product_id === product_id)
    expect(kids.map((p) => p.sku).sort()).toEqual([`${sku}-L`, `${sku}-M`, `${sku}-S`])
    await expect(page.getByTestId('guided-send')).toHaveText('See it')
    expect(sent).toEqual(['/products', '/products/bulk', '/listings/generate'])
    const stored = await page.request.get(`/api/v1/products/${product_id}`, { headers: auth })
    expect(await stored.json()).toMatchObject({ sku, title: 'PW sized kurta', variation_theme: 'size', size_run: ['s', 'm', 'l'] })
  })

  test('the form left while photos go up and opened again waits for them, and each photo is on the product once', async ({ page }) => {
    const tokens = await loginAs(page, USERS.acme.operator, '/add/guided?start=photos&on=amazon')
    const asked: string[] = []
    page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/api/v1/listings/generate') && asked.push(r.url()))
    let slow = 0
    await page.route('**/api/v1/images/upload', async (route) => {
      if (route.request().method() === 'POST') {
        slow += 1
        await new Promise((r) => setTimeout(r, 4000))
      }
      await route.continue()
    })
    const jpg = await jpegOf(page)
    const photo = (name: string) => ({ name, mimeType: 'image/jpeg', buffer: jpg })
    await page.getByLabel('Front photo file').setInputFiles(photo('front.jpg'))
    await page.getByLabel('Back photo file').setInputFiles(photo('back.jpg'))
    await page.getByTestId('more-photos-toggle').click()
    await page.getByLabel('Photo files').setInputFiles(photo('more.jpg'))
    await expect(page.getByTestId('new-images').getByRole('listitem')).toHaveCount(1)
    await goOn(page)
    const sku = `PW-L-${RUN}`
    await whatIsIt(page, { sku, name: 'PW left kurta' })
    await goOn(page)
    await goOn(page, 'guided-skip-rest')
    await pressWhenSettled(page, 'guided-send')
    await expect(page.getByTestId('guided-status')).toContainText('Uploading photos')
    // Away and back by the menu, so the page is never loaded again.
    const menu = page.getByRole('navigation', { name: 'Main navigation' })
    await menu.getByRole('link', { name: 'Home', exact: true }).click()
    await expect(page).toHaveURL(/\/home/)
    await menu.getByRole('link', { name: 'Add products', exact: true }).click()
    await page.getByTestId('add-continue').click()
    await expect(page.getByTestId('guided-status')).toContainText('Uploading photos')
    await expect(page.getByText(/photos? again|did not start|not added yet/)).toHaveCount(0)
    await expect(title(page)).toHaveText('Kuinn is writing your listing', { timeout: 40_000 })
    await expect(page.getByText(/photos? again|did not start|not added yet/)).toHaveCount(0)
    expect([slow, asked.length]).toEqual([2, 1])
    const made = (await walk<ProductOut>(page.request, tokens.access_token, '/products')).filter((p) => p.sku === sku)
    expect(made).toHaveLength(1)
    const stored = await page.request.get(`/api/v1/products/${made[0]!.id}`, { headers: { Authorization: `Bearer ${tokens.access_token}` } })
    const { image_details } = (await stored.json()) as { image_details: { slot: string; role: string | null }[] }
    expect(image_details.map((d) => `${d.slot}/${d.role ?? '-'}`).sort()).toEqual(['main/-', 'secondary/-', 'secondary/back'])
  })

  test('sizes that wait for a type: the messages followed word for word add them before the listing', async ({ page }) => {
    const sku = `PW-W-${RUN}`
    const { tokens, auth } = await savedWithWaitingSizes(page, sku)
    await page.getByTestId('guided-send').click()
    const note = page.getByTestId('waiting-sizes')
    await expect(note).toContainText('2 sizes wait for a category: M and L')
    const id = new URL(page.url()).pathname.split('/').at(-1)!
    await chooseType(page, auth, id, 'tshirts')
    await page.reload()
    await expect(note).toContainText('Add them before you ask for the listing.')
    await note.getByRole('link', { name: 'Add the sizes' }).click()
    await expect(page.getByTestId('check-rows')).toContainText('T-shirts')
    await expect(page.getByTestId('guided-send')).toHaveText('Add the sizes')
    await pressWhenSettled(page, 'guided-send')
    await expect(page.getByTestId('guided-send')).toHaveText('Write my listing', { timeout: 30_000 })
    const kids = (await walk<ProductOut>(page.request, tokens.access_token, '/products')).filter((p) => p.parent_product_id === id)
    expect(kids.map((p) => p.sku).sort()).toEqual([`${sku}-L`, `${sku}-M`])
    const listings = await page.request.get('/api/v1/listings', { params: { product_id: id }, headers: auth })
    expect(((await listings.json()) as { data: unknown[] }).data).toHaveLength(0)
    const generated = page.waitForRequest((r) => r.url().endsWith('/api/v1/listings/generate'))
    await pressWhenSettled(page, 'guided-send')
    await generated
    await expect(title(page)).toHaveText('Kuinn is writing your listing')
  })

  test('"Add another" with sizes that wait: the next product starts empty, and the first one still asks for its sizes', async ({ page }) => {
    const sku = `PW-K-${RUN}`
    const { tokens, auth } = await savedWithWaitingSizes(page, sku)
    await page.getByTestId('start-new-product').click()
    await expect(title(page)).toHaveText('What is it?')
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('')
    const all = () => walk<ProductOut>(page.request, tokens.access_token, '/products')
    const { id } = (await all()).find((p) => p.sku === sku)!
    await chooseType(page, auth, id, 'tshirts')
    await page.goto(`/products/${id}`)
    const note = page.getByTestId('waiting-sizes')
    await expect(note).toContainText('2 sizes are not added yet: M and L')
    await note.getByRole('link', { name: 'Add the sizes' }).click()
    await expect(page).toHaveURL(new RegExp(`/add/variants\\?product=${id}`))
    await page.getByTestId('variants-save').click()
    await expect(page).toHaveURL(/\/add\/bulk\?import=/)
    await expect.poll(async () => (await all()).filter((p) => p.parent_product_id === id).map((p) => p.sku).sort(), { timeout: 30_000 }).toEqual([`${sku}-L`, `${sku}-M`])
    await page.goto(`/products/${id}`)
    await expect(page.getByTestId('product-title')).toBeVisible()
    await expect(page.getByTestId('header-list-on')).toBeVisible()
    await expect(note).toHaveCount(0)
  })

  test('a photo that is still going up does not bring its product back after "Add another"', async ({ page }) => {
    await loginAs(page, USERS.acme.operator, '/add/guided?start=photos&on=amazon')
    let n = 0
    await page.route('**/api/v1/images/upload', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      n += 1
      if (n === 1) return route.abort()
      await new Promise((r) => setTimeout(r, 5000))
      await route.continue()
    })
    const jpg = await jpegOf(page)
    await page.getByLabel('Back photo file').setInputFiles({ name: 'back.jpg', mimeType: 'image/jpeg', buffer: jpg })
    await goOn(page)
    await whatIsIt(page, { sku: `PW-P-${RUN}`, name: 'PW first kurta' })
    await goOn(page)
    await goOn(page, 'guided-skip-rest')
    await pressWhenSettled(page, 'guided-save-only')
    await expect(page.getByTestId('saved-status')).toContainText('This photo is not added yet: Back.')
    await page.getByRole('button', { name: 'Go to photos' }).click()
    const sent = page.waitForResponse((r) => r.url().endsWith('/api/v1/images/upload') && r.request().method() === 'POST')
    await page.getByTestId('photo-problem-back').getByRole('button', { name: 'Try again' }).click()
    await page.goBack()
    await page.getByTestId('start-new-product').click()
    await expect(title(page)).toHaveText('Add your photos')
    await goOn(page)
    await page.getByLabel('Name', { exact: true }).fill('PW second kurta')
    expect((await sent).ok()).toBe(true)
    await page.waitForTimeout(1000)
    await page.goto('/add/guided?start=photos&on=amazon')
    await expect(page.getByTestId('unfinished-draft')).toContainText('PW second kurta')
    await expect(page.getByText(/PW first kurta|photos? again/)).toHaveCount(0)
    await page.getByRole('button', { name: 'Start new' }).click()
  })

  test('on a phone a tap meant for Next never saves or pays on the last screen', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })
    try {
      const page = await context.newPage()
      const posts: string[] = []
      page.on('request', (r) => {
        const path = new URL(r.url()).pathname
        if (r.method() === 'POST' && /\/(products|products\/bulk|listings\/generate)$/.test(path)) posts.push(path)
      })
      await loginAs(page, USERS.acme.operator, '/add/guided?start=photos&on=amazon')
      await expect(title(page)).toHaveText('Add your photos')
      await goOn(page)
      await whatIsIt(page, { sku: `PW-T-${RUN}`, name: 'PW late tap kurta' })
      for (const id of ['guided-step', 'guided-skip', 'guided-skip', 'guided-skip'] as const) await goOn(page, id)
      await expect(title(page)).toHaveText('How is it packed?')
      const spot = async (id: string) => {
        const b = (await page.getByTestId(id).boundingBox())!
        return [b.x + b.width / 2, b.y + b.height / 2] as const
      }
      // Two taps on Next: the second lands on the button that writes.
      await expect(page.getByTestId('guided-card')).toHaveAttribute('data-settled', 'true')
      const next = await spot('guided-step')
      await page.touchscreen.tap(...next)
      await page.waitForTimeout(250)
      await expect(title(page)).toHaveText('Check and finish')
      const write = (await page.getByTestId('guided-send').boundingBox())!
      expect(next[0]).toBeGreaterThan(write.x)
      expect(next[1]).toBeGreaterThan(write.y)
      expect(next[1]).toBeLessThan(write.y + write.height)
      await page.touchscreen.tap(...next)
      await page.waitForTimeout(1500)
      expect(posts).toEqual([])

      // A new visit, so the packing screen is new: its last answer opens the last screen by itself, just before the tap on Next.
      await page.goto('/add/guided?start=photos&on=amazon&step=sizes')
      await expect(title(page)).toHaveText('Which sizes do you sell?')
      await goOn(page)
      for (const [k, v] of [['length', '32'], ['breadth', '26'], ['height', '5'], ['weight', '650']] as const) await page.locator(`#g-package-${k}`).fill(v)
      const at = await spot('guided-step')
      await page.locator('#g-country').tap()
      await page.getByRole('option', { name: 'India', exact: true }).tap()
      await page.waitForTimeout(700)
      await expect(title(page)).toHaveText('Check and finish')
      await page.touchscreen.tap(...at)
      await page.waitForTimeout(1500)
      expect(posts).toEqual([])
    } finally {
      await context.close()
    }
  })

  test('the add form shows a SKU conflict on the field', async ({ page }) => {
    await loginAs(page, USERS.acme.operator, '/add/guided')
    await whatIsIt(page, { sku: 'KURTA-001', name: 'Duplicate' })
    await goOn(page)
    await expect(title(page)).toHaveText('What does it look like?')
    await goOn(page, 'guided-skip-rest')
    let creates = 0
    page.on('request', (r) => {
      if (r.url().endsWith('/api/v1/products') && r.method() === 'POST') creates += 1
    })
    await pressWhenSettled(page, 'guided-send')
    // Caught before anything is sent: back on the SKU itself, with the product that has it.
    await expect(skuField(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByRole('alert').filter({ hasText: 'KURTA-001 is already used by' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Open the product that uses it' })).toBeVisible()
    expect(creates).toBe(0)
  })

  test('variants are saved as a family CSV through POST /products/bulk', async ({ page }) => {
    const tokens = await apiLogin(page.request, USERS.acme.operator)
    const sku = `PW-V-${RUN}`
    const res = await page.request.post('/api/v1/products', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      data: { sku, title: 'PW variant tee', category: 'kurtas' },
    })
    expect(res.status()).toBe(201)
    const product = (await res.json()) as ProductOut
    // Read the multipart body in the page: branded Chrome leaves the file part out of
    // Playwright's postData(), so the request object alone cannot show the CSV.
    await page.addInitScript(() => {
      const w = window as unknown as { __bulkBody?: string }
      const orig = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const req = new Request(input, init)
        if (req.method === 'POST' && req.url.endsWith('/api/v1/products/bulk')) w.__bulkBody = await req.clone().text()
        return orig(req)
      }
    })
    await loginAs(page, USERS.acme.operator, `/add/variants?product=${product.id}`)
    const colours = page.getByLabel('Colours')
    await colours.fill('Black')
    await colours.press('Enter')
    // A style with no size chart starts with no sizes (never a stock S-XL run), so add one.
    const sizes = page.getByLabel('Sizes')
    await sizes.fill('S')
    await sizes.press('Enter')
    const bulk = page.waitForRequest((r) => r.url().endsWith('/api/v1/products/bulk') && r.method() === 'POST')
    await page.getByTestId('variants-save').click()
    const sent = await bulk
    expect(sent.headers()['idempotency-key']).toBeTruthy()
    const csv = await page.evaluate(() => (window as unknown as { __bulkBody?: string }).__bulkBody ?? '')
    expect(csv).toContain(`${sku}-BLK-S,${sku},PW variant tee,kurtas,Black,S`)
    await expect(page).toHaveURL(/\/add\/bulk\?import=/)
  })

  test('bulk upload lists every column before upload and refuses an unknown one client-side', async ({ page }) => {
    const { access_token } = await loginAs(page, USERS.acme.operator, '/add/bulk')
    const caps = await capabilities(page.request, access_token)
    await page.getByTestId('bulk-next').click()
    let posted = 0
    page.on('request', (r) => {
      if (r.url().endsWith('/api/v1/products/bulk')) posted += 1
    })
    const matched = page.waitForResponse((r) => r.url().endsWith('/api/v1/imports/column-maps') && r.request().method() === 'POST' && r.status() !== 401)
    await bulkFile(page, caps).setInputFiles({
      name: 'bad.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('seller_sku,product_name,category,Wash\nA,B,kurtas,x\n'),
    })
    const table = page.getByRole('table', { name: 'Column matching' })
    for (const name of ['seller_sku', 'product_name', 'category', 'Wash']) await expect(table.getByRole('cell', { name, exact: true }).first()).toBeVisible()
    // The backend matches the headers. When it looks further than exact names the seller answers for
    // each unmatched column; else the read-only table calls it Unknown. The file waits either way.
    const res = await matched
    const map = (res.ok() ? await res.json() : null) as { status: string; mappings: { method: string }[] } | null
    const review = !!map && (map.status === 'mapping' || map.mappings.some((m) => ['ai', 'alias', 'fuzzy'].includes(m.method)))
    const wash = table.getByRole('row', { name: /Wash/ })
    if (review) await expect(wash).toHaveAttribute('data-review', 'true')
    else await expect(wash).toContainText('Unknown')
    await expect(page.getByTestId('bulk-upload')).toHaveText(review ? 'Check the columns first' : 'Fix the columns first')
    await expect(page.getByTestId('bulk-upload')).toBeDisabled()
    expect(posted).toBe(0)
  })

  test('bulk upload takes style_number and fabric_composition, warns about photo links and lists products that need photos', async ({ page }) => {
    const { access_token } = await loginAs(page, USERS.acme.operator, '/add/bulk')
    const caps = await capabilities(page.request, access_token)
    await page.getByTestId('bulk-next').click()
    const sku = `PW-BP-${RUN}`
    await bulkFile(page, caps).setInputFiles({
      name: 'photos.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        `seller_sku,product_name,category,style_number,fabric_composition,main_image\n${sku},PW photo kurta,ethnic_wear_kurta_sets,ST-${RUN},100% cotton,https://cdn.example.com/pw/${RUN}.jpg\n`,
      ),
    })
    const table = page.getByRole('table', { name: 'Column matching' })
    await expect(table.getByRole('row', { name: /style_number/ })).toContainText('OK')
    await expect(table.getByRole('row', { name: /fabric_composition/ })).toContainText('OK')
    // Photo links are downloaded only with sheet photos on; the screen says which it is.
    const photos = caps.sheet_photos_enabled
    await expect(table.getByRole('row', { name: /main_image/ })).toContainText(photos ? 'OK' : 'Not used')
    await expect(page.getByText('1 row has photo links')).toBeVisible()
    await expect(page.getByTestId('photo-link-note').first()).toContainText(photos ? 'A link that is not https fails its row' : 'a bad link still fails the row')
    await expect(page.getByTestId('link-problems')).toHaveCount(0)
    const accepted = page.waitForResponse((r) => r.url().endsWith('/api/v1/products/bulk') && r.request().method() === 'POST' && r.status() !== 401)
    await page.getByTestId('bulk-upload').click()
    expect((await accepted).status()).toBe(202)
    // Needs the job worker: the list shows once the import has run.
    const needs = page.getByTestId('needs-photos')
    await expect(needs).toContainText(sku, { timeout: 30_000 })
    await needs.getByTestId('needs-photos-row').filter({ hasText: sku }).click()
    await expect(page).toHaveURL(/\/products\/[0-9a-f-]+\?tab=media/)
    await expect(page.getByTestId('product-images')).toBeVisible()
  })

  test('bulk upload: check step reads the import report and its rows', async ({ page }) => {
    const { access_token } = await loginAs(page, USERS.acme.operator, '/add/bulk')
    const caps = await capabilities(page.request, access_token)
    await page.getByTestId('bulk-next').click()
    const sku = `PW-B-${RUN}`
    await bulkFile(page, caps).setInputFiles({
      name: 'ok.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(`seller_sku,product_name,category\n${sku},PW bulk kurta,kurtas\n`),
    })
    const accepted = page.waitForResponse((r) => r.url().endsWith('/api/v1/products/bulk') && r.request().method() === 'POST' && r.status() !== 401)
    await page.getByTestId('bulk-upload').click()
    expect((await accepted).status()).toBe(202)
    await expect(page).toHaveURL(/\/add\/bulk\?import=/)
    await expect(page.getByTestId('bulk-counts')).toBeVisible()
  })
})
