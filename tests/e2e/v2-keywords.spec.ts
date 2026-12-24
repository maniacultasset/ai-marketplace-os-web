import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expect, loginAs, test, USERS } from './fixtures'
import { auth, expectNoAlert, makeListing, onPhoneAs, session, V2, waitForScan, type PageBody, type Scan } from './v2-support'

/**
 * V2 Week 2: keywords, on (/listings/{id}/keywords). The off state is in v2-switches.spec.ts.
 * Live backend with the stub AI engine, no mocks.
 *
 * Switches: capabilities.keywords_enabled (true only with listing_health_enabled), and the job
 * worker for the scan. A keyword set comes only from a health scan. The stub engine's report has
 * no keyword part today, so after a scan the page still says there are no keywords; the day the
 * stub sends one, the same test checks its groups instead. It follows GET /keywords/listings/{id}.
 * Adding a term to the listing is covered by keywords-page.test.tsx.
 *
 * Tenant: Acme Apparel. Each run makes its own draft.
 */

const OWNER = USERS.acme.owner

type KeywordSet = { clusters: { kind: string; terms?: { term: string }[] }[] }

async function keywordSet(page: Page, token: string, id: string) {
  const res = await page.request.get(`/api/v1/keywords/listings/${id}`, { headers: auth(token) })
  expect(res.status()).toBe(200)
  return ((await res.json()) as { keyword_set: KeywordSet | null }).keyword_set
}

/** The page for this set (or none), as the API sent it. */
async function expectKeywords(page: Page, set: KeywordSet | null) {
  await expect(page.getByRole('heading', { level: 1, name: 'Keywords' })).toBeVisible()
  if (!set) {
    await expect(page.getByTestId('keywords-empty')).toContainText('No keywords yet')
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
  test('from the health page: no keywords before a scan, then what the scan found', async ({ page, browser }) => {
    test.setTimeout(300_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.keywords_enabled !== true, 'keywords_enabled is off for this brand')
    const { listingId: id } = await makeListing(page.request, token, 'V2K')

    await loginAs(page, OWNER, `/listings/${id}/health`)
    await page.getByTestId('open-keywords').click()
    await expect(page).toHaveURL(new RegExp(`/listings/${id}/keywords`))
    // The score a new draft gets by itself stores no keywords.
    expect(await keywordSet(page, token, id)).toBeNull()
    await expectKeywords(page, null)
    await page.getByTestId('keywords-empty').getByRole('link', { name: 'Go to listing health' }).click()
    await expect(page).toHaveURL(new RegExp(`/listings/${id}/health`))

    const res = await page.request.post('/api/v1/listing-health/scans', {
      headers: { ...auth(token), 'Idempotency-Key': randomUUID() },
      data: { targets: [{ listing_id: id }] },
    })
    test.skip(res.status() !== 202, `the scan could not start (${res.status()}): allowance used or AI paused`)
    await waitForScan(page.request, token, ((await res.json()) as PageBody<Scan>).data[0]!.id)
    const set = await keywordSet(page, token, id)
    await page.goto(`/listings/${id}/keywords`)
    await expectKeywords(page, set)
    if (set) await expect(page.getByTestId('apply-keywords')).toBeDisabled() // nothing picked yet

    // A reviewer reads the same page and can add nothing; a small phone never scrolls sideways.
    await onPhoneAs(browser, USERS.acme.reviewer, `/listings/${id}/keywords`, async (p) => {
      await expectKeywords(p, set)
      await expect(p.getByTestId('apply-keywords')).toHaveCount(0)
      if (set) await expect(p.getByTestId('apply-no-permission')).toBeVisible()
    })
  })

  test('on a phone a chosen word brings a bar with the count and the button, and each group says where it is used', async ({ page, browser }) => {
    test.setTimeout(120_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.keywords_enabled !== true, 'keywords_enabled is off for this brand')
    const { listingId: id } = await makeListing(page.request, token, 'V2KP')
    // Layout only: the stub engine sends no keywords, so the read is answered here. Nothing is added.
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
