import type { APIRequestContext, Page } from '@playwright/test'
import { expect, loginAs, TENANTS, test, USERS } from './fixtures'
import { makeReadDue, monitorOnce, noAlertReason } from './v2-alert'
import { connectAmazon, disconnectAmazon, fakeControl, publishListing } from './v2-live'
import { auth, expectNoAlert, session, V2, type PageBody } from './v2-support'

/**
 * V2 Week 2: a live listing on the fake marketplace that stops selling or is hidden from search and
 * comes back, and one that is no longer found and comes back. After each step the API, /monitoring
 * and the listing's own page must agree: the right reason, no plain "live" while something is wrong,
 * and no alert left over when it is fine again. The worker's own daily read finds each change. Needs what v2-alert.ts needs, and GET /monitoring/listings.
 *
 * Tenant: Acme Apparel.
 */

const OWNER = USERS.acme.owner

interface Row {
  listing_id: string
  answer?: { answer: string; kind?: string | null; reason?: string | null; last_read_at?: string | null } | null
}
interface OpenAlert {
  message: string
  kind?: string | null
  source: string
}

async function answerOf(request: APIRequestContext, token: string, id: string) {
  const res = await request.get('/api/v1/monitoring/listings?limit=50', { headers: auth(token) })
  expect(res.status()).toBe(200)
  return ((await res.json()) as PageBody<Row>).data.find((r) => r.listing_id === id)?.answer
}
async function openAlerts(request: APIRequestContext, token: string, id: string) {
  const res = await request.get(`/api/v1/monitoring/alerts?state=open&limit=50&listing_id=${id}`, { headers: auth(token) })
  expect(res.status()).toBe(200)
  // Advice such as a lower health score may be open beside it.
  return ((await res.json()) as PageBody<OpenAlert>).data.filter((a) => a.source === 'monitor' && a.kind !== 'score')
}

const STOPPED = { name: 'stopped', get: 'discoverable', kind: 'not_for_sale', hero: 'not-buyable', title: /cannot be bought/ }
const HIDDEN = { name: 'hidden', get: 'buyable_only', kind: 'hidden', hero: 'hidden', title: /is hidden from search/ }
const NOT_FOUND = { name: 'not found', get: 'gone', kind: 'gone', hero: 'gone', title: /needs a check/ }
type Step = typeof STOPPED

/** Waits between two looks at the API while the worker does the read or the pass. */
const WAIT = { timeout: 150_000, intervals: [1_000, 2_000, 5_000] }

