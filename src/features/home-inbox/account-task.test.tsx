import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Issue, Task } from '@/features/inbox/model'
import { cantFixAlone } from '@/features/listing-flow/lanes'

const denied = vi.hoisted(() => new Set<string>())
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, children, ...rest }: { to: string; params?: Record<string, string>; children: ReactNode }) => (
    <a href={Object.entries(params ?? {}).reduce((h, [k, v]) => h.replace(`$${k}`, v), to)} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => () => {},
}))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), useSession: () => ({ tenantId: 't1' }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => (a: string) => !denied.has(a) }))
vi.mock('@/features/inbox/dismiss-issue', () => ({ DismissIssueButton: () => <button type="button">Dismiss</button> }))

const { InboxDetail } = await import('./inbox-detail')
const { taskQuestion, taskReason } = await import('./model')
const { keysFor } = await import('@/lib/query-keys')
const { listingDetailQuery } = await import('@/features/listings/api')
const { productQuery } = await import('@/features/products/api')
const { accountTaskHelp, isAccountReviewTask, issuesByListing, linkedIssues } = await import('@/features/inbox/model')

afterEach(() => {
  cleanup()
  denied.clear()
})

const TASK = '0b1c2d3e-0000-4000-8000-000000003001'
const LISTING = '0b1c2d3e-0000-4000-8000-000000000201'
const PRODUCT = '0b1c2d3e-0000-4000-8000-000000000101'
const LISTING2 = '0b1c2d3e-0000-4000-8000-000000000211'
const PRODUCT2 = '0b1c2d3e-0000-4000-8000-000000000111'

const task = (kind: Task['kind']): Task => ({
  id: TASK,
  kind,
  blocking: true,
  status: 'open',
  question: kind === 'permission_decision' ? 'Grant the marketplace permission this listing needs.' : 'Review a marketplace error the system does not know yet.',
  reason: 'The marketplace refused a publish.',
  target_path: kind === 'permission_decision' ? 'account.category_approvals.kurta' : 'account.error_review',
  resume_from: 'publish',
  expected_answer: { kind: 'acknowledge' },
  suggestions: [],
  marketplace_account_id: '0b1c2d3e-0000-4000-8000-000000000901',
  created_at: '2026-11-07T09:00:00Z',
  updated_at: '2026-11-07T09:00:00Z',
})

const issue: Issue = {
  id: '0b1c2d3e-0000-4000-8000-000000001001',
  listing_id: LISTING,
  listing_version_id: '0b1c2d3e-0000-4000-8000-000000000202',
  marketplace: 'amazon',
  status: 'open',
  severity: 'error',
  error_code: 'MARKETPLACE_UNKNOWN_ERROR',
  error_class: 'unknown',
  field_path: 'listing',
  message: 'The marketplace refused the listing.',
  plain_message: 'Amazon refused the listing for a reason Kuinn does not know yet.',
  raw_message: 'The item_type_keyword is not valid for this product type.',
  marketplace_code: '90220',
  human_task_id: TASK,
  source: 'amazon_adapter',
  retry_class: 'user_action',
  auto_fixable: false,
  occurrences: 1,
  first_seen_at: '2026-11-07T09:00:00Z',
  last_seen_at: '2026-11-07T09:00:00Z',
  created_at: '2026-11-07T09:00:00Z',
  updated_at: '2026-11-07T09:00:00Z',
}

