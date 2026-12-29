/**
 * Listings on Amazon (V2 Week 2) against the real client and a fake fetch: the switches, 501,
 * the list in the server order, the catalog import with its job and cooldown, and Bring into Kuinn
 * with its promise, its success link and each refusal.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { TooltipProvider } from '@/components/ui/tooltip'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import type { Schema } from '@/api/types'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params }: { children: ReactNode; to?: string; params?: Record<string, string> }) => (
    <a href={params ? Object.entries(params).reduce((p, [k, v]) => p!.replace(`$${k}`, v), to) : to}>{children}</a>
  ),
}))
vi.mock('@/components/app/page-header', () => ({
  Page: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  PageHeader: ({ title }: { title: ReactNode }) => (
    <header>
      <h1>{title}</h1>
    </header>
  ),
}))

const { MarketplaceListingsPage } = await import('./marketplace-listings-page')
type Search = Parameters<typeof MarketplaceListingsPage>[0]['search']

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const me = { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }
const tenant = (caps: { importOn?: boolean; adoptOn?: boolean }) => ({
  id: 't1',
  name: 'Acme',
  slug: 'acme',
  status: 'active',
  capabilities: { listing_health_enabled: true, catalog_import_enabled: caps.importOn ?? true, listing_health_adopt_enabled: caps.adoptOn ?? true },
})
const account = (over: Record<string, unknown> = {}) => ({
  id: 'acc1',
  marketplace: 'amazon',
  status: 'active',
  seller_id: 'A1SELLER',
  publishing_enabled: true,
  created_at: '2026-11-01T00:00:00Z',
  ...over,
})
const snap = (id: string, over: Partial<Schema<'ListingSnapshotOut'>> = {}): Schema<'ListingSnapshotOut'> => ({
  id,
  marketplace_account_id: 'acc1',
  marketplace: 'amazon',
  seller_sku: `SKU-${id}`,
  asin: 'B0TEST',
  listing_id: null,
  in_kuinn: false,
  origin: 'catalog_import',
  statuses: ['BUYABLE', 'DISCOVERABLE'],
  suppressed: false,
  suppressed_signal: null,
  title: `Kurta ${id}`,
  content_digest: 'a'.repeat(64),
  fetched_at: '2026-12-10T08:00:00Z',
  ...over,
})
const page = (data: unknown[], next: string | null = null) => ({ data, page: { has_more: !!next, limit: 50, next_cursor: next } })
const job = (status: string, over: Record<string, unknown> = {}) => ({
  job_id: 'j1',
  status,
  attempt: 1,
  max_attempts: 3,
  progress_pct: 0,
  queued_at: '2026-12-12T08:00:00Z',
  request_id: 'req-j',
  schema_version: '3.0.0',
  waiting_for_slot: false,
  ...over,
})

function Harness({ initial }: { initial: Search }) {
  const [search, setSearch] = useState<Search>(initial)
  return <MarketplaceListingsPage search={search} onSearch={(p) => setSearch((s) => ({ ...s, ...p }))} />
}

function setup(routes: Record<string, Handler | Handler[]> = {}, opts: { importOn?: boolean; adoptOn?: boolean; accounts?: unknown[]; search?: Search } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, me),
    'GET /tenants/me': () => json(200, tenant(opts), { ETag: 'W/"1"' }),
    'GET /marketplaces/accounts': () => json(200, page(opts.accounts ?? [account()])),
    'GET /listing-health/snapshots': () => json(200, page([snap('s1'), snap('s2', { in_kuinn: true, listing_id: 'L2' })])),
    'GET /listing-health/scans': () => json(200, page([])),
    ...routes,
  })
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Harness initial={opts.search ?? {}} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return { ...api, user }
}

const table = () => screen.getByRole('table', { name: 'Listings on Amazon' })
const rows = async () => within(await screen.findByRole('table', { name: 'Listings on Amazon' })).findAllByRole('row')
/** The table's Bring into Kuinn buttons (the small-screen cards repeat them). */
const adoptButtons = () => within(table()).queryAllByTestId('adopt')

