/**
 * Listing health page (V2 Week 1, FE-W1-05) against the real client and a fake fetch: the switch,
 * the report from the backend's golden fixture, scan polling, and the calm states of Fix with Kuinn
 * (nothing to fix, not available yet) and a fix's four safety checks.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { TooltipProvider } from '@/components/ui/tooltip'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'
import critical from '@/test/fixtures/health-report-critical.json'
import report from '@/test/fixtures/health-report.json'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
// The tooltip of an unavailable button measures itself; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, 'data-testid': testId }: { children: ReactNode; to?: string; 'data-testid'?: string }) => (
    <a href={to} data-testid={testId}>
      {children}
    </a>
  ),
}))
vi.mock('@/components/app/page-header', () => ({
  Page: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  PageHeader: ({ title, actions }: { title: ReactNode; actions?: ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {actions}
    </header>
  ),
}))

const { HealthPage } = await import('./health-page')

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const me = { user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role: 'owner', memberships, is_platform_admin: false }
const tenant = (on: boolean, fixes = on) => ({
  id: 't1',
  name: 'Acme',
  slug: 'acme',
  status: 'active',
  capabilities: { listing_health_enabled: on, listing_health_fixes_enabled: on && fixes },
})
const listing = {
  id: 'l1',
  product_id: 'p1',
  marketplace: 'amazon',
  status: 'validated',
  current_version_id: 'v1',
  approved_version_id: null,
  content: { content: { title: 'Organic cotton kurta set', bullets: [], description: '' }, attributes: {} },
  created_at: '2026-12-09T09:00:00Z',
  updated_at: '2026-12-09T09:00:00Z',
  status_changed_at: '2026-12-09T09:00:00Z',
}
const summary = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  status: 'succeeded',
  reason: 'manual',
  created_at: '2026-12-09T10:00:00Z',
  finished_at: '2026-12-09T10:00:05Z',
  listing_id: 'l1',
  listing_version_id: 'v1',
  score: '72.5',
  band: 'needs_work',
  coverage: '1.0',
  confidence: 'high',
  hard_gates: [],
  ...over,
})
const scan = (id: string, body: unknown, over: Record<string, unknown> = {}) => ({ ...summary(id, over), report: body })
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 20, next_cursor: null } })

function setup(routes: Record<string, Handler | Handler[]> = {}, opts: { on?: boolean; fixes?: boolean; scanId?: string; role?: 'owner' | 'operator' | 'reviewer' | 'admin' } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, { ...me, role: opts.role ?? 'owner' }),
    'GET /tenants/me': () => json(200, tenant(opts.on ?? true, opts.fixes ?? true), { ETag: 'W/"1"' }),
    'GET /listings/l1': () => json(200, listing, { ETag: 'W/"1"' }),
    'GET /listing-health/scans': () => json(200, page([summary('s1')])),
    'GET /listing-health/scans/s1': () => json(200, scan('s1', report)),
    'GET /listing-health/fixes': () => json(200, page([])),
    'GET /listing-health/listings/l1/fix-history': () => json(200, { listing_id: 'l1', events: [] }),
    ...routes,
  })
  const user = userEvent.setup()
  // What the page asks the URL to hold (?scan=), oldest first.
  const urlScan = vi.fn()
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <HealthPage listingId="l1" scanId={opts.scanId ?? null} onScanId={urlScan} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return { ...api, user, urlScan }
}

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('HealthPage', () => {
  it('shows nothing new when Listing Health is off for the brand, and reads no health route', async () => {
    const { calls } = setup({}, { on: false })
    expect(await screen.findByText('Listing health is not on for this brand')).toBeTruthy()
    expect(calls.some((c) => c.path.startsWith('/listing-health'))).toBe(false)
  })

  it('V2 Week 2: links to keywords and shows the change timeline only while their switches are on', async () => {
    const { calls } = setup({
      'GET /tenants/me': () =>
        json(200, { ...tenant(true), capabilities: { listing_health_enabled: true, keywords_enabled: true, monitoring_enabled: true } }, { ETag: 'W/"1"' }),
      'GET /monitoring/listings/l1/timeline': () =>
        json(200, { data: [{ kind: 'buyable_lost', severity: 'high', occurred_at: '2026-12-10T09:00:00Z', marketplace_account_id: 'a1', seller_sku: 'K1', detail: {} }], page: { has_more: false, limit: 50, next_cursor: null } }),
    })
    expect(await screen.findByTestId('open-keywords')).toBeTruthy()
    expect((await screen.findByTestId('timeline-event')).textContent).toContain('Shoppers can no longer buy it')
    expect(calls.some((c) => c.path === '/monitoring/listings/l1/timeline')).toBe(true)
  })

  it('V2 Week 2: no keywords link and no timeline (and no timeline read) while their switches are off', async () => {
    const { calls } = setup()
    await screen.findByRole('img', { name: /Health score 73/ })
    expect(screen.queryByTestId('open-keywords')).toBeNull()
    expect(screen.queryByTestId('monitoring-timeline')).toBeNull()
    expect(calls.some((c) => c.path.startsWith('/monitoring') || c.path.startsWith('/keywords'))).toBe(false)
  })

  it('V2 Week 4: links to competitors while competitors are on, and reads no competitors route', async () => {
    const { calls } = setup({
      'GET /tenants/me': () => json(200, { ...tenant(true), capabilities: { listing_health_enabled: true, competitors_enabled: true } }, { ETag: 'W/"1"' }),
    })
    expect(await screen.findByTestId('open-competitors')).toBeTruthy()
    expect(calls.some((c) => c.path.startsWith('/competitors'))).toBe(false)
  })

  it('V2 Week 4: no competitors link (and no competitors read) while competitors are off', async () => {
    const { calls } = setup()
    await screen.findByRole('img', { name: /Health score 73/ })
    expect(screen.queryByTestId('open-competitors')).toBeNull()
    expect(calls.some((c) => c.path.startsWith('/competitors'))).toBe(false)
  })

  it('shows the report: score with coverage and confidence, compliance apart, dimensions and the fixes in the server order', async () => {
    setup()
    expect(await screen.findByRole('img', { name: /Health score 73 out of 100\. Needs work/ })).toBeTruthy()
    expect(screen.getAllByTestId('coverage-confidence')[0]!.textContent).toContain('Based on 100% of the checks.')
    expect(within(screen.getByTestId('compliance-panel')).getByText('Clear')).toBeTruthy()
    // The four parts, what was not measured and the history wait behind their titles.
    const parts = screen.getByTestId('score-parts') as HTMLDetailsElement
    expect(parts.open).toBe(false)
    expect(parts.querySelector('summary')!.textContent).toBe('See the four parts')
    for (const [id, name] of [['health-history', 'History'], ['not-measured', 'Not measured']] as const) {
      expect(screen.getByTestId(id).querySelector('details')!.open).toBe(false)
      expect(within(screen.getByTestId(id)).getByRole('heading', { name })).toBeTruthy()
    }
    expect(screen.getAllByRole('meter')).toHaveLength(4)
    expect(screen.getAllByTestId('not-scored-v2').length).toBeGreaterThan(0)
    const fixes = within(screen.getByRole('list', { name: 'Fixes in order' })).getAllByTestId('issue-card')
    expect(fixes.map((f) => f.getAttribute('data-severity'))).toEqual(['medium', 'medium', 'low'])
    expect(screen.queryByTestId('critical-banner')).toBeNull()
    // Approve and Publish stay on the Review screen.
    expect(screen.queryByRole('button', { name: /approve|publish|\bsend\b/i })).toBeNull()
  })

  it('opens with one sentence that leads to the first fix, and Fix with Kuinn right under the score', async () => {
    setup()
    const sentence = await screen.findByTestId('health-sentence')
    // Two issues reach Medium; the Low one is an idea and is named apart.
    expect(sentence.textContent).toBe('2 things to fix, 1 optional idea. Start with the first.')
    expect(screen.getByTestId('fix-panel').textContent).toContain('Kuinn rewrites only the fields named below. A person approves every fix.')
    expect(within(sentence).getByRole('link').getAttribute('href')).toBe('#health-fixes')
    const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(before(screen.getAllByTestId('score-summary')[0]!, screen.getByTestId('fix-panel'))).toBe(true)
    expect(before(screen.getByTestId('fix-panel'), screen.getByTestId('dimension-T'))).toBe(true)
    expect(before(screen.getByTestId('fix-panel'), screen.getByTestId('fix-list'))).toBe(true)
  })

  it('leaves the sentence to the Critical banner, which sends the seller to the Inbox when Kuinn cannot fix it', async () => {
    const noFix = { ...critical, issues: critical.issues.map((i, n) => (n === 0 ? { ...i, check_ids: ['A01'], fix: null } : i)) }
    setup({ 'GET /listing-health/scans/s1': () => json(200, scan('s1', noFix, { band: 'critical' })) })
    const needs = await screen.findByTestId('critical-needs-you')
    // The one primary button, on the banner; Fix with Kuinn steps back beside it.
    expect(needs.textContent).toBe('Open the Inbox')
    expect(needs.getAttribute('href')).toBe('/inbox')
    expect(screen.getByTestId('critical-banner').contains(needs)).toBe(true)
    expect(screen.queryByText(/This one needs you/)).toBeNull()
    expect(screen.queryByTestId('fix-with-kuinn')?.getAttribute('data-variant')).toBe('secondary')
    expect(screen.queryByTestId('health-sentence')).toBeNull()
  })

  it('never promises an Inbox item for the scan made while the draft was written: a missing fact leads to the product', async () => {
    const noFix = { ...critical, issues: critical.issues.map((i, n) => (n === 0 ? { ...i, check_ids: ['A01'], fix: null } : i)) }
    setup({ 'GET /listing-health/scans/s1': () => json(200, scan('s1', noFix, { band: 'critical', reason: 'creation_gate' })) })
    const needs = await screen.findByTestId('critical-needs-you')
    expect(needs.textContent).toBe('Open the product')
    expect(needs.getAttribute('href')).toBe('/products/$productId')
    const first = within(screen.getByRole('list', { name: 'Fixes in order' })).getAllByTestId('issue-card')[0]!
    expect(first.textContent).toContain('Open the product')
    expect(within(screen.getByTestId('fix-list')).queryByRole('link', { name: 'Open the Inbox' })).toBeNull()
  })

  it('the banner and the fix card agree: a title fix that needs an answer first is the seller’s in both', async () => {
    const ask = { ...critical, issues: critical.issues.map((i, n) => (n === 0 ? { ...i, check_ids: ['T03'], effort: 2, fix: null } : i)) }
    setup({ 'GET /listing-health/scans/s1': () => json(200, scan('s1', ask, { band: 'critical' })) })
    expect((await screen.findByTestId('critical-needs-you')).textContent).toBe('Open the Inbox')
    const first = within(screen.getByRole('list', { name: 'Fixes in order' })).getAllByTestId('issue-card')[0]!
    expect(first.textContent).toContain('Needs an answer from you')
  })

  it('Fix with Kuinn steps back when every important issue needs the seller, and leads when one is Kuinn’s', async () => {
    const issue = { ...critical.issues[0]!, severity: 'high', fix: null }
    const open = (issues: unknown[]) => setup({ 'GET /listing-health/scans/s1': () => json(200, scan('s1', { ...report, issues })) })
    open([{ ...issue, check_ids: ['A01'], fix: { target: 'attributes.fabric_type' } }, { ...issue, issue_key: 'low', check_ids: ['T03'], severity: 'low' }])
    expect((await screen.findByTestId('fix-with-kuinn')).getAttribute('data-variant')).toBe('secondary')
    expect(screen.getByTestId('fix-panel').textContent).toContain('These need you. Kuinn can only ask for what is missing.')
    cleanup()
    queryClient.clear()
    open([{ ...issue, check_ids: ['A01'] }, { ...issue, issue_key: 'two', check_ids: ['T03'], effort: 2 }])
    expect((await screen.findByTestId('fix-with-kuinn')).getAttribute('data-variant')).toBe('primary')
    expect(screen.getByTestId('fix-panel').textContent).not.toContain('These need you')
  })

  it('never says Kuinn can ask when no important issue is one it asks about', async () => {
    const issue = { ...critical.issues[0]!, severity: 'high', fix: null }
    // A marketplace error, a rule, and a value the backend never fixes; the missing fact is a Low one.
    const issues = [
      { ...issue, check_ids: ['C02'] },
      { ...issue, issue_key: 'rule', check_ids: ['C03'] },
      { ...issue, issue_key: 'value', check_ids: ['A03'], fix: { target: 'attributes.material' } },
      { ...issue, issue_key: 'low', check_ids: ['A01'], severity: 'low', fix: { target: 'attributes.fit' } },
    ]
    setup({ 'GET /listing-health/scans/s1': () => json(200, scan('s1', { ...report, issues })) })
    expect((await screen.findByTestId('fix-with-kuinn')).getAttribute('data-variant')).toBe('secondary')
    const panel = screen.getByTestId('fix-panel').textContent
    expect(panel).toContain('These need you. Kuinn can’t change them.')
    expect(panel).not.toContain('ask for what is missing')
  })

  it('a good listing hears once that nothing important is wrong, in words without a scoring term', async () => {
    setup({ 'GET /listing-health/scans/s1': () => json(200, scan('s1', { ...report, issues: [] })) })
    expect((await screen.findByTestId('fix-no-change')).textContent).toBe('Kuinn has nothing to rewrite here.')
    expect(screen.getByTestId('fix-list').textContent).toContain('Kuinn found nothing important to fix.')
    expect(document.body.textContent).not.toContain('reaches Medium')
  })

  it('a listing with only Low issues reads as done, with its ideas apart', async () => {
    const low = report.issues.filter((i) => i.severity === 'low')
    setup({ 'GET /listing-health/scans/s1': () => json(200, scan('s1', { ...report, issues: low })) })
    expect((await screen.findByTestId('health-sentence')).textContent).toBe('Nothing important to fix. See 1 idea.')
    const list = screen.getByTestId('fix-list')
    expect(within(list).getByRole('heading', { name: 'Ideas to improve' })).toBeTruthy()
    expect(list.textContent).toContain('Optional. None of these stops approval.')
    expect(list.textContent).not.toContain('never go to the Inbox')
  })

  it('says when it was scanned and how the score moved, beside the score', async () => {
    setup({ 'GET /listing-health/scans': () => json(200, page([summary('s1', { score_change: 8 }), summary('s0', { score_change: -40 })])) })
    const line = await screen.findByTestId('scanned-at')
    expect(line.textContent).toMatch(/^Scanned .+ · Up 8 since the last scan$/)
  })

  it('says nothing about a change the backend does not send, and dates old marketplace data', async () => {
    const aged = { ...report, listing_ref: { ...report.listing_ref, source: 'live_snapshot', fetched_at: '2026-01-05T10:00:00Z' } }
    setup({ 'GET /listing-health/scans/s1': () => json(200, scan('s1', aged)) })
    expect((await screen.findByTestId('scanned-at')).textContent).toMatch(/^Scanned [^·]+$/)
    expect(screen.getByText(/^Data as of 5 Jan/)).toBeTruthy()
  })

  it('leads with the Critical banner on a hard gate', async () => {
    setup({
      'GET /listing-health/scans': () => json(200, page([summary('s1', { band: 'critical', hard_gates: ['T06'] })])),
      'GET /listing-health/scans/s1': () => json(200, scan('s1', critical, { band: 'critical', hard_gates: ['T06'] })),
    })
    const banner = await screen.findByTestId('critical-banner')
    expect(banner.textContent).toContain('Critical: Kuinn found a serious problem')
    expect(banner.textContent).toContain('A serious problem makes a listing Critical, whatever its score.')
    // The score never stops an approval, so nothing here says it does.
    expect(banner.textContent).not.toMatch(/block/i)
    // The gate is named, never a bare code.
    expect(banner.textContent).toContain('Found by this check: Title claims')
    expect(banner.textContent).not.toContain('T06')
    // The report's own evidence is behind the first fix's closed "More about this fix".
    const first = within(screen.getByRole('list', { name: 'Fixes in order' })).getAllByTestId('issue-card')[0]!
    expect((within(first).getByTestId('fix-more') as HTMLDetailsElement).open).toBe(false)
    expect(within(first).getByText("'Organic' is not backed by a certification fact")).toBeTruthy()
    expect(within(screen.getByRole('list', { name: 'Fixes in order' })).getAllByTestId('issue-card')[0]!.getAttribute('data-severity')).toBe('critical')
  })

  it('does not explain a Critical word the score card does not show: only a status or rule check failed', async () => {
    const byStatus = { ...critical, content_quality: { ...critical.content_quality, band: 'healthy', score: '85' }, hard_gates: ['C04'] }
    setup({
      'GET /listing-health/scans': () => json(200, page([summary('s1', { band: 'critical', hard_gates: ['C04'] })])),
      'GET /listing-health/scans/s1': () => json(200, scan('s1', byStatus, { band: 'critical', hard_gates: ['C04'] })),
    })
    expect((await screen.findByTestId('critical-banner')).textContent).not.toContain('whatever its score')
    expect(within(screen.getByTestId('score-summary')).getByTestId('band-chip').textContent).toContain('Healthy')
  })

  it('offers a first scan, sends it with an Idempotency-Key and follows it until it finishes', async () => {
    const { user, calls } = setup({
      'GET /listing-health/scans': [() => json(200, page([])), () => json(200, page([summary('s9')]))],
      'POST /listing-health/scans': () => json(202, { data: [summary('s9', { status: 'queued', score: null, band: null })] }),
      'GET /listing-health/scans/s9': [() => json(200, summary('s9', { status: 'running', score: null, band: null })), () => json(200, scan('s9', report))],
    })
    expect(await screen.findByTestId('not-scanned')).toBeTruthy()
    await user.click(screen.getAllByTestId('scan-now')[0]!)
    const post = calls.find((c) => c.method === 'POST' && c.path === '/listing-health/scans')
    expect(post?.body).toEqual({ targets: [{ listing_id: 'l1' }] })
    expect(await screen.findByTestId('scan-running')).toBeTruthy()
    await waitFor(() => expect(screen.getByRole('img', { name: /Health score 73/ })).toBeTruthy(), { timeout: 4000 })
  })

  it('says calmly when Kuinn could not read the listing', async () => {
    const { user } = setup({
      'POST /listing-health/scans': () => json(202, { data: [summary('s9', { status: 'queued' })] }),
      'GET /listing-health/scans/s9': () => json(200, summary('s9', { status: 'unavailable', score: null, band: null })),
    })
    await screen.findByRole('img', { name: /Health score 73/ })
    await user.click(screen.getByTestId('scan-now'))
    expect(await screen.findByTestId('scan-unavailable')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Fix with Kuinn: nothing to fix yet is a calm state with the questions and skips', async () => {
    const { user, calls } = setup({
      'POST /listing-health/scans/s1/fix': () =>
        json(202, { fix: null, asks: [{ issue_key: 'k01:main_keyword_bullets', check_ids: ['K01'], task_id: 't9' }], skipped: [{ issue_key: 'a03:material_value', reason: 'locked' }] }),
    })
    await user.click(await screen.findByTestId('fix-with-kuinn'))
    const calm = await screen.findByTestId('fix-nothing')
    expect(calm.textContent).toContain('Nothing to fix yet')
    expect(calm.textContent).toContain('one answer')
    expect(calm.textContent).toContain('A person locked this field')
    const post = calls.find((c) => c.method === 'POST' && c.path === '/listing-health/scans/s1/fix')
    expect(post?.body).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Fix with Kuinn: an ask that opened no question never sends the seller to the Inbox', async () => {
    const { user } = setup({
      'POST /listing-health/scans/s1/fix': () => json(202, { fix: null, asks: [{ issue_key: 'k01:main_keyword_bullets', check_ids: ['K01'], task_id: null }], skipped: [] }),
    })
    await user.click(await screen.findByTestId('fix-with-kuinn'))
    const calm = await screen.findByTestId('fix-nothing')
    expect(calm.textContent).toContain('only you can settle this')
    expect(within(calm).queryByRole('link', { name: 'Open the Inbox' })).toBeNull()
    expect(calm.textContent).not.toContain('No issue here')
  })

  it('Fix with Kuinn: the 422 "nothing in this report can be fixed" is the same calm state', async () => {
    const { user } = setup({
      'POST /listing-health/scans/s1/fix': () =>
        json(422, { error: { type: 'VALIDATION_FAILED', message: 'Nothing in this report can be fixed.', status: 422, correlation_id: 'r', details: [{ loc: ['body', 'issue_keys'], msg: 'x', type: 'x' }], error_report: null } }),
    })
    await user.click(await screen.findByTestId('fix-with-kuinn'))
    expect((await screen.findByTestId('fix-nothing')).textContent).toContain('Nothing to fix yet')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Fix with Kuinn: a scan older than the listing asks for a new scan, calmly', async () => {
    const { user } = setup({ 'POST /listing-health/scans/s1/fix': () => envelope(409, 'STALE_VERSION') })
    await user.click(await screen.findByTestId('fix-with-kuinn'))
    expect((await screen.findByTestId('fix-stale')).textContent).toContain('Scan again first')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Fix with Kuinn: "Scan again first" goes away once the listing was scanned again, and the next ask is a new one', async () => {
    const { user, fetchMock } = setup({
      'POST /listing-health/scans/s1/fix': () => envelope(409, 'STALE_VERSION'),
      'POST /listing-health/scans/s9/fix': () => envelope(409, 'LISTING_BUSY'),
      'GET /listing-health/scans': [() => json(200, page([summary('s1')])), () => json(200, page([summary('s9', { created_at: '2026-12-10T10:00:00Z' }), summary('s1')]))],
      'POST /listing-health/scans': () => json(202, { data: [summary('s9', { status: 'queued', score: null, band: null })] }),
      'GET /listing-health/scans/s9': () => json(200, scan('s9', report, { created_at: '2026-12-10T10:00:00Z' })),
    })
    await user.click(await screen.findByTestId('fix-with-kuinn'))
    await screen.findByTestId('fix-stale')
    await user.click(screen.getByTestId('scan-now'))
    await waitFor(() => expect(screen.queryByTestId('fix-stale')).toBeNull(), { timeout: 4000 })
    await user.click(screen.getByTestId('fix-with-kuinn'))
    await screen.findByTestId('fix-busy')
    const keys = fetchMock.mock.calls.map(([r]) => r as Request).filter((r) => r.url.endsWith('/fix')).map((r) => r.headers.get('Idempotency-Key'))
    expect(keys).toHaveLength(2)
    expect(keys[1]).not.toBe(keys[0])
  })

  it('Fix with Kuinn: a fix or draft already running reads as busy, calmly', async () => {
    const { user } = setup({ 'POST /listing-health/scans/s1/fix': () => envelope(409, 'LISTING_BUSY') })
    await user.click(await screen.findByTestId('fix-with-kuinn'))
    expect((await screen.findByTestId('fix-busy')).textContent).toContain('Already working on this listing')
    expect(screen.queryByTestId('fix-not-available')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Fix with Kuinn: while listing_health_fixes_enabled is false, not available yet shows up front with no button, and nothing is sent', async () => {
    const { calls } = setup({}, { fixes: false })
    await screen.findByRole('img', { name: /Health score 73/ })
    expect((await screen.findByTestId('fix-not-available')).textContent).toContain('Fixes are not available yet')
    expect(screen.queryByTestId('fix-with-kuinn')).toBeNull()
    expect(screen.queryByTestId('fix-no-change')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(calls.some((c) => c.method === 'POST' && c.path.endsWith('/fix'))).toBe(false)
  })

  it('Fix with Kuinn: while listing_health_fixes_enabled is true, the button shows and the fix is asked for', async () => {
    const { user, calls } = setup({ 'POST /listing-health/scans/s1/fix': () => json(202, { fix: null, asks: [], skipped: [] }) })
    await user.click(await screen.findByTestId('fix-with-kuinn'))
    expect(await screen.findByTestId('fix-nothing')).toBeTruthy()
    expect(screen.queryByTestId('fix-not-available')).toBeNull()
    expect(calls.some((c) => c.method === 'POST' && c.path === '/listing-health/scans/s1/fix')).toBe(true)
  })

  it('Fix with Kuinn: 501 (Listing Health off) reads as not available yet and hides the action', async () => {
    const { user } = setup({ 'POST /listing-health/scans/s1/fix': () => envelope(501, 'NOT_IMPLEMENTED') })
    await user.click(await screen.findByTestId('fix-with-kuinn'))
    expect(await screen.findByTestId('fix-not-available')).toBeTruthy()
    expect(screen.queryByTestId('fix-with-kuinn')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Fix with Kuinn: 409 NOT_IMPLEMENTED (no fix step installed) reads as not available yet', async () => {
    const { user } = setup({ 'POST /listing-health/scans/s1/fix': () => envelope(409, 'NOT_IMPLEMENTED', 'Fixes are not available yet.') })
    await user.click(await screen.findByTestId('fix-with-kuinn'))
    expect((await screen.findByTestId('fix-not-available')).textContent).toContain('Fixes are not available yet')
    expect(screen.queryByTestId('fix-with-kuinn')).toBeNull()
    expect(screen.queryByTestId('fix-stale')).toBeNull()
    expect(screen.queryByTestId('fix-busy')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Fix with Kuinn: a 409 of another type (key reused) is an error with its reference, not a calm state', async () => {
    const { user } = setup({ 'POST /listing-health/scans/s1/fix': () => envelope(409, 'IDEMPOTENCY_KEY_REUSED') })
    await user.click(await screen.findByTestId('fix-with-kuinn'))
    expect((await screen.findByRole('alert')).textContent).toContain('Kuinn couldn’t start the fix')
    expect(screen.queryByTestId('fix-not-available')).toBeNull()
  })

  it('Fix with Kuinn: a 422 not at issue_keys is an error, not "nothing to fix"', async () => {
    const { user } = setup({
      'POST /listing-health/scans/s1/fix': () => envelope(422, 'VALIDATION_FAILED', 'Bad request.', [{ loc: ['body', 'scope'], msg: 'x', type: 'x' }]),
    })
    await user.click(await screen.findByTestId('fix-with-kuinn'))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.queryByTestId('fix-nothing')).toBeNull()
  })

  it('a fix that passes its checks reads the listing again: Open Review then shows the text with the fix', async () => {
    const fix = { id: 'f1', listing_id: 'l1', state: 'proposed', before_version_id: 'v1', after_version_id: null, before_scan_id: 's1', after_scan_id: null, proposed_at: '2026-12-09T10:01:00Z', changed_paths: [] }
    const server = { fix }
    const { calls } = setup({
      'GET /listing-health/fixes': () => json(200, page([server.fix])),
      'GET /listing-health/fixes/f1': () => json(200, server.fix),
      'GET /listing-health/fixes/f1/history': () => json(200, { listing_id: 'l1', fix_id: 'f1', events: [] }),
    })
    await waitFor(() => expect(screen.getByTestId('fix-status').getAttribute('data-state')).toBe('proposed'))
    const reads = () => calls.filter((c) => c.method === 'GET' && c.path === '/listings/l1').length
    const before = reads()
    server.fix = { ...fix, state: 'validated', after_version_id: 'v2', after_scan_id: 's1', changed_paths: ['content.title'] } as unknown as typeof fix
    await waitFor(() => expect(screen.getByTestId('fix-status').getAttribute('data-state')).toBe('validated'), { timeout: 4000 })
    await waitFor(() => expect(reads()).toBeGreaterThan(before))
  })

  it('a checked fix shows its stepper, the four safety checks and the way to Review, with no Approve button', async () => {
    const fix = {
      id: 'f1',
      listing_id: 'l1',
      state: 'validated',
      before_version_id: 'v0',
      after_version_id: 'v1',
      before_scan_id: 's1',
      after_scan_id: 's1',
      proposed_at: '2026-12-09T10:01:00Z',
      changed_paths: ['content.title'],
      before_score: '64',
      after_score: '72.5',
    }
    setup({
      'GET /listing-health/fixes': () => json(200, page([fix])),
      'GET /listing-health/fixes/f1': () => json(200, fix),
      'GET /listing-health/fixes/f1/history': () =>
        json(200, {
          listing_id: 'l1',
          fix_id: 'f1',
          events: [
            {
              id: 'e1',
              fix_id: 'f1',
              listing_id: 'l1',
              seq: 1,
              kind: 'validation',
              round: 1,
              passed: true,
              created_at: '2026-12-09T10:02:00Z',
              checks: [
                { check: 'deterministic', outcome: 'passed', reasons: [] },
                { check: 'marketplace', outcome: 'not_validated', reasons: [] },
                { check: 'rescore', outcome: 'passed', reasons: ['T03 rose from 40 to 90'] },
                { check: 'regression', outcome: 'passed', reasons: [] },
              ],
            },
          ],
        }),
    })
    const status = await screen.findByTestId('fix-status')
    expect(status.getAttribute('data-state')).toBe('validated')
    expect(screen.getByTestId('health-sentence').textContent).toBe('A fix is waiting for approval.')
    // The marketplace had no part in it, so the line never says every check passed.
    await within(status).findByText('The fix passed the checks that ran. The marketplace did not check it.')
    expect(within(status).getByRole('list', { name: 'Progress' })).toBeTruthy()
    const checks = await screen.findByRole('list', { name: 'Safety checks' })
    expect(checks.children).toHaveLength(4)
    expect(within(screen.getByTestId('check-marketplace')).getByText('Not checked with the marketplace')).toBeTruthy()
    expect(screen.getByText('T03 rose from 40 to 90')).toBeTruthy()
    expect(screen.getByTestId('fix-open-review').textContent).toContain('Open Review to approve')
    const changed = screen.getByRole('list', { name: 'Changed fields' })
    expect(changed.textContent).toContain('Organic cotton kurta set')
    expect(screen.queryByRole('button', { name: /^approve|^publish|^send/i })).toBeNull()
    // What changed comes first, then the scores, then the checks behind it.
    const after = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(after(changed, await screen.findByRole('heading', { name: 'Health score before' }))).toBe(true)
    expect(after(screen.getByTestId('before-after'), checks)).toBe(true)
    expect(screen.getByTestId('validation-results').textContent).toContain('Safety checks, try 1')
    expect(screen.getByTestId('check-rescore').textContent).toContain('New health score')
  })

  describe('the text before and after a fix', () => {
    const fix = {
      id: 'f1',
      listing_id: 'l1',
      state: 'validated',
      before_version_id: 'v0',
      after_version_id: 'v1',
      before_scan_id: 's1',
      after_scan_id: 's1',
      proposed_at: '2026-12-09T10:01:00Z',
      changed_paths: ['content.title', 'content.description'],
    }
    const changes = [
      { path: 'content.title', before: 'Kurta set', after: 'Cotton kurta set for women' },
      { path: 'content.description', before: null, after: 'A cotton kurta set.' },
    ]
    const open = async (over: Record<string, unknown>) => {
      setup({
        // The list never carries the text; only the single read does.
        'GET /listing-health/fixes': () => json(200, page([fix])),
        'GET /listing-health/fixes/f1': () => json(200, { ...fix, ...over }),
        'GET /listing-health/fixes/f1/history': () => json(200, { listing_id: 'l1', fix_id: 'f1', events: [] }),
      })
      return screen.findByRole('list', { name: 'Changed fields' })
    }

    it.each([
      ['a current fix', { changes }],
      ['a fix the listing has moved on from', { changes, state: 'verify_failed', verify_failed_reason: 'superseded', after_version_id: 'v-old' }],
    ])('shows both texts per field for %s', async (_, over) => {
      const list = await open(over)
      const [title, description] = [...list.children] as HTMLElement[]
      expect(within(title!).getAllByRole('term').map((t) => t.textContent)).toEqual(['Before', 'After'])
      expect(within(title!).getAllByRole('definition').map((d) => d.textContent)).toEqual(['Kurta set', 'Cotton kurta set for women'])
      expect(within(description!).getAllByRole('definition').map((d) => d.textContent)).toEqual(['Empty', 'A cotton kurta set.'])
      expect(screen.getByTestId('before-after').textContent).not.toContain('can’t be shown')
      expect(list.textContent).not.toContain('The new text can’t be shown here.')
    })

    it('says the earlier text can’t be shown when the backend does not send it', async () => {
      const list = await open({})
      expect(within(list).queryAllByRole('term')).toHaveLength(0)
      expect(list.textContent).toContain('Organic cotton kurta set')
      expect(screen.getByTestId('before-after').textContent).toContain('The earlier text is kept with the fix. It can’t be shown here yet.')
    })

    it.each([
      ['no changes', {}, 2],
      ['one field left out of changes', { changes: changes.slice(0, 1) }, 1],
    ])('says the new text can’t be shown once the listing has moved on, with %s', async (_, over, missing) => {
      const list = await open({ ...over, state: 'verify_failed', verify_failed_reason: 'superseded', after_version_id: 'v-old' })
      expect(within(list).getAllByText('The new text can’t be shown here.')).toHaveLength(missing)
      // Review and the current listing hold another version's text, not this fix's.
      expect(list.textContent).not.toContain('Review')
      expect(list.textContent).not.toContain('Organic cotton kurta set')
    })

    it('keeps the line while one changed field has no text', async () => {
      const list = await open({ changes: changes.slice(0, 1) })
      expect(within(list).getAllByRole('term')).toHaveLength(2)
      expect(screen.getByTestId('before-after').textContent).toContain('Some of the earlier text is kept with the fix but can’t be shown here.')
    })
  })

  describe('put the earlier text back', () => {
    const sent = {
      id: 'f1',
      listing_id: 'l1',
      state: 'verified_live',
      before_version_id: 'v0',
      after_version_id: 'v1',
      before_scan_id: 's1',
      after_scan_id: 's1',
      proposed_at: '2026-12-09T10:01:00Z',
      changed_paths: ['content.title', 'content.description'],
      rollback_of: null,
      rolled_back_by: null,
    }
    const undo = { ...sent, id: 'r1', state: 'proposed', after_version_id: null, after_scan_id: null, changed_paths: [], proposed_at: '2026-12-10T10:01:00Z', rollback_of: 'f1' }
    const none = (id: string) => () => json(200, { listing_id: 'l1', fix_id: id, events: [] })
    const POST = 'POST /listing-health/fixes/f1/rollback'
    const open = (fix: Record<string, unknown>, routes: Record<string, Handler | Handler[]> = {}, opts: Parameters<typeof setup>[1] = {}) =>
      setup(
        {
          'GET /listing-health/fixes': () => json(200, page([fix])),
          'GET /listing-health/fixes/f1/history': none('f1'),
          'GET /listing-health/fixes/r1': () => json(200, undo),
          [`GET /listing-health/fixes/${fix.id as string}`]: () => json(200, fix),
          'GET /listing-health/fixes/r1/history': none('r1'),
          ...routes,
        },
        opts,
      )
    const posts = (calls: { method: string; path: string }[]) => calls.filter((c) => c.method === 'POST' && c.path.endsWith('/rollback'))

    it.each(['verified_live', 'verify_failed'])('is offered on a %s fix', async (state) => {
      open({ ...sent, state })
      expect((await screen.findByTestId('fix-rollback')).textContent).toBe('Put the earlier text back')
      expect(screen.queryByTestId('rollback-waits')).toBeNull()
    })

    it('while Kuinn still checks a sent fix live, says when it can be asked for instead of a button the server refuses', async () => {
      open({ ...sent, state: 'published' })
      expect((await screen.findByTestId('rollback-waits')).textContent).toBe('You can put the earlier text back once that check is done.')
      expect(screen.queryByTestId('fix-rollback')).toBeNull()
    })

    it.each([
      ['a role that may not ask for a fix', {}, { role: 'admin' as const }],
      ['a brand with fixes switched off', {}, { fixes: false }],
      ['a rollback that was sent', { rollback_of: 'f0' }, {}],
    ])('promises no undo after the live check to %s', async (_, over, opts) => {
      open({ ...sent, state: 'published', ...over }, {}, opts)
      await screen.findByTestId('fix-status')
      await screen.findByTestId('checks-pending')
      expect(screen.queryByTestId('rollback-waits')).toBeNull()
      expect(screen.queryByTestId('fix-rollback')).toBeNull()
    })

    it.each([
      ['a fix still being checked', { state: 'proposed' }, {}],
      ['a fix that waits for approval', { state: 'validated' }, {}],
      ['a fix that was turned down, with nothing sent before it', { state: 'rejected' }, {}],
      ['a change that already put the earlier text back', { rollback_of: 'f0' }, {}],
      ['a role that may not ask for a fix', {}, { role: 'admin' as const }],
      ['a brand with fixes switched off', {}, { fixes: false }],
      ['a backend that does not know it yet', { rollback_of: undefined }, {}],
    ])('is not offered for %s', async (_, over, opts) => {
      open({ ...sent, ...over }, {}, opts)
      await screen.findByTestId('fix-status')
      await screen.findByTestId('checks-pending')
      expect(screen.queryByTestId('fix-rollback')).toBeNull()
    })

    it('can’t be used while AI is paused, and says why', async () => {
      const { user, calls } = open(sent, { 'GET /auth/me': () => json(200, { ...me, ai_paused: true }) })
      const button = () => screen.getByRole('button', { name: 'Put the earlier text back', description: /^AI is paused\./ })
      await waitFor(() => expect(button().getAttribute('aria-disabled')).toBe('true'))
      await user.click(button())
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(posts(calls)).toHaveLength(0)
    })

    it('asks first, from the keyboard too, and Cancel or Escape sends nothing and returns to the button', async () => {
      const { user, calls } = open(sent)
      const button = await screen.findByTestId('fix-rollback')
      button.focus()
      await user.keyboard('{Enter}')
      const dialog = await screen.findByRole('alertdialog', { name: 'Put the earlier text back?' })
      expect(within(dialog).getByText('Kuinn will bring back the earlier title and description; a person approves it first, and nothing is sent until then.')).toBeTruthy()
      expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }))
      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
      await waitFor(() => expect(document.activeElement).toBe(button))
      await user.click(button)
      await user.click(await screen.findByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
      expect(posts(calls)).toHaveLength(0)
    })

    it('says it is asking, then follows the new change and moves focus to its status', async () => {
      let answer: (r: Response) => void = () => {}
      const { user, calls } = open(sent, { [POST]: () => new Promise<Response>((r) => (answer = r)) })
      await user.click(await screen.findByTestId('fix-rollback'))
      await user.click(await screen.findByTestId('rollback-confirm'))
      const confirm = await screen.findByRole('button', { name: 'Asking Kuinn…' })
      expect((confirm as HTMLButtonElement).disabled).toBe(true)
      // It can't be closed half way.
      await user.keyboard('{Escape}')
      expect(screen.getByRole('alertdialog')).toBeTruthy()
      await act(async () => answer(json(202, { fix: undo, asks: [], skipped: [] })))
      await waitFor(() => expect(screen.getByTestId('fix-status').getAttribute('data-state')).toBe('proposed'))
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(screen.getByTestId('rollback-note').textContent).toBe('This change puts back the text from before an earlier change.')
      expect(screen.getByText('Kuinn is checking the earlier text…')).toBeTruthy()
      expect(screen.queryByTestId('fix-rollback')).toBeNull()
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Status of this change' })))
      expect(posts(calls)).toHaveLength(1)
    })

    it('says a refusal calmly by the button, in the server’s words when they name the field, and keeps the button', async () => {
      const line = 'Changed again after this fix: Title. Kuinn does not replace newer text.'
      const { user } = open(sent, { [POST]: () => envelope(409, 'INVALID_STATUS_TRANSITION', line, [{ loc: ['fix', 'text_changed'], msg: line }]) })
      await user.click(await screen.findByTestId('fix-rollback'))
      await user.click(await screen.findByTestId('rollback-confirm'))
      const calm = await screen.findByTestId('rollback-refused')
      expect(calm.getAttribute('role')).toBe('status')
      expect(calm.textContent).toBe(`The text was changed again later${line}`)
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(screen.queryByRole('alert')).toBeNull()
      await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('fix-rollback')))
    })

    it('an edit that was never sent is named, not "Scan again first", which would not help', async () => {
      const { user } = open(sent, { [POST]: () => envelope(409, 'INVALID_STATUS_TRANSITION', 'm', [{ loc: ['listing', 'unpublished_edit'], msg: 'm' }]) })
      await user.click(await screen.findByTestId('fix-rollback'))
      await user.click(await screen.findByTestId('rollback-confirm'))
      const calm = await screen.findByTestId('rollback-refused')
      expect(calm.textContent).toContain('Send the newest version first')
      expect(calm.textContent).not.toContain('Scan again first')
    })

    it('a fault is an alert with its reference, and trying again is the same request', async () => {
      const { user, fetchMock } = open(sent, { [POST]: () => envelope(500, 'INTERNAL_ERROR') })
      for (let i = 0; i < 2; i++) {
        await user.click(await screen.findByTestId('fix-rollback'))
        await user.click(await screen.findByTestId('rollback-confirm'))
        await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
      }
      const alert = screen.getByRole('alert')
      expect(alert.textContent).toContain('Kuinn couldn’t put the earlier text back')
      expect(alert.textContent).toContain('req-test')
      const keys = fetchMock.mock.calls.map(([r]) => r as Request).filter((r) => r.url.endsWith('/rollback')).map((r) => r.headers.get('Idempotency-Key'))
      expect(keys).toHaveLength(2)
      expect(keys[0]).toBeTruthy()
      expect(keys[1]).toBe(keys[0])
    })

    it('"Scan again first" goes away once the listing was scanned again', async () => {
      const { user } = open(sent, {
        [POST]: () => envelope(409, 'STALE_VERSION'),
        'GET /listing-health/scans': [() => json(200, page([summary('s1')])), () => json(200, page([summary('s9', { created_at: '2026-12-10T10:00:00Z' }), summary('s1')]))],
        'POST /listing-health/scans': () => json(202, { data: [summary('s9', { status: 'queued', score: null, band: null })] }),
        'GET /listing-health/scans/s9': () => json(200, scan('s9', report, { created_at: '2026-12-10T10:00:00Z' })),
      })
      await user.click(await screen.findByTestId('fix-rollback'))
      await user.click(await screen.findByTestId('rollback-confirm'))
      expect((await screen.findByTestId('rollback-refused')).textContent).toContain('Scan again first')
      await user.click(screen.getByTestId('scan-now'))
      await waitFor(() => expect(screen.queryByTestId('rollback-refused')).toBeNull(), { timeout: 4000 })
      expect(screen.getByTestId('fix-rollback')).toBeTruthy()
    })

    it('a rollback that was turned down says the text was not put back, and can be asked for again', async () => {
      const { user, calls } = open({ ...undo, state: 'rejected' }, { [POST]: () => json(202, { fix: { ...undo, id: 'r2' }, asks: [], skipped: [] }), 'GET /listing-health/fixes/r2': () => json(200, { ...undo, id: 'r2' }) })
      expect((await screen.findByTestId('rollback-note')).textContent).toContain('It was not put back.')
      await user.click(await screen.findByTestId('fix-rollback'))
      await user.click(await screen.findByTestId('rollback-confirm'))
      // The change it asks to undo is the first one, not the rollback that stopped.
      await waitFor(() => expect(posts(calls).map((c) => c.path)).toEqual(['/listing-health/fixes/f1/rollback']))
      await waitFor(() => expect(screen.getByTestId('fix-status').getAttribute('data-state')).toBe('proposed'))
    })

    describe('when the newest fix never went out', () => {
      const dropped = { ...sent, id: 'f2', state: 'rejected', after_version_id: null, after_scan_id: null, changed_paths: ['content.bullets'], proposed_at: '2026-12-11T10:01:00Z' }
      const list = (...fixes: unknown[]) => ({
        // The newest one alone (limit=1), or the listing's fixes.
        'GET /listing-health/fixes': ((c) => json(200, page(c.query.includes('limit=1&') || c.query.endsWith('limit=1') ? fixes.slice(0, 1) : fixes))) as Handler,
        'GET /listing-health/fixes/f2/history': none('f2'),
      })

      it('offers the undo of the change that was sent, says which one, and asks for that one', async () => {
        const { user, calls } = open(dropped, { ...list(dropped, { ...sent, changed_paths: ['content.title'] }), [POST]: () => json(202, { fix: undo, asks: [], skipped: [] }) })
        await user.click(await screen.findByTestId('fix-rollback'))
        expect(screen.getByTestId('rollback-earlier').textContent).toMatch(/^This fix never went out\. You can still undo the change of 9 Dec, \d\d:\d\d, which was sent\.$/)
        // The fields named are those of the sent change, not of the dropped fix.
        expect((await screen.findByRole('alertdialog')).textContent).toMatch(/Kuinn will bring back the earlier title, from before the change of 9 Dec, \d\d:\d\d;/)
        await user.click(screen.getByTestId('rollback-confirm'))
        await waitFor(() => expect(posts(calls).map((c) => c.path)).toEqual(['/listing-health/fixes/f1/rollback']))
        await waitFor(() => expect(screen.getByTestId('fix-status').getAttribute('data-state')).toBe('proposed'))
        expect(screen.queryByTestId('rollback-earlier')).toBeNull()
      })

      it.each([
        ['the sent change was already undone', {}, [{ ...undo, state: 'verified_live' }, sent], {}],
        ['it left a draft that a reviewer turned down', { after_version_id: 'v2' }, [sent], {}],
        ['this role may not ask for it', {}, [sent], { role: 'admin' as const }],
      ])('offers nothing when %s', async (_, over, older, opts) => {
        const newest = { ...dropped, ...over }
        const { calls } = open(newest, list(newest, ...older), opts)
        await screen.findByTestId('fix-status')
        await screen.findByTestId('checks-pending')
        if (!('role' in opts)) await waitFor(() => expect(calls.filter((c) => c.path === '/listing-health/fixes')).toHaveLength(2))
        expect(screen.queryByTestId('fix-rollback')).toBeNull()
        expect(screen.queryByTestId('rollback-earlier')).toBeNull()
      })

      it('reads the older fixes only then', async () => {
        const { calls } = open(sent)
        await screen.findByTestId('fix-rollback')
        await screen.findByTestId('checks-pending')
        expect(calls.filter((c) => c.path === '/listing-health/fixes')).toHaveLength(1)
      })
    })

    it('the history says which change undid which', async () => {
      const e = (seq: number, fix_id: string, over: Record<string, unknown>) => ({ id: `e${seq}`, fix_id, listing_id: 'l1', seq, created_at: `2026-12-09T1${seq}:00:00Z`, ...over })
      open(sent, {
        'GET /listing-health/listings/l1/fix-history': () =>
          json(200, { listing_id: 'l1', events: [e(1, 'f1', { kind: 'request', rollback_of: null }), e(2, 'r1', { kind: 'request', rollback_of: 'f1' }), e(3, 'r1', { kind: 'state', to_state: 'published' })] }),
      })
      const list = await screen.findByRole('list', { name: 'Fix events, oldest first' })
      expect(list.children[1]!.textContent).toContain('Asked to put back the text from before the change of 9 Dec')
      expect(list.children[2]!.textContent).toContain('this undid the change of 9 Dec')
    })
  })

  it('says the brand could not be read instead of "not on" when GET /tenants/me fails', async () => {
    setup({ 'GET /tenants/me': () => envelope(403, 'PERMISSION_DENIED') })
    expect(await screen.findByText('Couldn’t load your brand')).toBeTruthy()
    expect(screen.queryByText('Listing health is not on for this brand')).toBeNull()
  })

  it('history: a low-confidence scan reads Provisional, with the overall band in its own slot', async () => {
    setup({ 'GET /listing-health/scans': () => json(200, page([summary('s1'), summary('s0', { confidence: 'low', band: 'critical', score: '85' })])) })
    const history = await screen.findByTestId('health-history')
    const rows = within(history).getAllByTestId('scan-score-line')
    expect(rows[1]!.textContent).toContain('Overall:')
    expect(rows[1]!.textContent).toContain('Health score 85')
    expect(rows[1]!.textContent).toContain('Rough score')
    expect(rows[0]!.textContent).not.toContain('Rough score')
  })

  it('a thin scan (overall Not enough data, compliance unknown) never reads Healthy, Clear or "no change needed"', async () => {
    const thin = {
      ...report,
      overall: 'insufficient_data',
      content_quality: { ...report.content_quality, band: 'healthy', score: '100', coverage: '0.09', confidence: 'low' },
      compliance_status: { state: 'unknown', coverage: '0', checks: ['C01', 'C02', 'C03', 'C04', 'C05'] },
      issues: [],
    }
    setup({
      'GET /listing-health/scans': () => json(200, page([summary('s1', { band: 'insufficient_data', score: '100', coverage: '0.09', confidence: 'low' })])),
      'GET /listing-health/scans/s1': () => json(200, scan('s1', thin)),
    })
    const ring = await screen.findByRole('img', { name: /^No health score\. Not enough data\./ })
    expect(ring.textContent).toBe('–')
    const panel = screen.getByTestId('compliance-panel')
    expect(within(panel).getByTestId('compliance-chip').textContent).toContain('Not measured yet')
    expect(within(panel).getByTestId('compliance-chip').getAttribute('data-tone')).toBe('neutral')
    expect(panel.textContent).not.toContain('Clear')
    const fixList = screen.getByTestId('fix-list')
    expect(fixList.textContent).toContain('Nothing to fix yet')
    expect(fixList.textContent).not.toContain('already good')
    expect(await screen.findByTestId('fix-thin-data')).toBeTruthy()
    expect(screen.queryByTestId('fix-no-change')).toBeNull()
    expect(screen.getByTestId('dimension-confidence').textContent).toContain('they are not a grade')
    expect(screen.getByTestId('low-coverage-line')).toBeTruthy()
    expect(screen.queryByText('Healthy')).toBeNull()
    // The history line says it too, without a number.
    const line = within(screen.getByTestId('health-history')).getByTestId('scan-score-line')
    expect(line.textContent).toContain('Not enough data')
    expect(line.textContent).not.toContain('Health score')
  })

  it('compliance unknown under a real band (Needs work) says no content change, not a full pass, in the list and the fix panel', async () => {
    // The engine keeps the worse band when compliance is unknown and the content is not Healthy.
    const body = { ...report, overall: 'needs_work', compliance_status: { state: 'unknown', coverage: '0', checks: [] }, issues: [] }
    setup({ 'GET /listing-health/scans/s1': () => json(200, scan('s1', body)) })
    const fixList = await screen.findByTestId('fix-list')
    expect(fixList.textContent).toContain('No text change needed')
    expect(fixList.textContent).toContain('not a full pass')
    expect(screen.getByTestId('compliance-chip').textContent).toContain('Not measured yet')
    const panel = await screen.findByTestId('fix-compliance-unmeasured')
    // Why is said once, in the fix list.
    expect(panel.textContent).toBe('Kuinn has nothing to rewrite here.')
    expect(screen.queryByTestId('fix-no-change')).toBeNull()
  })

  it('Healthy content on good coverage with compliance unknown (the engine sends Not enough data) says compliance is why, never "too little"', async () => {
    // The engine's real output (scoring.overall): content Healthy at 95% coverage, compliance unknown.
    const body = {
      ...report,
      overall: 'insufficient_data',
      content_quality: {
        ...report.content_quality,
        band: 'healthy',
        score: '88.0',
        coverage: '0.95',
        confidence: 'medium',
        confidence_reasons: ['the marketplace status and rules was not measured: no compliance check could be scored', 'Based on 95% of the checks'],
      },
      compliance_status: { state: 'unknown', coverage: '0', checks: ['C01', 'C02', 'C03', 'C04', 'C05'] },
      issues: [],
    }
    setup({
      'GET /listing-health/scans': () => json(200, page([summary('s1', { band: 'insufficient_data', score: '88.0', coverage: '0.95', confidence: 'medium' })])),
      'GET /listing-health/scans/s1': () => json(200, scan('s1', body)),
    })
    const summaryCard = await screen.findByTestId('score-summary')
    // The measured content number stays, in a neutral tone, under the Not enough data chip.
    const ring = within(summaryCard).getByRole('img', { name: /^Health score 88 out of 100\. Not enough data\./ })
    expect(ring.textContent).toContain('88')
    expect(within(summaryCard).getByTestId('band-chip').getAttribute('data-tone')).toBe('neutral')
    expect(within(summaryCard).getByTestId('compliance-ungraded-line').textContent).toContain('Kuinn could not check the marketplace status and rules')
    expect(within(summaryCard).queryByTestId('low-coverage-line')).toBeNull()
    expect(summaryCard.textContent).not.toContain('could check too little')
    expect(screen.queryByText('Healthy')).toBeNull()
    const fixList = screen.getByTestId('fix-list')
    expect(fixList.textContent).toContain('Not graded yet')
    expect(fixList.textContent).toContain('does not grade this listing yet')
    expect(fixList.textContent).not.toContain('could check too little')
    expect(fixList.textContent).not.toContain('already good')
    const panel = await screen.findByTestId('fix-not-graded')
    expect(panel.textContent).toBe('Kuinn has nothing to rewrite here.')
    expect(screen.queryByTestId('fix-thin-data')).toBeNull()
    expect(screen.queryByTestId('fix-no-change')).toBeNull()
    // The content was graded on enough checks, so the dimension numbers carry no "not a grade" note.
    expect(screen.queryByTestId('dimension-not-a-grade')).toBeNull()
  })

  it('a scan reason, band or compliance state this build does not know still renders the page', async () => {
    const body = { ...report, overall: 'brand_new_band', compliance_status: { ...report.compliance_status, state: 'brand_new_state' } }
    setup({
      'GET /listing-health/scans': () => json(200, page([summary('s1', { reason: 'brand_new_reason', band: 'brand_new_band' })])),
      'GET /listing-health/scans/s1': () => json(200, scan('s1', body)),
    })
    const history = await screen.findByTestId('health-history')
    expect(history.textContent).toContain('Scan')
    expect(within(history).getByTestId('band-chip').textContent).toContain('Not known yet')
    expect(screen.getByTestId('compliance-chip').getAttribute('data-tone')).toBe('neutral')
  })

  it('an overall band this build does not know never leaves a green content band, a number or "already good"', async () => {
    const body = {
      ...report,
      overall: 'brand_new_band',
      content_quality: { ...report.content_quality, band: 'healthy', score: '95' },
      issues: [],
    }
    setup({ 'GET /listing-health/scans/s1': () => json(200, scan('s1', body)) })
    const summary = await screen.findByTestId('score-summary')
    const chip = within(summary).getByTestId('band-chip')
    expect(chip.getAttribute('data-tone')).toBe('neutral')
    expect(chip.textContent).not.toContain('Healthy')
    expect(within(summary).getByTestId('score-ring').textContent).toBe('–')
    expect(screen.getByTestId('fix-list').textContent).not.toContain('already good')
  })

  it('a first scan that fails says there is no report yet, with one scan action', async () => {
    const { user } = setup({
      'GET /listing-health/scans': () => json(200, page([])),
      'POST /listing-health/scans': () => json(202, { data: [summary('s9', { status: 'queued', score: null, band: null })] }),
      'GET /listing-health/scans/s9': () => json(200, summary('s9', { status: 'failed', score: null, band: null, error_code: 'ENGINE_ERROR' })),
    })
    await screen.findByTestId('not-scanned')
    await user.click(screen.getByTestId('scan-now'))
    const banner = await screen.findByTestId('scan-failed')
    expect(banner.textContent).toContain('There is no report yet')
    expect(banner.textContent).not.toContain('stays below')
    expect(screen.getAllByTestId('scan-now')).toHaveLength(1)
    expect(screen.queryByTestId('not-scanned')).toBeNull()
  })

  it.each([
    ['BUDGET_EXCEEDED', 'resets at 5:30 am IST', false],
    ['INTERNAL_ERROR', 'Code: INTERNAL_ERROR', true],
  ])('a scan that fails with %s says why in words, or keeps the code when it has none', async (error_code, text, shown) => {
    const { user } = setup({
      'POST /listing-health/scans': () => json(202, { data: [summary('s9', { status: 'queued', score: null, band: null })] }),
      'GET /listing-health/scans/s9': () => json(200, summary('s9', { status: 'failed', score: null, band: null, error_code })),
    })
    await screen.findByRole('img', { name: /Health score 73/ })
    await user.click(screen.getByTestId('scan-now'))
    const banner = await screen.findByTestId('scan-failed')
    expect(banner.textContent).toContain(text)
    expect(banner.textContent!.includes('Code:')).toBe(shown)
    expect(banner.textContent).toContain('The last finished report stays below.')
  })

  it('today’s scan allowance reads calmly, in the server’s words, never as an alert', async () => {
    const { user } = setup({
      'POST /listing-health/scans': () =>
        json(
          429,
          { error: { type: 'BUDGET_EXCEEDED', message: 'Today’s listing scan budget for this brand is used up.', status: 429, correlation_id: 'r', details: [], error_report: null } },
          { 'Retry-After': '7200' },
        ),
    })
    await screen.findByRole('img', { name: /Health score 73/ })
    await user.click(screen.getByTestId('scan-now'))
    const calm = await screen.findByTestId('scan-start-calm')
    expect(calm.textContent).toContain('scan budget for this brand is used up')
    expect(calm.textContent).toContain('about 2 hours')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a fix a reviewer rejected after its checks stops at Approved, and says who stopped it', async () => {
    const fix = { id: 'f1', listing_id: 'l1', state: 'rejected', before_scan_id: 's1', proposed_at: '2026-12-09T10:01:00Z', changed_paths: [] }
    const ev = (seq: number, over: Record<string, unknown>) => ({ id: `e${seq}`, fix_id: 'f1', listing_id: 'l1', seq, created_at: '2026-12-09T10:02:00Z', ...over })
    setup({
      'GET /listing-health/fixes': () => json(200, page([fix])),
      'GET /listing-health/fixes/f1': () => json(200, fix),
      'GET /listing-health/fixes/f1/history': () =>
        json(200, {
          listing_id: 'l1',
          fix_id: 'f1',
          events: [
            ev(1, { kind: 'validation', round: 1, passed: true, checks: [] }),
            ev(2, { kind: 'state', from_state: 'proposed', to_state: 'validated' }),
            ev(3, { kind: 'feedback', reason_code: 'tone', note: 'Too long' }),
            ev(4, { kind: 'state', from_state: 'validated', to_state: 'rejected' }),
          ],
        }),
    })
    const status = await screen.findByTestId('fix-status')
    await waitFor(() => expect(status.textContent).toContain('A reviewer rejected this fix'))
    const steps = within(status).getByRole('list', { name: 'Progress' }).children
    expect(steps[1]!.textContent).toContain('(done)')
    expect(steps[2]!.textContent).toContain('(stopped)')
    expect(within(status).queryByRole('listitem', { current: 'step' })).toBeNull()
  })

  describe('a scan in flight, kept in the URL', () => {
    it('is put there when it starts and taken out when it ends', async () => {
      const { user, urlScan } = setup({
        'POST /listing-health/scans': () => json(202, { data: [summary('s9', { status: 'queued', score: null, band: null })] }),
        'GET /listing-health/scans/s9': [() => json(200, summary('s9', { status: 'running', score: null, band: null })), () => json(200, scan('s9', report))],
      })
      await screen.findByRole('img', { name: /Health score 73/ })
      expect(urlScan).not.toHaveBeenCalled()
      await user.click(screen.getByTestId('scan-now'))
      await waitFor(() => expect(urlScan.mock.calls).toEqual([['s9']]))
      await waitFor(() => expect(urlScan.mock.calls).toEqual([['s9'], [null]]), { timeout: 4000 })
    })

    it('a reload in the middle of a first scan shows it running, never "Not scanned yet", then its report', async () => {
      const { calls } = setup(
        {
          'GET /listing-health/scans': [() => json(200, page([])), () => json(200, page([summary('s9')]))],
          'GET /listing-health/scans/s9': [() => json(200, summary('s9', { status: 'running', score: null, band: null })), () => json(200, scan('s9', report))],
        },
        { scanId: 's9' },
      )
      expect(await screen.findByTestId('scan-running')).toBeTruthy()
      expect(screen.queryByTestId('not-scanned')).toBeNull()
      await waitFor(() => expect(screen.getByRole('img', { name: /Health score 73/ })).toBeTruthy(), { timeout: 4000 })
      expect(calls.some((c) => c.method === 'POST')).toBe(false)
    })

    it.each([
      ['gone', () => envelope(404, 'NOT_FOUND')],
      ['another listing’s', () => json(200, scan('s9', critical, { listing_id: 'l2' }))],
      ['a live scan that is not in this listing’s history', () => json(200, scan('s9', critical, { listing_id: null, snapshot_id: 'n9', created_at: '2026-12-20T10:00:00Z' }))],
      ['older than the newest report', () => json(200, scan('s9', critical, { created_at: '2026-12-01T10:00:00Z' }))],
    ])('an id in the URL that is %s changes nothing on the page and leaves the URL', async (_, handler) => {
      const { urlScan } = setup({ 'GET /listing-health/scans/s9': handler }, { scanId: 's9' })
      expect(await screen.findByRole('img', { name: /Health score 73/ })).toBeTruthy()
      await waitFor(() => expect(urlScan).toHaveBeenLastCalledWith(null))
      expect(screen.queryByTestId('critical-banner')).toBeNull()
      expect(screen.queryByTestId('scan-running')).toBeNull()
      expect(screen.getByTestId('fix-panel')).toBeTruthy()
    })
  })

  describe('past reports', () => {
    const old = (id: string, over: Record<string, unknown> = {}) => summary(id, { listing_version_id: 'v0', created_at: '2026-12-01T10:00:00Z', finished_at: '2026-12-01T10:00:05Z', score: '40', ...over })

    it('opens from the history, marked as past and with no Fix with Kuinn, and goes back to the latest', async () => {
      const { user } = setup({
        'GET /listing-health/scans': () => json(200, page([summary('s1', { score_change: 8 }), old('s0', { score_change: 5 }), old('sx', { status: 'failed', score: null, band: null })])),
        'GET /listing-health/scans/s0': () => json(200, scan('s0', critical, { listing_version_id: 'v0' })),
      })
      const history = await screen.findByTestId('health-history')
      expect(screen.getByTestId('fix-panel')).toBeTruthy()
      expect(screen.queryByTestId('past-report')).toBeNull()
      // Only a finished report that is not on the screen already opens.
      const open = within(history).getAllByRole('button', { name: /Open report/ })
      expect(open).toHaveLength(1)
      await user.click(open[0]!)
      expect((await screen.findByTestId('past-report')).textContent).toContain('The listing may have changed since this scan.')
      const banner = await screen.findByTestId('critical-banner')
      expect(banner.textContent).toContain('Critical: Kuinn found a serious problem in this scan')
      expect(banner.textContent).not.toMatch(/block/i)
      expect(screen.getByTestId('scanned-at').textContent).not.toContain('since the last scan')
      expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Health report' }))
      expect(screen.queryByTestId('fix-panel')).toBeNull()
      expect(screen.queryByTestId('fix-with-kuinn')).toBeNull()
      await user.click(screen.getByTestId('back-to-latest'))
      expect(await screen.findByTestId('fix-panel')).toBeTruthy()
      expect(screen.queryByTestId('past-report')).toBeNull()
      expect(screen.queryByTestId('critical-banner')).toBeNull()
    })

    it('going back through the history follows the latest again: a newer scan never turns it into a past report', async () => {
      const { user, calls } = setup({
        'GET /listing-health/scans': [() => json(200, page([summary('s1'), old('s0')])), () => json(200, page([summary('s2', { created_at: '2026-12-09T11:00:00Z' }), summary('s1'), old('s0')]))],
        'GET /listing-health/scans/s0': () => json(200, scan('s0', critical, { listing_version_id: 'v0' })),
        'GET /listing-health/scans/s2': () => json(200, scan('s2', report, { created_at: '2026-12-09T11:00:00Z' })),
      })
      await user.click(await screen.findByTestId('open-report'))
      expect(await screen.findByTestId('critical-banner')).toBeTruthy()
      // The one row to open now is the latest report.
      await user.click(screen.getByTestId('open-report'))
      expect(await screen.findByTestId('fix-panel')).toBeTruthy()
      // A monitoring scan or the re-score of a fix lands.
      await act(() => queryClient.invalidateQueries())
      await waitFor(() => expect(within(screen.getByTestId('health-history')).getAllByTestId('open-report')).toHaveLength(2))
      expect(screen.getByTestId('fix-panel')).toBeTruthy()
      expect(screen.queryByTestId('past-report')).toBeNull()
      expect(calls.some((c) => c.path === '/listing-health/scans/s2')).toBe(true)
    })

    it('a past report that is gone says so and still leads back', async () => {
      const { user } = setup({ 'GET /listing-health/scans': () => json(200, page([summary('s1'), old('s0')])) })
      await user.click(await screen.findByTestId('open-report'))
      expect(await screen.findByText('Couldn’t load this scan')).toBeTruthy()
      await user.click(screen.getByTestId('back-to-latest'))
      expect(await screen.findByTestId('fix-panel')).toBeTruthy()
    })

    it('reads older scans with the server’s cursor, and a failed read keeps the page', async () => {
      const { user, calls } = setup({
        'GET /listing-health/scans': [
          () => json(200, { data: [summary('s1')], page: { has_more: true, limit: 20, next_cursor: 'c2' } }),
          () => envelope(403, 'PERMISSION_DENIED'),
          () => json(200, page([old('s0')])),
        ],
      })
      const button = await screen.findByTestId('older-scans')
      expect(screen.queryByTestId('open-report')).toBeNull()
      await user.click(button)
      expect((await screen.findByText(/Couldn’t load older scans/)).getAttribute('role')).toBe('alert')
      expect(screen.getByRole('img', { name: /Health score 73/ })).toBeTruthy()
      await user.click(screen.getByTestId('older-scans'))
      expect(await screen.findByTestId('open-report')).toBeTruthy()
      expect(screen.queryByTestId('older-scans')).toBeNull()
      expect(calls.filter((c) => c.path === '/listing-health/scans').at(-1)!.query).toContain('cursor=c2')
    })
  })
})
