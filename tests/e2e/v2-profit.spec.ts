import { expect, loginAs, recordPosts, test, USERS } from './fixtures'
import { auth, expectNoAlert, makeListing, onPhoneAs, session, V2 } from './v2-support'

/**
 * V2 Week 4: profit, on, tier A (/listings/{id}/profit and /settings/fees). The off state is in
 * v2-switches.spec.ts. Live backend, no mocks. Nothing is stored by a check.
 *
 * Switch: capabilities.profit_enabled alone (Listing Health may be off). Tier A: Kuinn holds no
 * fee numbers, so every fee table reads "Not set" and a check shows no money figure, never ₹0.
 *
 * Tenant: Acme Apparel. Each run makes its own draft.
 */

const OWNER = USERS.acme.owner
/** A rupee sign or an INR amount: neither may appear in a tier A result. */
const MONEY = /₹|INR\s*\d/

type ProfitOut = { fee_source: string; warnings?: string[] }

const TYPED = { price: '1599.50', mrp: '1499', cost: '400', shipping: '70', packaging: '0', gst: '5', returns: '7.5', ads: '10' }

test.describe('V2 profit', V2, () => {
  test('a check sends what was typed, in paise, and shows no money figure while no fee is set', async ({ page }) => {
    test.setTimeout(180_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.profit_enabled !== true, 'profit_enabled is off for this brand')
    const { listingId: id } = await makeListing(page.request, token, 'V2P')
    const posts = await recordPosts(page, '/profit/calculate')

    await loginAs(page, OWNER, `/listings/${id}/live`)
    await page.getByTestId('open-profit').click()
    await expect(page).toHaveURL(new RegExp(`/listings/${id}/profit`))
    await expect(page.getByTestId('profit-empty')).toBeVisible()

    // Nothing is filled in for the seller: an empty form is refused here, never sent as zero.
    await page.getByTestId('check-profit').click()
    await expect(page.getByTestId('profit-form')).toContainText('Enter selling price.')
    await expect(page.getByTestId('profit-form')).toContainText('Enter GST rate in percent.')
    await expect(page.getByTestId('profit-price')).toBeFocused()
    expect(await posts()).toEqual([])

    for (const [field, value] of Object.entries(TYPED)) await page.getByTestId(`profit-${field}`).fill(value)
    const answer = page.waitForResponse((r) => r.url().endsWith('/api/v1/profit/calculate') && r.request().method() === 'POST')
    await page.getByTestId('check-profit').click()
    const res = await answer
    expect(res.status()).toBe(200)
    const out = (await res.json()) as ProfitOut
    expect(await posts()).toEqual([
      {
        listing_id: id,
        price_paise: 159950,
        mrp_paise: 149900,
        cost_paise: 40000,
        shipping_paise: 7000,
        packaging_paise: 0,
        gst_bps: 500,
        return_bps: 750,
        ad_bps: 1000,
        target_margin_bps: null,
      },
    ])
    expect(out.fee_source).toBe('none')
    expect(out.warnings).toEqual(expect.arrayContaining(['fees_not_set', 'price_above_mrp']))
    const result = page.getByTestId('profit-result')
    await expect(result.getByTestId('fees-not-set')).toContainText('Fees not set')
    await expect(result.getByTestId('profit-notes')).toHaveText('Your selling price is above the MRP.')
    await expect(result).not.toContainText(MONEY)
    await expectNoAlert(page)

    // Another number: the old answer goes, so it never sits beside figures it is not about.
    await page.getByTestId('profit-price').fill('1299')
    await expect(result).toHaveCount(0)
    await expect(page.getByTestId('profit-empty')).toBeVisible()
  })

  test('every fee table reads Not set, as GET /profit/fee-tables says', async ({ page }) => {
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.profit_enabled !== true, 'profit_enabled is off for this brand')
    const res = await page.request.get('/api/v1/profit/fee-tables', { headers: auth(token) })
    expect(res.status()).toBe(200)
    const tables = ((await res.json()) as { data: { source: string }[] }).data

    await loginAs(page, OWNER, '/settings/fees')
    await expect(page.getByRole('heading', { name: 'Fee tables' }).first()).toBeVisible()
    if (tables.length === 0) await expect(page.getByTestId('fee-tables-empty')).toBeVisible()
    else {
      await expect(page.getByTestId('fee-table')).toHaveCount(tables.length)
      expect(tables.every((t) => t.source === 'not_set')).toBe(true)
      await expect(page.locator('[data-testid="fee-table"][data-set="true"]')).toHaveCount(0)
      await expect(page.getByTestId('fee-table-state').first()).toHaveText('Not set')
      await expect(page.getByTestId('fee-tables')).not.toContainText(MONEY)
    }
    await expectNoAlert(page)
  })

  test('a reviewer can run a check too, on a small phone with no sideways scroll', async ({ page, browser }) => {
    test.setTimeout(180_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.profit_enabled !== true, 'profit_enabled is off for this brand')
    const { listingId: id } = await makeListing(page.request, token, 'V2P')

    await onPhoneAs(browser, USERS.acme.reviewer, `/listings/${id}/profit`, async (p) => {
      for (const [field, value] of Object.entries(TYPED)) await p.getByTestId(`profit-${field}`).fill(value)
      await p.getByTestId('check-profit').click()
      await expect(p.getByTestId('fees-not-set')).toBeVisible()
      await expectNoAlert(p)
    })
  })
})
