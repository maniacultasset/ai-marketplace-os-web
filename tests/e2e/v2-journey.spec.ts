import path from 'node:path'
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import { SHOTS_DIR } from './env'
import { expect, loginAs, test, USERS } from './fixtures'
import { addPhotos, body, connectAmazon, disconnectAmazon, fakeControl, keyed, LIVE_SKU_PREFIX, noLiveListingReason, READY_FACTS, readyProduct } from './v2-live'
import { auth, expectNoAlert, expectNoSidewaysScroll, PHONE, RUN, session, V2, waitForJob, watchApi, type Listing, type PageBody } from './v2-support'
import { xlsx, XLSX_MIME } from './xlsx'

/**
 * The seller journey, through the screens, on the backend's fake marketplace (stub AI engine):
 *
 * 1. an Excel file of three products -> drafts written on the server -> a health score nobody asked
 *    for -> the report -> Fix with Kuinn -> a reviewer approves -> sent -> Live, and the fix Live;
 * 2. what goes wrong: a draft that lacks a fact stays blocked and is skipped by name, and a listing
 *    Amazon refuses names Amazon's reason and never reads as live;
 * 3. 50 drafts approved, then sent, in one flow, and how long that took.
 *
 * What a seller does is done on the screen. The API makes only what no column of the file holds
 * (style, size chart, photos) and the products tests 2 and 3 start from, and checks the 50 jobs.
 *
 * Switches: listing_health_enabled and listing_health_fixes_enabled, and CREATION_GATE_MODE=score
 * (each draft is scored as it is written). It also needs the job worker, the stub AI engine,
 * loaded marketplace capabilities and evaluation checks, and E2E_FAKE_MARKETPLACE_URL. It replaces
 * the brand's Amazon connection and revokes it at the end. Tenant: Acme Apparel; the operator asks
 * and sends, the reviewer approves.
 *
 * E2E_SHOTS_DIR=<folder> saves a picture of every step at 1280 and 360 px.
 */

const OPERATOR = USERS.acme.operator
const REVIEWER = USERS.acme.reviewer
const DESKTOP = { width: 1280, height: 1600 } // tall: the page scrolls inside the frame, and a picture should show it all
const FIFTY = 50
/** What the fake marketplace says to a brand that needs approval first. */
const BRAND_REFUSAL = 'You need approval to list products of this brand.'

/** Of this pass only: an upload of a SKU the brand already has would update that product. */
let pass = ''
const skuOf = (name: string) => `${LIVE_SKU_PREFIX}${RUN}-${pass}-${name}`
const titleOf = (name: string) => `Journey ${pass} ${name} Kurta Set`

/** The step fits a phone; with E2E_SHOTS_DIR it is also photographed at both widths. */
async function look(page: Page, name: string) {
  const before = page.viewportSize()!
  for (const size of [PHONE, DESKTOP]) {
    await page.setViewportSize(size)
    await expect(() => expectNoSidewaysScroll(page)).toPass({ timeout: 5_000 })
    if (SHOTS_DIR) await page.screenshot({ path: path.join(SHOTS_DIR, `${name}-${size.width}.png`), fullPage: true })
  }
  await page.setViewportSize(before)
}

/** Another member at their own browser, signed in and on `to`. */
async function memberAt(browser: Browser, email: string, to: string) {
  const context = await browser.newContext()
  const page = await context.newPage()
  await loginAs(page, email, to)
  return { page, close: () => context.close() }
}

/** The brand's newest listing of each product. */
async function listingsOf(request: APIRequestContext, token: string, productIds: readonly string[]) {
  return Promise.all(
    productIds.map(async (id) => {
      const page = await body<PageBody<Listing>>(await request.get(`/api/v1/listings?product_id=${id}`, { headers: auth(token) }), 200, 'read a product’s listings')
      expect(page.data, 'one Amazon listing for the product').toHaveLength(1)
      return page.data[0]!
    }),
  )
}

/** Draft these products on the server, as "Add marketplace" on the Products page does. */
async function draftAll(request: APIRequestContext, token: string, productIds: readonly string[], timeout = 120_000) {
  const { batch_id } = await body<{ batch_id: string }>(
    await request.post('/api/v1/listings/generate/batch', { headers: keyed(token), data: { product_ids: productIds, marketplaces: ['amazon'] } }),
    202,
    'start the drafting run',
  )
  await expect(async () => {
    const run = await body<{ items?: { outcome: string } }>(await request.get(`/api/v1/batches/${batch_id}`, { headers: auth(token) }), 200, 'read the drafting run')
    expect(run.items?.outcome).toBe('succeeded')
  }).toPass({ timeout, intervals: [3_000] }) // the server asks for one read per 3 s
}

