import { randomUUID } from 'node:crypto'
import type { APIRequestContext } from '@playwright/test'
import { expect, loginAs, test, USERS } from './fixtures'
import { auth, expectNoAlert, makeListing, session, V2, waitForScan, watchApi, type PageBody, type Scan } from './v2-support'

/**
 * V2 Week 1: Listing Health (scan one, the report, the draft score card on Review), Fix with
 * Kuinn, and Scan selected on the bulk review screen. Live backend, stub AI engine, no mocks.
 *
 * Switches: capabilities.listing_health_enabled (and listing_health_fixes_enabled for the fix).
 * Off: the specs check the calm "not on" pages and the 501s. On: they need the job worker
 * running (scans and fixes are jobs). A scan of a fresh draft may honestly end `unavailable`;
 * the report and score card checks then switch to that state. The fix runs only on a
 * succeeded report with an issue at Medium or above; otherwise it checks the calm "no change"
 * block. Nothing here approves or publishes (Fix stops at "Open Review"). "Put the earlier text back"
 * needs a fix that was sent and checked live before the run; without one its test is skipped. There a
 * reviewer sends the rollback back, so nothing of it goes out either.
 *
 * Tenant: Acme Apparel (owner). Each run makes its own product and draft (stub AI).
 */

const OWNER = USERS.acme.owner

type Report = { issues?: unknown[] }
type Shared = { listingId: string; title: string; scan: Scan | null }

/** One fresh draft per worker, reused by the tests below; `scan` is set once a scan has ended. */
let shared: Promise<Shared> | null = null
function sharedListing(request: APIRequestContext, token: string) {
  shared ??= makeListing(request, token, 'V2H').then((l) => ({ listingId: l.listingId, title: l.title, scan: null }))
  return shared
}

/** A finished scan of the shared listing, through the API when the UI test has not made one. */
async function scannedListing(request: APIRequestContext, token: string) {
  const s = await sharedListing(request, token)
  if (s.scan) return s
  const res = await request.post('/api/v1/listing-health/scans', {
    headers: { ...auth(token), 'Idempotency-Key': randomUUID() },
    data: { targets: [{ listing_id: s.listingId }] },
  })
  if (res.status() !== 202) return null
  const queued = ((await res.json()) as PageBody<Scan>).data[0]!
  s.scan = await waitForScan(request, token, queued.id)
  return s
}

test.describe('V2 listing health: off', V2, () => {
  test('health page, review card, bulk review and the scan routes are off while the switch is off', async ({ page }) => {
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.listing_health_enabled === true, 'listing_health_enabled is on for this brand')
    const res = await page.request.get('/api/v1/listings?limit=1', { headers: auth(token) })
    const listing = ((await res.json()) as PageBody<{ id: string }>).data[0]
    test.skip(!listing, 'the demo seed has no listings')
    const hits = watchApi(page, /^\/listing-health\//)

    await loginAs(page, OWNER, `/listings/${listing!.id}/health`)
    await expect(page.getByRole('heading', { name: 'Listing health is not on for this brand' })).toBeVisible()
    await expectNoAlert(page)

    await page.goto(`/listings/${listing!.id}/review`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByTestId('draft-score-card')).toHaveCount(0)
    await expect(page.getByTestId('draft-not-scanned')).toHaveCount(0)

    await page.goto('/listings/bulk')
    await expect(page.getByRole('heading', { name: 'Bulk review is not on for this brand' })).toBeVisible()
    expect(hits).toEqual([])

    const api = await page.request.get(`/api/v1/listing-health/scans?listing_id=${listing!.id}`, { headers: auth(token) })
    expect(api.status()).toBe(501)
    expect((await api.json()).error.type).toBe('NOT_IMPLEMENTED')
  })
})

