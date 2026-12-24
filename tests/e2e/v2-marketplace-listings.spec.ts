import { expect, loginAs, test, USERS, visibleNavIds } from './fixtures'
import { FAKE_MARKETPLACE_URL } from './env'
import { connectAmazon, disconnectAmazon, fakeControl, LIVE_SKU_PREFIX, noLiveListingReason } from './v2-live'
import { auth, expectNoAlert, RUN, session, V2, waitForJob, waitForScan, watchApi, type PageBody } from './v2-support'

/**
 * V2 Week 2: Listings on Amazon (/marketplace-listings): the connect card or the catalog
 * import card, and the list of the seller's Amazon listings as Kuinn last read them. Live
 * backend, no mocks. Nothing here clicks "Bring into Kuinn".
 *
 * Switch: capabilities.catalog_import_enabled (true only with listing_health_enabled). Off: no
 * nav item, a calm "not on" page and 501 from the API. The import test needs the job worker and
 * E2E_FAKE_MARKETPLACE_URL. It uses a brand's live Amazon account, else connects Acme's on the fake
 * with one listing Kuinn did not make; the health test after it checks such a listing. The card
 * follows GET /marketplaces/accounts.
 */

type Account = { id: string; marketplace: string; status: string }

async function liveAmazon(request: import('@playwright/test').APIRequestContext, token: string) {
  const res = await request.get('/api/v1/marketplaces/accounts?limit=200', { headers: auth(token) })
  expect(res.status()).toBe(200)
  return ((await res.json()) as PageBody<Account>).data.find((a) => a.marketplace === 'amazon' && a.status !== 'revoked') ?? null
}

const IMPORT_CALM = '[data-testid="import-cooldown"], [data-testid="import-reconnect"], [data-testid="import-no-account"], [data-testid="import-amazon-only"]'

