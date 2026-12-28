import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test'
import { PASSWORD, resetRateLimits } from './env'

export const USERS = {
  acme: {
    owner: 'owner@acme.test',
    operator: 'operator@acme.test',
    reviewer: 'reviewer@acme.test',
    admin: 'admin@acme.test',
  },
  bharat: {
    owner: 'owner@bharat.test',
    operator: 'operator@bharat.test',
    reviewer: 'reviewer@bharat.test',
    admin: 'admin@bharat.test',
  },
} as const

export const TENANTS = {
  acme: { id: 'd1b7419f-71fb-5cb3-937c-b2d348056db4', name: 'Acme Apparel' },
  bharat: { id: 'f9bd53cc-df8a-5620-b126-014401ee39c6', name: 'Bharat Home' },
} as const

export interface Tokens {
  access_token: string
  refresh_token: string
  expires_in: number
}

/**
 * POST /auth/login through the dev proxy. Respects the 5/min-per-email limiter: on 429 it
 * resets the local limiter when possible, otherwise waits Retry-After, then retries.
 */
export async function apiLogin(request: APIRequestContext, email: string, password = PASSWORD): Promise<Tokens> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await request.post('/api/v1/auth/login', { data: { email, password } })
    if (res.status() === 200) return (await res.json()) as Tokens
    if (res.status() !== 429) throw new Error(`login ${email} failed: ${res.status()} ${await res.text()}`)
    if (!resetRateLimits()) {
      const wait = Number(res.headers()['retry-after'] ?? 60)
      await new Promise((r) => setTimeout(r, (wait + 1) * 1000))
    }
  }
  throw new Error(`login ${email}: still rate limited`)
}

/**
 * Sign `page` in as `email` without the UI: log in via the API, hand the refresh token to the
 * app (localStorage `mkos.rt`, exactly what the app persists) and load `path`. The app then
 * restores the session through its own single-flight refresh. `path` is a page of the app: `/` is
 * the public home page for everyone, so it never shows the user menu waited for here.
 */
export async function loginAs(page: Page, email: string, path: string) {
  const tokens = await apiLogin(page.request, email)
  await page.goto('/login')
  await page.evaluate((rt) => localStorage.setItem('mkos.rt', rt), tokens.refresh_token)
  await page.goto(path)
  // The set-up screens have no user menu; their way out shows the session is in.
  await expect(page.getByTestId('user-menu').or(page.getByTestId('save-and-exit'))).toBeVisible()
  return tokens
}

/** Whether Kuinn can read from and send to Amazon for this brand now: a working account is connected. */
export async function amazonConnected(request: APIRequestContext, token: string): Promise<boolean> {
  const res = await request.get('/api/v1/marketplaces/accounts?limit=200', { headers: { Authorization: `Bearer ${token}` } })
  expect(res.status(), 'read the marketplace accounts').toBe(200)
  const { data } = (await res.json()) as { data: { marketplace: string; status: string }[] }
  return data.some((a) => a.marketplace === 'amazon' && a.status === 'active')
}

/** Fill and submit the real login form. */
export async function loginViaUi(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

/** Count POST /auth/refresh requests made by a page from now on. */
export function countRefreshes(page: Page) {
  let n = 0
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/v1/auth/refresh')) n += 1
  })
  return () => n
}

export async function visibleNavIds(page: Page) {
  return page.locator('[data-testid="main-nav"] [data-nav-id]').evaluateAll((els) =>
    els.map((e) => e.getAttribute('data-nav-id') ?? ''),
  )
}

export const test = base
export { expect }

/**
 * Record the JSON bodies the page POSTs to `path` (under /api/v1), from its next load on. They are
 * read in the page: the app fetches with a Request object, and Chrome can leave its body out of
 * Playwright's postData(). Call before the page loads; the returned function reads them.
 */
export async function recordPosts(page: Page, path: string) {
  await page.addInitScript((url) => {
    const w = window as unknown as { __posts?: string[] }
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const req = new Request(input, init)
      if (req.method === 'POST' && req.url.endsWith(url)) (w.__posts ??= []).push(await req.clone().text())
      return orig(req)
    }
  }, `/api/v1${path}`)
  return async () => (await page.evaluate(() => (window as unknown as { __posts?: string[] }).__posts ?? [])).map((b) => JSON.parse(b) as unknown)
}

/**
 * Fill an input and check the value sticks. A freshly mounted react-hook-form field can drop a
 * value typed in the first few milliseconds (a re-render re-attaches the field's ref and writes
 * the stored value back). No person types that fast; Playwright does, so retry until it holds.
 */
export async function fillStable(page: Page, label: string, value: string) {
  const input = page.getByLabel(label, { exact: true })
  await expect(async () => {
    await input.fill(value)
    await page.waitForTimeout(150)
    await expect(input).toHaveValue(value, { timeout: 100 })
  }).toPass({ timeout: 10_000 })
}

/** The connection status chip: its glyph and its word, so the status is never told by colour alone. */
export const ACCOUNT_STATUS = { active: '●Connected', needsReconnect: '▲Reconnect needed', revoked: '–Revoked' } as const

/** Settings, Advanced, Uploads: the way a seller reaches their spreadsheets. Never a page load. */
export async function openUploads(page: Page) {
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Settings', exact: true }).click()
  // Inside the Settings menu only: an import page has an Uploads breadcrumb of its own, which stays a
  // moment after the address has changed.
  const uploads = page.getByTestId('settings-nav').getByRole('link', { name: 'Uploads', exact: true })
  const advanced = page.getByTestId('settings-advanced')
  await expect(uploads.or(advanced).first()).toBeVisible()
  if (!(await uploads.isVisible())) await advanced.click()
  await uploads.click()
  await expect(page).toHaveURL(/\/settings\/imports$/)
}

/**
 * Bars that take 11px on every computer. macOS lays them over the page unless a mouse is plugged in, so
 * the real ones would make this test pass or fail by the desk it runs on.
 */
export const showBars = () =>
  addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = '* { scrollbar-width: auto !important; scrollbar-color: auto !important } ::-webkit-scrollbar { width: 11px; height: 11px }'
    document.head.append(style)
  })

/** The card of the add form. For a moment after a screen opens its bar ignores a press, so a test waits for that as a person does. */
const addCard = (page: Page) => page.getByTestId('guided-card')
export async function pressWhenSettled(page: Page, testId: string) {
  await expect(addCard(page)).toHaveAttribute('data-settled', 'true')
  await page.getByTestId(testId).click()
}
/** A press on the add form that opens another of its screens. */
export async function goOn(page: Page, testId: 'guided-step' | 'guided-skip' | 'guided-skip-rest' = 'guided-step') {
  await expect(addCard(page)).toHaveAttribute('data-settled', 'true')
  const from = await addCard(page).getAttribute('data-step')
  await page.getByTestId(testId).click()
  await expect(addCard(page)).not.toHaveAttribute('data-step', from!)
}
