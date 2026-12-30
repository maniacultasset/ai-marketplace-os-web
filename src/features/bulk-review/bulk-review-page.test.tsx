/**
 * Bulk review, approve and publish (V2 Week 1, FE-W1-02): V1's eligibility, calls of at most 200,
 * honest per-item results, and Approve / Publish shown only where V1 allows them.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { recallJob } from '@/features/listings/job-memory'
import { signInTo } from '@/test/two-brands'

const s = vi.hoisted(() => ({
  on: true,
  paused: false,
  more: false,
  profileError: false,
  actions: new Set<string>(['listing:approve', 'listing:publish', 'tenant:read']),
  rows: [] as unknown[],
  catalog: undefined as unknown,
  review: vi.fn(),
  publish: vi.fn(),
  fetched: vi.fn(),
  onFilter: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, 'data-testid': testId }: { children: ReactNode; 'data-testid'?: string }) => <a data-testid={testId}>{children}</a>,
  useNavigate: () => vi.fn(),
}))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), useSession: () => ({ tenantId: 't1', userId: 'u1' }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => (a: string) => s.actions.has(a) }))
vi.mock('@/features/brand/api', async (orig) => ({
  ...(await orig<object>()),
  useBrandProfile: () =>
    s.profileError
      ? { isPending: false, isError: true, error: new Error('down'), data: undefined, refetch: vi.fn() }
      : { isPending: false, isError: false, data: { data: { capabilities: { listing_health_enabled: s.on, amazon_publishing_enabled: !s.paused } } } },
  useAmazonPublishing: () => ({ paused: s.paused, known: true }),
}))
vi.mock('@/features/products-add/catalog', () => ({
  useAllProducts: () => ({ data: { rows: [{ id: 'p1', title: 'Kurta set', sku: 'KS-1' }] } }),
}))
vi.mock('@/features/products/catalog-categories', async (orig) => ({
  ...(await orig<object>()),
  useCatalogCategories: () => ({ data: s.catalog, isPending: false }),
}))
vi.mock('@/features/listings/api', () => ({
  fetchListingsPage: (filters: unknown) => {
    s.fetched(filters)
    return Promise.resolve({ data: s.rows, page: { has_more: s.more, next_cursor: s.more ? 'c2' : null, limit: 200 } })
  },
  useReviewListings: () => ({ mutateAsync: s.review, isPending: false }),
  usePublishListings: () => ({ mutateAsync: s.publish, isPending: false }),
}))

const { BulkReviewPage } = await import('./bulk-review-page')

const listing = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  product_id: 'p1',
  marketplace: 'amazon',
  marketplace_state: 'not_submitted',
  status: 'validated',
  status_reason: null,
  current_version_id: `v-${id}`,
  approved_version_id: null,
  created_at: '2026-12-09T09:00:00Z',
  updated_at: '2026-12-09T09:00:00Z',
  status_changed_at: '2026-12-09T09:00:00Z',
  ...over,
})

function renderPage(filter: 'validated' | 'needs_review' | 'blocked' | 'approved' | 'all' = 'all') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <BulkReviewPage filter={filter} marketplace={null} onFilter={s.onFilter} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

const table = () => screen.getByRole('table', { name: 'Listings to review' })

beforeEach(() => {
  s.on = true
  s.paused = false
  s.more = false
  s.profileError = false
  s.catalog = undefined
  s.actions = new Set(['listing:approve', 'listing:publish', 'tenant:read'])
  s.review.mockReset()
  s.publish.mockReset()
  s.fetched.mockReset()
  s.onFilter.mockReset()
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(cleanup)

describe('BulkReviewPage', () => {
  it('shows nothing new while Listing Health is off', () => {
    s.on = false
    renderPage()
    expect(screen.getByText('Bulk review is not on for this brand')).toBeTruthy()
  })

  it('says how many show at a time only when there is a next page', async () => {
    s.rows = [listing('a')]
    renderPage()
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
    expect(document.body.textContent).not.toContain('at a time')
    cleanup()
    s.more = true
    renderPage()
    expect(await screen.findByText('200 shown at a time. Load more for the next 200.')).toBeTruthy()
  })

  it('a Critical listing says its problems once, in the status', async () => {
    s.rows = [listing('a', { status: 'blocked', display_state: 'needs_you', needs_you_count: 3, latest_health: { band: 'critical', score: 41, confidence: 'high', coverage: 1, scanned_at: '2026-12-09T09:00:00Z' } })]
    renderPage()
    const t = await screen.findByRole('table', { name: 'Listings to review' })
    await within(t).findByText('Critical')
    expect(t.textContent).toContain('Needs you · 3 to fix')
    expect(t.textContent).not.toMatch(/blocks? this listing/)
  })

  it('approves only what V1 allows in bulk, and reports each refusal honestly', async () => {
    s.rows = [listing('a'), listing('b'), listing('c', { status: 'needs_review' })]
    s.review.mockResolvedValue({
      batch_id: 'b1',
      items: [
        { listing_id: 'a', http_status: 200, listing_status: 'approved' },
        { listing_id: 'b', http_status: 409, error: { error_code: 'MAKER_CHECKER_VIOLATION', request_id: 'r1', errors: [] } },
      ],
    })
    renderPage()
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
    await userEvent.click(within(table()).getByRole('checkbox', { name: 'Select all loaded rows' }))
    const approve = screen.getByTestId('bulk-approve')
    expect(approve.textContent).toBe('Approve 2')
    expect(screen.getByTestId('bulk-skips').textContent).toContain('1 with warnings: approve it on its own')
    await userEvent.click(approve)
    await waitFor(() => expect(s.review).toHaveBeenCalledTimes(1))
    const call = s.review.mock.calls[0]![0] as { items: { listing_id: string; decision: string }[]; key: string }
    expect(call.items.map((i) => i.listing_id)).toEqual(['a', 'b'])
    expect(call.key).toMatch(/\S/)
    const result = await screen.findByTestId('bulk-result')
    expect(result.textContent).toContain('1 approved · 1 refused · 1 skipped')
    expect(within(screen.getByTestId('bulk-refused')).getByText(/someone else must approve it/i)).toBeTruthy()
  })

  // 250 rendered rows: about 1 s alone, past the 5 s default when the whole suite runs in parallel
  it('sends 250 eligible listings in two calls of at most 200', { timeout: 20_000 }, async () => {
    s.rows = Array.from({ length: 250 }, (_, i) => listing(`l${i}`))
    s.review.mockImplementation(({ items }: { items: { listing_id: string }[] }) =>
      Promise.resolve({ batch_id: 'b', items: items.map((i) => ({ listing_id: i.listing_id, http_status: 200 })) }),
    )
    renderPage()
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
    await userEvent.click(within(table()).getByRole('checkbox', { name: 'Select all loaded rows' }))
    await userEvent.click(screen.getByTestId('bulk-approve'))
    await waitFor(() => expect(s.review).toHaveBeenCalledTimes(2))
    expect(s.review.mock.calls.map((c) => (c[0] as { items: unknown[] }).items.length)).toEqual([200, 50])
    expect((await screen.findByTestId('bulk-result')).textContent).toContain('250 approved')
  })

  it('sends no second call for another brand', { timeout: 20_000 }, async () => {
    s.rows = Array.from({ length: 250 }, (_, i) => listing(`l${i}`))
    s.review.mockImplementation(({ items }: { items: { listing_id: string }[] }) => {
      signInTo('t2')
      return Promise.resolve({ batch_id: 'b', items: items.map((i) => ({ listing_id: i.listing_id, http_status: 200 })) })
    })
    renderPage()
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
    await userEvent.click(within(table()).getByRole('checkbox', { name: 'Select all loaded rows' }))
    await userEvent.click(screen.getByTestId('bulk-approve'))
    await waitFor(() => expect(s.review).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50))
    expect(s.review).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('bulk-result')).toBeNull()
  })

  it('hides Approve from a role that can’t approve and Publish from one that can’t publish', async () => {
    s.rows = [listing('a', { status: 'approved', approved_version_id: 'v-a' })]
    s.actions = new Set(['tenant:read', 'listing:publish'])
    renderPage('approved')
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
    await userEvent.click(within(table()).getByRole('checkbox', { name: 'Select all loaded rows' }))
    expect(screen.queryByTestId('bulk-approve')).toBeNull()
    expect(screen.getByTestId('bulk-publish').textContent).toBe('Send 1')
    cleanup()
    s.actions = new Set(['tenant:read', 'listing:approve'])
    renderPage('approved')
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
    await userEvent.click(within(table()).getByRole('checkbox', { name: 'Select all loaded rows' }))
    expect(screen.queryByTestId('bulk-publish')).toBeNull()
  })

  it('never offers Publish for Amazon while its publishing is paused', async () => {
    s.paused = true
    s.rows = [listing('a', { status: 'approved', approved_version_id: 'v-a' })]
    renderPage('approved')
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
    await userEvent.click(within(table()).getByRole('checkbox', { name: 'Select all loaded rows' }))
    expect(screen.queryByTestId('bulk-publish')).toBeNull()
    expect(screen.getByText('Sending to Amazon is paused for now. Approving keeps listings ready.')).toBeTruthy()
  })

  it('says the brand could not be read instead of "not on" when the brand read fails', () => {
    s.profileError = true
    renderPage()
    expect(screen.getByText('Couldn’t load your brand')).toBeTruthy()
    expect(screen.queryByText('Bulk review is not on for this brand')).toBeNull()
  })

  it('asks before publishing many, naming the count and the marketplace', async () => {
    s.rows = [listing('a', { status: 'approved', approved_version_id: 'v-a' }), listing('b', { status: 'approved', approved_version_id: 'v-b' })]
    s.publish.mockResolvedValue({ batch_id: 'b1', items: [{ listing_id: 'a', http_status: 202 }, { listing_id: 'b', http_status: 202 }] })
    renderPage('approved')
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
    await userEvent.click(within(table()).getByRole('checkbox', { name: 'Select all loaded rows' }))
    await userEvent.click(screen.getByTestId('bulk-publish'))
    expect(s.publish).not.toHaveBeenCalled()
    expect(await screen.findByText('Send 2 listings to Amazon?')).toBeTruthy()
    expect(screen.getByRole('alertdialog').textContent).toContain('Kuinn does not send stock. Once a new listing is on Amazon, add the quantity for each SKU in Seller Central.')
    await userEvent.click(screen.getByTestId('bulk-publish-confirm'))
    await waitFor(() => expect(s.publish).toHaveBeenCalledTimes(1))
    const result = await screen.findByTestId('bulk-result')
    // Focus moves to the result: the bulk bar that held the button is gone.
    await waitFor(() => expect(result.parentElement).toBe(document.activeElement))
  })

  it('keeps the run of each listing that was accepted, so its own pages can tell how it ended', async () => {
    sessionStorage.clear()
    s.rows = ['a', 'b'].map((id) => listing(id, { status: 'approved', approved_version_id: `v-${id}` }))
    s.publish.mockResolvedValue({
      batch_id: 'b1',
      items: [
        { listing_id: 'a', http_status: 202, job_id: 'j-a' },
        { listing_id: 'b', http_status: 409, error: { error_code: 'INVALID_STATUS_TRANSITION', request_id: 'r1', errors: [] } },
      ],
    })
    renderPage('approved')
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
    await userEvent.click(within(table()).getByRole('checkbox', { name: 'Select all loaded rows' }))
    await userEvent.click(screen.getByTestId('bulk-publish'))
    await userEvent.click(await screen.findByTestId('bulk-publish-confirm'))
    await screen.findByTestId('bulk-result')
    expect([recallJob('a'), recallJob('b')]).toEqual(['j-a', null])
  })

  it('does not ask for stock when every listing to send is on the marketplace already', async () => {
    s.rows = [listing('a', { status: 'approved', approved_version_id: 'v-a', external_id: 'B0C9X12345' })]
    renderPage('approved')
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
    await userEvent.click(within(table()).getByRole('checkbox', { name: 'Select all loaded rows' }))
    await userEvent.click(screen.getByTestId('bulk-publish'))
    expect((await screen.findByRole('alertdialog')).textContent).not.toContain('stock')
  })

  it('Cancel on the publish question sends nothing and returns focus to Publish', async () => {
    s.rows = [listing('a', { status: 'approved', approved_version_id: 'v-a' })]
    renderPage('approved')
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
    await userEvent.click(within(table()).getByRole('checkbox', { name: 'Select all loaded rows' }))
    await userEvent.click(screen.getByTestId('bulk-publish'))
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('bulk-publish')))
    expect(s.publish).not.toHaveBeenCalled()
  })

  it('names each skipped row with its reason', async () => {
    s.rows = [listing('a'), listing('c', { status: 'needs_review' })]
    s.review.mockResolvedValue({ batch_id: 'b1', items: [{ listing_id: 'a', http_status: 200, listing_status: 'approved' }] })
    renderPage()
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
    await userEvent.click(within(table()).getByRole('checkbox', { name: 'Select all loaded rows' }))
    await userEvent.click(screen.getByTestId('bulk-approve'))
    const skipped = await screen.findByTestId('bulk-skipped')
    expect(skipped.textContent).toContain('Kurta set')
    expect(skipped.textContent).toContain('With warnings: approve it on its own')
  })

  it('gives a role that can neither approve nor publish no selection at all', async () => {
    s.rows = [listing('a')]
    s.actions = new Set(['tenant:read'])
    renderPage()
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
    expect(within(table()).queryByRole('checkbox')).toBeNull()
  })

  it('has a Blocked filter that lists the blocked listings', async () => {
    s.rows = [listing('a', { status: 'blocked' })]
    renderPage('all')
    await userEvent.click(screen.getByRole('radio', { name: 'Blocked' }))
    expect(s.onFilter).toHaveBeenCalledWith({ filter: 'blocked', marketplace: null })
    cleanup()
    renderPage('blocked')
    expect(screen.getByRole('radio', { name: 'Blocked' }).getAttribute('aria-checked')).toBe('true')
    await waitFor(() => expect(s.fetched).toHaveBeenLastCalledWith({ status: 'blocked', marketplace: undefined }))
    expect((await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Blocked')).length).toBe(1)
  })

  it('shows each listing’s health in the table and on the phone card, as Products does', async () => {
    const health = (score: string, band: string, confidence = 'high') => ({ scan_id: `s-${score}`, score, band, confidence, coverage: '0.6400', finished_at: '2026-12-09T09:00:00Z' })
    s.rows = [
      listing('a', { latest_health: health('55.40', 'at_risk', 'low') }),
      listing('b', { latest_health: health('30.00', 'insufficient_data') }),
      listing('c', { latest_health: null }),
    ]
    renderPage()
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
    expect(within(table()).getByRole('columnheader', { name: 'Health score' })).toBeTruthy()
    const [risk, thin] = within(table()).getAllByTestId('health-cell')
    // The score is followed by what it rests on (a score never shows without coverage and confidence).
    expect(risk!.textContent).toMatch(/^55.*At risk.*Rough score64% of checks, Low confidence$/)
    // No number under an ungraded band, and never 0 for a listing with no scan.
    expect(thin!.textContent).toContain('Not enough data')
    expect(thin!.textContent).not.toContain('30')
    expect(within(table()).getAllByText('Not scanned')).toHaveLength(1)
    const cards = screen.getAllByTestId('card-health')
    expect(cards.map((c) => c.textContent)).toEqual([expect.stringMatching(/^Health score55.*At risk/), expect.stringContaining('Not enough data'), 'Health scoreNot scanned'])
  })

  describe('W3C-42: publishable as a calm label', () => {
    const mp = (support_level: string, publishable: boolean) => [{ marketplace: 'amazon', product_type: 'X', product_type_name: 'X', template_version: 3, support_level, publishable }]
    const catalog = {
      suggest_enabled: false,
      items: [
        { category: 'tshirts', label: 'T-shirts', enabled: true, group: 'topwear', availability: 'draft', marketplaces: mp('api_validated', false) },
        { category: 'ethnic_wear_kurta_sets', label: 'Kurta sets', enabled: true, group: 'ethnic', availability: 'draft', marketplaces: mp('api_validated', false) },
      ],
    }
    const approved = () => [
      listing('a', { status: 'approved', approved_version_id: 'v-a', category: 'tshirts' }),
      listing('b', { status: 'approved', approved_version_id: 'v-b', category: 'ethnic_wear_kurta_sets' }),
    ]

    it('still offers and sends Publish for Amazon T-shirts and kurta, with no label', async () => {
      s.catalog = catalog
      s.rows = approved()
      s.publish.mockResolvedValue({ batch_id: 'b1', items: [{ listing_id: 'a', http_status: 202 }, { listing_id: 'b', http_status: 202 }] })
      renderPage('approved')
      await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
      expect(screen.queryByTestId('publish-note-amazon')).toBeNull()
      await userEvent.click(within(table()).getByRole('checkbox', { name: 'Select all loaded rows' }))
      const publish = screen.getByTestId('bulk-publish')
      expect(publish.textContent).toContain('2')
      expect((publish as HTMLButtonElement).disabled).toBe(false)
      await userEvent.click(publish)
      await userEvent.click(await screen.findByTestId('bulk-publish-confirm'))
      await waitFor(() => expect(s.publish).toHaveBeenCalledTimes(1))
      expect(s.publish.mock.calls[0]![0].items).toHaveLength(2)
    })

    it('leaves the pause to the pause banner: no category label while publishing to Amazon is paused', async () => {
      s.catalog = catalog
      s.paused = true
      s.rows = approved()
      renderPage('approved')
      await within(await screen.findByRole('table', { name: 'Listings to review' })).findAllByText('Kurta set')
      expect(screen.getByText('Sending to Amazon is paused for now. Approving keeps listings ready.')).toBeTruthy()
      expect(within(table()).queryAllByTestId('publish-note-amazon')).toEqual([])
    })
  })
})

describe('drafts that wait for the marketplace’s format', () => {
  const LINE = 'Your draft is ready. Sending to Amazon is not open for this type yet.'
  it('says it under the chip, and Approve leaves them out', async () => {
    s.rows = [listing('a', { category: 'other_clothing', display_state: 'draft', needs_you_count: 0, publish_state: 'waiting_for_format' })]
    renderPage()
    const t = await screen.findByRole('table', { name: 'Listings to review' })
    await within(t).findByText('Not scored yet')
    expect(within(t).getByTestId('waiting-line').textContent).toBe(LINE)
    expect(t.textContent).toContain('Draft')
    await userEvent.click(within(t).getAllByRole('checkbox').at(-1)!)
    const approve = screen.getAllByRole('button', { name: /approve/i })[0] as HTMLButtonElement
    expect(approve.disabled || approve.getAttribute('aria-disabled') === 'true').toBe(true)
    expect(document.body.textContent).not.toMatch(/not_confirmed|not available|other_clothing/i)
  })

  it('lists them under All only, never under Has warnings or Blocked', async () => {
    const wait = { display_state: 'draft', needs_you_count: 0, publish_state: 'waiting_for_format' }
    s.rows = [listing('a', { ...wait, status: 'needs_review' }), listing('b', { status: 'needs_review' })]
    renderPage('needs_review')
    const t = await screen.findByRole('table', { name: 'Listings to review' })
    await within(t).findByText('Has warnings')
    expect(within(t).getAllByRole('row')).toHaveLength(2) // the header and the one with warnings
    expect(within(t).queryByTestId('waiting-line')).toBeNull()
    cleanup()
    s.rows = [listing('a', { ...wait, status: 'blocked', status_reason: 'validation_errors' })]
    renderPage('blocked')
    expect((await screen.findAllByText('Drafts that wait for a marketplace to open are under All.')).length).toBeGreaterThan(0)
    cleanup()
    renderPage('all')
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findByTestId('waiting-line')
  })

  it('a real gap keeps Needs you, with the line beside it; an older server shows no line', async () => {
    s.rows = [listing('a', { status: 'blocked', status_reason: 'validation_errors', display_state: 'needs_you', needs_you_count: 1, publish_state: 'waiting_for_format' })]
    renderPage()
    const t = await screen.findByRole('table', { name: 'Listings to review' })
    await within(t).findAllByTestId('waiting-line')
    expect(t.textContent).toContain('Needs you · 1 to fix')
    cleanup()
    s.rows = [listing('a')]
    renderPage()
    await within(await screen.findByRole('table', { name: 'Listings to review' })).findByText('Not scanned')
    expect(screen.queryByTestId('waiting-line')).toBeNull()
  })
})
