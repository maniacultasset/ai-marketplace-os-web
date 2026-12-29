import type { Page } from '@playwright/test'
import { amazonConnected, expect, loginAs, test, USERS } from './fixtures'
import { connectAmazon, disconnectAmazon, fakeControl, noLiveListingReason, publishListing, type LiveListing } from './v2-live'
import { auth, expectNoAlert, expectNoSidewaysScroll, makeListing, onPhoneAs, PHONE, session, V2, waitForJob } from './v2-support'

/**
 * V2 Week 4: competitors, on (/listings/{id}/competitors). The off state is in
 * v2-switches.spec.ts. Live backend, no mocks: every number on the page is checked against the
 * API's own answer.
 *
 * Switches: capabilities.competitors_enabled (true only with listing_health_enabled). The refresh
 * test also needs E2E_FAKE_MARKETPLACE_URL and the job worker, and a backend whose marketplace
 * capabilities are loaded (`python -m app.cli capabilities load`; the local bootstrap runs it):
 * without them Amazon's catalog is not read, and that test skips by name.
 *
 * One listing is refreshed once per 6 hours, so each run makes its own. Tenant: Acme Apparel.
 */

const OWNER = USERS.acme.owner
const REVIEWER = USERS.acme.reviewer

type Amount = { amount: string; currency: string }
type Item = { asin: string; title: string; price?: Amount | null }
type Read = {
  cannot_measure?: string[]
  comparables: {
    items?: Item[]
    own?: Item | null
    price_position?: { min: Amount; median: Amount; max: Amount; own: string } | null
    cannot_measure?: string[]
  } | null
}
/** An amount as the page writes it: rupees with the sign, and paise only when there are some; else the code. */
const words = (a: Amount) =>
  a.currency === 'INR'
    ? `₹${Number(a.amount).toLocaleString('en-IN', { minimumFractionDigits: Number(a.amount) % 1 ? 2 : 0, maximumFractionDigits: 2 })}`
    : `${a.currency} ${a.amount}`

async function read(page: Page, token: string, id: string) {
  const res = await page.request.get(`/api/v1/competitors/listings/${id}`, { headers: auth(token) })
  expect(res.status()).toBe(200)
  return (await res.json()) as Read
}

const refreshed = (page: Page, id: string) =>
  page.waitForResponse((r) => r.url().endsWith(`/api/v1/competitors/listings/${id}/refresh`) && r.request().method() === 'POST')

/** What the facts of the listing's product (READY_FACTS) make Kuinn search for. */
const FACT_TERMS = ['women cotton kurta sets', 'women blue kurta sets']

/** What the fake Amazon answers for this listing: its own item, 12 other kurtas and their prices. */
function market(l: LiveListing) {
  const place = { marketplaceId: 'A21TJRUUN4KGV' }
  const item = (asin: string, rank: number, brand: string) => ({
    summaries: [{ ...place, itemName: `Cotton kurta ${asin}`, brand }],
    productTypes: [{ ...place, productType: 'KURTA' }],
    classifications: [{ ...place, classifications: [{ classificationId: '1968255031', displayName: 'Kurtas' }] }],
    salesRanks: [{ ...place, classificationRanks: [{ classificationId: '1968255031', title: 'Kurtas', rank }] }],
  })
  const others = Array.from({ length: 12 }, (_, i) => `B0COMP${String(i).padStart(4, '0')}`)
  const found = others.map((asin, i) => ({ asin, ...item(asin, i + 1, 'Other Brand') }))
  // The search uses the listing's search terms, else the product's facts, else its title's first words.
  const terms = [...l.searchTerms.flatMap((t) => t.split(',')), ...FACT_TERMS, ...l.title.split(/[\s,]+/)].map((t) => t.trim()).filter(Boolean)
  return {
    spapi_catalog_item: { [l.asin]: item(l.asin, 3, 'Acme') },
    spapi_catalog_keywords: Object.fromEntries(terms.map((t) => [t, found])),
    spapi_pricing: Object.fromEntries([l.asin, ...others].map((asin, i) => [asin, { amount: `${400 + 25 * i}.00`, currency: 'INR' }])),
  }
}