function show(t: Task, issues: Issue[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const keys = keysFor('t1')
  qc.setQueryData([...keys.issues.all(), 'by-task', TASK], issues)
  for (const [id, product] of [
    [LISTING, PRODUCT],
    [LISTING2, PRODUCT2],
  ] as const)
    qc.setQueryData(listingDetailQuery(keys, id).queryKey, {
      etag: '"l1"',
      data: { id, product_id: product, marketplace: 'amazon', status: 'failed', current_version_id: 'v1', created_at: 'x', updated_at: 'x' } as never,
    })
  for (const [id, sku, title] of [
    [PRODUCT, 'KS-1', 'Cotton kurta'],
    [PRODUCT2, 'KS-2', 'Linen shirt'],
  ] as const)
    qc.setQueryData(productQuery(keys, id).queryKey, { id, sku, title, attributes: {}, image_details: [] } as never)
  const item = { kind: 'task' as const, id: t.id, at: t.created_at, task: t }
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <InboxDetail selectedKey={`task:${TASK}`} items={[item]} pending={false} search={{}} products={{ map: new Map(), pending: false }} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

describe('Inbox account tasks', () => {
  it('shows what the marketplace said and real actions, with no answer controls', () => {
    show(task('marketplace_error_review'), [issue])
    expect(screen.queryByTestId('answer-soon')).toBeNull()
    expect(screen.queryAllByRole('radio')).toHaveLength(0)
    const error = screen.getByTestId('account-task-error')
    expect(error.textContent).toContain('Amazon refused the listing for a reason Kuinn does not know yet.')
    expect(error.textContent).toContain('code 90220')
    expect(error.textContent).toContain('The item_type_keyword is not valid for this product type.')
    expect(screen.getByTestId('task-open-listing').getAttribute('href')).toBe(`/listings/${LISTING}/review`)
    expect(screen.getByTestId('task-edit-product').getAttribute('href')).toBe(`/products/${PRODUCT}`)
    expect(screen.getByTestId('task-open-issue').getAttribute('href')).toBe(`/issues/${issue.id}`)
    expect(screen.getByTestId('task-regenerate')).toBeTruthy()
    // The internal target path is never shown.
    expect(screen.getByTestId('task-detail').textContent).not.toContain('account.error_review')
    // No promise about publishing: nothing closes this task on its own.
    expect(screen.getByTestId('task-resume').textContent).not.toContain('waits')
  })

  it('one task covers many listings: one block per listing, each with its own error and actions', () => {
    const second = { ...issue, id: '0b1c2d3e-0000-4000-8000-000000001002', listing_id: LISTING2, raw_message: 'Size map is missing.', plain_message: 'Amazon needs a size map.' }
    show(task('marketplace_error_review'), [issue, second, { ...issue, id: '0b1c2d3e-0000-4000-8000-000000001003', last_seen_at: '2026-11-06T09:00:00Z' }])
    expect(screen.getByTestId('account-task-count').textContent).toBe('2 listings')
    const blocks = screen.getAllByTestId('account-task-listing')
    expect(blocks).toHaveLength(2)
    // Two listings with the same error stay apart by their product, and neither leads.
    expect(screen.getAllByTestId('account-task-product').map((h) => [h.tagName, h.textContent])).toEqual([
      ['H4', 'KS-1 · Cotton kurta'],
      ['H4', 'KS-2 · Linen shirt'],
    ])
    expect(screen.getAllByTestId('task-open-listing').map((b) => b.getAttribute('data-variant'))).toEqual(['secondary', 'secondary'])
    const [a, b] = blocks.map((el) => within(el))
    expect(a!.getByTestId('task-open-listing').getAttribute('href')).toBe(`/listings/${LISTING}/review`)
    expect(a!.getByTestId('task-edit-product').getAttribute('href')).toBe(`/products/${PRODUCT}`)
    expect(a!.getByText(/1 more error/)).toBeTruthy()
    expect(b!.getByTestId('task-open-listing').getAttribute('href')).toBe(`/listings/${LISTING2}/review`)
    expect(b!.getByTestId('task-edit-product').getAttribute('href')).toBe(`/products/${PRODUCT2}`)
    expect(b!.getByTestId('account-task-error').textContent).toContain('Size map is missing.')
    expect(b!.getByTestId('task-regenerate')).toBeTruthy()
  })

  it('a permission task says where to ask, and offers no regenerate', () => {
    show(task('permission_decision'), [{ ...issue, error_code: 'PERMISSION_DENIED' }])
    expect(screen.getByTestId('account-task-help').textContent).toContain('Amazon Seller Central')
    expect(screen.queryByTestId('task-regenerate')).toBeNull()
    expect(screen.getByTestId('task-open-listing').getAttribute('data-variant')).toBe('primary')
  })

  it('does not repeat the plain sentence as the marketplace’s words: its code stays under support', () => {
    show(task('marketplace_error_review'), [{ ...issue, plain_message: 'Amazon refused this size.', raw_message: 'Amazon refused this size' }])
    const error = screen.getByTestId('account-task-error')
    expect(error.textContent).not.toContain('(unchanged)')
    expect(within(error).getByTestId('support-details').textContent).toContain('code 90220 · Amazon refused this size')
  })

  // The words the server stores for these two (services/auto_fix/text.py), and for a target the page has no step for.
  const PRICE = {
    target_path: 'account.review.refused_price',
    question:
      'Correct the selling price or the MRP on the product. If a new version appears, it needs approval, then it can be sent. If none appears, correct the price in your seller account on the marketplace. If the price is right, check the price limits there, then close this task. If the marketplace refused the whole listing, send it again.',
    reason: 'The marketplace refused a price of this listing, or needs a price it did not get; Kuinn does not change a price by itself.',
  }
  const RECORD = {
    target_path: 'account.review.catalog_record',
    question: "Read Amazon's message on this listing and follow it, or open a case with Amazon seller support. Then close this task. If Amazon refused the whole listing, send it again.",
    reason: 'Amazon says this item conflicts with a record in its own catalogue, which Kuinn cannot change; Kuinn does not send the listing again until a person closes this task.',
  }
  const FACT = {
    target_path: 'account.review.unanswerable_fact',
    question: 'Review a marketplace error on a product fact the seller cannot set.',
    reason: "The marketplace refused a product fact the seller's inbox cannot answer; a person checks the mapping.",
  }

  it.each([
    ['a refused price', PRICE, 'facts.selling_price', 'task-edit-product'],
    ['a refused MRP', PRICE, 'variants[KS-1-M].facts.mrp', 'task-edit-product'],
    ['a conflict in the catalogue', RECORD, 'listing', 'task-open-listing'],
  ])('%s shows its own step, and no way to write the listing again', (_, words, field_path, primary) => {
    show({ ...task('marketplace_error_review'), ...words }, [{ ...issue, field_path, lane: 'staff' }])
    expect(screen.getByTestId('account-task-help').textContent).toBe(words.question)
    expect(screen.getByTestId('task-reason').textContent).toBe(words.reason)
    expect(screen.queryByTestId('task-regenerate')).toBeNull()
    expect(screen.getByTestId('task-detail').textContent).not.toMatch(/write the listing again/i)
    expect(screen.getByTestId(primary).getAttribute('data-variant')).toBe('primary')
    expect(document.querySelectorAll('[data-testid="account-task-listing"] [data-variant="primary"]')).toHaveLength(1)
  })

  it('a refused country of origin says where to correct it, and offers no writing again', () => {
    show({ ...task('marketplace_error_review'), ...FACT }, [{ ...issue, field_path: 'facts.country_of_origin', lane: 'staff' }])
    expect(screen.getByTestId('account-task-help').textContent).toBe(
      'Correct the country of origin on the product. If a new version appears, it needs approval, then it can be sent. If none appears, correct it in Amazon Seller Central. If the country is right, ask support.',
    )
    expect(screen.queryByTestId('task-regenerate')).toBeNull()
    expect(screen.getByTestId('task-edit-product').getAttribute('data-variant')).toBe('primary')
    expect(screen.getByTestId('task-detail').textContent).not.toContain('the seller cannot set')
  })

  it('another fact, or a country beside another fact, keeps the general words', () => {
    const country = { ...issue, field_path: 'facts.country_of_origin' }
    for (const issues of [[{ ...issue, field_path: 'facts.manufacturer' }], [country, { ...issue, id: '0b1c2d3e-0000-4000-8000-000000001009', listing_id: LISTING2, field_path: 'facts.manufacturer' }], []]) {
      show({ ...task('marketplace_error_review'), ...FACT }, issues)
      expect(screen.getByTestId('account-task-help').textContent).toContain(cantFixAlone(issues.length ? 'amazon' : null))
      expect(screen.getByTestId('task-reason').textContent).toBe('Kuinn could not settle this by itself, so a person needs to look at it.')
      cleanup()
    }
  })

  it('says so when no open error is linked any more', () => {
    show(task('marketplace_error_review'), [])
    expect(screen.getByTestId('account-task-no-issue')).toBeTruthy()
    expect(screen.queryByTestId('task-open-listing')).toBeNull()
  })
})

describe('account task model', () => {
  it('knows the account kinds, links issues by task and writes plain help', () => {
    expect(isAccountReviewTask({ kind: 'marketplace_error_review' })).toBe(true)
    expect(isAccountReviewTask({ kind: 'missing_fact' })).toBe(false)
    const older = { ...issue, id: 'a', last_seen_at: '2026-11-06T09:00:00Z' }
    expect(linkedIssues(TASK, [older, issue, { ...issue, id: 'b', human_task_id: null }]).map((i) => i.id)).toEqual([issue.id, 'a'])
    expect(accountTaskHelp('marketplace_error_review', null)).toContain('the marketplace said')
    // The task's own stored words say that only staff can act, so the page uses its own.
    const stored = { kind: 'marketplace_error_review', question: 'Review a marketplace error Kuinn routes to staff.', reason: 'The marketplace refused this listing with an error only staff can act on.' } as const
    expect(taskQuestion(stored)).toBe('A marketplace refused a listing, and Kuinn can’t fix it by itself')
    expect(taskReason(stored)).toBe('Kuinn could not settle this by itself, so a person needs to look at it.')
    expect(taskQuestion({ kind: 'missing_fact', question: 'What is the fabric?' })).toBe('What is the fabric?')
    // A question stored under the page's old name reads the new one; one that has it stays as it is.
    const named = 'Add the manufacturer. Set it once for the brand in Settings > Legal details, or on this product.'
    expect(taskQuestion({ kind: 'missing_fact', question: named.replace('Legal details', 'Compliance') })).toBe(named)
    expect(taskQuestion({ kind: 'missing_fact', question: named })).toBe(named)
    // Only a category approval is asked for in the seller account; for any other limit the task's own words are the step.
    expect(accountTaskHelp('permission_decision', 'amazon', false, 'account.category_approvals.KURTA')).toContain('Ask for it in')
    expect(accountTaskHelp('permission_decision', 'amazon', false, 'account.error_review')).toBeNull()
    // The listing page says the same sentence for the same problem.
    expect(accountTaskHelp('marketplace_error_review', 'amazon')).toContain(cantFixAlone('amazon'))
    const groups = issuesByListing([issue, { ...issue, id: 'c', listing_id: LISTING2 }, older])
    expect(groups.map((g) => [g.listingId, g.issues.map((i) => i.id)])).toEqual([
      [LISTING, [issue.id, 'a']],
      [LISTING2, ['c']],
    ])
  })
})

it('a role that may not edit a product sees no Edit product, and the listing leads', () => {
  denied.add('product:import')
  show({ ...task('marketplace_error_review'), target_path: 'account.review.refused_price' }, [{ ...issue, field_path: 'facts.selling_price' }])
  expect(screen.queryByTestId('task-edit-product')).toBeNull()
  expect(screen.getByTestId('task-open-listing').getAttribute('data-variant')).toBe('primary')
})
