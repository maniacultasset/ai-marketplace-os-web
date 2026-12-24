import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { apiLogin, expect, loginAs, test, USERS } from './fixtures'

/**
 * Pages whose columns and buttons once took all the room from the text beside them: the sidebar takes
 * 232px, so a window of 768 or 1024 leaves far less than a breakpoint says. Each page must fit its
 * window, keep its words readable, and never put a button over a title.
 */
const faults = (page: Page) =>
  page.evaluate(() => {
    const out = new Set<string>()
    const seen = (e: Element) => {
      const r = e.getBoundingClientRect()
      return r.width > 1 && r.height > 1 && e.checkVisibility({ visibilityProperty: true }) && !e.closest('.sr-only, [aria-hidden=true]')
    }
    const words = (e: Element) => (e.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 50)
    const root = document.querySelector('#main') ?? document.body
    if (document.scrollingElement!.scrollWidth > innerWidth + 1) out.add('the page scrolls sideways')
    if (root.scrollWidth > root.clientWidth + 1) out.add('the page area scrolls sideways')
    for (const pane of root.querySelectorAll<HTMLElement>('[data-slot=scroll-pane]:not(.scroll-row):not(.max-lg\\:scroll-row), aside')) {
      if (seen(pane) && getComputedStyle(pane).overflowX !== 'visible' && pane.scrollWidth > pane.clientWidth + 1) out.add(`a column scrolls sideways: "${words(pane)}"`)
    }
    // Text squeezed to a sliver: 100px or less, three words or more, on lines of about one word each.
    for (const e of root.querySelectorAll<HTMLElement>('h1, h2, h3, p, dd, dt, label, [data-slot=footer-bar] > div:first-child')) {
      const count = (e.textContent ?? '').trim().split(/\s+/).length
      if (!seen(e) || count < 3) continue
      const css = getComputedStyle(e)
      const inner = e.clientHeight - Number.parseFloat(css.paddingTop) - Number.parseFloat(css.paddingBottom)
      const lines = Math.round(inner / (Number.parseFloat(css.lineHeight) || 20))
      if (lines >= 3 && count / lines < 1.6 && e.getBoundingClientRect().width <= 100) out.add(`squeezed to ${Math.round(e.getBoundingClientRect().width)}px: "${words(e)}"`)
    }
    // A button over a title, or a title with no room at all.
    const buttons = [...root.querySelectorAll('button, a[data-slot=button]')].filter(seen)
    for (const b of buttons) {
      const card = b.closest('[data-slot=card], .rounded-card')
      if (card && !b.closest('.scroll-row, [class*=overflow-x-auto]') && b.getBoundingClientRect().right > card.getBoundingClientRect().right + 1) out.add(`"${words(b)}" runs out of its card`)
    }
    for (const h of root.querySelectorAll<HTMLElement>('h1, h2, h3')) {
      if (h.classList.contains('sr-only') || !h.textContent?.trim()) continue
      const a = h.getBoundingClientRect()
      if (a.height > 1 && a.width < 24) out.add(`no room for the title "${words(h)}"`)
      if (!seen(h)) continue
      for (const b of buttons) {
        if (b.contains(h) || h.contains(b) || b.closest('[data-slot=footer-bar], .sticky') || h.closest('.sticky')) continue
        const r = b.getBoundingClientRect()
        if (Math.min(a.right, r.right) - Math.max(a.left, r.left) > 2 && Math.min(a.bottom, r.bottom) - Math.max(a.top, r.top) > 2) out.add(`"${words(b)}" sits on "${words(h)}"`)
      }
    }
    return [...out]
  })

test('pages keep their words readable beside the sidebar', { tag: '@smoke' }, async ({ page }) => {
  test.setTimeout(240_000)
  const { access_token } = await apiLogin(page.request, USERS.acme.owner)
  const headers = { Authorization: `Bearer ${access_token}` }
  const sku = `E2E-NL-${randomUUID().slice(0, 8).toUpperCase()}`
  const made = await page.request.post('/api/v1/products', {
    headers,
    data: { sku, title: "Women's Printed Cotton Straight Kurta Set with Palazzo and Dupatta", category: 'tshirts', attributes: { color: 'Black', fabric_type: 'Cotton' } },
  })
  expect(made.status(), await made.text()).toBe(201)
  const product = ((await made.json()) as { id: string }).id
  const asked = await page.request.post('/api/v1/listings/generate', {
    headers: { ...headers, 'Idempotency-Key': randomUUID() },
    data: { product_id: product, marketplace: 'amazon', force_regenerate: false },
  })
  expect(asked.status(), await asked.text()).toBe(202)
  const { job_id: run, listing_id: listing } = (await asked.json()) as { job_id: string; listing_id: string }
  await expect(async () => {
    const job = (await (await page.request.get(`/api/v1/jobs/${run}`, { headers })).json()) as { status: string }
    expect(['succeeded', 'partial', 'failed']).toContain(job.status)
  }).toPass({ timeout: 60_000 })
  const pages = [
    '/home', '/products', `/products/${product}`, `/add/variants?product=${product}`, '/add', '/add/bulk', '/add/guided', '/imports/new',
    `/runs/${run}`, `/listings/${listing}/live`, `/listings/${listing}/health`, `/listings/${listing}/review`,
    '/brand', '/team', '/activity', '/marketplaces', '/analytics',
  ]
  await loginAs(page, USERS.acme.owner, '/home')
  const found: Record<string, string[]> = {}
  const landed = new Set<string>()
  for (const width of (process.env.WIDTHS ?? '1024,768,390').split(',').map(Number)) {
    await page.setViewportSize({ width, height: 800 })
    for (const path of pages) {
      await page.goto(path)
      await expect(page.locator('h1, h2').first()).toBeAttached()
      await page.waitForLoadState('networkidle')
      landed.add(`${path} -> ${new URL(page.url()).pathname}`)
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${path.replace(/[0-9a-f-]{36}/, 'id').replaceAll('/', '_')}-${width}.png` })
      const look = async (what: string) => {
        if (process.env.SHOTS && what !== path) await page.screenshot({ path: `${process.env.SHOTS}/${what.replaceAll(/[ /]/g, '_')}-${width}.png` })
        await expect.poll(() => faults(page), { timeout: 1_500 }).toEqual([]).catch(async () => {
          found[`${what.replace(/[0-9a-f-]{36}/, 'id')} at ${width}px`] = await faults(page)
        })
      }
      if (path === '/imports/new') await page.locator('input[type=file]').first().setInputFiles({ name: 'summer-collection-2027-kurta-sets.csv', mimeType: 'text/csv', buffer: Buffer.from('sku,title,category\nA-1,Kurta,kurta_sets\n') })
      await look(path)
      if (path !== '/add/guided') continue
      const sections = page.getByRole('navigation', { name: 'Sections' }).getByRole('button')
      for (let i = 1; i < (await sections.count()); i++) {
        await sections.nth(i).click()
        await expect(page.getByText(`Section ${i + 1} of`)).toBeVisible()
        await page.waitForTimeout(250) // the section fades in
        await look(`${path} section ${i + 1}`)
      }
    }
  }
  if (process.env.SHOTS) console.log([...landed].join('\n'))
  expect(found).toEqual({})
})