test.describe('V2 listings on Amazon', V2, () => {
  test.afterAll(async ({ request }) => {
    await disconnectAmazon(request)
  })

  test('off: no nav item, a calm page and a 501', async ({ page }) => {
    const { token, caps } = await session(page.request, USERS.acme.owner)
    test.skip(caps.catalog_import_enabled === true, 'catalog_import_enabled is on for this brand')
    const hits = watchApi(page, /^\/listing-health\/(snapshots|catalog-imports)/)

    await loginAs(page, USERS.acme.owner, '/marketplace-listings')
    await expect(page.getByRole('heading', { name: 'Listings on Amazon is not on for this brand' })).toBeVisible()
    expect(await visibleNavIds(page)).not.toContain('marketplace-listings')
    await expectNoAlert(page)
    expect(hits).toEqual([])

    const api = await page.request.get('/api/v1/listing-health/snapshots?limit=1', { headers: auth(token) })
    expect(api.status()).toBe(501)
  })

  for (const tenant of ['acme', 'bharat'] as const) {
    test(`${tenant}: the card follows the Amazon account and the list follows GET /listing-health/snapshots`, async ({ page }) => {
      const owner = USERS[tenant].owner
      const { token, caps } = await session(page.request, owner)
      test.skip(caps.catalog_import_enabled !== true, 'catalog_import_enabled is off for this brand')
      const amazon = await liveAmazon(page.request, token)
      const snaps = await page.request.get('/api/v1/listing-health/snapshots?limit=50', { headers: auth(token) })
      expect(snaps.status()).toBe(200)
      const rows = ((await snaps.json()) as PageBody<unknown>).data

      await loginAs(page, owner, '/marketplace-listings')
      await expect(page.getByRole('heading', { level: 1, name: 'Listings on Amazon' })).toBeVisible()
      expect(await visibleNavIds(page)).toContain('marketplace-listings')
      const card = page.getByTestId('import-card')
      if (!amazon) {
        await expect(card).toContainText(rows.length ? 'Reconnect Amazon to refresh this list' : 'Connect Amazon so Kuinn can read your listings')
        await expect(card.getByRole('link', { name: 'Go to marketplaces' })).toHaveAttribute('href', '/marketplaces')
        await expect(page.getByTestId('import-start')).toHaveCount(0)
      } else if (amazon.status === 'needs_reconnect') {
        await expect(card.getByTestId('import-reconnect')).toBeVisible()
        await expect(page.getByTestId('import-start')).toHaveCount(0)
      } else {
        await expect(card.getByTestId('import-start')).toBeVisible()
      }
      if (rows.length === 0) await expect(page.getByRole('heading', { name: 'No listings read yet' })).toBeVisible()
      else await expect(page.getByTestId('live-state').first()).toBeVisible()
      await expectNoAlert(page)
    })
  }

  test('at 1280 px every column is in view, Bring into Kuinn too, with no sideways scroll', async ({ page }) => {
    const owner = USERS.acme.owner
    const { caps } = await session(page.request, owner)
    test.skip(caps.catalog_import_enabled !== true, 'catalog_import_enabled is off for this brand')
    // Layout only: the longest words of each column, answered here. Nothing is brought in.
    const row = (n: number, over: Record<string, unknown>) => ({
      id: `55555555-5555-4555-8555-55555555555${n}`,
      seller_sku: `KTEST-V2-17980159382541-CAT-${n}`,
      title: 'Cotton Kurta Set for Women with Straight Fit and Regular Sleeves',
      asin: 'B0V2C12345',
      in_kuinn: false,
      listing_id: null,
      origin: 'catalog_import',
      fetched_at: '2026-12-12T14:22:00Z',
      statuses: ['BUYABLE', 'DISCOVERABLE'],
      suppressed: false,
      suppressed_signal: null,
      ...over,
    })
    const data = [row(1, {}), row(2, { statuses: ['DISCOVERABLE'] }), row(3, { suppressed: true, suppressed_signal: 'listing_suppressed' })]
    await page.route(/\/api\/v1\/listing-health\/snapshots\?/, (route) => route.fulfill({ json: { data, page: { has_more: false, next_cursor: null, limit: 50 } } }))
    await page.setViewportSize({ width: 1280, height: 720 })
    await loginAs(page, owner, '/marketplace-listings')
    const table = page.getByRole('table', { name: 'Listings on Amazon' })
    await expect(table.getByTestId('adopt')).toHaveCount(3)
    await expect.poll(() => table.evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth)).toBeLessThanOrEqual(0)
    for (const button of await table.getByTestId('adopt').all()) await expect(button).toBeInViewport({ ratio: 1 })
  })

  test('a reviewer sees the list but no import card', async ({ page }) => {
    const { caps } = await session(page.request, USERS.acme.reviewer)
    test.skip(caps.catalog_import_enabled !== true, 'catalog_import_enabled is off for this brand')
    await loginAs(page, USERS.acme.reviewer, '/marketplace-listings')
    await expect(page.getByRole('heading', { level: 1, name: 'Listings on Amazon' })).toBeVisible()
    await expect(page.getByRole('table', { name: 'Listings on Amazon' }).or(page.getByRole('heading', { name: 'No listings read yet' })).first()).toBeVisible()
    await expect(page.getByTestId('import-card')).toHaveCount(0)
  })

  test('Read my Amazon listings starts a job and shows it, or says calmly why not', async ({ page }) => {
    test.setTimeout(240_000)
    test.skip(!FAKE_MARKETPLACE_URL, 'E2E_FAKE_MARKETPLACE_URL is not set')
    let picked: { owner: string; token: string } | null = null
    for (const tenant of ['bharat', 'acme'] as const) {
      const { token, caps } = await session(page.request, USERS[tenant].owner)
      const amazon = caps.catalog_import_enabled === true ? await liveAmazon(page.request, token) : null
      if (amazon?.status === 'active') {
        picked = { owner: USERS[tenant].owner, token }
        break
      }
    }
    if (!picked && !noLiveListingReason()) {
      // None yet: connect Acme's on the fake, with one listing Kuinn did not make.
      const { token, caps } = await session(page.request, USERS.acme.owner)
      if (caps.catalog_import_enabled === true) {
        await connectAmazon(page.request)
        const sku = `${LIVE_SKU_PREFIX}${RUN}-OWN`
        await fakeControl(page.request, {
          spapi_get: { [sku]: 'buyable' },
          spapi_offer: { [sku]: '749.00' },
          spapi_catalog_listings: { rows: [{ sku, status: 'Active', item_name: 'Blue Cotton Kurta Set', price: '749.00' }] },
        })
        picked = { owner: USERS.acme.owner, token }
      }
    }
    test.skip(!picked, 'no brand has the import on and a live Amazon account, and none can be connected here')

    await loginAs(page, picked!.owner, '/marketplace-listings')
    const card = page.getByTestId('import-card')
    const started = page.waitForResponse((r) => r.url().endsWith('/api/v1/listing-health/catalog-imports') && r.request().method() === 'POST')
    await card.getByTestId('import-start').click()
    const res = await started
    if (res.status() !== 202) {
      // Imported less than a day ago, or the account needs attention: a calm block, never red.
      await expect(card.locator(IMPORT_CALM)).toBeVisible()
      await expectNoAlert(page)
      return
    }
    const { job_id } = (await res.json()) as { job_id: string }
    await expect(card.getByTestId('import-job')).toBeVisible()
    const status = await waitForJob(page.request, picked!.token, job_id, 180_000)
    // The job ended: the button is back, and the list reads again.
    await expect(card.getByTestId('import-start')).toHaveText('Read my Amazon listings', { timeout: 30_000 })
    const snaps = await page.request.get('/api/v1/listing-health/snapshots?limit=1', { headers: auth(picked!.token) })
    const any = ((await snaps.json()) as PageBody<unknown>).data.length > 0
    if (status === 'succeeded' && any) await expect(page.getByTestId('live-state').first()).toBeVisible()
    await expectNoAlert(page)
  })

  test('Check health on a row that is not in Kuinn ends in a read-only report, or says why not', async ({ page }) => {
    test.setTimeout(240_000)
    let picked: { owner: string; token: string; id: string } | null = null
    for (const tenant of ['bharat', 'acme'] as const) {
      const { token, caps } = await session(page.request, USERS[tenant].owner)
      if (caps.catalog_import_enabled !== true || caps.listing_health_enabled !== true) continue
      const res = await page.request.get('/api/v1/listing-health/snapshots?limit=50&in_kuinn=false', { headers: auth(token) })
      expect(res.status()).toBe(200)
      const row = ((await res.json()) as PageBody<{ id: string }>).data[0]
      if (row) {
        picked = { owner: USERS[tenant].owner, token, id: row.id }
        break
      }
    }
    test.skip(!picked, 'no brand has an imported listing that is not in Kuinn')
    const { owner, token, id } = picked!

    // Read the JSON body in the page: branded Chrome leaves it out of Playwright's postData().
    await page.addInitScript(() => {
      const w = window as unknown as { __scanBodies?: string[] }
      const orig = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const req = new Request(input, init)
        if (req.method === 'POST' && req.url.endsWith('/api/v1/listing-health/scans')) (w.__scanBodies ??= []).push(await req.clone().text())
        return orig(req)
      }
    })
    await loginAs(page, owner, '/marketplace-listings?kuinn=no')
    const cell = page.getByRole('table', { name: 'Listings on Amazon' }).getByTestId('health-cell').first()
    const asked = page.waitForResponse((r) => r.url().endsWith('/api/v1/listing-health/scans') && r.request().method() === 'POST')
    await cell.getByTestId('check-health').click()
    const res = await asked
    const bodies = await page.evaluate(() => (window as unknown as { __scanBodies?: string[] }).__scanBodies ?? [])
    expect(bodies.map((b) => JSON.parse(b) as unknown)).toEqual([{ targets: [{ snapshot_id: id }] }])
    if (res.status() !== 202) {
      // The day's checks are used up, or checks are off: a calm block, never red.
      await expectNoAlert(page)
      return
    }
    const scan = ((await res.json()) as { data: { id: string }[] }).data[0]!
    const { status } = await waitForScan(page.request, token, scan.id)
    await expect(cell.getByTestId('check-health')).toBeVisible({ timeout: 60_000 })
    if (status !== 'succeeded') {
      await expect(cell.getByTestId('check-note')).toBeVisible()
      // A check whose job ended early is in no list, so only a listed failure has its link after a reload.
      const past = await page.request.get(`/api/v1/listing-health/scans?snapshot_id=${id}&limit=1`, { headers: auth(token) })
      const newest = ((await past.json()) as PageBody<{ id: string; status: string }>).data[0]
      if (newest?.id === scan.id && newest.status === 'failed') {
        // After a reload the row does not know the reason; its report page does.
        await page.reload()
        await cell.getByTestId('see-report').click()
        await expect(page).toHaveURL(new RegExp(`/marketplace-listings/${id}$`))
        await expect(page.getByTestId('check-note')).toBeVisible()
      }
      await expectNoAlert(page)
      return
    }
    await cell.getByTestId('see-report').click()
    await expect(page).toHaveURL(new RegExp(`/marketplace-listings/${id}$`))
    await expect(page.getByTestId('read-only')).toBeVisible()
    await expect(page.getByTestId('health-history')).toBeVisible()
    // Read-only: nothing here asks Kuinn for a fix.
    await expect(page.getByRole('button', { name: /fix/i })).toHaveCount(0)
    await expect(page.getByRole('group', { name: 'Health report' }).locator('a[href^="/listings/"]')).toHaveCount(0)
    await expectNoAlert(page)
  })
})
