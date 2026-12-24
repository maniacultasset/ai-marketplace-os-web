import type { Page } from '@playwright/test'
import { expect, loginAs, test, USERS } from './fixtures'
import { body, keyed, LIVE_SKU_PREFIX, READY_FACTS } from './v2-live'
import { auth, expectNoAlert, look, RUN, session, V2, type PageBody } from './v2-support'
import { xlsx, XLSX_MIME } from './xlsx'

/**
 * Bulk upload on its own page (FE-W1-03), every step on the screen: an Excel file with one row Kuinn
 * refuses and one row it cannot write a listing for -> both rows named, each with its reason -> the
 * count moves while the server writes -> the seller fixes the product and retries the failed row
 * -> only that row is written again.
 *
 * The refused row sells above its MRP. The other bad row has a piece of code pasted into its product
 * name: the upload takes it, and the backend refuses to send it to the AI, so writing fails for a
 * reason in the file itself. Nothing is stubbed for it and nothing is written to the database.
 *
 * Needs listing_health_enabled, the job worker and the stub AI engine. No marketplace connection.
 * Tenant: Acme Apparel. The products are deleted at the end. E2E_SHOTS_DIR=<folder> saves pictures.
 */

/** Rows a listing is asked for. Enough for the page, which reads the run every 3 s, to see it move. */
const ROWS = 120
const HEADER = ['seller_sku', 'product_name', 'category', 'gender', 'color_name', 'fabric_type', 'mrp', 'selling_price', 'identifier_exemption']

/** The run's heading while it writes: "Writing 40 of 120…". */
const WRITING = new RegExp(`^Writing (\\d+) of ${ROWS}…$`)

let prefix = ''
/** The products this upload made: SKU -> product id. */
const made = new Map<string, string>()
const nameOf = (n: number) => `Bulk ${prefix} ${n} Kurta Set`

const run = (page: Page) => page.getByTestId('batch-progress')

/** Follow the run to its end; every count its heading showed on the way, in order. */
async function countsUntilDone(page: Page) {
  const seen: number[] = []
  await expect(async () => {
    const shown = WRITING.exec((await run(page).getByRole('heading').first().textContent()) ?? '')?.[1]
    if (shown !== undefined && Number(shown) !== seen.at(-1)) seen.push(Number(shown))
    expect(await run(page).getAttribute('data-outcome')).not.toBe('running')
  }).toPass({ timeout: 180_000, intervals: [200] })
  return seen
}

