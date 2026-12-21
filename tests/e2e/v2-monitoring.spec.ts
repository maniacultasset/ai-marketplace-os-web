import { expect, loginAs, test, USERS, visibleNavIds } from './fixtures'
import { auth, expectNoAlert, session, V2, watchApi, type PageBody } from './v2-support'

/**
 * V2 Week 2: monitoring alerts (/monitoring), the Monitoring row on Home and the change timeline
 * on a listing's health page. Live backend, no mocks. Read-only: nothing is acknowledged.
 *
 * Switch: capabilities.monitoring_enabled (true only with listing_health_enabled). Off: no nav
 * item, no Home row, a calm "not on" page and 501 from the API. On: every count is checked
 * against the same GET /monitoring/alerts read the page makes. The seed may hold no alerts, so
 * the empty states are accepted. The Home row sits on the dashboard only (a brand with listings).
 *
 * Tenant: Acme Apparel.
 */

const OWNER = USERS.acme.owner
type Alert = { id: string; message: string }

test.describe('V2 monitoring', V2, () => {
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

  test('the alert list matches GET /monitoring/alerts, and Open / All live in the URL', async ({ page }) => {
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.monitoring_enabled !== true, 'monitoring_enabled is off for this brand')
    const res = await page.request.get('/api/v1/monitoring/alerts?state=open&limit=50', { headers: auth(token) })
    expect(res.status()).toBe(200)
    const open = (await res.json()) as PageBody<Alert>

    await loginAs(page, OWNER, '/monitoring')
    await expect(page.getByRole('heading', { level: 1, name: 'Monitoring' })).toBeVisible()
    expect(await visibleNavIds(page)).toContain('monitoring')
    if (open.data.length === 0) await expect(page.getByTestId('alerts-empty')).toContainText('Nothing needs a look')
    else {
      await expect(page.getByTestId('alert-row')).toHaveCount(open.data.length)
      await expect(page.getByTestId('alerts-more')).toHaveCount(open.page.has_more ? 1 : 0)
    }

    const all = page.waitForRequest((r) => r.url().includes('/api/v1/monitoring/alerts') && r.url().includes('state=all'))
    await page.getByRole('radio', { name: 'All, with resolved' }).click()
    await all
    await expect(page).toHaveURL(/state=all/)
    await expectNoAlert(page)
  })

  test('an alert opens its detail and lifecycle in words, with the id in the URL', async ({ page }) => {
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.monitoring_enabled !== true, 'monitoring_enabled is off for this brand')
    const res = await page.request.get('/api/v1/monitoring/alerts?state=all&limit=1', { headers: auth(token) })
    const alert = ((await res.json()) as PageBody<Alert>).data[0]
    test.skip(!alert, 'no monitoring alert in this brand')

    await loginAs(page, OWNER, '/monitoring?state=all')
    await page.getByTestId('alert-row').first().click()
    await expect(page).toHaveURL(new RegExp(`alert=${alert!.id}`))
    const detail = page.getByTestId('alert-detail')
    await expect(detail).toContainText(alert!.message)
    await expect(detail.getByTestId('alert-lifecycle-line')).not.toBeEmpty()
  })

  test('Home row: the open alert count from the same read, and a link to /monitoring', async ({ page }) => {
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.monitoring_enabled !== true, 'monitoring_enabled is off for this brand')
    const l = await page.request.get('/api/v1/listings?limit=1', { headers: auth(token) })
    test.skip(((await l.json()) as PageBody<unknown>).data.length === 0, 'first run: Home shows no dashboard rows')
    const res = await page.request.get('/api/v1/monitoring/alerts?state=open&limit=50', { headers: auth(token) })
    const open = (await res.json()) as PageBody<Alert>
    const n = open.data.length

    await loginAs(page, OWNER, '/home')
    const row = page.getByTestId('home-monitoring')
    await expect(row).toBeVisible()
    const caption = row.getByTestId('home-monitoring-caption')
    if (n === 0 && !open.page.has_more) {
      await expect(caption).toHaveText('No open alerts')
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
