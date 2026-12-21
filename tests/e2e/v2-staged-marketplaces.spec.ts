import { randomUUID } from 'node:crypto'
import { expect, loginAs, test, USERS } from './fixtures'
import { auth, session, V2, type PageBody } from './v2-support'

/**
 * V2 Week 3: the staged marketplaces Myntra, Meesho and Nykaa. They are in the contract enum but
 * have no adapter, so Kuinn never connects, drafts or lists there, and never answers a 5xx.
 * Live backend, no mocks; no switch. Writes nothing (every call is refused).
 *
 * The waitlist rows on /marketplaces are covered by marketplaces-settings.spec.ts and the add
 * screens by products-add.spec.ts; this file holds the API refusals and the deep links. AJIO is
 * not in the contract enum, so it is not sent to the API here.
 *
 * Expected codes come from the backend's own tests: connect is 422 VALIDATION_FAILED
 * (ConnectRequest `_has_adapter`), the OAuth callback is 409 OAUTH_STATE_INVALID
 * (test_marketplaces_callback_api.py).
 */

const STAGED = ['myntra', 'meesho', 'nykaa'] as const

test.describe('V2 staged marketplaces', V2, () => {
  test('connect is refused with 422 for each staged marketplace, never a 5xx', async ({ page }) => {
    const { token } = await session(page.request, USERS.acme.owner)
    for (const marketplace of STAGED) {
      const res = await page.request.post('/api/v1/marketplaces/connect', { headers: auth(token), data: { marketplace } })
      expect(res.status(), `${marketplace}: ${await res.text()}`).toBe(422)
      expect((await res.json()).error.type).toBe('VALIDATION_FAILED')
    }
  })

  test('the OAuth callback for a staged marketplace is 409, never a redirect or a 5xx', async ({ page }) => {
    for (const marketplace of STAGED) {
      const res = await page.request.get(`/api/v1/marketplaces/${marketplace}/callback?state=e2e-${randomUUID()}&code=c`, { maxRedirects: 0 })
      expect(res.status(), marketplace).toBe(409)
      expect(res.headers()['location']).toBeUndefined()
      expect((await res.json()).error.type).toBe('OAUTH_STATE_INVALID')
    }
  })

  test('a draft for a staged marketplace is refused, never queued', async ({ page }) => {
    const { token } = await session(page.request, USERS.acme.owner)
    const p = await page.request.get('/api/v1/products?limit=1', { headers: auth(token) })
    const product = ((await p.json()) as PageBody<{ id: string }>).data[0]
    test.skip(!product, 'the demo seed has no products')
    for (const marketplace of STAGED) {
      const res = await page.request.post('/api/v1/listings/generate', {
        headers: { ...auth(token), 'Idempotency-Key': randomUUID() },
        data: { product_id: product!.id, marketplace, force_regenerate: false },
      })
      expect([422, 501], `${marketplace}: ${await res.text()}`).toContain(res.status())
    }
  })

  test('a staged marketplace in a deep link falls back to every marketplace', async ({ page }) => {
    const { caps } = await session(page.request, USERS.acme.owner)
    test.skip(caps.listing_health_enabled !== true, 'bulk review needs listing_health_enabled')
    const listings = page.waitForRequest((r) => r.url().includes('/api/v1/listings?'))
    await loginAs(page, USERS.acme.owner, '/listings/bulk?mp=meesho')
    const req = await listings
    expect(new URL(req.url()).searchParams.get('marketplace')).toBeNull()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  })
})