test.describe('V2 competitors', V2, () => {
  test.afterAll(async ({ request }) => {
    // The words are shared with the other specs, and no reset forgets them.
    if (noLiveListingReason() === null) await fakeControl(request, { spapi_catalog_keywords: Object.fromEntries(FACT_TERMS.map((t) => [t, []])) })
    await disconnectAmazon(request)
  })

  test('before a first read: from the health page to an empty page that says who can fill it', async ({ page, browser }) => {
    test.setTimeout(180_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.competitors_enabled !== true, 'competitors_enabled is off for this brand')
    const { listingId: id } = await makeListing(page.request, token, 'V2C')
    expect((await read(page, token, id)).comparables).toBeNull()
    const connected = await amazonConnected(page.request, token)

    // A reviewer reads the page and is not offered the refresh.
    await onPhoneAs(browser, REVIEWER, `/listings/${id}/competitors`, async (p) => {
      await expect(p.getByTestId('competitors-empty')).toContainText(connected ? 'An owner or operator can read them from Amazon.' : 'An owner or admin can')
      await expect(p.getByTestId('refresh-competitors')).toHaveCount(0)
      await expectNoAlert(p)
    })

    await loginAs(page, OWNER, `/listings/${id}/health`)
    await page.getByTestId('open-competitors').click()
    await expect(page).toHaveURL(new RegExp(`/listings/${id}/competitors`))
    await page.setViewportSize(PHONE)
    if (!connected) {
      // Nothing can be read: the page asks for the connection, and offers no refresh that can only fail.
      await expect(page.getByTestId('competitors-empty').getByRole('link', { name: /^(Connect|Reconnect) Amazon$/ })).toHaveAttribute('href', /^\/marketplaces/)
      await expect(page.getByTestId('refresh-competitors')).toHaveCount(0)
      await expectNoSidewaysScroll(page)
      await expectNoAlert(page)
      return
    }
    await expect(page.getByTestId('competitors-empty')).toContainText('No competitors read yet')
    await expect(page.getByTestId('refresh-competitors')).toBeVisible()
    await expectNoSidewaysScroll(page)

    // A draft is not on Amazon: the refresh starts and reads nothing.
    const answer = refreshed(page, id)
    await page.getByTestId('refresh-competitors').click()
    const res = await answer
    expect(res.status()).toBe(202)
    await waitForJob(page.request, token, ((await res.json()) as { job_id: string }).job_id)
    await expect(page.getByTestId('refresh-job')).not.toContainText('Reading competitors', { timeout: 30_000 })
    await expectNoAlert(page)
  })

  test('Refresh from Amazon shows the similar products and where the price sits, as the API says', async ({ page, browser }) => {
    test.setTimeout(420_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.competitors_enabled !== true, 'competitors_enabled is off for this brand')
    const blocked = noLiveListingReason()
    test.skip(!!blocked, blocked ?? '')
    await connectAmazon(page.request)
    const live = await publishListing(page.request, 'V2C')
    await fakeControl(page.request, market(live))

    await loginAs(page, OWNER, `/listings/${live.listingId}/competitors`)
    const first = refreshed(page, live.listingId)
    await page.getByTestId('refresh-competitors').click()
    const accepted = await first
    expect(accepted.status()).toBe(202)
    expect(await waitForJob(page.request, token, ((await accepted.json()) as { job_id: string }).job_id)).toBe('succeeded')
    const got = await read(page, token, live.listingId)
    const gaps = [...(got.cannot_measure ?? []), ...(got.comparables?.cannot_measure ?? [])]
    test.skip(gaps.includes('marketplace_access_pending'), 'the backend has no marketplace capabilities loaded (python -m app.cli capabilities load)')

    const set = got.comparables!
    expect(set.items!.length).toBeGreaterThan(0)
    expect(set.items!.length).toBeLessThanOrEqual(10)
    expect(set.items!.map((i) => i.asin)).not.toContain(live.asin)
    await expect(page.getByTestId('refresh-job')).toContainText('Refresh finished', { timeout: 30_000 })
    const rows = page.getByTestId('comparables').getByTestId('comparable')
    await expect(rows).toHaveCount(set.items!.length)
    // The server's order, and its amounts.
    expect(await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-asin')))).toEqual(set.items!.map((i) => i.asin))
    await expect(rows.first().getByTestId('comparable-price')).toHaveText(words(set.items![0]!.price!))
    const pos = set.price_position!
    await expect(page.getByTestId('own-price')).toHaveText(words(set.own!.price!))
    await expect(page.getByTestId('own-position')).toHaveAttribute('data-position', pos.own)
    await expect(page.getByTestId('position-min')).toHaveText(words(pos.min))
    await expect(page.getByTestId('position-median')).toHaveText(words(pos.median))
    await expect(page.getByTestId('position-max')).toHaveText(words(pos.max))
    await expectNoAlert(page)

    // Again at once: Amazon is read once per listing every few hours, said calmly; the results stay.
    const again = refreshed(page, live.listingId)
    await page.getByTestId('refresh-competitors').click()
    expect((await again).status()).toBe(429)
    await expect(page.getByTestId('refresh-wait')).toBeVisible()
    await expect(rows).toHaveCount(set.items!.length)
    await expectNoAlert(page)

    // A reviewer sees the same results without the refresh; a small phone never scrolls sideways.
    await onPhoneAs(browser, REVIEWER, `/listings/${live.listingId}/competitors`, async (p) => {
      await expect(p.getByTestId('comparables').getByTestId('comparable')).toHaveCount(set.items!.length)
      await expect(p.getByTestId('refresh-competitors')).toHaveCount(0)
    })
  })
})
