/**
 * Keywords page (V2 Week 2) against the real client and a fake fetch: the switch, 501 and 404,
 * the empty states, clusters in the server order with relevance and source (no volumes), the
 * stale notice, how full the search terms are, and the apply with its result and each refusal.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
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
  Link: ({ children, to, hash, 'data-testid': testId }: { children: ReactNode; to?: string; hash?: string; 'data-testid'?: string }) => (
    <a href={hash ? `${to}#${hash}` : to} data-testid={testId}>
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

const flags = vi.hoisted(() => ({ loaded: false }))
vi.mock('@/features/assist/flags', async (orig) => {
  flags.loaded = true
  return orig<object>()
})

const { KeywordsPage } = await import('./keywords-page')

it('does not bring in the assist switches: the page needs one category name only', () => {
  expect(flags.loaded).toBe(false)
})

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
/** As a backend from before the two new fields answers: they are not there at all. */
const read = (set: Schema<'KeywordSetOut'> | null) => ({ listing_id: 'l1', keyword_set: set }) as Schema<'KeywordsOut'>
const readNow = (set: Schema<'KeywordSetOut'> | null, over: Partial<Schema<'KeywordsOut'>> = {}): Schema<'KeywordsOut'> => ({
  listing_id: 'l1',
  keyword_set: set,
  scanned_without_keywords: false,
  search_terms_space: null,
  ...over,
})
const space = (used_bytes: number) => ({ search_terms_space: { used_bytes, limit_bytes: 250 } })
const APPLY = 'POST /keywords/listings/l1/apply'
const READ = 'GET /keywords/listings/l1'
const REVIEW_TERMS = '/listings/$listingId/review#section-keywords'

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
    expect(empty.textContent).toContain('No keyword ideas yet')
    expect(empty.textContent).not.toContain('already has search terms')
    expect(within(empty).getByText('Go to listing health')).toBeTruthy()
  })

  it('a listing with search terms is told it has them, and that a scan can suggest more', async () => {
    const withTerms = { ...listing, content: { ...listing.content, keywords: { search_terms: ['cotton kurta'], hidden_terms: [] } } }
    setup({ [READ]: () => json(200, readNow(null)), 'GET /listings/l1': () => json(200, withTerms, { ETag: 'W/"1"' }) })
    const empty = await screen.findByTestId('keywords-empty')
    expect(empty.textContent).toContain('No keyword ideas yet')
    expect(empty.textContent).toContain('Your listing already has search terms. A scan can suggest more.')
    expect(within(empty).getByText('Go to listing health')).toBeTruthy()
  })

  it.each([
    ['never scanned', readNow(null)],
    ['scanned under another category, with nothing found', readNow(null, { scanned_without_keywords: true })],
  ])('other clothing (%s) says Kuinn finds none for it, and offers no scan', async (_, body) => {
    setup({ [READ]: () => json(200, body), 'GET /listings/l1': () => json(200, { ...listing, category: 'other_clothing' }, { ETag: 'W/"1"' }) })
    const none = await screen.findByTestId('keywords-not-for-type')
    expect(none.textContent).toContain('Kuinn does not find keywords for this type yet')
    expect(none.textContent).toContain('Your listing keeps the search terms it has.')
    expect(none.textContent).not.toMatch(/scan/i)
    expect(within(none).getByRole('link').getAttribute('href')).toBe(REVIEW_TERMS)
    expect(within(none).queryByText('Go to listing health')).toBeNull()
  })

  it.each([
    ['never scanned', readNow(null)],
    ['scanned, with nothing found', readNow(null, { scanned_without_keywords: true })],
  ])('a lamp with search terms (%s) says Kuinn finds none for it, and offers no scan', async (_, body) => {
    const lamp = { ...listing, category: 'home_decor_lamps', content: { ...listing.content, keywords: { search_terms: ['brass table lamp'], hidden_terms: [] } } }
    setup({ [READ]: () => json(200, body), 'GET /listings/l1': () => json(200, lamp, { ETag: 'W/"1"' }) })
    const none = await screen.findByTestId('keywords-not-for-type')
    expect(none.textContent).toContain('Kuinn does not find keywords for this type yet')
    expect(none.textContent).toContain('Your listing keeps the search terms it has.')
    expect(none.textContent).not.toMatch(/scan|wrong category/i)
    expect(within(none).getByRole('link').getAttribute('href')).toBe(REVIEW_TERMS)
    expect(screen.queryByTestId('keywords-empty')).toBeNull()
    expect(screen.queryByTestId('keywords-none-found')).toBeNull()
  })

  it('a lamp with a keyword set from before still shows the set', async () => {
    setup({ [READ]: () => json(200, readNow(keywordSet())), 'GET /listings/l1': () => json(200, { ...listing, category: 'home_decor_lamps' }, { ETag: 'W/"1"' }) })
    expect((await screen.findAllByTestId('keyword-cluster')).length).toBeGreaterThan(0)
    expect(screen.queryByTestId('keywords-not-for-type')).toBeNull()
  })

  it('other clothing with a keyword set from before still shows the set', async () => {
    setup({ [READ]: () => json(200, readNow(keywordSet())), 'GET /listings/l1': () => json(200, { ...listing, category: 'other_clothing' }, { ETag: 'W/"1"' }) })
    expect((await screen.findAllByTestId('keyword-cluster')).length).toBeGreaterThan(0)
    expect(screen.queryByTestId('keywords-not-for-type')).toBeNull()
  })

  it.each([
    ['an older backend', read(null)],
    ['a listing never scanned', readNow(null)],
  ])('asks for a scan for %s', async (_, body) => {
    setup({ [READ]: () => json(200, body) })
    expect((await screen.findByTestId('keywords-empty')).textContent).toContain('Kuinn finds keywords when it scans the listing')
    expect(screen.queryByTestId('keywords-none-found')).toBeNull()
  })

  it('after a scan that found none it says so, and does not promise that another scan helps', async () => {
    setup({ [READ]: () => json(200, readNow(null, { scanned_without_keywords: true, ...space(120) })) })
    const none = await screen.findByTestId('keywords-none-found')
    expect(none.textContent).toContain('No keywords found for this listing')
    expect(none.textContent).toContain('Scanning the same text again will normally not help.')
    // The scan stays within reach: another day can give another answer.
    expect(within(none).getByText('Go to listing health').getAttribute('href')).toBe('/listings/$listingId/health')
    // A wrong category gives the same answer from the server, so the seller is told to check it.
    expect(none.textContent).toContain('A wrong category can cause this. Check it on the product.')
    // The cause is often not the text (the category, say), so no change is promised to help.
    expect(none.textContent).toContain('If the listing changes, scan it again.')
    expect(within(none).queryByText('Open Review')).toBeNull()
    expect(screen.queryByTestId('keywords-empty')).toBeNull()
    expect(screen.queryByTestId('search-space')).toBeNull()
  })

  it('an old set whose new text was scanned with no result does not ask for another scan', async () => {
    setup({ [READ]: () => json(200, readNow(keywordSet({ stale: true }), { scanned_without_keywords: true })) })
    const banner = await screen.findByTestId('keywords-stale')
    expect(banner.textContent).toContain('A scan of the new text found no keywords')
    expect(banner.textContent).not.toContain('for a fresh set')
    expect(banner.textContent).toContain('A wrong category can cause this. Check it on the product.')
  })

  describe('a later read that fails', () => {
    const readAgain = async (failure: Handler) => {
      const { user, calls } = setup({ [READ]: [() => json(200, readNow(keywordSet())), failure] })
      await user.click(await screen.findByRole('checkbox', { name: 'organic cotton' }))
      const query = queryClient.getQueryCache().findAll({ predicate: (q) => q.queryKey.at(-1) === 'keywords' })
      expect(query).toHaveLength(1)
      await act(() => queryClient.refetchQueries({ queryKey: query[0]!.queryKey, exact: true }))
      expect(calls.filter((c) => c.path === '/keywords/listings/l1')).toHaveLength(2)
      await waitFor(() => expect(query[0]!.state.status).toBe('error'))
    }

    it('keeps the loaded keywords and the choice', async () => {
      await readAgain(() => envelope(400, 'BAD_REQUEST'))
      expect(screen.queryByText('Couldn’t load the keywords')).toBeNull()
      expect(screen.getAllByTestId('keyword-cluster')).toHaveLength(3)
      expect(screen.getByRole('checkbox', { name: 'organic cotton' }).getAttribute('aria-checked')).toBe('true')
    })

    it('still hides the screen when keywords were switched off meanwhile', async () => {
      await readAgain(() => envelope(501, 'NOT_IMPLEMENTED'))
      expect(await screen.findByText('Keywords are not available yet')).toBeTruthy()
      expect(screen.queryByTestId('keyword-cluster')).toBeNull()
    })
  })

  it('a first read that fails shows the error with a retry', async () => {
    const { user } = setup({ [READ]: [() => envelope(400, 'BAD_REQUEST'), () => json(200, readNow(keywordSet()))] })
    expect(await screen.findByText('Couldn’t load the keywords')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /try again|retry/i }))
    expect(await screen.findAllByTestId('keyword-cluster')).toHaveLength(3)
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

  it('a listing being sent asks the seller to wait, by the status read after the refusal', async () => {
    const at = (status: string) => () => json(200, { ...listing, status }, { ETag: 'W/"1"' })
    const { user } = setup({ 'GET /listings/l1': [at('approved'), at('publishing')], [APPLY]: () => envelope(409, 'INVALID_STATUS_TRANSITION', 'm') })
    await user.click(await screen.findByRole('checkbox', { name: 'organic cotton' }))
    await user.click(screen.getByTestId('apply-keywords'))
    await waitFor(() => expect(screen.getByTestId('apply-listing-state').textContent).toContain('This listing is being sent'))
    const notice = screen.getByTestId('apply-listing-state')
    expect(notice.textContent).toContain('Try again when that is done.')
    expect(within(notice).queryByText('Open Review')).toBeNull()
  })

  describe('a blocked listing', () => {
    const blocked = (status_reason: string) => ({ 'GET /listings/l1': () => json(200, { ...listing, status: 'blocked', status_reason }, { ETag: 'W/"1"' }) })

    it.each(['human_task_open', 'rejected', 'corrections_exhausted', 'marketplace_action_required', 'publish_attempts_exhausted'])(
      'says before the click that terms may be refused (%s), and Add still works',
      async (reason) => {
        const { user } = setup({ ...blocked(reason), [APPLY]: () => envelope(409, 'INVALID_STATUS_TRANSITION', 'm') })
        const notice = await screen.findByTestId('apply-may-be-refused')
        expect(notice.textContent).toContain('New terms may be refused')
        expect(notice.textContent).toContain('Something is holding this listing back. Fix it on Review first')
        expect(within(notice).getByText('Open Review').getAttribute('href')).toBe('/listings/$listingId/review')
        await user.click(screen.getByRole('checkbox', { name: 'organic cotton' }))
        expect((screen.getByTestId('apply-keywords') as HTMLButtonElement).disabled).toBe(false)
        // The refusal takes its place, so the same thing is not said twice.
        await user.click(screen.getByTestId('apply-keywords'))
        expect((await screen.findByTestId('apply-listing-state')).textContent).toContain('Fix what holds the listing back on Review first')
        expect(screen.queryByTestId('apply-may-be-refused')).toBeNull()
      },
    )

    it('says nothing when only failed checks block it (an edit is saved then), or to a person who cannot add', async () => {
      setup(blocked('validation_errors'))
      await screen.findByTestId('apply-panel')
      expect(screen.queryByTestId('apply-may-be-refused')).toBeNull()
      cleanup()
      queryClient.clear()
      setup(blocked('rejected'), { role: 'reviewer' })
      await screen.findByTestId('apply-no-permission')
      expect(screen.queryByTestId('apply-may-be-refused')).toBeNull()
    })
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

  describe('room in the search terms', () => {
    const panel = () => within(screen.getByTestId('apply-panel'))
    const withKeywords = (search_terms: string[], hidden_terms: string[] = []) => ({ ...listing, content: { ...listing.content, keywords: { search_terms, hidden_terms } } })

    it('shows how full they are where terms are picked, with a word beside the bar', async () => {
      setup({ [READ]: () => json(200, readNow(keywordSet(), space(100))) })
      await screen.findByTestId('apply-panel')
      const meter = panel().getByTestId('search-space')
      expect(meter.textContent).toContain('Amazon search terms')
      expect(meter.textContent).toContain('●Has room')
      expect(meter.textContent).toContain('100 of 250 bytes used')
      expect(meter.textContent).toContain('Amazon limits search terms and backend keywords together. An English letter uses 1 byte, a Hindi letter or sign uses 3.')
      expect(within(meter).getByRole('progressbar', { name: 'Amazon search terms used' }).getAttribute('aria-valuenow')).toBe('40')
      expect(screen.queryByTestId('space-problem')).toBeNull()
      // Below lg the panel sits under the groups, so the same meter shows above them. One at any width.
      expect(screen.getAllByTestId('search-space')).toHaveLength(2)
      expect(screen.getByTestId('space-on-phone').className).toContain('lg:hidden')
      expect(panel().getByTestId('space-in-panel').className).toContain('max-lg:hidden')
    })

    it.each([
      ['no limit is known', readNow(keywordSet())],
      ['the backend is older', read(keywordSet())],
    ])('shows no meter while %s, and a pick can be added as before', async (_, body) => {
      const { user } = setup({ [READ]: () => json(200, body) })
      await user.click(await screen.findByRole('checkbox', { name: 'organic cotton' }))
      expect(screen.queryByTestId('search-space')).toBeNull()
      expect((screen.getByTestId('apply-keywords') as HTMLButtonElement).disabled).toBe(false)
    })

    it('names the field as Review does', async () => {
      setup()
      const text = (await screen.findByTestId('apply-panel')).textContent
      expect(text).toContain('Strong and good matches can be added to the listing’s search terms.')
      expect(text).not.toContain('hidden')
    })

    it('a person who cannot add terms sees no meter', async () => {
      setup({ [READ]: () => json(200, readNow(keywordSet(), space(250))) }, { role: 'reviewer' })
      expect(await screen.findByTestId('apply-no-permission')).toBeTruthy()
      expect(screen.queryByTestId('search-space')).toBeNull()
    })

    it('says before the click that the picks do not fit, in the panel and in the bar, and sends nothing', async () => {
      const { user, calls } = setup({ [READ]: () => json(200, readNow(keywordSet(), space(230))) })
      await user.click(await screen.findByRole('checkbox', { name: 'organic cotton' }))
      expect(panel().getByTestId('search-space').textContent).toContain('245 with your pick')
      expect((screen.getByTestId('apply-keywords') as HTMLButtonElement).disabled).toBe(false)

      await user.click(screen.getByRole('checkbox', { name: 'kurta for women' }))
      const problem = panel().getByTestId('space-problem')
      expect(problem.textContent).toContain('These terms do not fit')
      expect(problem.textContent).toContain('Pick fewer, or remove some search terms on Review first.')
      expect(within(problem).getByText('Open Review').getAttribute('href')).toBe(REVIEW_TERMS)
      const button = screen.getByTestId('apply-keywords') as HTMLButtonElement
      expect(button.disabled).toBe(true)
      const bar = within(screen.getByTestId('apply-bar'))
      expect(bar.getByTestId('space-problem').textContent).toContain('These terms do not fit')
      expect((bar.getByRole('button', { name: 'Add to search terms' }) as HTMLButtonElement).disabled).toBe(true)
      expect(calls.some((c) => c.method === 'POST' && c.path.endsWith('/apply'))).toBe(false)

      // One pick fewer and it fits again.
      await user.click(screen.getByRole('checkbox', { name: 'kurta for women' }))
      expect(screen.queryByTestId('space-problem')).toBeNull()
      expect((screen.getByTestId('apply-keywords') as HTMLButtonElement).disabled).toBe(false)
    })

    it('a full field says so before anything is picked', async () => {
      setup({ [READ]: () => json(200, readNow(keywordSet(), space(250))) })
      await screen.findByTestId('apply-panel')
      expect(panel().getByTestId('search-space').textContent).toContain('■Full')
      expect(panel().getByTestId('space-problem').textContent).toContain('Remove some search terms on Review first, then add terms here.')
    })

    it('says when the terms are already over what the marketplace takes', async () => {
      setup({ [READ]: () => json(200, readNow(keywordSet(), space(266))) })
      await screen.findByTestId('apply-panel')
      expect(panel().getByTestId('search-space').textContent).toContain('■Over the limit')
      expect(panel().getByTestId('space-problem').textContent).toContain('16 bytes too long')
    })

    it('a term the listing already has needs no room', async () => {
      const { user } = setup({
        'GET /listings/l1': () => json(200, withKeywords(['Organic Cotton']), { ETag: 'W/"1"' }),
        [READ]: () => json(200, readNow(keywordSet(), space(250))),
      })
      await user.click(await screen.findByRole('checkbox', { name: 'organic cotton' }))
      expect((screen.getByTestId('apply-keywords') as HTMLButtonElement).disabled).toBe(false)
    })

    it('says the same when the server refuses for room, and reads the room again', async () => {
      const report = { status: 'failed', error_code: 'VALIDATION_FAILED', errors: [{ field: 'keywords.search_terms', error_code: 'BYTE_BUDGET_EXCEEDED', message: 'x', source: 'schema', retryable: false }] }
      const { user, calls } = setup({
        [READ]: () => json(200, read(keywordSet())),
        [APPLY]: () =>
          json(422, {
            error: { type: 'VALIDATION_FAILED', message: 'm', status: 422, correlation_id: 'req-test', details: [{ loc: ['body', 'keywords', 'search_terms'], msg: 'x' }], error_report: report },
          }),
      })
      await user.click(await screen.findByRole('checkbox', { name: 'organic cotton' }))
      const reads = () => calls.filter((c) => c.path === '/keywords/listings/l1' && c.method === 'GET').length
      const before = reads()
      await user.click(screen.getByTestId('apply-keywords'))
      const refused = await screen.findByTestId('apply-no-room')
      expect(refused.textContent).toContain('No room for these terms')
      expect(refused.textContent).toContain('Nothing was saved. Remove some search terms on Review first')
      expect(refused.textContent).not.toContain('Pick fewer terms or other ones')
      expect(within(refused).getByText('Open Review').getAttribute('href')).toBe(REVIEW_TERMS)
      await waitFor(() => expect(reads()).toBeGreaterThan(before))
    })

    it('reads the room again each time the page opens, so terms removed on Review count at once', async () => {
      const { calls } = setup({ [READ]: [() => json(200, readNow(keywordSet(), space(250))), () => json(200, readNow(keywordSet(), space(40)))] })
      await screen.findByTestId('apply-panel')
      expect(panel().getByTestId('search-space').textContent).toContain('250 of 250')
      cleanup()
      render(
        <QueryClientProvider client={queryClient}>
          <KeywordsPage listingId="l1" />
        </QueryClientProvider>,
      )
      await waitFor(() => expect(panel().getByTestId('search-space').textContent).toContain('40 of 250'))
      expect(calls.filter((c) => c.path === '/keywords/listings/l1')).toHaveLength(2)
    })
  })

  it('an operator still needs someone else while owners may approve their own', async () => {
    setup({}, { role: 'operator', ownApproval: true })
    expect((await screen.findByTestId('apply-panel')).textContent).toContain('Someone else must approve it')
  })
})
