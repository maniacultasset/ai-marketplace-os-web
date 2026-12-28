import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expect, loginAs, test, USERS } from './fixtures'
import { addPhotos } from './v2-live'
import { fillSearchTerms, readSpace, storeSearchTermsLimit } from './v2-search-limit'
import { auth, expectNoAlert, makeListing, onPhoneAs, session, V2, waitForScan, type PageBody, type Scan } from './v2-support'

/**
 * V2 Week 2: keywords, on (/listings/{id}/keywords). The off state is in v2-switches.spec.ts.
 * Live backend with the stub AI engine. The set and every answer to Add are the server's own; only
 * the phone layout test answers the read itself.
 *
 * Switches: capabilities.keywords_enabled (true only with listing_health_enabled), and the job
 * worker for the scan. A keyword set comes only from a health scan; the stub engine sends one with
 * a few terms made from the product. The full search terms test also needs a stored limit
 * (v2-search-limit.ts) and skips by name without it.
 *
 * Tenant: Acme Apparel. Each run makes its own draft.
 */

const OWNER = USERS.acme.owner

type KeywordSet = { clusters: { kind: string; terms?: { term: string; relevance: string }[] }[] }

/** The terms the page offers a checkbox for. */
const addable = (set: KeywordSet) => set.clusters.filter((c) => c.kind !== 'wrong_intent').flatMap((c) => (c.terms ?? []).filter((t) => t.relevance === 'high' || t.relevance === 'medium').map((t) => t.term))

async function keywordSet(page: Page, token: string, id: string) {
  const res = await page.request.get(`/api/v1/keywords/listings/${id}`, { headers: auth(token) })
  expect(res.status()).toBe(200)
  return ((await res.json()) as { keyword_set: KeywordSet | null }).keyword_set
}

/** A draft that passed its checks, so an edit of it is saved: prices, sizes and photos too. */
const makeReadyListing = (page: Page, token: string, label: string) =>
  makeListing(
    page.request,
    token,
    label,
    { mrp: '1499.00', selling_price: '999.00', size_chart: { unit: 'cm', basis: 'garment', rows: [{ size: 'M', chest: 100 }] } },
    (productId) => addPhotos(page.request, token, productId),
  )

/** Scan the listing and wait for its keyword set; a string says why the scan could not start. */
async function scanForKeywords(page: Page, token: string, id: string): Promise<KeywordSet | string> {
  const res = await page.request.post('/api/v1/listing-health/scans', {
    headers: { ...auth(token), 'Idempotency-Key': randomUUID() },
    data: { targets: [{ listing_id: id }] },
  })
  if (res.status() !== 202) return `the scan could not start (${res.status()}): allowance used or AI paused`
  await waitForScan(page.request, token, ((await res.json()) as PageBody<Scan>).data[0]!.id)
  const set = await keywordSet(page, token, id)
  expect(set, 'the scan left no keyword set').not.toBeNull()
  return set!
}

/** The page for this set (or none), as the API sent it. */
async function expectKeywords(page: Page, set: KeywordSet | null) {
  await expect(page.getByRole('heading', { level: 1, name: 'Keywords' })).toBeVisible()
  if (!set) {
    await expect(page.getByTestId('keywords-empty')).toContainText('No keyword ideas yet')
    await expect(page.getByTestId('keyword-cluster')).toHaveCount(0)
  } else {
    await expect(page.getByTestId('keywords-empty')).toHaveCount(0)
    await expect(page.getByTestId('keyword-cluster')).toHaveCount(set.clusters.length)
    await expect(page.getByTestId('keyword-term')).toHaveCount(set.clusters.reduce((n, c) => n + (c.terms?.length ?? 0), 0))
    await expect(page.getByTestId('coverage-map')).toBeVisible()
  }
  await expectNoAlert(page)
}

