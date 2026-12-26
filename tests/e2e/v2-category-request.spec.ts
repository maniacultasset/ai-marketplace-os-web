import { randomUUID } from 'node:crypto'
import type { APIRequestContext, Page } from '@playwright/test'
import { expect, loginAs, test, USERS } from './fixtures'
import { auth, expectNoAlert, RUN, session, V2, watchApi } from './v2-support'

/**
 * A category that is not in the list, on the add form. Live backend, no mocks.
 *
 * Three states of the server, read before each test:
 *  - own words (GET /catalog/categories lists `other_clothing` with `enabled: true`): "Use ‘tank
 *    tops’" saves the seller's words with the product, and the request box is gone;
 *  - requests only (capabilities.category_requests_enabled): "My category isn’t here" opens a box
 *    that sends the words to Kuinn;
 *  - neither: "My category isn’t here" shows a note, and nothing is sent.
 * An older backend does not list the row, so the own words test skips there.
 *
 * Writes: one product (own words) or one category request row, both carrying the run id.
 * Tenant: Acme Apparel (operator, who may add products).
 */

const OPERATOR = USERS.acme.operator

/** The backend offers the seller's own words to this brand. */
async function ownWordsOn(request: APIRequestContext, token: string): Promise<boolean> {
  const res = await request.get('/api/v1/catalog/categories', { headers: auth(token) })
  expect(res.ok(), await res.text()).toBe(true)
  const { items } = (await res.json()) as { items: { category: string; enabled: boolean }[] }
  return items.some((c) => c.category === 'other_clothing' && c.enabled)
}

async function openCategories(page: Page) {
  await page.getByTestId('g-category-trigger').click()
}

async function pickNotListed(page: Page) {
  await openCategories(page)
  await page.getByTestId('category-not-listed').click()
  await expect(page.getByTestId('g-category-not-listed-note')).toBeVisible()
}

test.describe('V2 category request', V2, () => {
  test('own words: typed words become the category and are saved with the product', async ({ page }) => {
    const { token } = await session(page.request, OPERATOR)
    test.skip(!(await ownWordsOn(page.request, token)), 'this backend does not offer own words to this brand')
    const sku = `OWN-${RUN}`.slice(0, 40)

    await loginAs(page, OPERATOR, '/add/guided')
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill(`Ribbed tank top ${RUN}`)
    await page.getByTestId('sku-change').click()
    await page.getByRole('textbox', { name: 'SKU', exact: true }).fill(sku)
    await openCategories(page)
    await expect(page.getByTestId('category-not-listed')).toHaveCount(0)
    const search = page.getByRole('combobox', { name: 'Categories' })

    // A listed category written another way is that category, never a dead end.
    await search.fill('T shirts')
    await expect(page.getByRole('option')).toHaveText(['T-shirts'])

    // One letter is no category: the field says how to write it.
    await search.fill('t')
    await page.getByTestId('category-own-words').click()
    await expect(page.getByText('Use at least 2 letters or numbers, for example tank tops.')).toBeVisible()

    await page.getByTestId('g-category-trigger').click()
    await search.fill('tank tops')
    await expect(page.getByTestId('category-own-words')).toHaveText('Use ‘tank tops’')
    await page.getByTestId('category-own-words').click()
    await expect(page.getByTestId('g-category-trigger')).toHaveText('Tank tops')
    await expect(page.getByTestId('g-category-request')).toHaveCount(0)

    const saved = page.waitForResponse((r) => r.url().endsWith('/api/v1/products') && r.request().method() === 'POST')
    await page.getByTestId('guided-step').click()
    await page.getByTestId('guided-skip-rest').click()
    await page.getByTestId('guided-send').click()
    const res = await saved
    expect(res.status(), await res.text()).toBe(201)
    const product = (await res.json()) as { id: string; category: string; product_type: string }
    expect(product).toMatchObject({ category: 'other_clothing', product_type: 'tank_tops' })

    await page.goto(`/products/${product.id}`)
    await expect(page.getByTestId('product-category')).toHaveText('Tank tops')
    await expect(page.locator('body')).not.toContainText(/not confirmed|not available|other_clothing/i)
  })

  test('off: "My category isn’t here" shows the note, no input, and sends nothing', async ({ page }) => {
    const { token, caps } = await session(page.request, OPERATOR)
    test.skip(caps.category_requests_enabled === true, 'category_requests_enabled is on for this brand')
    test.skip(await ownWordsOn(page.request, token), 'own words replace the request box for this brand')
    const hits = watchApi(page, /^\/catalog\/category-requests/)

    await loginAs(page, OPERATOR, '/add/guided')
    await pickNotListed(page)
    await expect(page.getByTestId('g-category-request')).toHaveCount(0)
    await expectNoAlert(page)
    expect(hits).toEqual([])

    const api = await page.request.post('/api/v1/catalog/category-requests', {
      headers: { ...auth(token), 'Idempotency-Key': randomUUID() },
      data: { words: `e2e off ${RUN}`, product_id: null },
    })
    expect(api.status()).toBe(501)
    expect((await api.json()).error.type).toBe('NOT_IMPLEMENTED')
  })

  test('on: the seller’s words are sent once and the reply names what was saved', async ({ page }) => {
    const { token, caps } = await session(page.request, OPERATOR)
    test.skip(caps.category_requests_enabled !== true, 'category_requests_enabled is off for this brand')
    test.skip(await ownWordsOn(page.request, token), 'own words replace the request box for this brand')
    const words = `Nehru jackets e2e ${RUN}`

    await loginAs(page, OPERATOR, '/add/guided')
    await pickNotListed(page)
    const box = page.getByTestId('g-category-request')
    await expect(box).toBeVisible()
    await expect(box.getByTestId('g-category-request-hint')).toContainText('never used in AI prompts')
    await box.getByLabel('Tell us your category').fill(words)
    const sent = page.waitForResponse((r) => r.url().endsWith('/api/v1/catalog/category-requests') && r.request().method() === 'POST')
    await box.getByTestId('g-category-request-send').click()
    const res = await sent
    if (res.status() === 429) {
      // Too many requests today: a calm line, never a red alert.
      await expect(box.getByTestId('g-category-request-refusal')).toBeVisible()
      await expectNoAlert(page)
      return
    }
    expect(res.status(), await res.text()).toBeLessThan(300)
    const body = (await res.json()) as { words: string }
    expect(body.words).toBe(words)
    await expect(box.getByTestId('g-category-request-status')).toHaveText(`Thanks. We saved “${words}”.`)
    await expect(box.getByTestId('g-category-request-send')).toHaveText('Sent')

    // The same words again send nothing new: the button reads Sent and is aria-disabled, and a
    // forced click on it still sends no request.
    const send = box.getByTestId('g-category-request-send')
    await expect(send).toHaveAttribute('aria-disabled', 'true')
    let again = 0
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/api/v1/catalog/category-requests')) again += 1
    })
    await send.click({ force: true })
    await page.waitForTimeout(500)
    expect(again).toBe(0)
    await expectNoAlert(page)
  })
})
