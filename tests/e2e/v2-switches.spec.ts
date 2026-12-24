import type { APIRequestContext } from '@playwright/test'
import { expect, loginAs, test, USERS } from './fixtures'
import { auth, expectNoAlert, makeListing, session, V2, watchApi, type PageBody } from './v2-support'

/**
 * V2 switch states for keywords (Week 2), competitors and profit (Week 4), whatever this backend
 * runs with; each test reads the brand's switches and skips when they are the other way round.
 * Off: no link to them anywhere, the page opened directly says it is not on (calm, never an
 * error), the app sends no request to their routes, and a GET to the API answers 501
 * NOT_IMPLEMENTED. On: the link shows and the page opens with no error; what the pages do then is
 * in v2-keywords, v2-competitors and v2-profit.spec.ts. Live backend, no mocks. Read-only apart
 * from the draft made when the brand has no listing.
 *
 * Switches: capabilities.keywords_enabled, competitors_enabled, profit_enabled. README "End-to-end
 * tests" lists the two backend runs that cover both states. The health page links (keywords,
 * competitors) mount only while listing_health_enabled is on. Profit is probed with
 * GET /profit/fee-tables: POST /profit/calculate checks its body (422) before the switch.
 *
 * Tenant: Acme Apparel (owner).
 */

const OWNER = USERS.acme.owner
/** In the CI smoke run too: production's switches change, and both states must hold. */
const SMOKE = { tag: [V2.tag, '@smoke'] }

async function anyListing(request: APIRequestContext, token: string) {
  const res = await request.get('/api/v1/listings?limit=1', { headers: auth(token) })
  const first = ((await res.json()) as PageBody<{ id: string }>).data[0]
  return first?.id ?? (await makeListing(request, token, 'V2S')).listingId
}

type Area = {
  name: 'keywords' | 'competitors'
  flag: 'keywords_enabled' | 'competitors_enabled'
  title: string
  offTitle: string
  link: string
  route: RegExp
}

const HEALTH_LINKED: Area[] = [
  { name: 'keywords', flag: 'keywords_enabled', title: 'Keywords', offTitle: 'Keywords are not on for this brand', link: 'open-keywords', route: /^\/keywords\// },
  { name: 'competitors', flag: 'competitors_enabled', title: 'Competitors', offTitle: 'Competitors are not on for this brand', link: 'open-competitors', route: /^\/competitors\// },
]

for (const a of HEALTH_LINKED) {
  test.describe(`V2 switch: ${a.name}`, SMOKE, () => {
    test(`off: no link on the health page, a calm page, no ${a.name} request, and a 501`, async ({ page }) => {
      test.setTimeout(120_000)
      const { token, caps } = await session(page.request, OWNER)
      test.skip(caps[a.flag] === true, `${a.flag} is on for this brand`)
      const id = await anyListing(page.request, token)
      const hits = watchApi(page, a.route)

      await loginAs(page, OWNER, `/listings/${id}/health`)
      // The health page, or its own "not on" state when Listing Health is off too.
      await expect(page.getByRole('heading', { name: /Listing health/ }).first()).toBeVisible()
      await expect(page.getByTestId(a.link)).toHaveCount(0)

      await page.goto(`/listings/${id}/${a.name}`)
      await expect(page.getByRole('heading', { name: a.offTitle })).toBeVisible()
      await expectNoAlert(page)
      expect(hits).toEqual([])

      const api = await page.request.get(`/api/v1/${a.name}/listings/${id}`, { headers: auth(token) })
      expect(api.status()).toBe(501)
      expect((await api.json()).error.type).toBe('NOT_IMPLEMENTED')
    })

    test(`on: the health page links to ${a.name} and the page opens with no error`, async ({ page }) => {
      test.setTimeout(120_000)
      const { token, caps } = await session(page.request, OWNER)
      test.skip(caps[a.flag] !== true, `${a.flag} is off for this brand`)
      const id = await anyListing(page.request, token)

      await loginAs(page, OWNER, `/listings/${id}/health`)
      await page.getByTestId(a.link).click()
      await expect(page).toHaveURL(new RegExp(`/listings/${id}/${a.name}`))
      await expect(page.getByRole('heading', { level: 1, name: a.title })).toBeVisible()
      await expectNoAlert(page)
    })
  })
}

test.describe('V2 switch: profit', SMOKE, () => {
  test('off: no Profit check link, no Fee tables item, calm pages, no profit request, and a 501', async ({ page }) => {
    test.setTimeout(120_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.profit_enabled === true, 'profit_enabled is on for this brand')
    const id = await anyListing(page.request, token)
    const hits = watchApi(page, /^\/profit\//)

    await loginAs(page, OWNER, `/listings/${id}/live`)
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await expect(page.getByTestId('open-profit')).toHaveCount(0)

    await page.goto(`/listings/${id}/profit`)
    await expect(page.getByRole('heading', { name: 'Profit is not on for this brand' })).toBeVisible()
    await expectNoAlert(page)

    await page.goto('/settings')
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await expect(page.getByRole('link', { name: 'Fee tables' })).toHaveCount(0)
    await page.goto('/settings/fees')
    await expect(page.getByRole('heading', { name: 'Fee tables are not on for this brand' })).toBeVisible()
    await expectNoAlert(page)
    expect(hits).toEqual([])

    const api = await page.request.get('/api/v1/profit/fee-tables', { headers: auth(token) })
    expect(api.status()).toBe(501)
    expect((await api.json()).error.type).toBe('NOT_IMPLEMENTED')
  })

  test('on: Settings lists Fee tables, and the pages open with no error and no invented money', async ({ page }) => {
    test.setTimeout(120_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.profit_enabled !== true, 'profit_enabled is off for this brand')
    const id = await anyListing(page.request, token)

    await loginAs(page, OWNER, '/settings')
    // Fee tables sits in the Advanced group, closed on /settings.
    await page.getByTestId('settings-advanced').click()
    await page.getByRole('link', { name: 'Fee tables' }).click()
    await expect(page).toHaveURL(/\/settings\/fees$/)
    await expect(page.getByRole('heading', { name: 'Fee tables' }).first()).toBeVisible()
    await expectNoAlert(page)

    await page.goto(`/listings/${id}/profit`)
    await expect(page.getByRole('heading', { level: 1, name: 'Profit check' })).toBeVisible()
    // Nothing is checked yet, so no money figure is on the page.
    await expect(page.getByTestId('profit-empty')).toBeVisible()
    await expect(page.getByTestId('profit-result')).toHaveCount(0)
    await expectNoAlert(page)

    // The listing's Live page links to it.
    await page.goto(`/listings/${id}/live`)
    await expect(page.getByTestId('open-profit')).toBeVisible()
  })
})
