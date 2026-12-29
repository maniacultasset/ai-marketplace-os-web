import path from 'node:path'
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import { SHOTS_DIR } from './env'
import { expect, loginAs, TENANTS, test, USERS } from './fixtures'
import { makeReadDue, noAlertReason } from './v2-alert'
import { connectAmazon, disconnectAmazon, fakeControl, publishListing, writesOf } from './v2-live'
import { auth, session, V2, type PageBody } from './v2-support'

/**
 * V2 Week 2: what was sent beside what the marketplace has, on the page of a live listing. The fake
 * marketplace changes one field on its own; the seller sees both values, asks for the sent one to go
 * out again, a second person approves, it is published, and only a new read that shows both sides
 * equal says "fixed". Needs what v2-alert.ts needs, and a fake marketplace that knows `spapi_edit`.
 *
 * Tenant: Acme Apparel.
 */

const { operator: OPERATOR, reviewer: REVIEWER } = USERS.acme
const WAIT = { timeout: 150_000, intervals: [1_000, 2_000, 5_000] }
const WIDTHS = [320, 390, 768, 1440]

interface Side { texts?: string[] }
interface Sent {
  state: string
  read_at?: string | null
  resend?: { state: string } | null
  items?: { fields?: { field: string; result: string; sent: Side; amazon: Side }[] }[]
}

const sentOf = async (request: APIRequestContext, token: string, id: string) => {
  const res = await request.get(`/api/v1/monitoring/listings/${id}/sent`, { headers: auth(token) })
  expect(res.status()).toBe(200)
  return (await res.json()) as Sent
}
const fieldOf = (s: Sent, field: string) => s.items?.[0]?.fields?.find((f) => f.field === field)

const lastRead = async (request: APIRequestContext, token: string, id: string) => {
  const res = await request.get('/api/v1/monitoring/listings?limit=50', { headers: auth(token) })
  expect(res.status()).toBe(200)
  return ((await res.json()) as PageBody<{ listing_id: string; answer?: { last_read_at?: string | null } | null }>).data.find((r) => r.listing_id === id)?.answer?.last_read_at
}

/** The worker's own daily read of the listing runs now, and is over. */
async function readNow(request: APIRequestContext, token: string, id: string) {
  const before = await lastRead(request, token, id)
  makeReadDue(TENANTS.acme.id, id)
  await expect(async () => {
    const now = await lastRead(request, token, id)
    expect(now && now !== before, 'the daily read has not run').toBe(true)
  }).toPass(WAIT)
}

/** What the comparison has for one field once it is of now. */
async function expectField(request: APIRequestContext, token: string, id: string, field: string, result: string, theirs?: string) {
  const now = await sentOf(request, token, id)
  const f = fieldOf(now, field)
  expect([now.state, f?.result, theirs === undefined || f?.amazon.texts?.[0] === theirs]).toEqual(['compared', result, true])
}

const card = (page: Page) => page.getByTestId('sent-card')
const DIALOG = '[role=dialog]'

/** Fits every width: no sideways scroll, no text cut off in `root`, and on a phone each button is 44 px high. */
async function fits(page: Page, name: string, root: string) {
  const before = page.viewportSize()!
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 })
    const at = page.locator(root)
    await at.scrollIntoViewIfNeeded()
    await expect(async () => {
      const found = await at.evaluate((el, phone) => {
        const shown = [...el.querySelectorAll<HTMLElement>('*')].filter((e) => e.clientWidth > 1 || e.getBoundingClientRect().width > 1) // not the 1 px boxes only a screen reader reads
        const box = el.getBoundingClientRect()
        return {
          sideways: document.documentElement.scrollWidth > window.innerWidth,
          cut: shown.filter((e) => e.getBoundingClientRect().right > box.right + 1 || (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible')).map((e) => e.outerHTML.slice(0, 120)),
          low: phone ? shown.filter((e) => e.matches('button:not([role=checkbox]), a') && e.getBoundingClientRect().height < 43.5).map((e) => `${e.textContent} ${e.getBoundingClientRect().height}`) : [],
        }
      }, width < 640)
      expect(found, `${name} at ${width}`).toEqual({ sideways: false, cut: [], low: [] })
    }).toPass({ timeout: 5_000 })
    if (SHOTS_DIR) {
      const file = path.join(SHOTS_DIR, `${name}-${width}.png`)
      await (root === DIALOG ? page.screenshot({ path: file }) : at.screenshot({ path: file }))
    }
  }
  await page.setViewportSize(before)
}

async function memberAt(browser: Browser, email: string, to: string) {
  const context = await browser.newContext()
  const page = await context.newPage()
  await loginAs(page, email, to)
  return { page, close: () => context.close() }
}

/** Skips when no live listing can be compared here; else the operator's token, with Amazon connected. */
async function begin(page: Page) {
  const { token, caps } = await session(page.request, OPERATOR)
  test.skip(caps.monitoring_enabled !== true, 'monitoring_enabled is off for this brand')
  const blocked = noAlertReason(caps)
  test.skip(!!blocked, blocked ?? '')
  await connectAmazon(page.request)
  return token
}

