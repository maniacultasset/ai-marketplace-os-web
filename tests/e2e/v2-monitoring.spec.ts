import type { APIRequestContext, Page } from '@playwright/test'
import { expect, loginAs, test, USERS, visibleNavIds } from './fixtures'
import { monitoringAlert, type Alert } from './v2-alert'
import { disconnectAmazon } from './v2-live'
import { auth, expectNoAlert, onPhoneAs, session, V2, watchApi, type Capabilities, type PageBody } from './v2-support'

/**
 * V2 Week 2: monitoring alerts (/monitoring), the Monitoring row on Home, the alert's row in the
 * Inbox and the change timeline on a listing's health page. Live backend, no mocks. Nothing is
 * marked as seen.
 *
 * Switch: capabilities.monitoring_enabled (true only with listing_health_enabled). Off: no nav
 * item, no Home row, a calm "not on" page and 501 from the API. On: every count is checked
 * against the same GET /monitoring/alerts read the page makes, and every listing line against
 * GET /monitoring/listings (a backend without that route has no lines). The three alert tests share one
 * alert that v2-alert.ts makes on the fake marketplace; what that needs is listed there and in
 * README "End-to-end tests", and they skip by name without it. The Home row sits on the
 * dashboard only (a brand with listings).
 *
 * Tenant: Acme Apparel.
 */

const OWNER = USERS.acme.owner

/** The brand's Amazon account as the pages read it: with none, or one to connect again, nothing is watched. */
async function amazonStatus(request: APIRequestContext, token: string): Promise<string> {
  const res = await request.get('/api/v1/marketplaces/accounts?limit=200', { headers: auth(token) })
  expect(res.status()).toBe(200)
  const rows = ((await res.json()) as PageBody<{ marketplace: string; status: string }>).data
  return rows.find((a) => a.marketplace === 'amazon' && a.status !== 'revoked')?.status ?? 'none'
}
interface ListingAnswer {
  listing_id: string
  answer?: { answer: string; last_read_at?: string | null } | null
}
/** The first page of listing answers; null on a backend without the route. */
async function listingAnswers(request: APIRequestContext, token: string): Promise<PageBody<ListingAnswer> | null> {
  const res = await request.get('/api/v1/monitoring/listings?limit=50', { headers: auth(token) })
  if (res.status() === 404) return null
  expect(res.status()).toBe(200)
  return (await res.json()) as PageBody<ListingAnswer>
}
/** What an empty alert list says to an owner. The all-clear needs every listing read and good. */
function emptyList(amazon: string, listings: PageBody<ListingAnswer> | null): string {
  if (amazon === 'none' && !listings?.data.length) return 'Connect Amazon so Kuinn can watch your listings'
  if (amazon !== 'active') return 'No open alerts'
  const clear = !listings || (listings.data.length > 0 && !listings.page.has_more && listings.data.every((l) => l.answer?.answer === 'good' && l.answer.last_read_at))
  return clear ? 'Nothing needs a look' : 'No open alerts'
}
const EMPTY_ROW: Record<string, string> = {
  none: 'Connect Amazon so Kuinn can watch your listings.',
  needs_reconnect: 'Connect Amazon again so Kuinn can watch your listings.',
  active: 'No open alerts',
}

/** One alert per worker: the first test that needs it waits for it. */
let made: ReturnType<typeof monitoringAlert> | null = null
async function sharedAlert(page: Page, token: string, caps: Capabilities): Promise<Alert> {
  made ??= monitoringAlert(page.request, token, caps)
  const got = await made
  test.skip('skip' in got, 'skip' in got ? got.skip : '')
  return (got as { alert: Alert }).alert
}