test.describe('V2 listing health: scan and report', V2, () => {
  test('Scan now on a fresh draft ends in a report or a calm state, as the API says', { tag: '@smoke' }, async ({ page }) => {
    test.setTimeout(240_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.listing_health_enabled !== true, 'listing_health_enabled is off for this brand')
    const s = await sharedListing(page.request, token)
    test.skip(!!s.scan, 'the shared listing was already scanned in this worker')

    // A draft may already hold a scan from when it was written (creation_gate).
    const before = await page.request.get(`/api/v1/listing-health/scans?listing_id=${s.listingId}`, { headers: auth(token) })
    expect(before.status()).toBe(200)
    const earlier = ((await before.json()) as PageBody<Scan>).data.length

    await loginAs(page, OWNER, `/listings/${s.listingId}/health`)
    await expect(page.getByRole('heading', { level: 1, name: 'Listing health' })).toBeVisible()
    if (earlier === 0) {
      await expect(page.getByTestId('not-scanned')).toBeVisible()
      await expect(page.getByTestId('scan-now')).toHaveText(/Scan now/)
    } else await expect(page.getByTestId('scan-now')).toHaveText(/Scan again/)
    const started = page.waitForResponse((r) => r.url().endsWith('/api/v1/listing-health/scans') && r.request().method() === 'POST')
    await page.getByTestId('scan-now').click()
    const res = await started
    if (res.status() !== 202) {
      // Today's scan allowance or AI paused is a state, not a fault.
      await expect(page.getByTestId('scan-start-calm')).toBeVisible()
      await expectNoAlert(page)
      test.skip(true, `the scan could not start (${res.status()}): allowance used or AI paused`)
    }
    expect(res.status()).toBe(202)
    const queued = ((await res.json()) as PageBody<Scan>).data[0]!
    const scan = await waitForScan(page.request, token, queued.id)
    s.scan = scan

    if (scan.status === 'succeeded') {
      await expect(page.getByTestId('score-summary').first()).toBeVisible({ timeout: 30_000 })
      const issues = (scan.report as Report | null)?.issues ?? []
      await expect(page.getByTestId('fix-list').getByTestId('issue-card')).toHaveCount(issues.length)
      await expect(page.getByTestId('compliance-panel')).toBeVisible()
      await expect(page.getByTestId('health-history')).toBeVisible()
      await expect(page.getByTestId('scan-now')).toHaveText(/Scan again/)
    } else if (scan.status === 'unavailable') {
      await expect(page.getByTestId('scan-unavailable')).toBeVisible({ timeout: 30_000 })
    } else {
      await expect(page.getByTestId('scan-failed')).toBeVisible({ timeout: 30_000 })
    }
    await expectNoAlert(page)
  })

  test('a scanned listing shows its score card on Review and the same report on its health page', async ({ page }) => {
    test.setTimeout(240_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.listing_health_enabled !== true, 'listing_health_enabled is off for this brand')
    const s = await scannedListing(page.request, token)
    test.skip(!s, 'the scan could not start (allowance used or AI paused)')

    await loginAs(page, OWNER, `/listings/${s!.listingId}/review`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    if (s!.scan!.status === 'succeeded') {
      const card = page.getByTestId('draft-score-card')
      await expect(card).toBeVisible()
      await expect(card.getByTestId('score-summary')).toBeVisible()
      await card.getByTestId('open-health').click()
      await expect(page).toHaveURL(new RegExp(`/listings/${s!.listingId}/health`))
      await expect(page.getByTestId('fix-list')).toBeVisible()
      const history = page.getByTestId('health-history')
      await history.getByRole('heading', { name: 'History' }).click()
      await expect(history.getByRole('listitem').first()).toBeVisible()
      // On a phone the button of the fix card sits under its text, so the text keeps the full width.
      await page.setViewportSize({ width: 390, height: 844 })
      const panel = page.getByTestId('fix-panel')
      const button = panel.getByTestId('fix-with-kuinn')
      if (await button.count()) {
        const sub = panel.getByRole('heading', { name: 'Fix with Kuinn' }).locator('xpath=following-sibling::p')
        await expect.poll(async () => (await button.boundingBox())!.y - (await sub.boundingBox())!.y - (await sub.boundingBox())!.height).toBeGreaterThanOrEqual(0)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    } else {
      // No usable report: Review stays as in V1, with no score.
      await expect(page.getByTestId('draft-score-card')).toHaveCount(0)
    }
    await expectNoAlert(page)
  })
})

test.describe('V2 Fix with Kuinn', V2, () => {
  test('ask for a fix on the stub engine and see where it ended', { tag: '@smoke' }, async ({ page }) => {
    test.setTimeout(300_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.listing_health_enabled !== true, 'listing_health_enabled is off for this brand')
    const s = await scannedListing(page.request, token)
    test.skip(!s, 'the scan could not start (allowance used or AI paused)')
    test.skip(s!.scan!.status !== 'succeeded', `the scan ended ${s!.scan!.status}, so there is no report to fix`)

    await loginAs(page, OWNER, `/listings/${s!.listingId}/health`)
    const panel = page.getByTestId('fix-panel')
    await expect(panel).toBeVisible()

    if (caps.listing_health_fixes_enabled !== true) {
      await expect(panel.getByTestId('fix-not-available')).toBeVisible()
      await expect(page.getByTestId('fix-with-kuinn')).toHaveCount(0)
      const api = await page.request.post(`/api/v1/listing-health/scans/${s!.scan!.id}/fix`, {
        headers: { ...auth(token), 'Idempotency-Key': randomUUID() },
      })
      expect([409, 501]).toContain(api.status())
      expect((await api.json()).error.type).toBe('NOT_IMPLEMENTED')
      await expectNoAlert(page)
      return
    }

    const button = page.getByTestId('fix-with-kuinn')
    if ((await button.count()) === 0) {
      // Nothing reaches Medium (or too little was checked): Kuinn proposes nothing, calmly.
      await expect(
        panel.locator('[data-testid="fix-no-change"], [data-testid="fix-not-graded"], [data-testid="fix-thin-data"], [data-testid="fix-compliance-unmeasured"]'),
      ).toBeVisible()
      await expectNoAlert(page)
      test.skip(true, 'the stub report has no issue at Medium or above, so no fix is offered')
    }

    const asked = page.waitForResponse((r) => /\/api\/v1\/listing-health\/scans\/[^/]+\/fix$/.test(r.url()) && r.request().method() === 'POST')
    await button.click()
    const res = await asked
    if (res.status() !== 202) {
      // Stale, busy, not Kuinn's, wrong state, allowance used or AI paused: each is a calm block.
      await expect(
        panel.locator(
          '[data-testid="fix-stale"], [data-testid="fix-busy"], [data-testid="fix-not-kuinn"], [data-testid="fix-listing-state"], [data-testid="fix-nothing"], [data-testid="fix-budget"], [data-testid="fix-ai-paused"]',
        ),
      ).toBeVisible()
      await expectNoAlert(page)
      return
    }
    const out = (await res.json()) as { fix: { id: string } | null }
    if (!out.fix) {
      await expect(panel.getByTestId('fix-nothing')).toBeVisible()
      await expectNoAlert(page)
      return
    }

    // The fix moves on from Proposed by itself (the page polls); the API read says where it ended.
    const status = panel.getByTestId('fix-status')
    await expect(status).toBeVisible()
    await expect(async () => {
      const stalled = await panel.getByTestId('fix-stalled').count()
      if (stalled) return
      await expect(status).not.toHaveAttribute('data-state', 'proposed', { timeout: 1_000 })
    }).toPass({ timeout: 240_000, intervals: [2_000, 5_000] })
    const read = await page.request.get(`/api/v1/listing-health/fixes/${out.fix.id}`, { headers: auth(token) })
    expect(read.status()).toBe(200)
    const fix = (await read.json()) as { state: string }
    await expect(status).toHaveAttribute('data-state', fix.state)
    if (fix.state === 'validated') {
      // A checked fix goes to V1's approval: a link to Review, never Approve or Publish here.
      await expect(panel.getByTestId('fix-open-review')).toBeVisible()
      await expect(panel.getByRole('button', { name: /^(Approve|Publish|Send)/ })).toHaveCount(0)
    }
    // The four checks, or "no check results yet" when the fix stopped before a round.
    await expect(panel.locator('[data-testid="validation-results"], [data-testid="checks-pending"]').first()).toBeVisible()
    await expectNoAlert(page)
  })
})

test.describe('V2 put the earlier text back', V2, () => {
  test('asks first, follows the new change, and can be asked for again after a reviewer turned it down', async ({ page }) => {
    test.setTimeout(300_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.listing_health_enabled !== true || caps.listing_health_fixes_enabled !== true, 'listing health or its fixes are off for this brand')
    type Fix = { id: string; listing_id: string; state: string; rollback_of?: string | null; rolled_back_by?: string | null; after_version_id?: string | null }
    const list = await page.request.get('/api/v1/listing-health/fixes?limit=100', { headers: auth(token) })
    expect(list.status()).toBe(200)
    // Newest first: the page shows a listing's newest fix, so only that one counts.
    const newest = new Map<string, Fix>()
    for (const f of ((await list.json()) as PageBody<Fix>).data) if (!newest.has(f.listing_id)) newest.set(f.listing_id, f)
    const fix = [...newest.values()].find((f) => ['verified_live', 'verify_failed'].includes(f.state) && f.rollback_of === null)
    test.skip(!fix, 'no listing of this brand has a fix that was sent and checked live as its newest one')

    await loginAs(page, OWNER, `/listings/${fix!.listing_id}/health`)
    const panel = page.getByTestId('fix-panel')
    const button = panel.getByTestId('fix-rollback')
    await expect(button).toHaveText('Put the earlier text back')
    await button.click()
    const dialog = page.getByRole('alertdialog', { name: 'Put the earlier text back?' })
    await expect(dialog).toContainText('a person approves it first, and nothing is sent until then.')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(button).toBeFocused()

    await button.click()
    const asked = page.waitForResponse((r) => r.url().endsWith(`/api/v1/listing-health/fixes/${fix!.id}/rollback`) && r.request().method() === 'POST')
    await page.getByTestId('rollback-confirm').click()
    const res = await asked
    await expect(dialog).toHaveCount(0)
    expect(res.status()).toBe(202)
    const out = (await res.json()) as { fix: Fix }
    expect(out.fix.rollback_of).toBe(fix!.id)
    await expect(panel.getByTestId('rollback-note')).toBeVisible()
    const read = async (id: string) => (await (await page.request.get(`/api/v1/listing-health/fixes/${id}`, { headers: auth(token) })).json()) as Fix
    // Asking changes nothing about the change it undoes.
    expect((await read(fix!.id)).state).toBe(fix!.state)
    await expectNoAlert(page)

    // Its four checks run by themselves; then a reviewer turns it down.
    let back = await read(out.fix.id)
    await expect(async () => {
      back = await read(out.fix.id)
      expect(back.state).not.toBe('proposed')
    }).toPass({ timeout: 180_000, intervals: [2_000, 5_000] })
    // The earlier text has to pass them: a rollback the checks drop is one that never works.
    expect(back.state).toBe('validated')
    const reviewer = await session(page.request, USERS.acme.reviewer)
    const sentBack = await page.request.post('/api/v1/listings/approve', {
      headers: { ...auth(reviewer.token), 'Idempotency-Key': randomUUID() },
      data: { items: [{ listing_id: fix!.listing_id, listing_version_id: back.after_version_id, decision: 'reject', reason_code: 'off_brand_voice', feedback: 'Keep the newer text.' }] },
    })
    expect(sentBack.status()).toBe(200)
    expect((await read(out.fix.id)).state).toBe('rejected')
    // The change it would have undone is as it was, and does not read as undone.
    const kept = await read(fix!.id)
    expect([kept.state, kept.rolled_back_by]).toEqual([fix!.state, fix!.rolled_back_by])

    await page.reload()
    await expect(panel.getByTestId('rollback-note')).toContainText('It was not put back.')
    await panel.getByTestId('fix-rollback').click()
    const again = page.waitForResponse((r) => r.url().endsWith(`/api/v1/listing-health/fixes/${fix!.id}/rollback`) && r.request().method() === 'POST')
    await page.getByTestId('rollback-confirm').click()
    const second = await again
    // The marketplace still shows the change, so "already back" would be untrue. At most it needs a new scan.
    if (second.status() !== 202) {
      expect(((await second.json()) as { error: { type: string } }).error.type).toBe('STALE_VERSION')
      await expect(panel.getByTestId('rollback-refused')).toContainText('Scan again first')
    } else await expect(panel.getByTestId('rollback-note')).toContainText('This change puts back the text')
    await expectNoAlert(page)
  })
})

test.describe('V2 bulk review: Scan selected', V2, () => {
  test('Scan 1 from the bulk review screen shows the scan as it runs and its end, as the API says', async ({ page }) => {
    test.setTimeout(240_000)
    const { token, caps } = await session(page.request, OWNER)
    test.skip(caps.listing_health_enabled !== true, 'listing_health_enabled is off for this brand')
    const s = await sharedListing(page.request, token)

    await loginAs(page, OWNER, '/listings/bulk?status=all')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.getByRole('checkbox', { name: `Select ${s.title}` }).check()
    const scanButton = page.getByTestId('bulk-scan')
    await expect(scanButton).toHaveText('Scan 1')
    const started = page.waitForResponse((r) => r.url().endsWith('/api/v1/listing-health/scans') && r.request().method() === 'POST')
    await scanButton.click()
    const res = await started
    if (res.status() !== 202) {
      // Allowance used, AI paused or a reused key: each is a calm block, never the red banner.
      await expect(page.locator('[data-testid="scan-limit"], [data-testid="scan-ai-paused"], [data-testid="scan-key-reused"], [data-testid="scan-unavailable"]')).toBeVisible()
      await expectNoAlert(page)
      return
    }
    const queued = ((await res.json()) as PageBody<Scan>).data[0]!
    await expect(page.getByTestId('scan-result')).toBeVisible()
    await expect(page.getByTestId('scan-item')).toHaveCount(1)
    const scan = await waitForScan(page.request, token, queued.id)
    s.scan ??= scan
    const word = { succeeded: '1 scanned', unavailable: '1 could not read', failed: '1 did not finish' }[scan.status as 'succeeded' | 'unavailable' | 'failed']
    await expect(page.getByTestId('scan-headline')).toHaveText(`Scan selected: ${word}`, { timeout: 60_000 })
    await expect(page.getByTestId('scan-item').getByRole('link', { name: s.title })).toHaveAttribute('href', `/listings/${s.listingId}/health`)
    await expectNoAlert(page)
  })

  test('a reviewer can select rows but is not offered Scan', async ({ page }) => {
    const { token, caps } = await session(page.request, USERS.acme.reviewer)
    test.skip(caps.listing_health_enabled !== true, 'listing_health_enabled is off for this brand')
    const res = await page.request.get('/api/v1/listings?limit=1', { headers: auth(token) })
    test.skip(((await res.json()) as PageBody<unknown>).data.length === 0, 'no listing to select')
    await loginAs(page, USERS.acme.reviewer, '/listings/bulk?status=all')
    const row = page.getByRole('checkbox', { name: /^Select (?!all)/ }).first()
    await row.check()
    await expect(page.getByTestId('bulk-skips')).toBeAttached()
    await expect(page.getByTestId('bulk-scan')).toHaveCount(0)
  })
})