test.describe('V2 what was sent and what the marketplace has', V2, () => {
  test.afterAll(async ({ request }) => {
    await disconnectAmazon(request)
  })

  test('the marketplace changes one field: the seller sees both values', async ({ page }) => {
    test.setTimeout(400_000)
    const token = await begin(page)
    const THEIRS = 'A title the marketplace wrote'
    // Before the first read: the comparison never needs an earlier good one.
    const { listingId: id, title } = await publishListing(page.request, 'V2D', '499.00', (sku) => fakeControl(page.request, { spapi_edit: { [sku]: { item_name: THEIRS } } }))
    await expectField(page.request, token, id, 'content.title', 'different', THEIRS)

    await loginAs(page, OPERATOR, `/listings/${id}/live`)
    await expect(card(page).getByTestId('sent-line')).toHaveText('1 field is different on Amazon.')
    const row = card(page).getByTestId('sent-row')
    await expect(row).toHaveCount(1)
    await expect(row).toContainText(title)
    await expect(row).toContainText(THEIRS)
    // Each value on its own side: the seller must not take one for the other.
    const f = fieldOf(await sentOf(page.request, token, id), 'content.title')!
    expect([f.sent.texts, f.amazon.texts]).toEqual([[title], [THEIRS]])
    await fits(page, 't63-both-values', '[data-testid=sent-card]')
  })

  test('send again, approve, publish: "fixed" only once a new read shows both sides equal', async ({ page, browser }) => {
    test.setTimeout(900_000)
    const token = await begin(page)
    const THEIRS = 'A description the marketplace wrote.'
    const OTHER = 'Another description the marketplace wrote.'
    const write = (sku: string, text: string) => fakeControl(page.request, { spapi_edit: { [sku]: { product_description: text } } })
    const { listingId: id, sku } = await publishListing(page.request, 'V2F', '499.00', (s) => write(s, THEIRS))
    await expectField(page.request, token, id, 'content.description', 'different', THEIRS)
    const outcome = card(page).getByTestId('sent-outcome')
    const way = card(page).getByTestId('sent-resend')
    const live = `/listings/${id}/live`

    /** Ask, approve by a second person, publish: all on the screens. */
    const sendAgain = async (round: number) => {
      const writes = (await writesOf(page.request, sku)).length
      await card(page).getByRole('button', { name: 'Send my version again' }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toContainText('Nothing goes out now.')
      await expect(dialog).toContainText('Description')
      await expect(dialog).toContainText('The price is not sent.')
      if (round === 1) await fits(page, 't68-1-ask', DIALOG)
      await dialog.getByRole('button', { name: 'Ask to send again' }).click()
      await expect(way).toContainText('Waiting for approval. Nothing is sent yet.')
      await expect(way).toContainText('An owner or reviewer can approve it.')
      await expect(card(page).getByRole('button', { name: 'Send my version again' })).toHaveCount(0)
      await expect(outcome).toHaveCount(0)
      expect((await writesOf(page.request, sku)).length, 'asking sent something').toBe(writes)
      if (round === 1) await fits(page, 't68-2-waiting', '[data-testid=sent-card]')

      const reviewer = await memberAt(browser, REVIEWER, live)
      await card(reviewer.page).getByRole('link', { name: 'Review and approve' }).click()
      await reviewer.page.getByTestId('approve').click()
      await expect(reviewer.page.getByText('Approved for Amazon.', { exact: true })).toBeVisible()
      await reviewer.close()
      expect((await writesOf(page.request, sku)).length, 'approving sent something').toBe(writes)

      await page.goto(live)
      await expect(way).toContainText('Approved, but not sent yet.')
      if (round === 1) await fits(page, 't68-3-approved', '[data-testid=sent-card]')
      await way.getByRole('link', { name: 'Open and publish' }).click()
      await page.getByTestId('publish').click()
      await expect(async () => {
        // The one field that was chosen, and no price.
        expect((await writesOf(page.request, sku)).slice(writes)).toEqual([['product_description']])
        expect((await sentOf(page.request, token, id)).resend?.state).toBe('none')
      }).toPass(WAIT)
    }

    await loginAs(page, OPERATOR, live)
    await expect(card(page).getByTestId('sent-row')).toContainText(THEIRS)

    await test.step('it goes out, but the other text is still there: not fixed', async () => {
      await sendAgain(1)
      await write(sku, THEIRS)
      await readNow(page.request, token, id)
      await page.goto(live)
      // A read that finds nothing new proves nothing yet: the page still waits.
      await expect(card(page).getByTestId('sent-line')).toBeVisible()
      await expect(card(page)).not.toContainText('Fixed')
      expect((await sentOf(page.request, token, id)).state).toBe('waiting')
      await fits(page, 't68-4-not-seen-yet', '[data-testid=sent-card]')
    })

    await test.step('the marketplace writes yet another text: the seller is told, not fixed', async () => {
      await write(sku, OTHER)
      await readNow(page.request, token, id)
      await expectField(page.request, token, id, 'content.description', 'different', OTHER)
      await page.goto(live)
      await expect(card(page).getByTestId('sent-row')).toContainText(OTHER)
      await expect(outcome).toHaveText('Your version went out again, but Amazon still shows something else for Description.')
      await expect(card(page)).not.toContainText('Fixed')
      await fits(page, 't68-5-still', '[data-testid=sent-card]')
    })

    await test.step('it goes out once more and stays: fixed, with the time of the read', async () => {
      await sendAgain(2)
      await readNow(page.request, token, id)
      await expectField(page.request, token, id, 'content.description', 'same')
      await page.goto(live)
      await expect(outcome).toHaveText(/^Fixed, seen at \d\d:\d\d today\. Amazon shows your version of Description\.$/)
      await expect(card(page).getByTestId('sent-row')).toHaveCount(0)
      await expect(card(page)).not.toContainText(OTHER)
      await fits(page, 't68-6-fixed', '[data-testid=sent-card]')
    })
  })
})