beforeEach(() => {
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
  // The tooltip measures itself; jsdom has no layout.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('MarketplaceListingsPage', () => {
  it('shows nothing new while the catalog import is off, and reads no listing-health route', async () => {
    const { calls } = setup({}, { importOn: false })
    expect(await screen.findByText('Listings on Amazon is not on for this brand')).toBeTruthy()
    expect(calls.some((c) => c.path.startsWith('/listing-health'))).toBe(false)
  })

  it('a 501 on the list reads as not available yet, never as an error', async () => {
    setup({ 'GET /listing-health/snapshots': () => envelope(501, 'NOT_IMPLEMENTED') })
    expect(await screen.findByText('Listings on Amazon is not available yet')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('lists the reads in the server order with their state in words, and filters on the server', async () => {
    const { user, calls } = setup()
    await rows()
    const body = (await within(table()).findAllByRole('row')).filter((r) => r.textContent?.includes('Kurta'))
    const text = body.map((r) => r.textContent)
    expect(text[0]).toContain('Kurta s1')
    expect(text[0]).toContain('Live')
    expect(text[1]).toContain('Kurta s2')
    // A listing already in Kuinn links to it instead of offering Bring into Kuinn.
    expect(within(body[1]!).getByRole('link').getAttribute('href')).toBe('/listings/L2/review')
    await user.click(screen.getByRole('radio', { name: 'Not in Kuinn' }))
    await waitFor(() => expect(calls.some((c) => c.path === '/listing-health/snapshots' && c.query.includes('in_kuinn=false'))).toBe(true))
    await user.click(screen.getByRole('radio', { name: 'Problems only' }))
    await waitFor(() => expect(calls.some((c) => c.query.includes('suppressed=true'))).toBe(true))
  })

  it('starts the import and follows its job until it ends, then reads the list again', async () => {
    const { user, calls } = setup({
      'POST /listing-health/catalog-imports': () => json(202, { job_id: 'j1', status: 'queued', poll_url: '/api/v1/jobs/j1', estimated_duration_seconds: 30, waiting_for_slot: false }),
      'GET /jobs/j1': [() => json(200, job('running', { progress_pct: 40 })), () => json(200, job('succeeded', { progress_pct: 100 }))],
    })
    await rows()
    await user.click(screen.getByTestId('import-start'))
    const status = await screen.findByTestId('import-job')
    await waitFor(() => expect(status.textContent).toContain('Reading your Amazon listings'))
    expect(screen.getByRole('progressbar', { name: 'Reading progress' }).getAttribute('aria-valuenow')).toBe('40')
    const before = calls.filter((c) => c.path === '/listing-health/snapshots').length
    await waitFor(() => expect(screen.getByTestId('import-job').textContent).toContain('Finished reading'), { timeout: 4000 })
    await waitFor(() => expect(calls.filter((c) => c.path === '/listing-health/snapshots').length).toBeGreaterThan(before))
    const post = calls.find((c) => c.method === 'POST' && c.path === '/listing-health/catalog-imports')
    expect(post?.body).toEqual({ marketplace_account_id: 'acc1' })
  })

  it('the bar follows the job’s progress_pct: none while Amazon prepares the report (0), then the share of SKUs read', async () => {
    const { user } = setup({
      'POST /listing-health/catalog-imports': () => json(202, { job_id: 'j1', status: 'queued', poll_url: '/api/v1/jobs/j1', estimated_duration_seconds: 30, waiting_for_slot: false }),
      'GET /jobs/j1': [() => json(200, job('running', { progress_pct: 0 })), () => json(200, job('running', { progress_pct: 44 })), () => json(200, job('running', { progress_pct: 88 }))],
    })
    await rows()
    await user.click(screen.getByTestId('import-start'))
    const status = await screen.findByTestId('import-job')
    await waitFor(() => expect(status.textContent).toContain('Reading your Amazon listings'))
    expect(screen.queryByRole('progressbar', { name: 'Reading progress' })).toBeNull()
    await waitFor(() => expect(screen.getByRole('progressbar', { name: 'Reading progress' }).getAttribute('aria-valuenow')).toBe('44'), { timeout: 4000 })
    await waitFor(() => expect(screen.getByRole('progressbar', { name: 'Reading progress' }).getAttribute('aria-valuenow')).toBe('88'), { timeout: 4000 })
  })

  it('the one-day cooldown reads as a wait with the server’s time, never as an error', async () => {
    const { user } = setup({ 'POST /listing-health/catalog-imports': () => json(429, { error: { type: 'RATE_LIMITED', message: 'm', status: 429, correlation_id: 'r', details: null, error_report: null } }, { 'Retry-After': '36000' }) })
    await rows()
    await user.click(screen.getByTestId('import-start'))
    expect((await screen.findByTestId('import-cooldown')).textContent).toContain('read them again in about 10 hours')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('an account that must reconnect says so, with the way to fix it', async () => {
    const { user } = setup({ 'POST /listing-health/catalog-imports': () => envelope(409, 'AUTH_EXPIRED') })
    await rows()
    await user.click(screen.getByTestId('import-start'))
    expect((await screen.findByTestId('import-reconnect')).textContent).toContain('Go to marketplaces')
  })

  it('a 501 on the import hides the action and keeps the list', async () => {
    const { user } = setup({ 'POST /listing-health/catalog-imports': () => envelope(501, 'NOT_IMPLEMENTED') })
    await rows()
    await user.click(screen.getByTestId('import-start'))
    await waitFor(() => expect(screen.queryByTestId('import-card')).toBeNull())
    expect(screen.getByRole('table', { name: 'Listings on Amazon' })).toBeTruthy()
  })

  it('with no Amazon account but listings read before, offers to reconnect instead of importing', async () => {
    setup({}, { accounts: [] })
    await rows()
    // The list has rows from before: the card says how to refresh it, not how to start.
    const card = screen.getByTestId('import-card')
    expect(card.textContent).toContain('Reconnect Amazon to refresh this list')
    expect(card.textContent).toContain('The listings below are as Kuinn last read them.')
    expect(within(card).getByRole('link', { name: 'Go to marketplaces' })).toBeTruthy()
    expect(screen.queryByTestId('import-start')).toBeNull()
  })

  it('with no Amazon account and nothing read yet, asks to connect one', async () => {
    setup({ 'GET /listing-health/snapshots': () => json(200, page([])) }, { accounts: [] })
    expect((await screen.findAllByText('No listings read yet')).length).toBeGreaterThan(0)
    expect(screen.getByTestId('import-card').textContent).toContain('Connect Amazon so Kuinn can read your listings')
  })

  it('says when each listing was last checked, with how it was read on focus', async () => {
    const { user } = setup()
    await rows()
    expect(within(table()).getByRole('columnheader', { name: 'Last checked' })).toBeTruthy()
    const at = within(table()).getAllByTestId('checked-at')[0]!
    expect(within(table()).queryByText(/Read from Amazon/)).toBeNull()
    await user.hover(at)
    expect((await screen.findByRole('tooltip')).textContent).toContain('Read from Amazon')
  })

  it('offers no Bring into Kuinn while adopt is off', async () => {
    setup({}, { adoptOn: false })
    await rows()
    expect(screen.queryAllByTestId('adopt')).toHaveLength(0)
  })

  it('Bring into Kuinn says what Kuinn will and will not send, then links to the new listing', async () => {
    const { user, calls } = setup({
      'POST /listing-health/snapshots/s1/adopt': () => json(201, { product_id: 'P9', listing_id: 'L9', listing_version_id: 'V9', created: true }),
    })
    await rows()
    await user.click(adoptButtons()[0]!)
    const promise = await screen.findByTestId('adopt-promise')
    expect(promise.textContent).toContain('only after it is approved in Kuinn')
    expect(promise.textContent).toContain('never sends images, price or your seller details')
    await user.click(screen.getByTestId('adopt-confirm'))
    const done = await screen.findByTestId('adopt-done')
    expect(done.textContent).toContain('now a Kuinn listing')
    expect(within(done).getByRole('link').getAttribute('href')).toBe('/listings/L9/review')
    // Focus moves to the answer, since the row's button is replaced.
    await waitFor(() => expect(done.closest('[tabindex="-1"]')).toBe(document.activeElement))
    // The read still says not in Kuinn until the next listing read; the row trusts the answer.
    await waitFor(() => expect(within(table()).getAllByRole('link', { name: /Open in Kuinn/ }).map((l) => l.getAttribute('href'))).toContain('/listings/L9/review'))
    expect(adoptButtons()).toHaveLength(0)
    const post = calls.find((c) => c.method === 'POST' && c.path === '/listing-health/snapshots/s1/adopt')
    expect(post).toBeTruthy()
  })

  it('a SKU already in Kuinn (200, created false) is a success that links to that listing', async () => {
    const { user } = setup({
      'POST /listing-health/snapshots/s1/adopt': () => json(200, { product_id: 'P2', listing_id: 'L2', listing_version_id: 'V2', created: false }),
    })
    await rows()
    await user.click(adoptButtons()[0]!)
    await user.click(await screen.findByTestId('adopt-confirm'))
    const done = await screen.findByTestId('adopt-done')
    expect(done.textContent).toContain('already a Kuinn listing')
    expect(within(done).getByRole('link').getAttribute('href')).toBe('/listings/L2/review')
  })

  it.each([
    ['adopt-stale', () => envelope(409, 'STALE_VERSION'), 'Amazon shows a newer version'],
    ['adopt-sku-conflict', () => envelope(409, 'SKU_CONFLICT'), 'already a Kuinn product'],
    ['adopt-category', () => envelope(422, 'CATEGORY_NOT_MAPPED'), 'fits more than one Kuinn category, as with jeans and trousers, or none yet'],
    ['adopt-not-standalone', () => envelope(422, 'VALIDATION_FAILED', 'm', [{ loc: ['body', 'snapshot_id'], msg: 'Invalid value.' }]), 'single listings only'],
    ['adopt-text', () => envelope(422, 'VALIDATION_FAILED', 'm', [{ loc: ['body', 'content', 'title'], msg: 'Invalid value.' }]), 'missing or longer than Kuinn allows'],
    ['adopt-not-found', () => envelope(404, 'NOT_FOUND'), 'Listing read not found'],
    ['adopt-attributes', () => envelope(422, 'VALIDATION_FAILED', 'm', [{ loc: ['body', 'attributes'], msg: 'Invalid value.' }]), 'more attributes than Kuinn can hold'],
  ] as const)('refusal %s reads in plain words', async (testId, answer, words) => {
    const { user } = setup({ 'POST /listing-health/snapshots/s1/adopt': answer })
    await rows()
    await user.click(adoptButtons()[0]!)
    await user.click(await screen.findByTestId('adopt-confirm'))
    expect((await screen.findByTestId(testId)).textContent).toContain(words)
    expect(screen.queryByTestId('adopt-done')).toBeNull()
  })

  it('says above the list that only single listings can be brought in, and only while they can', async () => {
    setup()
    await rows()
    const line = screen.getByTestId('adopt-single-only')
    expect(line.textContent).toBe('Kuinn can bring in single listings only. If a listing outside Kuinn belongs to a group of sizes or colours, change it in Seller Central.')
    expect(line.compareDocumentPosition(table()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    cleanup()
    queryClient.clear()
    setup({}, { adoptOn: false })
    await rows()
    expect(screen.queryByTestId('adopt-single-only')).toBeNull()
  })

  it('one Bring into Kuinn at a time: the other rows wait, so every answer is shown', async () => {
    let release: (r: Response) => void = () => undefined
    const { user } = setup({
      'GET /listing-health/snapshots': () => json(200, page([snap('s1'), snap('s3')])),
      'POST /listing-health/snapshots/s1/adopt': () => new Promise<Response>((r) => (release = r)),
    })
    await rows()
    await user.click(adoptButtons()[0]!)
    await user.click(await screen.findByTestId('adopt-confirm'))
    await waitFor(() => expect(adoptButtons().every((b) => b.hasAttribute('disabled'))).toBe(true))
    release(json(201, { product_id: 'P9', listing_id: 'L9', listing_version_id: 'V9', created: true }))
    expect(await screen.findByTestId('adopt-done')).toBeTruthy()
    await waitFor(() => expect(adoptButtons().some((b) => !b.hasAttribute('disabled'))).toBe(true))
  })

  it('a newer read (409 STALE_VERSION) reads the list again', async () => {
    const { user, calls } = setup({ 'POST /listing-health/snapshots/s1/adopt': () => envelope(409, 'STALE_VERSION') })
    await rows()
    const before = calls.filter((c) => c.path === '/listing-health/snapshots').length
    await user.click(adoptButtons()[0]!)
    await user.click(await screen.findByTestId('adopt-confirm'))
    expect((await screen.findByTestId('adopt-stale')).textContent).toContain('The list now shows it')
    await waitFor(() => expect(calls.filter((c) => c.path === '/listing-health/snapshots').length).toBeGreaterThan(before))
  })

  it('a failed accounts read never claims there is no Amazon account', async () => {
    setup({ 'GET /marketplaces/accounts': () => envelope(500, 'INTERNAL_ERROR') })
    await rows()
    expect(screen.queryByText('Connect Amazon so Kuinn can read your listings')).toBeNull()
    expect(screen.queryByText('Reconnect Amazon to refresh this list')).toBeNull()
  })

  it('a 501 on Bring into Kuinn hides it on every row', async () => {
    const { user } = setup({
      'GET /listing-health/snapshots': () => json(200, page([snap('s1'), snap('s3')])),
      'POST /listing-health/snapshots/s1/adopt': () => envelope(501, 'NOT_IMPLEMENTED'),
    })
    await rows()
    await user.click(adoptButtons()[0]!)
    await user.click(await screen.findByTestId('adopt-confirm'))
    await waitFor(() => expect(screen.queryAllByTestId('adopt')).toHaveLength(0))
    expect(screen.queryByTestId('adopt-results')).toBeNull()
  })
})