/** One live listing of the brand, and what this file does with it. */
async function start(page: Page, label: string, shot: (name: string) => string) {
  const { token, caps } = await session(page.request, OWNER)
  test.skip(caps.monitoring_enabled !== true, 'monitoring_enabled is off for this brand')
  const blocked = noAlertReason(caps)
  test.skip(!!blocked, blocked ?? '')
  test.skip((await page.request.get('/api/v1/monitoring/listings?limit=1', { headers: auth(token) })).status() === 404, 'the backend has no listing answers yet')

  await connectAmazon(page.request)
  const { listingId: id, sku } = await publishListing(page.request, label)
  let day = 0

  /** The marketplace answers `get` from now on; the daily read and the daily pass both run. */
  const readAs = async (get: string) => {
    await fakeControl(page.request, { spapi_get: { [sku]: get } })
    const before = (await answerOf(page.request, token, id))?.last_read_at
    makeReadDue(TENANTS.acme.id, id)
    await expect(async () => {
      const now = (await answerOf(page.request, token, id))?.last_read_at
      expect(now && now !== before, 'the daily read has not run').toBe(true)
    }).toPass(WAIT)
    monitorOnce(day++)
  }

  /** /monitoring says that the listing is live and can be bought. */
  const fine = async () => {
    await page.goto('/monitoring')
    // A brand with many listings that need a look folds the good ones.
    await expect(page.getByTestId('listing-line').first()).toBeVisible()
    const more = page.getByRole('button', { name: /^Show \d+ more|^Show more/ })
    if (await more.isVisible()) await more.click()
    const line = page.getByTestId('listing-line').filter({ has: page.locator(`a[href="/listings/${id}/live"]`) })
    await expect(line).toHaveAttribute('data-state', 'good')
    await expect(line).toContainText('Live and can be bought, last read')
  }

  return {
    id,
    fine,
    async goesWrong(step: Step) {
      await readAs(step.get)
      let alert: OpenAlert | undefined
      await expect(async () => {
        // A read that finds nothing cannot say that an earlier problem is over: that alert may stay beside it.
        const open = await openAlerts(page.request, token, id)
        alert = open.find((a) => a.kind === step.kind)
        expect(alert, `no ${step.kind} alert`).toBeTruthy()
        if (step !== NOT_FOUND) expect(open).toHaveLength(1)
      }).toPass(WAIT)
      expect(await answerOf(page.request, token, id)).toMatchObject({ answer: 'needs_you', kind: step.kind, reason: alert!.message })

      await page.goto('/monitoring')
      const line = page.getByTestId('listing-line').filter({ has: page.locator(`a[href*="listing=${id}"]`) })
      await expect(line).toContainText(alert!.message)
      await expect(line).toHaveAttribute('data-state', 'needs')
      await line.getByRole('link', { name: /^See the problem/ }).click()
      await expect(page).toHaveURL(new RegExp(`listing=${id}`))
      await expect(page.getByTestId('alert-detail')).toContainText(alert!.message)
      await page.screenshot({ path: shot(`${step.name}-monitoring.png`) })

      await page.goto(`/listings/${id}/live`)
      const hero = page.getByTestId('live-hero')
      await expect(hero).toHaveAttribute('data-state', step.hero)
      await expect(hero.getByRole('heading')).toHaveText(step.title)
      await expect(hero).toContainText(alert!.message)
      await page.screenshot({ path: shot(`${step.name}-live.png`) })
      await expectNoAlert(page)
    },
    /** It is on sale again: no alert is left, the answer is good, and its own page shows `state`. */
    async comesBack(state: string) {
      await readAs('buyable')
      await expect(async () => {
        expect(await openAlerts(page.request, token, id)).toEqual([])
      }).toPass(WAIT)
      expect(await answerOf(page.request, token, id)).toMatchObject({ answer: 'good' })
      await fine()
      await page.goto(`/listings/${id}/live`)
      await expect(page.getByTestId('live-hero')).toHaveAttribute('data-state', state)
      await page.screenshot({ path: shot('back-live.png') })
    },
  }
}

test.describe('V2 monitoring path', V2, () => {
  test.afterAll(async ({ request }) => {
    await disconnectAmazon(request)
  })

  test('live, stopped, hidden from search, and live again', async ({ page }, info) => {
    test.setTimeout(900_000)
    const listing = await start(page, 'V2P', (n) => info.outputPath(n))
    await loginAs(page, OWNER, '/monitoring')
    await listing.fine()
    await test.step('stopped', () => listing.goesWrong(STOPPED))
    await test.step('back', () => listing.comesBack('live'))
    await test.step('hidden', () => listing.goesWrong(HIDDEN))
    await test.step('back again', () => listing.comesBack('live'))
  })

  test('not found, then found again: its page says so while Kuinn still has it stopped', async ({ page }, info) => {
    test.setTimeout(900_000)
    const listing = await start(page, 'V2G', (n) => info.outputPath(n))
    await loginAs(page, OWNER, '/monitoring')
    // The backend does not save a read that equals one of the last 24 hours, and the alert closes on a newer
    // saved read. Daily reads are further apart; here a change before it keeps the last read different.
    await test.step('hidden', () => listing.goesWrong(HIDDEN))
    await test.step('not found', () => listing.goesWrong(NOT_FOUND))
    await test.step('found again', () => listing.comesBack('back'))
    const hero = page.getByTestId('live-hero')
    await expect(hero.getByRole('heading')).toHaveText(/could be bought on Amazon at the last read$/)
    await expect(hero).toContainText('In Kuinn this listing is still stopped.')
  })
})
