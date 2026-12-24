/**
 * Keywords page (V2 Week 2) against the real client and a fake fetch: the switch, 501 and 404,
 * the empty state, clusters in the server order with relevance and source (no volumes), the
 * stale notice, and the apply with its result and each refusal.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import type { Schema } from '@/api/types'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt, type Handler } from '@/test/fake-api'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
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

const { KeywordsPage } = await import('./keywords-page')

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const me = (role = 'owner') => ({ user_id: 'u1', email: 'o@acme.test', display_name: 'Owner', tenant_id: 't1', role, memberships, is_platform_admin: false })
const tenant = (on: boolean, ownApproval = false) => ({ id: 't1', name: 'Acme', slug: 'acme', status: 'active', owner_self_approval: ownApproval, capabilities: { listing_health_enabled: true, keywords_enabled: on } })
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
const keywordSet = (over: Partial<Schema<'KeywordSetOut'>> = {}): Schema<'KeywordSetOut'> => ({
  id: 'ks1',
  scan_id: 's1',
  engine_version: 'engine-0.10.0',
  created_at: '2026-12-10T09:00:00Z',
  stale: false,
  clusters: [
    {
      kind: 'primary',
      terms: [
        { term: 'cotton kurta set', source: 'facts', relevance: 'high', covered: true, placements: ['title'], volume: 98765, trend: 12, provider: 'demand-co' },
        { term: 'kurta for women', source: 'category_seed', relevance: 'medium', covered: false },
        { term: 'ethnic wear', source: 'keyword_writer', relevance: 'low', covered: false },
      ],
    },
    { kind: 'material', terms: [{ term: 'organic cotton', source: 'external_demand', relevance: 'high', covered: false }] },
    { kind: 'wrong_intent', terms: [{ term: 'kurta pattern', source: 'external_demand', relevance: 'wrong', covered: false }] },
  ],
  coverage: [
    { kind: 'primary', covered_in: ['title', 'bullets'] },
    { kind: 'material', covered_in: [] },
  ],
  ...over,
})
const read = (set: Schema<'KeywordSetOut'> | null): Schema<'KeywordsOut'> => ({ listing_id: 'l1', keyword_set: set })

function setup(routes: Record<string, Handler | Handler[]> = {}, opts: { on?: boolean; role?: string; ownApproval?: boolean } = {}) {
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  const api = installFetch({
    'GET /auth/me': () => json(200, me(opts.role)),
    'GET /tenants/me': () => json(200, tenant(opts.on ?? true, opts.ownApproval), { ETag: 'W/"1"' }),
    'GET /listings/l1': () => json(200, listing, { ETag: 'W/"1"' }),
    'GET /keywords/listings/l1': () => json(200, read(keywordSet())),
    ...routes,
  })
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={queryClient}>
      <KeywordsPage listingId="l1" />
    </QueryClientProvider>,
  )
  return { ...api, user }
}

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
})

describe('KeywordsPage', () => {
  it('shows nothing new while keywords are off, and reads no keyword route', async () => {
    const { calls } = setup({}, { on: false })
    expect(await screen.findByText('Keywords are not on for this brand')).toBeTruthy()
    expect(calls.some((c) => c.path.startsWith('/keywords'))).toBe(false)
  })

  it('a 501 reads as not available yet, never as an error', async () => {
    setup({ 'GET /keywords/listings/l1': () => envelope(501, 'NOT_IMPLEMENTED') })
    expect(await screen.findByText('Keywords are not available yet')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByTestId('apply-keywords')).toBeNull()
  })

  it('a 404 reads as listing not found', async () => {
    setup({ 'GET /keywords/listings/l1': () => envelope(404, 'NOT_FOUND') })
    expect(await screen.findByText('Listing not found')).toBeTruthy()
  })

  it('before the first scan with keywords it says so and points to the health page', async () => {
    setup({ 'GET /keywords/listings/l1': () => json(200, read(null)) })
    const empty = await screen.findByTestId('keywords-empty')
    expect(empty.textContent).toContain('No keywords yet')
    expect(within(empty).getByText('Go to listing health')).toBeTruthy()
  })

  it('shows the clusters in the server order, each term with relevance and source, and no search volumes', async () => {
    setup()
    const clusters = await screen.findAllByTestId('keyword-cluster')
    expect(clusters.map((c) => c.getAttribute('data-kind'))).toEqual(['primary', 'material', 'wrong_intent'])
    const terms = within(clusters[0]!).getAllByTestId('keyword-term')
    expect(terms.map((t) => t.textContent)).toEqual([
      expect.stringContaining('cotton kurta set'),
      expect.stringContaining('kurta for women'),
      expect.stringContaining('ethnic wear'),
    ])
    expect(terms[0]!.textContent).toContain('Strong match')
    expect(terms[0]!.textContent).toContain('From your product facts')
    expect(terms[0]!.textContent).toContain('Already in the copy')
    expect(terms[1]!.textContent).toContain('Good match')
    expect(document.body.textContent).not.toContain('98765')
    expect(document.body.textContent).not.toContain('demand-co')
    // Weak and wrong-intent terms can't be picked.
    expect(screen.getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'))).toEqual(['cotton kurta set', 'kurta for women', 'organic cotton'])
    expect(within(screen.getByTestId('coverage-map')).getAllByText('Covered')).toHaveLength(2)
    expect(screen.queryByTestId('keywords-stale')).toBeNull()
  })

  it('says when the listing changed after the scan', async () => {
    setup({ 'GET /keywords/listings/l1': () => json(200, read(keywordSet({ stale: true }))) })
    expect((await screen.findByTestId('keywords-stale')).textContent).toContain('The listing changed after this scan')
  })

  it('adds the chosen terms on the read version and shows what was added and skipped', async () => {
    const { user, calls } = setup({
      'POST /keywords/listings/l1/apply': () =>
        json(200, { listing_id: 'l1', version_id: 'v2', added: ['organic cotton'], skipped: [{ term: 'cotton kurta set', reason: 'already_present' }] }),
    })
    await user.click(await screen.findByRole('checkbox', { name: 'organic cotton' }))
    await user.click(screen.getByRole('checkbox', { name: 'cotton kurta set' }))
    expect(screen.getByTestId('apply-panel').textContent).toContain('2 of 20 chosen')
    await user.click(screen.getByTestId('apply-keywords'))
    const result = await screen.findByTestId('apply-result')
    expect(result.textContent).toContain('1 term added')
    expect(result.textContent).toContain('Saved as a new version. Someone else must approve it on Review.')
    expect(result.textContent).toContain('cotton kurta set: Already in the search terms')
    const post = calls.find((c) => c.method === 'POST' && c.path === '/keywords/listings/l1/apply')
    // The server's order, not the click order; the version from the listing read.
    expect(post?.body).toEqual({ keyword_set_id: 'ks1', based_on_version_id: 'v1', terms: ['cotton kurta set', 'organic cotton'] })
  })

  it.each([
    [true, 'Saves a new version. You can approve it yourself. This is recorded.', 'Saved as a new version. Open Review to approve it.'],
    [false, 'Saves a new version. Someone else must approve it before it is sent.', 'Saved as a new version. Someone else must approve it on Review.'],
  ])('says who approves the new version, with owner approval %s', async (ownApproval, panel, result) => {
    const { user } = setup(
      { 'POST /keywords/listings/l1/apply': () => json(200, { listing_id: 'l1', version_id: 'v2', added: ['organic cotton'], skipped: [] }) },
      { ownApproval },
    )
    await user.click(await screen.findByRole('checkbox', { name: 'organic cotton' }))
    expect(screen.getByTestId('apply-panel').textContent).toContain(panel)
    await user.click(screen.getByTestId('apply-keywords'))
    expect((await screen.findByTestId('apply-result')).textContent).toContain(result)
  })

  it('below lg a bar at the bottom carries the count and the button once a term is chosen', async () => {
    const { user, calls } = setup({
      'POST /keywords/listings/l1/apply': () => json(200, { listing_id: 'l1', version_id: 'v2', added: ['organic cotton'], skipped: [] }),
    })
    const box = await screen.findByRole('checkbox', { name: 'organic cotton' })
    expect(screen.queryByTestId('apply-bar')).toBeNull()
    await user.click(box)
    const bar = screen.getByTestId('apply-bar')
    expect(bar.textContent).toContain('1 of 20 chosen')
    // One of the two at any width.
    expect(bar.className).toContain('lg:hidden')
    expect(screen.getByTestId('apply-keywords').className).toContain('max-lg:hidden')
    await user.click(within(bar).getByRole('button', { name: 'Add to search terms' }))
    await screen.findByTestId('apply-result')
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/keywords/listings/l1/apply')).toHaveLength(1)
    expect(screen.queryByTestId('apply-bar')).toBeNull()
  })

  it('on a phone each group says where its words are and are not, and a group that is not for this product reads as fine', async () => {
    setup({
      'GET /keywords/listings/l1': () =>
        json(200, read(keywordSet({ coverage: [{ kind: 'primary', covered_in: ['title', 'bullets'] }, { kind: 'material', covered_in: [] }, { kind: 'wrong_intent', covered_in: [] }] }))),
    })
    const blocks = await screen.findAllByTestId('coverage-group')
    expect(blocks.map((b) => b.textContent)).toEqual([
      'Main termsIn: Title, Key featuresNot in: Description, Search terms',
      'MaterialNot in: Title, Key features, Description, Search terms',
      'Not for this productNot used, as it should be',
    ])
    const row = within(screen.getByTestId('coverage-map')).getByRole('row', { name: /Not for this product/ })
    expect(row.textContent).toBe('Not for this productNot used, as it should be')
  })

  it('a stale read is a calm notice and both reads are read again', async () => {
    const { user, calls } = setup({ 'POST /keywords/listings/l1/apply': () => envelope(409, 'STALE_VERSION') })
    await user.click(await screen.findByRole('checkbox', { name: 'organic cotton' }))
    const before = calls.filter((c) => c.path === '/keywords/listings/l1' && c.method === 'GET').length
    await user.click(screen.getByTestId('apply-keywords'))
    expect((await screen.findByTestId('apply-stale')).textContent).toContain('The listing changed')
    expect(screen.queryByRole('alert')).toBeNull()
    await waitFor(() => expect(calls.filter((c) => c.path === '/keywords/listings/l1' && c.method === 'GET').length).toBeGreaterThan(before))
  })

  it('a busy listing reads as busy', async () => {
    const { user } = setup({ 'POST /keywords/listings/l1/apply': () => envelope(409, 'LISTING_BUSY') })
    await user.click(await screen.findByRole('checkbox', { name: 'organic cotton' }))
    await user.click(screen.getByTestId('apply-keywords'))
    expect((await screen.findByTestId('apply-busy')).textContent).toContain('Already working on this listing')
  })

  it('a 422 says the rules or the marketplace refused the terms and nothing was saved', async () => {
    const { user } = setup({ 'POST /keywords/listings/l1/apply': () => envelope(422, 'VALIDATION_FAILED', 'The edit breaks a blocking check on this field; nothing was saved.', [{ loc: ['body', 'keywords', 'search_terms'], msg: 'x' }]) })
    await user.click(await screen.findByRole('checkbox', { name: 'organic cotton' }))
    await user.click(screen.getByTestId('apply-keywords'))
    expect((await screen.findByTestId('apply-refused')).textContent).toContain('Nothing was saved')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a 422 on the keyword set is an error with its reference, not a refusal', async () => {
    const { user } = setup({ 'POST /keywords/listings/l1/apply': () => envelope(422, 'VALIDATION_FAILED', 'Invalid value.', [{ loc: ['body', 'keyword_set_id'], msg: 'x' }]) })
    await user.click(await screen.findByRole('checkbox', { name: 'organic cotton' }))
    await user.click(screen.getByTestId('apply-keywords'))
    expect((await screen.findByRole('alert')).textContent).toContain('The terms could not be added')
    expect(screen.queryByTestId('apply-refused')).toBeNull()
  })

  it('offers one checkbox per term the server would add and sends its first spelling once', async () => {
    const set = keywordSet({
      clusters: [
        { kind: 'primary', terms: [{ term: 'Linen', source: 'facts', relevance: 'high', covered: false }, { term: 'kurta set', source: 'facts', relevance: 'high', covered: false }] },
        { kind: 'material', terms: [{ term: 'linen ', source: 'external_demand', relevance: 'high', covered: false }] },
        { kind: 'wrong_intent', terms: [{ term: 'Kurta Set', source: 'external_demand', relevance: 'wrong', covered: false }] },
      ],
    })
    const { user, calls } = setup({
      'GET /keywords/listings/l1': () => json(200, read(set)),
      'POST /keywords/listings/l1/apply': () => json(200, { listing_id: 'l1', version_id: 'v2', added: ['Linen'], skipped: [] }),
    })
    await screen.findAllByTestId('keyword-cluster')
    expect(screen.getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'))).toEqual(['Linen'])
    await user.click(screen.getByRole('checkbox', { name: 'Linen' }))
    await user.click(screen.getByTestId('apply-keywords'))
    await screen.findByTestId('apply-result')
    const post = calls.find((c) => c.method === 'POST' && c.path === '/keywords/listings/l1/apply')
    expect(post?.body).toEqual({ keyword_set_id: 'ks1', based_on_version_id: 'v1', terms: ['Linen'] })
  })

  it('a listing read that fails shows an error with a retry, not a dead button', async () => {
    setup({ 'GET /listings/l1': () => envelope(500, 'INTERNAL_ERROR') })
    expect(await screen.findByText('Couldn’t load the listing', {}, { timeout: 4000 })).toBeTruthy()
    expect(screen.queryByTestId('apply-keywords')).toBeNull()
  })

  it('says why terms cannot be added while the listing has no draft', async () => {
    setup({ 'GET /listings/l1': () => json(200, { ...listing, current_version_id: null }, { ETag: 'W/"1"' }) })
    expect((await screen.findByTestId('apply-no-draft')).textContent).toContain('no draft to add terms to yet')
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByTestId('apply-keywords')).toBeNull()
  })

  it('a reviewer reads the keywords but cannot add them', async () => {
    setup({}, { role: 'reviewer' })
    expect(await screen.findByTestId('apply-no-permission')).toBeTruthy()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByTestId('apply-keywords')).toBeNull()
  })
})