test.describe('V2 keywords', V2, () => {
  test('from the health page: no keywords before a scan, then what the scan found, and a term added from it shows on Review', async ({ page, browser }) => {
    test.setTimeout(300_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.keywords_enabled !== true, 'keywords_enabled is off for this brand')
    const { listingId: id } = await makeReadyListing(page, token, 'V2K')

    await loginAs(page, OWNER, `/listings/${id}/health`)
    await page.getByTestId('open-keywords').click()
    await expect(page).toHaveURL(new RegExp(`/listings/${id}/keywords`))
    // The score a new draft gets by itself stores no keywords.
    expect(await keywordSet(page, token, id)).toBeNull()
    await expectKeywords(page, null)
    await page.getByTestId('keywords-empty').getByRole('link', { name: 'Go to listing health' }).click()
    await expect(page).toHaveURL(new RegExp(`/listings/${id}/health`))

    const set = await scanForKeywords(page, token, id)
    test.skip(typeof set === 'string', String(set))
    if (typeof set === 'string') return
    await page.goto(`/listings/${id}/keywords`)
    await expectKeywords(page, set)
    await expect(page.getByTestId('apply-keywords')).toBeDisabled() // nothing picked yet

    // A reviewer reads the same page and can add nothing; a small phone never scrolls sideways.
    await onPhoneAs(browser, USERS.acme.reviewer, `/listings/${id}/keywords`, async (p) => {
      await expectKeywords(p, set)
      await expect(p.getByTestId('apply-keywords')).toHaveCount(0)
      await expect(p.getByTestId('apply-no-permission')).toBeVisible()
    })

    // Add two terms and see them on Review, as the listing's own search terms.
    const terms = addable(set).slice(0, 2)
    expect(terms).toHaveLength(2)
    for (const t of terms) await page.getByRole('checkbox', { name: t, exact: true }).click()
    await page.getByTestId('apply-keywords').click()
    const result = page.getByTestId('apply-result')
    await expect(result).toContainText('2 terms added')
    // Acme does not let owners approve their own edits, so the page must not say they can.
    await expect(result).toContainText('Someone else must approve it on Review.')
    await expect(page.getByTestId('keywords-stale')).toContainText('The listing changed after this scan')
    await result.getByRole('link', { name: 'Open the Review screen' }).click()
    await expect(page).toHaveURL(new RegExp(`/listings/${id}/review`))
    for (const t of terms) await expect(page.getByTestId('section-keywords')).toContainText(t)
  })

  test('almost full search terms: the page says what fits before the click, and a refusal says the same', async ({ page }) => {
    test.setTimeout(300_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.keywords_enabled !== true, 'keywords_enabled is off for this brand')
    const missing = storeSearchTermsLimit()
    test.skip(!!missing, `no search terms limit to test with: ${missing}`)
    const { listingId: id } = await makeReadyListing(page, token, 'V2KF')
    expect(await readSpace(page.request, token, id), 'the API gives no search terms limit').not.toBeNull()
    // Leave room for the shortest term the scan finds and nothing more, then scan the fuller text.
    const first = await scanForKeywords(page, token, id)
    test.skip(typeof first === 'string', String(first))
    if (typeof first === 'string') return
    const [shortest, other] = addable(first).sort((a, b) => Buffer.byteLength(a) - Buffer.byteLength(b)) as [string, string]
    await fillSearchTerms(page.request, token, id, Buffer.byteLength(shortest) + 1)
    const set = await scanForKeywords(page, token, id)
    expect(typeof set === 'string' ? set : addable(set)).toEqual(expect.arrayContaining([shortest, other]))

    await loginAs(page, OWNER, `/listings/${id}/keywords`)
    const panel = page.getByTestId('apply-panel')
    const add = page.getByTestId('apply-keywords')
    const { used_bytes: used, limit_bytes: limit } = (await readSpace(page.request, token, id))!
    await expect(panel.getByTestId('search-space')).toContainText(`${used} of ${limit} bytes used`)

    // Two do not fit: said before the click, and there is nothing to click.
    await page.getByRole('checkbox', { name: shortest, exact: true }).click()
    await expect(add).toBeEnabled()
    await page.getByRole('checkbox', { name: other, exact: true }).click()
    await expect(panel.getByTestId('space-problem')).toContainText('These terms do not fit')
    await expect(add).toBeDisabled()

    // One does, to the last byte; after it the page says there is no room for more.
    await page.getByRole('checkbox', { name: other, exact: true }).click()
    await expect(panel.getByTestId('space-problem')).toHaveCount(0)
    await add.click()
    await expect(page.getByTestId('apply-result')).toContainText('1 term added')
    await expect(panel.getByTestId('search-space')).toContainText(`${limit} of ${limit} bytes used`)
    await expect(panel.getByTestId('search-space')).toContainText('Full')
    await expect(panel.getByTestId('space-problem')).toContainText('Remove some search terms on Review first')

    // A page that does not know the room lets the click through. The refusal is the server's own.
    await page.route(`**/api/v1/keywords/listings/${id}`, async (route) => {
      const res = await route.fetch()
      const body = (await res.json()) as Record<string, unknown>
      delete body.search_terms_space
      await route.fulfill({ response: res, json: body })
    })
    await page.reload()
    await page.getByRole('checkbox', { name: other, exact: true }).click()
    await expect(page.getByTestId('search-space')).toHaveCount(0)
    const answer = page.waitForResponse((r) => r.url().endsWith('/apply') && r.request().method() === 'POST')
    await add.click()
    expect((await answer).status()).toBe(422)
    await expect(page.getByTestId('apply-no-room')).toContainText('Nothing was saved. Remove some search terms on Review first')
    await expectNoAlert(page)

    // Its link goes to the search terms on Review; with one removed there, there is room again.
    await page.unrouteAll({ behavior: 'wait' })
    await page.getByTestId('apply-no-room').getByRole('link', { name: 'Open Review' }).click()
    const card = page.getByTestId('section-keywords')
    await expect(card).toBeInViewport()
    // The card counts what the marketplace gets, so it reads as full as the page the seller came from.
    await expect(card.getByTestId('section-keywords-count')).toHaveText(`${limit} / ${limit} bytes`)
    await card.getByTestId('section-keywords-edit').click()
    const box = card.getByTestId('section-keywords-search')
    await box.fill((await box.inputValue()).split(', ').slice(3).join(', '))
    await card.getByTestId('section-keywords-save').click()
    await expect(box).toHaveCount(0)
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`/listings/${id}/keywords`))
    await expect(panel.getByTestId('search-space')).toContainText('Has room')
  })

  test('on a phone a chosen word brings a bar with the count and the button, and each group says where it is used', async ({ page, browser }) => {
    test.setTimeout(120_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.keywords_enabled !== true, 'keywords_enabled is off for this brand')
    const { listingId: id } = await makeListing(page.request, token, 'V2KP')
    // Layout only: more terms than the stub engine sends, so the read is answered here. Nothing is added.
    const terms = (names: string[], relevance: string) => names.map((term) => ({ term, source: 'facts', relevance, covered: false }))
    const set = {
      id: randomUUID(),
      scan_id: randomUUID(),
      engine_version: 'e2e',
      created_at: new Date().toISOString(),
      stale: false,
      clusters: [
        { kind: 'primary', terms: terms(Array.from({ length: 14 }, (_, i) => `cotton kurta set ${i + 1}`), 'high') },
        { kind: 'wrong_intent', terms: terms(['ethnic wear kurta set sewing pattern'], 'wrong') },
      ],
      coverage: [
        { kind: 'primary', covered_in: ['title'] },
        { kind: 'wrong_intent', covered_in: [] },
      ],
    }
    await browser.newContext({ viewport: { width: 390, height: 844 } }).then(async (context) => {
      try {
        const p = await context.newPage()
        await p.route(`**/api/v1/keywords/listings/${id}`, (route) => route.fulfill({ json: { listing_id: id, keyword_set: set } }))
        await loginAs(p, OWNER, `/listings/${id}/keywords`)
        // The term keeps the row: its match and source sit under it, never over it.
        const last = p.getByTestId('keyword-term').last()
        const name = (await last.getByTestId('keyword-name').boundingBox())!
        expect((await last.getByTestId('keyword-meta').boundingBox())!.y).toBeGreaterThanOrEqual(name.y + name.height)
        expect(name.width).toBeGreaterThan(200)
        await p.getByRole('checkbox').first().click()
        const bar = p.getByTestId('apply-bar')
        await expect(bar.getByText('1 of 20 chosen')).toBeInViewport()
        await expect(bar.getByRole('button', { name: 'Add to search terms' })).toBeInViewport()
        await expect(p.getByTestId('apply-keywords')).toBeHidden()
        await expect(p.getByTestId('coverage-group')).toHaveText([/In: Title\s*Not in: Key features, Description, Search terms/, /Not used, as it should be/])
        await expect(p.getByTestId('coverage-map').getByRole('table')).toBeHidden()
        expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
        // From lg the card has its own button again and the bar is gone.
        await p.setViewportSize({ width: 1280, height: 800 })
        await expect(p.getByTestId('apply-keywords')).toBeVisible()
        await expect(bar.getByRole('button')).toBeHidden()
      } finally {
        await context.close()
      }
    })
  })
})
