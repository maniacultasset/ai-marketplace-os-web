import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expect, loginAs, test, USERS } from './fixtures'
import { auth, expectNoAlert, RUN, session, V2, watchApi } from './v2-support'

/**
 * V2 Week 3: "My category isn’t here" on the guided add form, and the seller's own words sent
 * with POST /catalog/category-requests. Live backend, no mocks. The product is never saved.
 *
 * Switch: capabilities.category_requests_enabled. Off: the note shows and no input, and nothing
 * is sent. On: the words are sent once and the reply says what was saved. The on test writes
 * one category request row (words carry the run id).
 *
 * Tenant: Acme Apparel (operator, who may add products).
 */

const OPERATOR = USERS.acme.operator

async function pickNotListed(page: Page) {
  await page.getByRole('button', { name: /^Category/ }).click()
  await page.getByTestId('g-category-trigger').click()
  await page.getByTestId('category-not-listed').click()
  await expect(page.getByTestId('g-category-not-listed-note')).toBeVisible()
}

test.describe('V2 category request', V2, () => {
  test('off: "My category isn’t here" shows the note, no input, and sends nothing', async ({ page }) => {
    const { token, caps } = await session(page.request, OPERATOR)
    test.skip(caps.category_requests_enabled === true, 'category_requests_enabled is on for this brand')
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
    const { caps } = await session(page.request, OPERATOR)
    test.skip(caps.category_requests_enabled !== true, 'category_requests_enabled is off for this brand')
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