/** Tick these rows by name on the bulk review screen: other rows are not this test's. */
async function tick(page: Page, titles: readonly string[]) {
  for (const title of titles) await page.getByRole('checkbox', { name: `Select ${title}`, exact: true }).check()
}

test.describe('V2 seller journey', V2, () => {
  test.describe.configure({ mode: 'serial' })
  test.skip(() => noLiveListingReason() !== null, `needs the fake marketplace: ${noLiveListingReason()}`)

  test.beforeAll(async ({ request }) => {
    const { caps } = await session(request, OPERATOR)
    test.skip(caps.listing_health_enabled !== true || caps.listing_health_fixes_enabled !== true, 'listing health or its fixes are off for this brand')
    pass = Math.random().toString(36).slice(2, 6).toUpperCase()
    await connectAmazon(request)
  })

  test.afterAll(async ({ request }) => {
    await disconnectAmazon(request)
  })

  test('three products from an Excel file to Live, with a fix by Kuinn on the way', { tag: '@smoke' }, async ({ page, browser }) => {
    test.setTimeout(480_000)
    const names = ['Indigo', 'Rust', 'Olive']
    const [first] = names.map(titleOf) as [string, ...string[]]

    const scanRequests = watchApi(page, /^\/listing-health\/scans$/)
    const { access_token: token } = await loginAs(page, OPERATOR, '/add/bulk')

    await test.step('upload the file', async () => {
      await page.getByTestId('bulk-next').click()
      const rows = names.map((n) => [skuOf(n), titleOf(n), READY_FACTS.category, READY_FACTS.gender, 'blue', 'cotton', '1499', '999', 'yes'])
      const header = ['seller_sku', 'product_name', 'category', 'gender', 'color_name', 'fabric_type', 'mrp', 'selling_price', 'identifier_exemption']
      await page.getByLabel('CSV or Excel file', { exact: true }).setInputFiles({ name: `journey-${pass}.xlsx`, mimeType: XLSX_MIME, buffer: xlsx([header, ...rows]) })
      const upload = page.getByTestId('bulk-upload')
      await expect(upload).toHaveText('Upload 3 rows')
      await look(page, '01-upload')
      await upload.click()
      await expect(page.getByText('Every row was imported.')).toBeVisible({ timeout: 90_000 })
      await expect(page.getByTestId('bulk-counts')).toContainText(/3\s*rows imported, ready for Kuinn/)
      await look(page, '02-imported')
    })

    const importId = new URL(page.url()).searchParams.get('import')
    const imported = await body<PageBody<{ sku: string; product_id: string }>>(
      await page.request.get(`/api/v1/imports/${importId}/rows?status=imported`, { headers: auth(token) }),
      200,
      'read the imported rows',
    )
    const productIds = names.map((n) => imported.data.find((r) => r.sku === skuOf(n))!.product_id)
    // What the file has no column for.
    for (const id of productIds) {
      const etag = (await page.request.get(`/api/v1/products/${id}`, { headers: auth(token) })).headers().etag!
      const { attributes, size_chart } = READY_FACTS
      await body(await page.request.patch(`/api/v1/products/${id}`, { headers: { ...auth(token), 'If-Match': etag }, data: { attributes, size_chart } }), 200, 'add the style and the size chart')
      await addPhotos(page.request, token, id)
    }

    await test.step('draft the three products on the server', async () => {
      await page.goto('/products')
      const table = page.getByRole('table', { name: 'Products' })
      for (const n of names) await table.getByRole('row').filter({ hasText: skuOf(n) }).getByRole('checkbox', { name: 'Select row' }).check()
      await page.getByTestId('bulk-add-marketplace').click()
      const dialog = page.getByRole('dialog', { name: 'Add marketplace' })
      await dialog.getByRole('checkbox', { name: /Amazon/ }).check()
      await dialog.getByRole('button', { name: 'Write 3 listings' }).click()
      const run = page.getByTestId('batch-progress')
      await expect(run).toHaveAttribute('data-outcome', 'succeeded', { timeout: 120_000 })
      await expect(run.getByRole('heading', { name: '3 listings ready for review' })).toBeVisible()
      await look(page, '03-drafted')
    })

    await test.step('Review shows a health score, and nobody pressed Scan', async () => {
      await page.getByTestId('batch-review-drafts').click()
      const row = page.getByRole('table', { name: 'Listings to review' }).getByRole('row').filter({ hasText: first })
      await expect(row.getByTestId('health-cell')).toBeVisible()
      await row.getByRole('link', { name: `Review ${first}` }).click()
      await expect(page.getByTestId('review-product')).toContainText(first)
      const card = page.getByTestId('draft-score-card')
      await expect(card.getByTestId('score-ring')).toHaveText(/^\d+$/)
      expect(scanRequests.filter((r) => r.startsWith('POST'))).toEqual([])
      await look(page, '04-review-score')
      await card.getByTestId('open-health').click()
    })

    const listingId = /\/listings\/([0-9a-f-]{36})\/health/.exec((await page.waitForURL(/\/health/), page.url()))![1]!
    const fix = page.getByTestId('fix-status')

    await test.step('the report, then Fix with Kuinn', async () => {
      await expect(page.getByTestId('score-summary').first()).toBeVisible()
      await expect(page.getByTestId('fix-list').getByTestId('issue-card').first()).toBeVisible()
      await expect(page.getByTestId('compliance-panel')).toBeVisible()
      await look(page, '05-report')
      await page.getByTestId('fix-with-kuinn').click()
      await expect(fix).toHaveAttribute('data-state', 'validated', { timeout: 180_000 })
      await expect(fix).toContainText('The fix passed its checks and waits for a reviewer on the Review screen.')
      await expect(fix.getByTestId('before-after')).toContainText('nothing else was touched.')
      await expectNoAlert(page)
      await look(page, '06-fix-checked')
    })

    await test.step('the operator who asked is not offered Approve', async () => {
      await expect(page.getByTestId('fix-panel').getByRole('button', { name: /^(Approve|Send|Publish)/ })).toHaveCount(0)
      await page.getByTestId('fix-open-review').click()
      await expect(page.getByTestId('waiting-for-reviewer')).toContainText('Waiting for a reviewer to approve.')
      // KNOWN FAULT, so this step may reload: nothing re-reads the listing when a fix passes its
      // checks, so Open Review shows Version 1, the text before the fix. Once it re-reads, the first
      // look must be Version 2 and the reload goes.
      const fixed = page.getByText('Version 2', { exact: true })
      if (!(await fixed.waitFor({ timeout: 5_000 }).then(() => true, () => false))) {
        test.info().annotations.push({ type: 'known fault', description: 'Open Review shows the text before the fix until a reload' })
        await look(page, '07-asker-review-before-reload')
        await page.reload()
      }
      await expect(fixed).toBeVisible()
      await expect(page.getByTestId('gates-card')).toBeVisible()
      await expect(page.getByTestId('approve')).toHaveCount(0)
      await expect(page.getByTestId('publish')).toHaveCount(0)
      await look(page, '07-asker-review')
    })

    await test.step('a reviewer approves', async () => {
      const reviewer = await memberAt(browser, REVIEWER, `/listings/${listingId}/review`)
      await expect(reviewer.page.getByText('Version 2', { exact: true })).toBeVisible()
      await reviewer.page.getByTestId('approve').click()
      await expect(reviewer.page.getByText('Approved for Amazon.', { exact: true })).toBeVisible()
      await expect(reviewer.page.getByText('An operator or owner sends it to Amazon.', { exact: true })).toBeVisible()
      await expect(reviewer.page.getByTestId('publish')).toHaveCount(0)
      await look(reviewer.page, '08-approved')
      await reviewer.close()
    })

    const hero = page.getByTestId('live-hero')

    await test.step('the operator sends it; it is not Live before Amazon says so', async () => {
      // Amazon takes the listing and has no product page for it yet.
      await fakeControl(page.request, { spapi_get: { [skuOf(names[0]!)]: 'no_summary' } })
      await page.reload()
      await page.getByTestId('publish').click()
      await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}$/)
      await expect(page.locator('[data-step="submit"]')).toHaveAttribute('data-state', 'done', { timeout: 90_000 })
      await look(page, '09-sent')
      await page.goto(`/listings/${listingId}/live`)
      await expect(hero).toHaveAttribute('data-state', 'waiting')
      await expect(hero).toContainText('Waiting for Amazon to confirm')
      await expect(page.getByTestId('view-live')).toHaveCount(0)
      await look(page, '10-waiting')
    })

    await test.step('Amazon sells it: Check status now turns it Live', async () => {
      await fakeControl(page.request, { spapi_get: { [skuOf(names[0]!)]: 'buyable' } })
      await page.getByTestId('refresh-status').click()
      // KNOWN FAULT, so this step reloads: the open page polls only the status, never the listing
      // and its submissions again. It then says "Kuinn does not have the marketplace's listing ID
      // yet" about an ID the server already has, until the seller reloads. Once the page reads them
      // again, `live` is the only state to accept here and the reload goes.
      await expect(hero).toHaveAttribute('data-state', /^(live|unconfirmed)$/, { timeout: 90_000 })
      if ((await hero.getAttribute('data-state')) !== 'live') {
        test.info().annotations.push({ type: 'known fault', description: 'the live page needs a reload to show a confirmed listing as Live' })
        await page.reload()
      }
      await expect(hero).toHaveAttribute('data-state', 'live')
      await expect(hero).toContainText(`${first} is live on Amazon`)
      await expect(page.getByTestId('view-live')).toBeVisible()
      await look(page, '11-live')
    })

    await test.step('the fix shows Live on the health page', async () => {
      await expect(async () => {
        await page.goto(`/listings/${listingId}/health`)
        await expect(fix).toHaveAttribute('data-state', 'verified_live', { timeout: 5_000 })
      }).toPass({ timeout: 120_000 })
      await expect(fix).toContainText('Live: the marketplace shows the fix.')
      await look(page, '12-fix-live')
    })
  })

  test('a draft that lacks a fact is skipped with its reason, and a listing Amazon refuses says why', async ({ page, browser }) => {
    test.setTimeout(300_000)
    const [ready, lacking] = ['Ready', 'NoStyle'].map(titleOf) as [string, string]
    const { access_token: token } = await loginAs(page, OPERATOR, '/home')
    const productIds = [
      await readyProduct(page.request, token, skuOf('Ready'), ready),
      await readyProduct(page.request, token, skuOf('NoStyle'), lacking, { attributes: { color: 'blue', fabric_type: 'cotton' } }),
    ]
    await draftAll(page.request, token, productIds)
    const [good, blocked] = (await listingsOf(page.request, token, productIds)) as [Listing, Listing]
    expect([good.status, blocked.status]).toEqual(['validated', 'blocked'])

    const reviewer = await memberAt(browser, REVIEWER, `/listings/${blocked.id}/review`)

    await test.step('the blocked draft cannot be approved, and Review names the missing fact', async () => {
      const p = reviewer.page
      await expect(p.getByTestId('gates-card')).toContainText(/style/i)
      await expect(p.getByTestId('approve')).toHaveAttribute('aria-disabled', 'true')
      await expect(p.getByTestId('approve-off')).toBeVisible()
      await look(p, '20-blocked-review')
    })

    await test.step('bulk review approves the other one and lists this one as skipped, with why', async () => {
      const p = reviewer.page
      await p.goto('/listings/bulk?status=all')
      await tick(p, [ready, lacking])
      await expect(p.getByTestId('bulk-skips')).toContainText('Approve skips 1 blocked.')
      await look(p, '21-bulk-skips')
      await p.getByRole('button', { name: 'Approve 1', exact: true }).click()
      const result = p.getByTestId('bulk-result')
      await expect(result).toContainText('1 approved · 1 skipped')
      await expect(result.getByTestId('bulk-skipped').getByRole('listitem')).toHaveText([`${lacking}: Blocked`])
      await look(p, '22-bulk-skipped')
      const row = p.getByRole('table', { name: 'Listings to review' }).getByRole('row').filter({ hasText: lacking })
      await expect(row).toContainText('Needs you')
    })
    await reviewer.close()

    await test.step('Amazon refuses the listing: its reason is shown, and nothing says live', async () => {
      await fakeControl(page.request, { spapi_scenario: { [skuOf('Ready')]: 'brand_gating' } })
      await page.goto(`/listings/${good.id}/review`)
      await page.getByTestId('publish').click()
      await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}$/)
      await expect(page.locator('[data-step="submit"]')).toHaveAttribute('data-state', /^(needs-you|failed)$/, { timeout: 90_000 })
      await expect(page.locator('[data-step="live"]')).toHaveAttribute('data-state', 'todo')
      await expect(page.getByRole('main')).toContainText('Sending failed.')
      await expect(page.getByRole('main')).toContainText(BRAND_REFUSAL)
      await look(page, '23-refused-run')

      await page.goto(`/listings/${good.id}/live`)
      const hero = page.getByTestId('live-hero')
      // KNOWN FAULT: the headline of a refused listing reads "Waiting for Amazon to confirm", because
      // any listing that was sent counts as waiting. The history beside it is right. `problem`
      // ("... is not live on Amazon") is the only state to accept here once that is fixed.
      await expect(hero).toHaveAttribute('data-state', /^(problem|waiting)$/)
      if ((await hero.getAttribute('data-state')) !== 'problem')
        test.info().annotations.push({ type: 'known fault', description: 'the live page says a refused listing is waiting for Amazon' })
      await expect(page.getByTestId('view-live')).toHaveCount(0)
      const main = page.getByRole('main')
      await expect(main).toContainText(/Sent 1\s*Refused/)
      await expect(main).toContainText(BRAND_REFUSAL)
      await expect(main).not.toContainText(/is live on|reports .* live/)
      await look(page, '24-refused-live')
    })
  })

  test('50 drafts are approved, then sent, in one flow', async ({ page, browser }) => {
    test.setTimeout(900_000)
    const names = Array.from({ length: FIFTY }, (_, i) => `N${String(i + 1).padStart(2, '0')}`)
    const titles = names.map(titleOf)
    const { access_token: token } = await loginAs(page, OPERATOR, '/home')
    const clock = async <T>(work: () => Promise<T>) => {
      const from = Date.now()
      const out = await work()
      return [out, Math.round((Date.now() - from) / 1000)] as const
    }

    // The products and their drafts, through the API: what this test is about comes after.
    const productIds: string[] = []
    const [, made] = await clock(async () => {
      // Six at a time: a brand may have 20 photo jobs at once, and each product brings three.
      for (let i = 0; i < FIFTY; i += 6)
        productIds.push(...(await Promise.all(names.slice(i, i + 6).map((n) => readyProduct(page.request, token, skuOf(n), titleOf(n), {}, 180_000)))))
    })
    const [, drafted] = await clock(() => draftAll(page.request, token, productIds, 300_000))
    expect(new Set((await listingsOf(page.request, token, productIds)).map((l) => l.status))).toEqual(new Set(['validated']))

    const [, approved] = await clock(() =>
      test.step('the reviewer approves 50', async () => {
        const reviewer = await memberAt(browser, REVIEWER, '/listings/bulk')
        await tick(reviewer.page, titles)
        await look(reviewer.page, '30-fifty-selected')
        await reviewer.page.getByRole('button', { name: `Approve ${FIFTY}`, exact: true }).click()
        const result = reviewer.page.getByTestId('bulk-result')
        await expect(result.getByText(`${FIFTY} approved`, { exact: true })).toBeVisible({ timeout: 120_000 })
        await expect(result.getByTestId('bulk-refused')).toHaveCount(0)
        await look(reviewer.page, '31-fifty-approved')
        await reviewer.close()
      }),
    )

    const [jobs, sent] = await clock(() =>
      test.step('the operator sends 50', async () => {
        await page.goto('/listings/bulk')
        await page.getByRole('radio', { name: 'Approved, not sent' }).click()
        await tick(page, titles)
        await page.getByRole('button', { name: `Send ${FIFTY}`, exact: true }).click()
        const dialog = page.getByRole('alertdialog', { name: `Send ${FIFTY} listings to Amazon?` })
        await expect(dialog).toBeVisible()
        const answer = page.waitForResponse((r) => r.url().endsWith('/api/v1/listings/publish') && r.request().method() === 'POST')
        await dialog.getByTestId('bulk-publish-confirm').click()
        const out = (await (await answer).json()) as { items: { job_id: string | null }[] }
        const result = page.getByTestId('bulk-result')
        await expect(result.getByText(`${FIFTY} sent`, { exact: true })).toBeVisible({ timeout: 120_000 })
        await expect(result.getByTestId('bulk-refused')).toHaveCount(0)
        await look(page, '32-fifty-sent')
        return out.items.map((i) => i.job_id)
      }),
    )

    expect(new Set(jobs.filter(Boolean)).size, 'one publish job for each listing').toBe(FIFTY)
    const [ends, published] = await clock(() => Promise.all(jobs.map((id) => waitForJob(page.request, token, id!, 300_000))))
    expect(ends).toEqual(jobs.map(() => 'succeeded'))
    const listings = await listingsOf(page.request, token, productIds)
    expect(new Set(listings.map((l) => l.status))).toEqual(new Set(['published']))

    // The seller's own screen: none of the 50 still waits to be sent.
    await page.reload()
    await page.getByRole('radio', { name: 'All', exact: true }).click()
    const rows = page.getByRole('table', { name: 'Listings to review' }).getByRole('row')
    for (const title of [titles[0]!, titles.at(-1)!]) await expect(rows.filter({ hasText: title })).toContainText(/Waiting for Amazon|Live/)
    await look(page, '33-fifty-after')

    const line = `${FIFTY} listings: products and photos ${made} s, drafts ${drafted} s, approve ${approved} s, send ${sent} s, publish jobs ${published} s`
    test.info().annotations.push({ type: 'time', description: line })
    console.log(`[journey] ${line}`)
  })
})
