/**
 * Draft score on Review (V2 Week 1, FE-W1-06): shows the current version's score with its band,
 * coverage and confidence; hides on 404, 501, no scan, and while Listing Health is off.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'
import report from '@/test/fixtures/health-report.json'
import critical from '@/test/fixtures/health-report-critical.json'
import type { ListingStatus } from '@/features/listings/model'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, 'data-testid': testId }: { children: ReactNode; 'data-testid'?: string }) => <a data-testid={testId}>{children}</a>,
}))

const { DraftScoreCard } = await import('./draft-score-card')

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const tenant = (on: boolean) => ({ id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { listing_health_enabled: on } })
const summary = (id: string, version: string) => ({
  id,
  status: 'succeeded',
  reason: 'creation_gate',
  created_at: '2026-12-09T10:00:00Z',
  listing_id: 'l1',
  listing_version_id: version,
  score: '72.5',
  band: 'needs_work',
  coverage: '1.0',
  confidence: 'high',
  hard_gates: [],
})
const page = (data: unknown[]) => ({ data, page: { has_more: false, limit: 5, next_cursor: null } })

function setup(routes: Record<string, Handler | Handler[]>, on = true, status: ListingStatus = 'validated', approved: string | null = null, category?: string) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({ 'GET /tenants/me': () => json(200, tenant(on), { ETag: 'W/"1"' }), ...routes })
  render(
    <QueryClientProvider client={queryClient}>
      <DraftScoreCard listing={{ id: 'l1', current_version_id: 'v2', approved_version_id: approved, status, category }} />
    </QueryClientProvider>,
  )
  return api
}

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('DraftScoreCard', () => {
  it('shows the current version’s score with its band, coverage and confidence, and links to health', async () => {
    const { calls } = setup({
      'GET /listing-health/scans': () => json(200, page([summary('s2', 'v2'), summary('s1', 'v1')])),
      'GET /listing-health/scans/s2': () => json(200, { ...summary('s2', 'v2'), report }),
    })
    const card = await screen.findByTestId('draft-score-card')
    expect(card.textContent).toContain('Health score')
    expect(card.textContent).toContain('Needs work')
    expect(card.textContent).toContain('Based on 100% of the checks.')
    expect(card.textContent).toContain('High confidence')
    expect(screen.getByTestId('open-health')).toBeTruthy()
    expect(card.textContent).not.toContain('earlier version')
    expect(screen.getByTestId('scanned-at').textContent).toMatch(/^Scanned [^·]+$/)
    expect(calls.find((c) => c.path === '/listing-health/scans')?.query).toContain('listing_id=l1')
  })

  const criticalSetup = (body: unknown, status: ListingStatus, version = 'v2', approved: string | null = null) =>
    setup(
      {
        'GET /listing-health/scans': () => json(200, page([summary('s2', version)])),
        'GET /listing-health/scans/s2': () => json(200, { ...summary('s2', version), report: body }),
      },
      true,
      status,
      approved,
    )

  it.each(['validated', 'needs_review', 'blocked'] as const)('a critical score on a %s draft says what was found and to fix it first, never that it blocks', async (status) => {
    criticalSetup(critical, status)
    const line = await screen.findByTestId('draft-score-critical')
    expect(line.textContent).toBe("A serious problem makes a listing Critical, whatever its score. Kuinn found a serious problem. It should be fixed before approval.Remove 'Organic' from the title or add the certification fact")
    expect(screen.getByTestId('draft-score-card').textContent).not.toMatch(/block/i)
    expect(screen.getAllByTestId('open-health')).toHaveLength(1)
  })

  it('a hard gate with no critical issue still says a problem was found, with no check code', async () => {
    criticalSetup({ ...critical, issues: critical.issues.filter((i) => i.severity !== 'critical') }, 'validated')
    expect((await screen.findByTestId('draft-score-critical')).textContent).toBe(
      'A serious problem makes a listing Critical, whatever its score. Kuinn found a serious problem. It should be fixed before approval.',
    )
    expect(screen.getByTestId('draft-score-card').textContent).not.toContain('T06')
  })

  it('a critical score never asks for a fix before an approval that is already given', async () => {
    criticalSetup(critical, 'approved')
    expect((await screen.findByTestId('draft-score-critical')).textContent).toContain('It should be fixed before this is sent.')
    cleanup()
    queryClient.clear()
    criticalSetup(critical, 'published')
    expect((await screen.findByTestId('draft-score-critical')).textContent).toMatch(/^A serious problem makes a listing Critical, whatever its score\. Kuinn found a serious problem\.Remove/)
  })

  it.each([
    ['failed', 'v2', 'It should be fixed before this is sent.'],
    ['blocked', 'v2', 'It should be fixed before this is sent.'],
    ['failed', 'v1', 'It should be fixed before approval.'],
    ['failed', null, 'It should be fixed before approval.'],
  ] as const)('a %s listing with %s approved: %s', async (status, approved, words) => {
    // Sending failed or stopped: the approval stays on its version, so only another version waits for one.
    criticalSetup(critical, status, 'v2', approved)
    expect((await screen.findByTestId('draft-score-critical')).textContent).toContain(words)
  })

  it('a critical score of an earlier version says the number is from that version, and which one is not scored', async () => {
    criticalSetup(critical, 'validated', 'v1')
    expect((await screen.findByTestId('draft-score-critical')).textContent).toMatch(
      /^This score is from an earlier version, which had a serious problem\. The current version has not been scored yet\.Remove/,
    )
  })

  it('beside a Healthy chip it never says the listing is Critical: only a status or rule check failed', async () => {
    criticalSetup({ ...critical, content_quality: { ...critical.content_quality, band: 'healthy', score: '85' }, hard_gates: ['C04'] }, 'validated')
    const line = await screen.findByTestId('draft-score-critical')
    expect(screen.getByTestId('band-chip').textContent).toContain('Healthy')
    expect(line.textContent).toMatch(/^Kuinn found a serious problem\. It should be fixed before approval\./)
    expect(line.textContent).not.toContain('makes a listing Critical')
  })

  it('reads Not enough data, with no number, when the overall band is low coverage', async () => {
    const thin = { ...report, overall: 'insufficient_data', content_quality: { ...report.content_quality, band: 'healthy', score: '100', coverage: '0.09' } }
    setup({
      'GET /listing-health/scans': () => json(200, page([summary('s2', 'v2')])),
      'GET /listing-health/scans/s2': () => json(200, { ...summary('s2', 'v2'), report: thin }),
    })
    const card = await screen.findByTestId('draft-score-card')
    expect(card.textContent).toContain('Not enough data')
    expect(card.textContent).not.toContain('Healthy')
    expect(screen.getByTestId('score-ring').textContent).toBe('–')
    expect(screen.getByTestId('band-chip').getAttribute('data-tone')).toBe('neutral')
  })

  it('says compliance is why, not "too little", when Healthy content on good coverage has compliance unknown', async () => {
    const body = {
      ...report,
      overall: 'insufficient_data',
      content_quality: { ...report.content_quality, band: 'healthy', score: '88.0', coverage: '0.95', confidence: 'medium' },
      compliance_status: { ...report.compliance_status, state: 'unknown', coverage: '0' },
    }
    setup({
      'GET /listing-health/scans': () => json(200, page([summary('s2', 'v2')])),
      'GET /listing-health/scans/s2': () => json(200, { ...summary('s2', 'v2'), report: body }),
    })
    const card = await screen.findByTestId('draft-score-card')
    expect(card.textContent).not.toContain('Healthy')
    expect(card.textContent).not.toContain('could check too little')
    expect(screen.getByTestId('compliance-ungraded-line')).toBeTruthy()
    expect(screen.getByTestId('band-chip').getAttribute('data-tone')).toBe('neutral')
  })

  it('shows a published listing’s newer marketplace scan, and never calls it an earlier version', async () => {
    const live = { ...summary('s3', ''), listing_version_id: null, snapshot_id: 'n1' }
    setup(
      {
        'GET /listing-health/scans': () => json(200, page([live, summary('s2', 'v2')])),
        'GET /listing-health/scans/s3': () => json(200, { ...live, report }),
      },
      true,
      'published',
    )
    expect((await screen.findByTestId('draft-score-card')).textContent).not.toContain('earlier version')
  })

  it('says when the score is from an earlier version', async () => {
    setup({
      'GET /listing-health/scans': () => json(200, page([summary('s1', 'v1')])),
      'GET /listing-health/scans/s1': () => json(200, { ...summary('s1', 'v1'), report }),
    })
    expect((await screen.findByTestId('draft-score-card')).textContent).toContain('Scored on an earlier version')
  })

  it.each([
    ['404', () => envelope(404, 'NOT_FOUND')],
    ['501', () => envelope(501, 'NOT_IMPLEMENTED')],
    ['403', () => envelope(403, 'PERMISSION_DENIED')],
  ])('hides on %s (any failed read), with no line either', async (_name, handler) => {
    const { calls } = setup({ 'GET /listing-health/scans': handler })
    await waitFor(() => expect(calls.some((c) => c.path === '/listing-health/scans')).toBe(true))
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByTestId('draft-score-card')).toBeNull()
    expect(screen.queryByTestId('draft-not-scanned')).toBeNull()
    expect(screen.queryByTestId('open-health')).toBeNull()
  })

  it('shows one quiet line with a way to health when the listing was never scanned', async () => {
    setup({ 'GET /listing-health/scans': () => json(200, page([])) })
    const line = await screen.findByTestId('draft-not-scanned')
    expect(line.textContent).toContain('No health score yet.')
    expect(screen.getByTestId('open-health')).toBeTruthy()
    expect(screen.queryByTestId('draft-score-card')).toBeNull()
  })

  it('reads nothing while Listing Health is off', async () => {
    const { calls } = setup({}, false)
    await waitFor(() => expect(calls.some((c) => c.path === '/tenants/me')).toBe(true))
    await new Promise((r) => setTimeout(r, 20))
    expect(calls.some((c) => c.path.startsWith('/listing-health'))).toBe(false)
    expect(screen.queryByTestId('draft-score-card')).toBeNull()
    expect(screen.queryByTestId('draft-not-scanned')).toBeNull()
  })
})

describe('a product in the seller’s own words', () => {
  it('reads Not scored yet, with no way to a scan; any other type keeps its line', async () => {
    const none = { 'GET /listing-health/scans': () => json(200, page([])) }
    setup(none, true, 'validated', null, 'other_clothing')
    expect((await screen.findByTestId('draft-not-scored')).textContent).toBe('Not scored yet')
    expect(screen.queryByTestId('open-health')).toBeNull()
    cleanup()
    queryClient.clear()
    setup(none, true, 'validated', null, 'jeans')
    expect((await screen.findByTestId('open-health')).textContent).toBeTruthy()
    expect(screen.queryByTestId('draft-not-scored')).toBeNull()
  })
})