test.describe('V2 monitoring', V2, () => {
  test.afterAll(async ({ request }) => {
    await disconnectAmazon(request)
  })

  test('off: no nav item, no Home row, a calm page and a 501', async ({ page }) => {
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.monitoring_enabled === true, 'monitoring_enabled is on for this brand')
    const hits = watchApi(page, /^\/monitoring\//)

    await loginAs(page, OWNER, '/home')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(await visibleNavIds(page)).not.toContain('monitoring')
    await expect(page.getByTestId('home-monitoring')).toHaveCount(0)

    await page.goto('/monitoring')
    await expect(page.getByRole('heading', { name: 'Monitoring is not on for this brand' })).toBeVisible()
    await expectNoAlert(page)
    expect(hits).toEqual([])

    const api = await page.request.get('/api/v1/monitoring/alerts?state=open', { headers: auth(token) })
    expect(api.status()).toBe(501)
    expect((await api.json()).error.type).toBe('NOT_IMPLEMENTED')
  })

  test('an alert opens its detail and lifecycle in words, with the id in the URL', async ({ page, browser }) => {
    test.setTimeout(420_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.monitoring_enabled !== true, 'monitoring_enabled is off for this brand')
    const alert = await sharedAlert(page, token, caps)

    await loginAs(page, OWNER, `/monitoring?listing=${alert.listing_id}`)
    const row = page.getByTestId('alert-row').filter({ hasText: alert.message })
    await expect(row).toHaveCount(1)
    await row.click()
    await expect(page).toHaveURL(new RegExp(`alert=${alert.id}`))
    const detail = page.getByTestId('alert-detail')
    await expect(detail).toContainText(alert.message)
    await expect(detail.getByTestId('alert-lifecycle-line')).not.toBeEmpty()
    await expect(detail.getByRole('link', { name: 'Open listing health' })).toHaveAttribute('href', `/listings/${alert.listing_id}/health`)
    if (alert.lifecycle === 'open') await expect(detail.getByTestId('acknowledge')).toBeVisible()
    await expectNoAlert(page)

    // On a small phone the alert takes the screen, with nothing cut off sideways.
    await onPhoneAs(browser, OWNER, `/monitoring?listing=${alert.listing_id}&alert=${alert.id}`, async (p) => {
      await expect(p.getByTestId('alert-detail')).toContainText(alert.message)
    })
  })

  test('the alert shows in the Inbox', async ({ page }) => {
    test.setTimeout(420_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.monitoring_enabled !== true, 'monitoring_enabled is off for this brand')
    const alert = await sharedAlert(page, token, caps)

    await loginAs(page, OWNER, '/inbox?view=issues')
    await expect(page.getByTestId('inbox-list')).toContainText('Buyers can’t buy this')
    // Its own row, or inside its group when several listings share the problem: the link opens it.
    await page.goto(`/inbox?view=issues&item=issue:${alert.id}`)
    const pane = page.locator(`[data-testid="issue-pane"][data-issue-id="${alert.id}"]`)
    await expect(pane).toBeVisible()
    await expect(pane.getByRole('heading', { name: 'Buyers can’t buy this' })).toBeVisible()
    await expectNoAlert(page)
  })

  test('the change behind the alert is on the listing’s timeline', async ({ page }) => {
    test.setTimeout(420_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.monitoring_enabled !== true, 'monitoring_enabled is off for this brand')
    const alert = await sharedAlert(page, token, caps)

    await loginAs(page, OWNER, `/listings/${alert.listing_id}/health`)
    const lost = page.getByTestId('monitoring-timeline').locator('[data-testid="timeline-event"][data-kind="buyable_lost"]').first()
    await expect(lost).toContainText('Shoppers can no longer buy it')
    await expect(lost).toContainText('Before: can be bought, shows in search. Now: shows in search.')
    await expectNoAlert(page)
  })

  test('the alert list matches GET /monitoring/alerts, and Not fixed yet / All live in the URL', async ({ page }) => {
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.monitoring_enabled !== true, 'monitoring_enabled is off for this brand')
    const res = await page.request.get('/api/v1/monitoring/alerts?state=open&limit=50', { headers: auth(token) })
    expect(res.status()).toBe(200)
    const open = (await res.json()) as PageBody<Alert>
    const amazon = await amazonStatus(page.request, token)
    const listings = await listingAnswers(page.request, token)

    await loginAs(page, OWNER, '/monitoring')
    await expect(page.getByRole('heading', { level: 1, name: 'Monitoring' })).toBeVisible()
    expect(await visibleNavIds(page)).toContain('monitoring')
    if (open.data.length === 0) await expect(page.getByTestId('alerts-empty')).toContainText(emptyList(amazon, listings))
    else {
      await expect(page.getByTestId('alert-row')).toHaveCount(open.data.length)
      await expect(page.getByTestId('alerts-more')).toHaveCount(open.page.has_more ? 1 : 0)
    }

    const all = page.waitForRequest((r) => r.url().includes('/api/v1/monitoring/alerts') && r.url().includes('state=all'))
    await page.getByRole('radio', { name: 'All', exact: true }).click()
    await all
    await expect(page).toHaveURL(/state=all/)
    await expectNoAlert(page)
  })

  test('one line per live listing, as GET /monitoring/listings answers, each leading to its listing', async ({ page, browser }) => {
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.monitoring_enabled !== true, 'monitoring_enabled is off for this brand')
    const listings = await listingAnswers(page.request, token)
    test.skip(!listings?.data.length, 'no listing has been live in this brand, or the backend has no answers yet')

    await loginAs(page, OWNER, '/monitoring')
    const lines = page.getByTestId('listing-line')
    await expect(lines).toHaveCount(Math.min(8, listings!.data.length))
    await expect(page.getByTestId('lines-rest')).toHaveCount(listings!.page.has_more ? 1 : 0)
    const needs = listings!.data.filter((l) => l.answer?.answer === 'needs_you')
    if (needs.length) {
      await expect(lines.first()).toContainText('Needs you: ')
      await expect(lines.first().getByRole('link')).toHaveAttribute('href', `/monitoring?listing=${needs[0]!.listing_id}`)
    }
    await expectNoAlert(page)
    await onPhoneAs(browser, OWNER, '/monitoring', async (p) => {
      await expect(p.getByTestId('listing-line').first()).toBeVisible()
    })
  })

  test('Home row: the open alert count from the same read, and a link to /monitoring', async ({ page }) => {
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.monitoring_enabled !== true, 'monitoring_enabled is off for this brand')
    const l = await page.request.get('/api/v1/listings?limit=1', { headers: auth(token) })
    test.skip(((await l.json()) as PageBody<unknown>).data.length === 0, 'first run: Home shows no dashboard rows')
    const res = await page.request.get('/api/v1/monitoring/alerts?state=open&limit=50', { headers: auth(token) })
    const open = (await res.json()) as PageBody<Alert>
    const n = open.data.length
    const amazon = await amazonStatus(page.request, token)

    await loginAs(page, OWNER, '/home')
    const row = page.getByTestId('home-monitoring')
    await expect(row).toBeVisible()
    const caption = row.getByTestId('home-monitoring-caption')
    if (n === 0 && !open.page.has_more) {
      await expect(caption).toHaveText(EMPTY_ROW[amazon]!)
      await expect(row.getByTestId('home-monitoring-value')).toHaveCount(0)
    } else {
      // The API has no total: past one page the count is a lower bound.
      await expect(row.getByTestId('home-monitoring-value')).toHaveText(`${n.toLocaleString('en-IN')}${open.page.has_more ? '+' : ''}`)
    }
    await row.getByTestId('home-monitoring-link').click()
    await expect(page).toHaveURL(/\/monitoring$/)
  })

  test('the change timeline shows on a listing’s health page', async ({ page }) => {
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.monitoring_enabled !== true, 'monitoring_enabled is off for this brand')
    const l = await page.request.get('/api/v1/listings?limit=1', { headers: auth(token) })
    const listing = ((await l.json()) as PageBody<{ id: string }>).data[0]
    test.skip(!listing, 'no listing in this brand')
    const t = await page.request.get(`/api/v1/monitoring/listings/${listing!.id}/timeline?limit=50`, { headers: auth(token) })
    expect(t.status()).toBe(200)
    const events = (await t.json()) as PageBody<unknown>

    await loginAs(page, OWNER, `/listings/${listing!.id}/health`)
    const card = page.getByTestId('monitoring-timeline')
    await expect(card).toBeVisible()
    if (events.data.length === 0) await expect(card.getByTestId('timeline-empty')).toBeVisible()
    else await expect(card.getByTestId('timeline-event').first()).toBeVisible()
  })
})