test.describe('V2 bulk upload', V2, () => {
  test.beforeAll(async ({ request }) => {
    const { caps } = await session(request, USERS.acme.operator)
    test.skip(caps.listing_health_enabled !== true, 'listing health is off for this brand: Excel files and writing on the server come with it')
    prefix = `${LIVE_SKU_PREFIX}${RUN}-B${Math.random().toString(36).slice(2, 6).toUpperCase()}`
  })

  // By the ids this upload made, never by a search: another product must not go with them.
  test.afterAll(async ({ request }) => {
    if (!made.size) return
    const { token } = await session(request, USERS.acme.owner)
    const ids = [...made.values()]
    let deleted = 0
    for (let i = 0; i < ids.length; i += 100) {
      const res = await request.post('/api/v1/products/bulk-delete', { headers: keyed(token), data: { product_ids: ids.slice(i, i + 100) } })
      deleted += (await body<{ items: { http_status: number }[] }>(res, 200, 'delete this run’s products')).items.filter((r) => r.http_status < 300).length
    }
    expect(deleted, 'every product of this run is deleted').toBe(ids.length)
  })

  test('an Excel file with bad rows: reasons shown, the count moves, and the failed row is retried', async ({ page }) => {
    test.setTimeout(420_000)
    const sku = (n: number) => `${prefix}-${String(n).padStart(3, '0')}`
    const [broken, refused] = [2, ROWS + 1] // which products of the file they are, from 1
    const row = (n: number) => [
      sku(n),
      n === broken ? `${nameOf(n)} [{"password": "x"}]` : nameOf(n),
      READY_FACTS.category,
      READY_FACTS.gender,
      'blue',
      'cotton',
      ...(n === refused ? ['999', '1499'] : ['1499', '999']),
      'yes',
    ]
    const { access_token: token } = await loginAs(page, USERS.acme.operator, '/add/bulk')

    await test.step('upload the file: the refused row is named with its reason', async () => {
      await page.getByTestId('bulk-next').click()
      const rows = Array.from({ length: ROWS + 1 }, (_, i) => row(i + 1))
      await page.getByLabel('CSV or Excel file', { exact: true }).setInputFiles({ name: `bulk-${RUN}.xlsx`, mimeType: XLSX_MIME, buffer: xlsx([HEADER, ...rows]) })
      const upload = page.getByTestId('bulk-upload')
      await expect(upload).toHaveText(`Upload ${ROWS + 1} rows`)
      await upload.click()
      const problems = page.getByRole('table', { name: 'Rows that need you' }).locator('tbody').getByRole('row')
      await expect(problems).toHaveCount(1, { timeout: 90_000 })
      // Row 1 of the sheet is the header.
      await expect(problems.getByRole('cell')).toHaveText([String(refused + 1), sku(refused), /^Selling price is above the MRP\./])
      const counts = page.getByTestId('bulk-counts')
      await expect(counts).toContainText(new RegExp(`${ROWS}\\s*rows imported, ready for Kuinn`))
      await expect(counts).toContainText(/1\s*need a fix/)
      const rowsOf = `/api/v1/imports/${new URL(page.url()).searchParams.get('import')}/rows?status=imported&limit=200`
      for (const r of (await body<PageBody<{ sku: string; product_id: string }>>(await page.request.get(rowsOf, { headers: auth(token) }), 200, 'read the imported rows')).data) made.set(r.sku, r.product_id)
      expect(made.size).toBe(ROWS)
      await look(page, '40-bulk-refused-row')
    })

    await test.step('write the listings from this page and watch the count move', async () => {
      const send = page.getByTestId('bulk-send')
      await expect(send).toHaveText(`Write listings for ${ROWS} products`)
      await send.click()
      await expect(page).toHaveURL(/[?&]batch=[0-9a-f-]{36}/)
      const counts = await countsUntilDone(page)
      console.log(`[bulk] the count on the page: ${counts.join(', ')} of ${ROWS}`)
      expect(counts, 'the count never goes back').toEqual([...counts].sort((a, b) => a - b))
      expect(counts.filter((n) => n > 0 && n < ROWS).length, `the count moved on the page at least twice (${counts.join(', ')})`).toBeGreaterThanOrEqual(2)
    })

    const batch = new URL(page.url()).searchParams.get('batch')!
    type Run = { counts_by_state: Record<string, number>; items: { outcome: string; counts: Record<string, number> } }
    const read = async () => body<Run>(await page.request.get(`/api/v1/batches/${batch}`, { headers: auth(token) }), 200, 'read the run')
    /** Every try at writing a listing in this run, however it ended. */
    const tries = (r: Run) => Object.values(r.counts_by_state).reduce((a, b) => a + b, 0)
    const failed = page.getByRole('table', { name: 'Rows with no listing written' }).getByTestId('failed-row')

    await test.step('the row with no listing is named, with why and what to do', async () => {
      await expect(run(page)).toHaveAttribute('data-outcome', 'partial')
      await expect(failed).toHaveCount(1)
      await expect(failed.getByRole('cell')).toHaveText([
        /^\d+$/, // its place in this run, in the server's own order
        sku(broken),
        'Amazon',
        "The product's data is not valid for drafting.",
        "Fix the product's data, then retry it.",
      ])
      const now = await read()
      expect(now.items.counts).toMatchObject({ drafted: ROWS - 1, failed: 1 })
      expect(tries(now)).toBe(ROWS)
      await failed.scrollIntoViewIfNeeded()
      await look(page, '41-bulk-failed-row')
    })

    const upload = page.url()

    await test.step('fix the product’s name on its own page', async () => {
      await page.goto(`/products/${made.get(sku(broken))}`)
      await page.getByTestId('header-edit').click()
      await page.getByLabel('Product name').fill(nameOf(broken))
      await page.getByTestId('product-save').click()
      await expect(page.getByTestId('product-editor')).toBeHidden()
      await expect(page.getByTestId('product-title')).toHaveText(nameOf(broken))
    })

    await test.step('back on the upload, retry: only that row is written again', async () => {
      await page.goto(upload)
      await expect(failed).toHaveCount(1)
      await page.getByTestId('retry-failed').click()
      await expect(run(page)).toHaveAttribute('data-outcome', 'succeeded', { timeout: 90_000 })
      await expect(page.getByTestId('failed-rows')).toHaveCount(0)
      await expectNoAlert(page)
      const now = await read()
      expect(now.items.counts).toMatchObject({ drafted: ROWS, failed: 0 })
      expect(tries(now), 'one more try, for the failed row').toBe(ROWS + 1)
      await look(page, '42-bulk-retried')
    })
  })
})
