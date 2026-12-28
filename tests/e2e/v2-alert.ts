import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { APIRequestContext } from '@playwright/test'
import { BACKEND_DIR, FAKE_MARKETPLACE_URL as FAKE } from './env'
import { expect } from './fixtures'
import { connectAmazon, fakeControl, noLiveListingReason, publishListing } from './v2-live'
import { auth, waitForJob, type Capabilities, type PageBody } from './v2-support'

/**
 * One real monitoring alert, "Buyers cannot buy this listing": a listing published on the fake
 * marketplace is buyable when first read, then loses BUYABLE and changes price, and the daily
 * monitor pass, run once now, raises the alert. The same steps as the monitor legs of the
 * backend's scripts/e2e/v2_acceptance.sh; no row is written by hand. The one exception is
 * `makeReadDue`, for v2-monitoring-path.spec.ts: it moves the time of a listing's next daily read to now.
 *
 * The second read comes from a catalog import: "Check status now" is one per listing per 5
 * minutes. So it needs monitoring, listing health and the catalog import on, the job worker,
 * E2E_FAKE_MARKETPLACE_URL, and E2E_BACKEND_DIR for the pass (`app.workers.oneshot`, on the
 * database that checkout's .env or an exported DATABASE_URL names: the one the API under test uses).
 */

export interface Alert {
  id: string
  listing_id: string
  message: string
  source: string
  error_code: string
  lifecycle: string
}

const PYTHON = BACKEND_DIR && path.join(BACKEND_DIR, '.venv/bin/python')

async function openAlerts(request: APIRequestContext, token: string, listingId?: string) {
  const res = await request.get(`/api/v1/monitoring/alerts?state=open&limit=50${listingId ? `&listing_id=${listingId}` : ''}`, { headers: auth(token) })
  expect(res.status()).toBe(200)
  const alerts = ((await res.json()) as PageBody<Alert>).data
  return alerts.find((a) => a.source === 'monitor' && a.error_code === 'LISTING_NOT_BUYABLE')
}

/** The daily pass is one job per account and UTC day; `daysOn` asks for the pass of a later day. */
const PASS = `import sys
from datetime import UTC, datetime, timedelta
from app.workers import oneshot
day = datetime.now(UTC) + timedelta(days=int(sys.argv[1]))
run = oneshot.TASKS["schedule_monitor_pass"]
oneshot.TASKS["schedule_monitor_pass"] = lambda: run(day)
sys.exit(oneshot.main(["schedule_monitor_pass"]))`

/** The listing's daily read is due now; the worker's own schedule picks it up within a minute. */
const DUE = `import asyncio, sys, uuid
from datetime import timedelta
from app.db.session import dispose_engine, unit_of_work
from app.repositories.listings import DbNow, ListingRepository
async def main():
    tenant, listing = map(uuid.UUID, sys.argv[1:])
    async with unit_of_work(tenant) as session:
        await ListingRepository(session, tenant).set_columns(listing, next_sync_at=DbNow(timedelta(0)))
    await dispose_engine()
asyncio.run(main())`

function backend(args: string[]) {
  execFileSync(PYTHON, args, {
    cwd: BACKEND_DIR,
    stdio: 'pipe',
    timeout: 60_000,
    env: {
      ...process.env,
      APP_ROLE: 'worker',
      // Only who gets a job is decided here; the worker checks the brand's switches again.
      LISTING_HEALTH_ENABLED: 'on',
      MONITORING_ENABLED: 'on',
      AMAZON_APP_ID: 'amzn1.sp.solution.REPLACE_ME',
      AMAZON_AUTHORIZE_URL: `${FAKE}/amazon/authorize`,
      AMAZON_LWA_TOKEN_URL: `${FAKE}/amazon/token`,
      FLIPKART_AUTHORIZE_URL: `${FAKE}/flipkart/authorize`,
      FLIPKART_TOKEN_URL: `${FAKE}/flipkart/token`,
    },
  })
}

/** The daily monitor pass, once and now: it queues one job per connected Amazon account. */
export const monitorOnce = (daysOn = 0) => backend(daysOn ? ['-c', PASS, String(daysOn)] : ['-m', 'app.workers.oneshot', 'schedule_monitor_pass'])
export const makeReadDue = (tenantId: string, listingId: string) => backend(['-c', DUE, tenantId, listingId])

/** Read the connected account again through a catalog import, and wait for it. */
async function importAccount(request: APIRequestContext, token: string, account: string) {
  const res = await request.post('/api/v1/listing-health/catalog-imports', {
    headers: { ...auth(token), 'Idempotency-Key': randomUUID() },
    data: { marketplace_account_id: account },
  })
  expect(res.status(), await res.text()).toBe(202)
  expect(await waitForJob(request, token, ((await res.json()) as { job_id: string }).job_id, 180_000), 'the catalog import').toBe('succeeded')
}

/** Why no alert can be made here, in words for test.skip; null when one can. */
export function noAlertReason(caps: Capabilities): string | null {
  const blocked = noLiveListingReason()
  if (blocked) return blocked
  if (caps.catalog_import_enabled !== true) return 'catalog_import_enabled is off'
  if (!PYTHON || !existsSync(PYTHON)) return 'E2E_BACKEND_DIR names no backend checkout with a .venv'
  return null
}

/**
 * The brand's open "cannot buy" alert: one an earlier run left, else a new one (about a minute).
 * `skip` says in words why none could be made. `token` is an Acme owner's.
 */
export async function monitoringAlert(request: APIRequestContext, token: string, caps: Capabilities): Promise<{ alert: Alert } | { skip: string }> {
  const earlier = await openAlerts(request, token)
  if (earlier) return { alert: earlier }
  const blocked = noAlertReason(caps)
  if (blocked) return { skip: `no monitoring alert in this brand, and none can be made: ${blocked}` }

  const account = await connectAmazon(request)
  const live = await publishListing(request, 'V2M')
  // Amazon stops selling it and its price moves; the import reads the account again.
  await fakeControl(request, {
    spapi_get: { [live.sku]: 'discoverable' },
    spapi_offer: { [live.sku]: '549.00' },
    spapi_catalog_listings: { rows: [{ sku: live.sku, status: 'Active', item_name: 'E2E V2M Kurta Set', price: '549.00' }] },
  })
  await importAccount(request, token, account)

  monitorOnce()
  let alert: Alert | undefined
  await expect(async () => {
    alert = await openAlerts(request, token, live.listingId)
    expect(alert, 'the monitor pass raised no alert (is E2E_BACKEND_DIR on the database of the API under test, and the worker running?)').toBeTruthy()
  }).toPass({ timeout: 90_000, intervals: [1_000, 2_000, 5_000] })
  return { alert: alert! }
}
