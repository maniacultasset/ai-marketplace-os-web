import type { Page } from '@playwright/test'
import { apiLogin, expect, loginAs, test, USERS } from './fixtures'

/**
 * Rows of controls (tabs, filters, steps) on the real pages, with scrollbars that take space as they do
 * on Windows and on a Mac with a mouse: no bar on a row, and no choice cut off unless the row says there
 * is more (`scrollRow`). The Inbox tabs were covered by two bars at 478, 201 and 537 items (24 Dec 2026).
 */
const PAGES = ['/inbox', '/products', '/marketplace-listings', '/listings/bulk', '/analytics', '/settings', '/monitoring']

/**
 * Bars that take 11px on every computer. macOS lays them over the page unless a mouse is plugged in, so
 * the real ones would make this test pass or fail by the desk it runs on.
 */
const showBars = () =>
  addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = '* { scrollbar-width: auto !important; scrollbar-color: auto !important } ::-webkit-scrollbar { width: 11px; height: 11px }'
    document.head.append(style)
  })

/** Every fault on the page, in words; empty when each row is right. */
const faults = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = []
    const px = (v: string) => Number.parseFloat(v) || 0
    for (const row of document.querySelectorAll<HTMLElement>('[role=radiogroup], [role=tablist], .scroll-row')) {
      const box = row.getBoundingClientRect()
      if (!box.width) continue
      const name = row.getAttribute('aria-label') ?? row.className.slice(0, 40)
      for (let up = row.parentElement; up; up = up.parentElement) {
        if (getComputedStyle(up).overflowX === 'visible') continue
        if (box.right > up.getBoundingClientRect().right + 1) out.push(`${name}: the row runs out of its box`)
        break
      }
      const css = getComputedStyle(row)
      const bar = row.offsetHeight - row.clientHeight - px(css.borderTopWidth) - px(css.borderBottomWidth)
      if (bar > 0) out.push(`${name}: a ${bar}px scrollbar`)
      const more = row.hasAttribute('data-more-start') || row.hasAttribute('data-more-end')
      for (const c of row.querySelectorAll<HTMLElement>('[role=radio], [role=tab], a, button')) {
        const r = c.getBoundingClientRect()
        if (r.width && !more && (r.left < box.left - 1 || r.right > box.right + 1)) out.push(`${name}: "${c.textContent}" is cut`)
        if (r.width && (r.top < box.top - 1 || r.bottom > box.bottom + 1)) out.push(`${name}: "${c.textContent}" is cut in height`)
      }
    }
    if (document.scrollingElement!.scrollWidth > innerWidth + 1) out.push('the page scrolls sideways')
    return out
  })

test('no scrollbar covers a row of controls, and no choice is cut off', { tag: '@smoke' }, async ({ page }) => {
  test.setTimeout(180_000)
  await page.addInitScript(showBars)
  await apiLogin(page.request, USERS.acme.owner)
  // The counts of a busy brand; everything else is the backend's own answer.
  await page.route('**/api/v1/home/summary*', async (route) => {
    const res = await route.fetch()
    const body = (await res.json()) as { inbox: object }
    await route.fulfill({ response: res, json: { ...body, inbox: { ...body.inbox, open_items: 478, questions: 201, issues: 537 } } })
  })
  // A short list with every row loaded is counted instead of the summary: say there are more pages.
  await page.route(/\/api\/v1\/issues\?/, async (route) => {
    const res = await route.fetch()
    const body = (await res.json()) as { page: object }
    await route.fulfill({ response: res, json: { ...body, page: { ...body.page, has_more: true, next_cursor: 'more' } } })
  })
  await loginAs(page, USERS.acme.owner, '/inbox')

  const bar = await page.evaluate(() => {
    const box = document.createElement('div')
    box.style.cssText = 'position:absolute;width:80px;height:80px;overflow:scroll'
    document.body.append(box)
    const taken = box.offsetWidth - box.clientWidth
    box.remove()
    return taken
  })
  expect(bar, 'scrollbars must take space, or this test proves nothing').toBeGreaterThan(0)

  const found: Record<string, string[]> = {}
  for (const width of [1470, 1024, 800, 390]) {
    await page.setViewportSize({ width, height: 745 })
    for (const path of PAGES) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
      if (path === '/inbox') await expect(page.getByRole('radio', { name: /^All issues\s*537$/ })).toBeVisible()
      // Rows and counts arrive with the data: an empty page has no faults.
      await page.waitForLoadState('networkidle')
      await expect.poll(() => faults(page), { timeout: 4_000 }).toEqual([]).catch(async () => {
        found[`${path} at ${width}px`] = await faults(page)
      })
    }
  }
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  expect(found).toEqual({})
})
