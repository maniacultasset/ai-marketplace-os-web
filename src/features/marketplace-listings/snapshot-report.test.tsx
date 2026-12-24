/**
 * The read-only health report of a marketplace listing that is not in Kuinn, and the selection check
 * on Listings on Amazon (V2 G2), against the real client and a fake fetch: no Fix and no link to a
 * product it does not have, Bring into Kuinn where allowed, one press starts one check, and a
 * selection over the server's cap starts nothing.
  */
import { QueryClientProvider } from '@tanstack/react-query'
import { TooltipProvider } from '@/components/ui/tooltip'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import criticalJson from '@/test/fixtures/health-report-critical.json'
import reportJson from '@/test/fixtures/health-report.json'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, search, ...rest }: { children: ReactNode; to?: string; params?: Record<string, string>; search?: { scan?: string }; 'data-testid'?: string }) => (
    <a href={params ? Object.entries(params).reduce((p, [k, v]) => p!.replace(`$${k}`, v), to) : to} data-scan={search?.scan} data-testid={rest['data-testid']}>
      {children}
    </a>
  ),
}))
vi.mock('@/components/app/page-header', () => ({
  Page: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  PageHeader: ({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) => (
    <header>
      <h1>{title}</h1>
      <div data-testid="description">{description}</div>
      {actions}
    </header>
  ),
}))

const { MarketplaceListingsPage } = await import('./marketplace-listings-page')
const { SnapshotReportPage } = await import('./snapshot-report-page')
type Search = Parameters<typeof MarketplaceListingsPage>[0]['search']

const snap = (id: string, over: Record<string, unknown> = {}) => ({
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
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 50, next_cursor: null } })
const scan = (id: string, snapshot_id: string, status = 'queued', over: Record<string, unknown> = {}) => ({
  id,
  snapshot_id,
  listing_id: null,
  listing_version_id: null,
  status,
  reason: 'manual',
  hard_gates: [],
  created_at: '2026-12-20T08:00:00Z',
  ...(status === 'succeeded' ? { band: 'needs_work', score: '72.0', coverage: '0.8', confidence: 'high' } : {}),
  ...over,
})

function Harness() {
  const [search, setSearch] = useState<Search>({})
  return <MarketplaceListingsPage search={search} onSearch={(p) => setSearch((s) => ({ ...s, ...p }))} />
}

const CAPS = { listing_health_enabled: true, catalog_import_enabled: true, listing_health_adopt_enabled: true }
function setup(ui: ReactNode, routes: Record<string, Handler | Handler[]> = {}, { role = 'owner', caps = CAPS }: { role?: string; caps?: Record<string, boolean> } = {}) {
  const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: role as 'owner' }]
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role, memberships, is_platform_admin: false }),
    'GET /tenants/me': () => json(200, { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: caps }, { ETag: 'W/"1"' }),
    'GET /marketplaces/accounts': () => json(200, page([])),
    'GET /listing-health/snapshots': () => json(200, page([snap('s1'), snap('s2')])),
    'GET /listing-health/scans': () => json(200, page([])),
    ...routes,
  })
  const user = userEvent.setup()
  render(<QueryClientProvider client={queryClient}><TooltipProvider>{ui}</TooltipProvider></QueryClientProvider>)
  return { ...api, user }
}
const posts = (calls: { method: string; path: string; body: unknown }[]) => calls.filter((c) => c.method === 'POST' && c.path === '/listing-health/scans')

