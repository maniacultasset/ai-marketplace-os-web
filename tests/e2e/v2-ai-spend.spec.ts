import { expect, loginAs, test, USERS } from './fixtures'
import { auth, expectNoAlert, session, V2, watchApi, type PageBody } from './v2-support'

/**
 * V2 Week 3: the brand's own AI spend (/ai-spend), linked from Home. Live backend, no mocks.
 * Read-only. No money value is written here: the page is checked against the API's own answer.
 *
 * Switch: capabilities.ai_spend_view_enabled. Off: no Home link, a calm "not on" page and 501
 * from the API. On: the "Next draft" state and the day rows (or the empty range) follow
 * GET /analytics/ai-spend; every role reads its own brand's spend (Q27). The Home link sits on
 * the dashboard only (a brand with listings).
 *
 * Tenant: Acme Apparel.
 */

type Day = { day: string; drafting_spent_usd: string; scan_spent_usd: string }
type Spend = { next_generation: string; days: Day[]; by_agent: unknown[]; by_feature: unknown[] }

/** The page's own empty-range rule: no agent or feature rows and every day at zero. */
const emptyRange = (s: Spend) =>
  s.by_agent.length === 0 && s.by_feature.length === 0 && s.days.every((d) => Number(d.drafting_spent_usd) === 0 && Number(d.scan_spent_usd) === 0)

test.describe('V2 AI spend', V2, () => {
  test('off: no Home link, a calm page and a 501', async ({ page }) => {
    const { token, caps } = await session(page.request, USERS.acme.owner)
    test.skip(caps.ai_spend_view_enabled === true, 'ai_spend_view_enabled is on for this brand')
    const hits = watchApi(page, /^\/analytics\/ai-spend/)

    await loginAs(page, USERS.acme.owner, '/home')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByTestId('home-ai-spend')).toHaveCount(0)
    await page.goto('/ai-spend')
    await expect(page.getByRole('heading', { name: 'AI spend is not on for this brand' })).toBeVisible()
    await expectNoAlert(page)
    expect(hits).toEqual([])

    const api = await page.request.get('/api/v1/analytics/ai-spend', { headers: auth(token) })
    expect(api.status()).toBe(501)
    expect((await api.json()).error.type).toBe('NOT_IMPLEMENTED')
  })

  test('7 days: Next listing and the day rows follow GET /analytics/ai-spend', async ({ page }) => {
    const { token, caps } = await session(page.request, USERS.acme.owner)
    test.skip(caps.ai_spend_view_enabled !== true, 'ai_spend_view_enabled is off for this brand')
    const res = await page.request.get('/api/v1/analytics/ai-spend', { headers: auth(token) })
    expect(res.status()).toBe(200)
    const spend = (await res.json()) as Spend

    await loginAs(page, USERS.acme.owner, '/ai-spend')
    await expect(page.getByRole('heading', { level: 1, name: 'AI spend' })).toBeVisible()
    await expect(page.getByTestId('next-generation')).toHaveAttribute('data-value', spend.next_generation)
    await expect(page.getByTestId('spend-total')).toBeVisible()
    await expect(page.getByTestId('cap-brand-spent')).not.toBeEmpty()
    if (emptyRange(spend)) await expect(page.getByTestId('spend-empty')).toBeVisible()
    else await expect(page.getByTestId('spend-day')).toHaveCount(spend.days.length)
    await expectNoAlert(page)
  })

  test('31 days asks for a from / to range and keeps it in the URL', async ({ page }) => {
    const { caps } = await session(page.request, USERS.acme.owner)
    test.skip(caps.ai_spend_view_enabled !== true, 'ai_spend_view_enabled is off for this brand')
    await loginAs(page, USERS.acme.owner, '/ai-spend')
    await expect(page.getByTestId('next-generation')).toBeVisible()
    const req = page.waitForResponse((r) => r.url().includes('/api/v1/analytics/ai-spend?') && r.url().includes('from=') && r.url().includes('to='))
    await page.getByRole('radio', { name: '31 days' }).click()
    const res = await req
    expect(res.status()).toBe(200)
    await expect(page).toHaveURL(/range=31/)
    const spend = (await res.json()) as Spend
    if (emptyRange(spend)) await expect(page.getByTestId('spend-empty')).toBeVisible()
    else await expect(page.getByTestId('spend-day')).toHaveCount(spend.days.length)
    await page.reload()
    await expect(page.getByRole('radio', { name: '31 days' })).toHaveAttribute('aria-checked', 'true')
  })

  test('every role reads its own spend: a reviewer opens the page', async ({ page }) => {
    const { caps } = await session(page.request, USERS.acme.reviewer)
    test.skip(caps.ai_spend_view_enabled !== true, 'ai_spend_view_enabled is off for this brand')
    await loginAs(page, USERS.acme.reviewer, '/ai-spend')
    await expect(page.getByRole('heading', { level: 1, name: 'AI spend' })).toBeVisible()
    await expect(page.getByTestId('next-generation')).toBeVisible()
    await expectNoAlert(page)
  })

  test('Home links to the page while the switch is on', async ({ page }) => {
    const { token, caps } = await session(page.request, USERS.acme.owner)
    test.skip(caps.ai_spend_view_enabled !== true, 'ai_spend_view_enabled is off for this brand')
    const l = await page.request.get('/api/v1/listings?limit=1', { headers: auth(token) })
    test.skip(((await l.json()) as PageBody<unknown>).data.length === 0, 'first run: Home shows no dashboard header links')
    await loginAs(page, USERS.acme.owner, '/home')
    await page.getByTestId('home-ai-spend').click()
    await expect(page).toHaveURL(/\/ai-spend$/)
    await expect(page.getByRole('heading', { level: 1, name: 'AI spend' })).toBeVisible()
  })
})