beforeEach(() => {
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

const reported = (report: unknown = reportJson) => ({
  'GET /listing-health/scans': () => json(200, page([scan('r1', 's1', 'succeeded')])),
  'GET /listing-health/scans/r1': () => json(200, { ...scan('r1', 's1', 'succeeded'), report }),
})

describe('the report of a listing that is not in Kuinn', () => {
  it('shows the full report read-only: no Fix, no fix history and no link into a Kuinn listing', async () => {
    const { calls } = setup(<SnapshotReportPage snapshotId="s1" />, reported())
    await screen.findByTestId('health-history')
    expect(screen.getByTestId('description').textContent).toBe('Kurta s1 · Amazon · SKU SKU-s1')
    expect(screen.getByTestId('read-only').textContent).toContain('Bring it into Kuinn to fix it here, or change it on Amazon.')
    expect(screen.queryByRole('button', { name: /fix/i })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Fixes' })).toBeNull()
    expect(screen.getAllByText('You, on Amazon').length).toBeGreaterThan(0)
    expect(document.body.textContent).not.toMatch(/Changes .* only|Kuinn can fix/)
    expect([...document.querySelectorAll('a')].map((a) => a.getAttribute('href')).filter((h) => h !== '/marketplace-listings' && h !== '#health-fixes')).toEqual([])
    // Only the listing's own checks are read, and nothing of a Kuinn listing.
    expect(calls.some((c) => c.path.startsWith('/listings/'))).toBe(false)
    expect(calls.filter((c) => c.method === 'POST')).toEqual([])
  })

  it('says where to repair a critical problem, without a link', async () => {
    setup(<SnapshotReportPage snapshotId="s1" />, reported(criticalJson))
    await screen.findByTestId('health-history')
    expect(screen.getByTestId('critical-needs-you').textContent).toContain('Change it on Amazon.')
    expect(document.querySelector('a[href^="/listings"], a[href^="/products"]')).toBeNull()
  })

  it('brings it into Kuinn from here, then links to its own health page', async () => {
    const { calls, user } = setup(<SnapshotReportPage snapshotId="s1" />, {
      ...reported(),
      'POST /listing-health/snapshots/s1/adopt': () => json(201, { listing_id: 'l9', product_id: 'p9', created: true }),
    })
    await user.click(await screen.findByTestId('adopt'))
    await user.click(await screen.findByTestId('adopt-confirm'))
    const banner = await screen.findByTestId('in-kuinn')
    expect(within(banner).getByRole('link').getAttribute('href')).toBe('/listings/l9/health')
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual(['/listing-health/snapshots/s1/adopt'])
  })

  it('keeps the report when the listing cannot be brought in, and says its health can still be checked', async () => {
    const { user } = setup(<SnapshotReportPage snapshotId="s1" />, {
      ...reported(),
      'POST /listing-health/snapshots/s1/adopt': () => envelope(422, 'VALIDATION_FAILED', 'm', [{ loc: ['body', 'snapshot_id'], msg: 'Invalid value.' }]),
    })
    await user.click(await screen.findByTestId('adopt'))
    await user.click(await screen.findByTestId('adopt-confirm'))
    expect((await screen.findByTestId('adopt-not-standalone')).textContent).toContain('You can still check its health here.')
    expect(screen.getByTestId('health-history')).toBeTruthy()
    // The answer lasts, also once the seller closes it: no button and no promise of one.
    const offersNothing = () => {
      expect(screen.queryByTestId('adopt')).toBeNull()
      expect(screen.getByTestId('read-only').textContent).toMatch(/It is not in Kuinn\. Change it on Amazon\.$/)
    }
    offersNothing()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByTestId('adopt-results')).toBeNull()
    offersNothing()
  })

  it('offers Bring into Kuinn again after a failure that may pass', async () => {
    const { user } = setup(<SnapshotReportPage snapshotId="s1" />, { ...reported(), 'POST /listing-health/snapshots/s1/adopt': () => envelope(500, 'INTERNAL_ERROR') })
    await user.click(await screen.findByTestId('adopt'))
    await user.click(await screen.findByTestId('adopt-confirm'))
    await screen.findByTestId('adopt-error')
    expect(screen.getByTestId('adopt')).toBeTruthy()
    expect(screen.getByTestId('read-only').textContent).toContain('Bring it into Kuinn')
  })

  it.each([
    ['adopt-stale', () => envelope(409, 'STALE_VERSION')],
    ['adopt-not-found', () => envelope(404, 'NOT_FOUND')],
  ] as const)('%s sends the seller to the list, which is not on this page', async (testId, answer) => {
    const { user } = setup(<SnapshotReportPage snapshotId="s1" />, { ...reported(), 'POST /listing-health/snapshots/s1/adopt': answer })
    await user.click(await screen.findByTestId('adopt'))
    await user.click(await screen.findByTestId('adopt-confirm'))
    const refusal = await screen.findByTestId(testId)
    expect(refusal.textContent).not.toMatch(/The list/)
    expect(within(refusal).getByRole('link', { name: 'Find it in Listings on Amazon' }).getAttribute('href')).toBe('/marketplace-listings')
    expect(screen.queryByTestId('adopt')).toBeNull()
  })

  it('a check of a version Kuinn no longer has sends the seller to the list too', async () => {
    const { user } = setup(<SnapshotReportPage snapshotId="s1" />, { ...reported(), 'POST /listing-health/scans': () => envelope(404, 'NOT_FOUND') })
    await user.click(await screen.findByTestId('check-health'))
    const refusal = await screen.findByTestId('scan-not-found')
    expect(refusal.textContent).toContain('nothing was checked')
    expect(refusal.textContent).not.toMatch(/The list/)
    expect(within(refusal).getByRole('link', { name: 'Find it in Listings on Amazon' }).getAttribute('href')).toBe('/marketplace-listings')
  })

  it('offers no Bring into Kuinn while that switch is off', async () => {
    setup(<SnapshotReportPage snapshotId="s1" />, reported(), { caps: { ...CAPS, listing_health_adopt_enabled: false } })
    expect((await screen.findByTestId('read-only')).textContent).toContain('Change it on Amazon.')
    expect(screen.queryByTestId('adopt')).toBeNull()
    expect(screen.getByTestId('read-only').textContent).not.toContain('Bring it into Kuinn')
  })

  it('a reviewer reads it and has no button that starts anything', async () => {
    setup(<SnapshotReportPage snapshotId="s1" />, reported(), { role: 'reviewer' })
    await screen.findByTestId('health-history')
    expect(screen.queryByTestId('check-health')).toBeNull()
    expect(screen.queryByTestId('adopt')).toBeNull()
  })

  it('checks a listing without a report once for two quick presses, then shows the report', async () => {
    let done = false
    const { calls } = setup(<SnapshotReportPage snapshotId="s1" />, {
      'GET /listing-health/scans': () => json(200, page(done ? [scan('r1', 's1', 'succeeded')] : [])),
      'GET /listing-health/scans/r1': () => {
        done = true
        return json(200, { ...scan('r1', 's1', 'succeeded'), report: reportJson })
      },
      'POST /listing-health/scans': () => json(202, { data: [scan('r1', 's1')] }),
    })
    await screen.findByTestId('not-checked')
    const button = await screen.findByTestId('check-health')
    fireEvent.click(button)
    fireEvent.click(button)
    expect(await screen.findByTestId('health-history', undefined, { timeout: 15_000 })).toBeTruthy()
    expect(posts(calls).map((c) => c.body)).toEqual([{ targets: [{ snapshot_id: 's1' }] }])
  })

  it('says in plain words that Kuinn cannot score this kind of product', async () => {
    setup(<SnapshotReportPage snapshotId="s1" />, {
      'GET /listing-health/scans/r1': () => json(200, { ...scan('r1', 's1', 'failed'), error_code: 'CATEGORY_NOT_MAPPED' }),
      'POST /listing-health/scans': () => json(202, { data: [scan('r1', 's1')] }),
    })
    fireEvent.click(await screen.findByTestId('check-health'))
    const note = await screen.findByTestId('check-note', undefined, { timeout: 15_000 })
    expect(note.textContent).toContain('can’t match this kind of product')
    expect(document.body.textContent).not.toContain('CATEGORY_NOT_MAPPED')
  })

  it('still says why the last check failed after a reload, above the report before it', async () => {
    setup(<SnapshotReportPage snapshotId="s1" />, {
      ...reported(),
      'GET /listing-health/scans': () => json(200, page([scan('r2', 's1', 'failed'), scan('r1', 's1', 'succeeded')])),
      'GET /listing-health/scans/r2': () => json(200, { ...scan('r2', 's1', 'failed'), error_code: 'CATEGORY_NOT_MAPPED' }),
    })
    const note = await screen.findByTestId('check-note')
    expect(note.textContent).toContain('can’t match this kind of product')
    expect(note.textContent).toContain('The report before it stays below.')
    expect(await screen.findByTestId('health-history')).toBeTruthy()
  })

  it('an older version of a listing keeps its report and starts no check', async () => {
    setup(<SnapshotReportPage snapshotId="s1" />, { ...reported(), 'GET /listing-health/snapshots': () => json(200, page([snap('s2')])) })
    expect(await screen.findByTestId('replaced')).toBeTruthy()
    expect(await screen.findByTestId('health-history')).toBeTruthy()
    expect(screen.queryByTestId('check-health')).toBeNull()
    expect(screen.queryByTestId('adopt')).toBeNull()
  })

  it('stops reading the list at the page that has the listing', async () => {
    const { calls } = setup(<SnapshotReportPage snapshotId="s1" />, {
      ...reported(),
      'GET /listing-health/snapshots': () => json(200, { data: [snap('s1')], page: { has_more: true, limit: 200, next_cursor: 'c' } }),
    })
    await waitFor(() => expect(screen.getByTestId('description').textContent).toContain('Kurta s1'))
    await waitFor(() => expect(queryClient.isFetching()).toBe(0))
    expect(calls.filter((c) => c.path === '/listing-health/snapshots')).toHaveLength(1)
  })

  describe('when the catalog is too large to find the listing in', () => {
    const large = { ...reported(), 'GET /listing-health/snapshots': () => json(200, { data: [snap('s9')], page: { has_more: true, limit: 200, next_cursor: 'c' } }) }
    const walked = (calls: { path: string }[]) => calls.filter((c) => c.path === '/listing-health/snapshots').length

    it('keeps the row the seller came from, also after the list is read again', async () => {
      // As the list page left it, on a page the walk does not reach.
      queryClient.setQueryData(['t', 't1', 'listing-health', 'snapshots', { accountId: null, inKuinn: null, suppressed: null }], { pages: [page([snap('s1')])], pageParams: [undefined] })
      const { calls } = setup(<SnapshotReportPage snapshotId="s1" />, large)
      const settled = async (reads: number) => {
        await waitFor(() => expect(walked(calls)).toBe(reads))
        await waitFor(() => expect(queryClient.isFetching()).toBe(0))
        expect(screen.getByTestId('description').textContent).toBe('Kurta s1 · Amazon · SKU SKU-s1')
        expect(screen.getByTestId('read-only').textContent).toContain('Bring it into Kuinn')
        expect(screen.getByTestId('adopt')).toBeTruthy()
      }
      await settled(5)
      queryClient.removeQueries({ queryKey: ['t', 't1', 'listing-health', 'snapshots'], predicate: (q) => q.queryKey[4] !== 'one' && typeof q.queryKey[4] === 'object' })
      await queryClient.invalidateQueries({ queryKey: ['t', 't1', 'listing-health', 'snapshots'] })
      await settled(10)
    })

    it('without that row, shows the report as read-only and claims nothing about the listing', async () => {
      setup(<SnapshotReportPage snapshotId="s1" />, large)
      const banner = await screen.findByTestId('read-only')
      expect(banner.textContent).toContain('You can only read this report here')
      expect(banner.textContent).not.toContain('not in Kuinn')
      expect(within(banner).getByRole('link').getAttribute('href')).toBe('/marketplace-listings')
      expect(screen.queryByTestId('adopt')).toBeNull()
      expect(screen.queryByTestId('replaced')).toBeNull()
      expect(await screen.findByTestId('health-history')).toBeTruthy()
    })
  })

  it('shows a failed read with a retry, and a calm page while the switch is off', async () => {
    setup(<SnapshotReportPage snapshotId="s1" />, { 'GET /listing-health/scans': () => envelope(500, 'INTERNAL_ERROR', 'm') })
    expect(await screen.findByText('Couldn’t load the health report', undefined, { timeout: 15_000 })).toBeTruthy()
    cleanup()
    queryClient.clear()
    const { calls } = setup(<SnapshotReportPage snapshotId="s1" />, {}, { caps: {} })
    expect(await screen.findByText('Listing health is not on for this brand')).toBeTruthy()
    expect(calls.some((c) => c.path.startsWith('/listing-health'))).toBe(false)
  })
})

const table = () => screen.findByRole('table', { name: 'Listings on Amazon' })

describe('from the list', () => {
  it('links a scored row to its report: read-only, or the listing’s own health page', async () => {
    setup(<Harness />, {
      'GET /listing-health/snapshots': () => json(200, page([snap('s1'), snap('s2', { in_kuinn: true, listing_id: 'l2' }), snap('s3')])),
      'GET /listing-health/scans': () => json(200, page([scan('r1', 's1', 'succeeded'), scan('r2', 's2', 'succeeded')])),
    })
    const t = await table()
    await waitFor(() => expect(within(t).getAllByTestId('see-report').map((a) => a.getAttribute('href'))).toEqual(['/marketplace-listings/s1', '/listings/l2/health']))
  })

  it('after Bring into Kuinn on the list, the report page knows the listing is in Kuinn, and so does the list again', async () => {
    const routes = { ...reported(), 'POST /listing-health/snapshots/s1/adopt': () => json(201, { listing_id: 'l9', product_id: 'p9', created: true }) }
    const { user } = setup(<Harness />, routes)
    const t = await table()
    await user.click((await within(t).findAllByTestId('adopt'))[0]!)
    await user.click(await screen.findByTestId('adopt-confirm'))
    await screen.findByTestId('adopt-done')
    // The report stays where the server has it: under the read. The new listing's own page has none yet.
    expect((await within(t).findByTestId('see-report')).getAttribute('href')).toBe('/marketplace-listings/s1')
    cleanup()

    const { calls } = setup(<SnapshotReportPage snapshotId="s1" />, routes)
    expect(within(await screen.findByTestId('in-kuinn')).getByRole('link').getAttribute('href')).toBe('/listings/l9/health')
    expect(await screen.findByTestId('health-history')).toBeTruthy()
    expect(screen.queryByTestId('read-only')).toBeNull()
    expect(screen.queryByTestId('adopt')).toBeNull()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
    cleanup()

    setup(<Harness />, routes)
    expect((await within(await table()).findByTestId('open-in-kuinn')).getAttribute('href')).toBe('/listings/l9/review')
    expect(within(await table()).getAllByTestId('adopt')).toHaveLength(1)
  })

  it('links a row whose check failed earlier to the reason, on its read-only page', async () => {
    setup(<Harness />, {
      'GET /listing-health/snapshots': () => json(200, page([snap('s1'), snap('s2'), snap('s3', { in_kuinn: true, listing_id: 'l3' })])),
      'GET /listing-health/scans': () =>
        json(200, page([scan('r1', 's1', 'failed'), scan('r3', 's2', 'failed'), scan('r2', 's2', 'succeeded'), scan('r4', 's3', 'failed')])),
    })
    const t = await table()
    // With a score there is one link, to the page that has both; a Kuinn listing's own page has no reason to show.
    await waitFor(() =>
      expect(within(t).getAllByTestId('see-report').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
        ['See why: Kurta s1', '/marketplace-listings/s1'],
        ['See report: Kurta s2', '/marketplace-listings/s2'],
      ]),
    )
  })

  it('checks a selection with one request, then clears it and lists the checks', async () => {
    const { calls, user } = setup(<Harness />, {
      'POST /listing-health/scans': () => json(202, { data: [scan('r1', 's1'), scan('r2', 's2')] }),
      'GET /listing-health/scans/r1': () => json(200, { ...scan('r1', 's1', 'succeeded'), report: reportJson }),
      'GET /listing-health/scans/r2': () => json(200, { ...scan('r2', 's2', 'failed'), error_code: 'CATEGORY_NOT_MAPPED' }),
    })
    const t = await table()
    await user.click(await within(t).findByRole('checkbox', { name: 'Select Kurta s1' }))
    await user.click(within(t).getByRole('checkbox', { name: 'Select Kurta s2' }))
    const start = await screen.findByTestId('check-selected')
    expect(start.textContent).toBe('Check health of 2')
    fireEvent.click(start)
    fireEvent.click(start)
    await waitFor(() => expect(posts(calls)).toHaveLength(1))
    expect(posts(calls)[0]!.body).toEqual({ targets: [{ snapshot_id: 's1' }, { snapshot_id: 's2' }] })
    await waitFor(() => expect(screen.queryByTestId('check-selected')).toBeNull())
    await waitFor(() => expect(document.body.textContent).toContain('can’t match this kind of product'), { timeout: 15_000 })
    expect(posts(calls)).toHaveLength(1)
  })

  it('keeps the report links of a finished selection when a check replaced the read, or the filter changed', async () => {
    let done = false
    const { user } = setup(<Harness />, {
      // The check of a published Kuinn listing reads it again: s2 becomes s2b, and s2 leaves the list.
      'GET /listing-health/snapshots': (c) =>
        json(200, page(c.query.includes('suppressed=true') ? [] : [snap('s1'), snap(done ? 's2b' : 's2', { in_kuinn: true, listing_id: 'l2', title: 'Kurta two' })])),
      'POST /listing-health/scans': () => json(202, { data: [scan('r1', 's1'), scan('r2', 's2')] }),
      'GET /listing-health/scans/r1': () => json(200, scan('r1', 's1', 'succeeded')),
      'GET /listing-health/scans/r2': () => {
        done = true
        return json(200, scan('r2', 's2b', 'succeeded'))
      },
    })
    const t = await table()
    await user.click(await within(t).findByRole('checkbox', { name: 'Select Kurta s1' }))
    await user.click(within(t).getByRole('checkbox', { name: 'Select Kurta two' }))
    await user.click(await screen.findByTestId('check-selected'))
    const hrefs = () => within(screen.getByTestId('scan-items')).queryAllByTestId('see-report').map((a) => a.getAttribute('href'))
    const both = ['/marketplace-listings/s1', '/listings/l2/health']
    await waitFor(() => expect(screen.getByTestId('scan-headline').textContent).toContain('2 checked'), { timeout: 15_000 })
    await waitFor(() => expect(queryClient.isFetching()).toBe(0))
    expect(hrefs()).toEqual(both)
    await user.click(screen.getByRole('radio', { name: 'Problems only' }))
    await screen.findAllByText('Nothing matches')
    expect(hrefs()).toEqual(both)
  })

  it('keeps the selection when the check is refused', async () => {
    const { user } = setup(<Harness />, { 'POST /listing-health/scans': () => envelope(429, 'BUDGET_EXCEEDED', 'm') })
    const t = await table()
    await user.click(await within(t).findByRole('checkbox', { name: 'Select Kurta s1' }))
    await user.click(await screen.findByTestId('check-selected'))
    await waitFor(() => expect(within(t).getByRole('checkbox', { name: 'Select Kurta s1' }).getAttribute('aria-checked')).toBe('true'))
    expect(screen.getByTestId('check-selected')).toBeTruthy()
  })

  it('starts nothing over 200 and says so', async () => {
    const { calls, user } = setup(<Harness />, {
      'GET /listing-health/snapshots': () => json(200, page(Array.from({ length: 201 }, (_, i) => snap(`n${i}`)))),
    })
    const t = await table()
    await user.click((await within(t).findAllByRole('checkbox'))[0]!)
    const start = await screen.findByTestId('check-selected')
    expect(start.textContent).toBe('Check health of 201')
    expect((start as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByTestId('check-cap').textContent).toContain('200')
    fireEvent.click(start)
    expect(posts(calls)).toHaveLength(0)
  })

  it('drops the selection when the filter changes, and a reviewer has nothing to select', async () => {
    const { user } = setup(<Harness />)
    const t = await table()
    await user.click(await within(t).findByRole('checkbox', { name: 'Select Kurta s1' }))
    await screen.findByTestId('check-selected')
    await user.click(screen.getByRole('radio', { name: 'Problems only' }))
    await waitFor(() => expect(screen.queryByTestId('check-selected')).toBeNull())
    cleanup()
    queryClient.clear()
    setup(<Harness />, {}, { role: 'reviewer' })
    await within(await table()).findAllByTestId('health-cell')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})
