import { describe, expect, it } from 'vitest'
import type { Schema } from '@/api/types'
import type { Issue, Task } from '@/features/inbox/model'
import { walkListings } from './api'
import {
  greeting,
  attemptsTimeline,
  brandProfileDone,
  currentAccount,
  fmtCount,
  inboxSearchSchema,
  inboxStatuses,
  inProgressTile,
  isCategoryIssue,
  fixContext,
  issueCause,
  issueChip,
  issueLane,
  issueFixTrail,
  issueNextStep,
  kuinnLane,
  issuePlainLabel,
  issueTrailLink,
  withAiRewrites,
  issueTimeline,
  itemKey,
  listingBucket,
  liveTile,
  marketplaceCard,
  problemLabel,
  mergeInbox,
  needsYouCaption,
  needsYouTile,
  parseItemKey,
  positionLabel,
  retriesStopped,
  setupProgress,
  setupSteps,
  splitTasks,
  standaloneIssues,
  issueAffects,
  issueClassLine,
  isIdentifierTask,
  showSuggestion,
  isMarketplaceResponse,
  rawMarketplaceText,
  sentenceCase,
  summarizeListings,
  itemKind,
  itemLead,
  itemStake,
  fieldBesideTitle,
  issueStake,
  issueTitle,
  rowHeadings,
  blockingComeFirst,
  visibleItems,
} from './model'

type Listing = Schema<'ListingOut'>
type Submission = Schema<'SubmissionOut'>

const U = (n: number) => `0b1c2d3e-0000-4000-8000-${String(n).padStart(12, '0')}`

const listing = (
  n: number,
  status: Listing['status'],
  marketplace_state: Listing['marketplace_state'] = 'not_submitted',
  marketplace: Listing['marketplace'] = 'amazon',
  product = n,
): Listing => ({
  id: U(n),
  product_id: U(1000 + product),
  marketplace,
  status,
  // the server's display state; tests that need "needs you" set it themselves
  display_state: 'draft',
  needs_you_count: 0,
  marketplace_state,
  status_changed_at: '2026-10-05T09:31:00Z',
  created_at: '2026-10-05T09:30:00Z',
  updated_at: '2026-10-05T09:31:00Z',
})

const task = (n: number, at: string, over: Partial<Task> = {}): Task => ({
  id: U(n),
  // no server flag: these cases test the client's own rule (`isBlockingTask` without `blocking`)
  blocking: undefined as unknown as boolean,
  kind: 'missing_fact',
  question: `Q${n}`,
  reason: 'Needed',
  status: 'open',
  created_at: at,
  updated_at: at,
  expected_answer: {},
  resume_from: 'generate',
  suggestions: [],
  ...over,
}) as Task

const issue = (n: number, at: string, over: Partial<Issue> = {}): Issue => ({
  id: U(n),
  listing_id: U(500),
  marketplace: 'amazon',
  status: 'open',
  severity: 'error',
  error_code: 'VALUE_NOT_ALLOWED',
  error_class: 'invalid_value',
  field_path: 'content.size',
  message: 'Size not allowed',
  source: 'amazon_adapter',
  retry_class: 'user_action',
  auto_fixable: false,
  occurrences: 1,
  first_seen_at: at,
  last_seen_at: at,
  created_at: at,
  updated_at: at,
  ...over,
})

const submission = (attempt: number, outcome: Submission['outcome'], error?: Partial<NonNullable<Submission['error']>>): Submission => ({
  id: U(9000 + attempt),
  attempt,
  outcome,
  operation: 'create',
  listing_version_id: U(800),
  requested_by_user_id: U(700),
  created_at: `2026-10-0${attempt}T10:00:00Z`,
  error: error
    ? { attempts_used: attempt, max_attempts: 3, retryable: true, schema_version: '1', status: 'failed', ...error }
    : null,
})

describe('listingBucket', () => {
  it('counts Live only when the marketplace confirms it', () => {
    expect(listingBucket({ status: 'published', marketplace_state: 'live' })).toBe('live')
    // open blocking issues: not "to approve" (prod QA 9 Nov: Home said 1 to approve)
    expect(listingBucket({ status: 'validated', marketplace_state: 'not_submitted', display_state: 'needs_you' })).toBe('problem')
    expect(listingBucket({ status: 'validated', marketplace_state: 'not_submitted', display_state: 'ready_to_approve' })).toBe('approve')
    // not sold because of an open problem (the server's Home counts it so too)
    expect(listingBucket({ status: 'published', marketplace_state: 'inactive', display_state: 'needs_you' })).toBe('problem')
    expect(listingBucket({ status: 'published', marketplace_state: 'processing' })).toBe('working')
    expect(listingBucket({ status: 'published', marketplace_state: 'pending_review' })).toBe('working')
    expect(listingBucket({ status: 'published', marketplace_state: 'partially_live' })).toBe('partly')
  })
  it('puts approvals and publishing on the person, never on the agent', () => {
    expect(listingBucket({ status: 'validated', marketplace_state: 'not_submitted' })).toBe('approve')
    expect(listingBucket({ status: 'needs_review', marketplace_state: 'not_submitted' })).toBe('approve')
    expect(listingBucket({ status: 'approved', marketplace_state: 'not_submitted' })).toBe('publish')
    expect(listingBucket({ status: 'generating', marketplace_state: 'not_submitted' })).toBe('working')
    expect(listingBucket({ status: 'publishing', marketplace_state: 'not_submitted' })).toBe('working')
  })
  it('treats rejections, blocks and failures as problems, and drafts as idle', () => {
    expect(listingBucket({ status: 'published', marketplace_state: 'rejected' })).toBe('problem')
    expect(listingBucket({ status: 'blocked', marketplace_state: 'not_submitted' })).toBe('problem')
    expect(listingBucket({ status: 'failed', marketplace_state: 'not_submitted' })).toBe('problem')
    expect(listingBucket({ status: 'created', marketplace_state: 'not_submitted' })).toBe('idle')
    expect(listingBucket({ status: 'published', marketplace_state: 'removed' })).toBe('idle')
  })
})

describe('summarizeListings and tiles', () => {
  const rows = [
    listing(1, 'published', 'live', 'amazon', 1),
    listing(2, 'published', 'live', 'flipkart', 1), // same product, other marketplace
    listing(3, 'published', 'live', 'amazon', 2),
    listing(4, 'generating'),
    listing(5, 'published', 'processing', 'flipkart'),
    listing(6, 'validated'),
    listing(7, 'approved'),
    listing(8, 'failed', 'not_submitted', 'flipkart'),
    listing(9, 'created'),
  ]
  const s = summarizeListings(rows, true)

  it('counts every bucket and distinct live products', () => {
    expect(s).toMatchObject({ total: 9, live: 3, liveProducts: 2, working: 2, approve: 1, publish: 1, problem: 1, complete: true })
    expect(s.byMarketplace.amazon).toEqual({ listings: 6, live: 2, partly: 0, working: 1, problem: 0 })
    expect(s.byMarketplace.flipkart).toMatchObject({ listings: 3, live: 1, partly: 0, working: 1, problem: 1 })
    expect(s.byMarketplace.flipkart.firstProblem).toEqual({ productId: s.byMarketplace.flipkart.firstProblem!.productId, label: 'The last step failed' })
  })

  it('live tile names listings and products, with no "+" when the walk was complete', () => {
    expect(liveTile(s, 1000)).toMatchObject({ value: '3', caption: 'listings across 2 products' })
  })

  it('marks every number as a lower bound when the walk hit its cap', () => {
    const capped = summarizeListings(rows, false)
    expect(liveTile(capped, 1000).value).toBe('3+')
    expect(liveTile(capped, 1000).note).toMatch(/newest 1,000 listings/)
    expect(inProgressTile(capped, 1000).value).toBe('2+')
  })

  it('in-progress caption says when nothing is happening', () => {
    expect(inProgressTile(summarizeListings([], true), 1000)).toMatchObject({ value: '0', caption: expect.stringMatching(/Nothing/) })
  })
})

describe('needs you', () => {
  const base = { tasks: { n: 3, more: false }, issues: { n: 1, more: false }, approve: 2, publish: 0, snapshotComplete: true }
  it('adds questions, issues and listings waiting on a person', () => {
    expect(needsYouTile(base, 1000)).toEqual({ value: '6', caption: '3 questions, 2 listings to approve, 1 issue', note: undefined })
  })
  it('shows "+" and says why when the first page was not everything', () => {
    const t = needsYouTile({ ...base, tasks: { n: 50, more: true } }, 1000)
    expect(t.value).toBe('53+')
    expect(t.note).toMatch(/first page/)
    expect(t.caption).toBe('50+ questions, 2 listings to approve, 1 issue')
  })
  it('is calm at zero', () => {
    expect(needsYouCaption({ tasks: { n: 0, more: false }, issues: { n: 0, more: false }, approve: 0, publish: 0, snapshotComplete: true })).toBe(
      'Nothing needs you right now.',
    )
  })
})

describe('photo questions on Home (never blocking)', () => {
  const IMG = U(501)
  const q = (n: number, over: Partial<Task> = {}): Task => ({
    id: U(n),
    blocking: undefined as unknown as boolean,
    kind: 'missing_fact',
    product_id: U(101),
    target_path: 'facts.attributes.neckline',
    image_id: IMG,
    question: 'What is the neckline of this product?',
    reason: 'r',
    expected_answer: { kind: 'enum', allowed_values: ['v-neck'] },
    suggestions: [],
    status: 'open',
    resume_from: 'generate',
    created_at: '2026-10-05T09:30:00Z',
    updated_at: '2026-10-05T09:30:00Z',
    ...over,
  }) as Task
  const reconnect = q(9, { kind: 'reconnect_account', product_id: null, target_path: 'account.x', image_id: null, marketplace_account_id: U(77) })

  it('splits open questions into blocking ones and photo questions', () => {
    expect(splitTasks([q(1), q(2), reconnect], false)).toEqual({ blocking: { n: 1, more: false }, improve: { n: 2, more: false } })
    expect(splitTasks([q(1)], true)).toEqual({ blocking: { n: 0, more: true }, improve: { n: 1, more: true } })
  })

  it('counts only what holds a listing back, and names photo questions on a quieter line', () => {
    const t = needsYouTile({ tasks: { n: 1, more: false }, improve: { n: 2, more: false }, issues: { n: 0, more: false }, approve: 1, publish: 0, snapshotComplete: true }, 1000)
    expect(t).toEqual({ value: '2', caption: '1 question, 1 listing to approve', note: undefined, aside: '2 photo questions. Answer to improve the listing.' })
  })

  it('never says "0+ questions" when the loaded questions are all photo questions', () => {
    const t = needsYouTile({ tasks: { n: 0, more: true }, improve: { n: 50, more: true }, issues: { n: 1, more: false }, approve: 0, publish: 0, snapshotComplete: true }, 1000)
    expect(t.caption).toBe('1 issue')
    expect(t.value).toBe('1+')
  })

  it('says nothing blocks when photo questions are all there is', () => {
    const t = needsYouTile({ tasks: { n: 0, more: false }, improve: { n: 1, more: false }, issues: { n: 0, more: false }, approve: 0, publish: 0, snapshotComplete: true }, 1000)
    expect(t).toEqual({ value: '0', caption: 'Nothing blocks your listings.', note: undefined, aside: '1 photo question. Answer to improve the listing.' })
  })

  const lead = (task: Task, linked: Issue[] = []) => itemLead({ kind: 'task', id: task.id, at: task.created_at, task }, linked)

  it('a row starts with what it holds back: a photo question improves, any other question blocks', () => {
    expect(lead(q(1))).toBe('Improves a listing')
    expect(lead(q(1, { image_id: null }))).toBe('Blocks a listing')
    expect(lead(reconnect)).toBe('Blocks a listing')
  })

  it('an issue row says it blocks, or that Kuinn has it', () => {
    const i = (over: Partial<Issue>) => ({ id: U(5), status: 'open', severity: 'error', source: 'rules_engine', error_code: 'FIELD_TOO_LONG', marketplace: 'amazon', ...over }) as Issue
    const of = (over: Partial<Issue>) => itemLead({ kind: 'issue', id: U(5), at: '', issue: i(over) })
    expect(of({})).toBe('Blocks a listing')
    expect(of({ severity: 'warning' })).toBe('Improves a listing')
    expect(of({ lane: 'seller' } as Partial<Issue>)).toBe('Blocks a listing')
    expect(of({ lane: 'auto_repair' } as Partial<Issue>)).toBe('Kuinn is fixing')
    // Kuinn is not held back by these, but a hidden or unbuyable listing is never "optional".
    expect(issueStake(i({ source: 'monitor', error_code: 'LISTING_SUPPRESSED' }))).toBe('live')
    expect(issueStake(i({ source: 'monitor', error_code: 'LISTING_NOT_BUYABLE', severity: 'warning' }))).toBe('live')
    expect(issueStake(i({ source: 'health', error_code: 'HEALTH_CONTENT_WEAK', severity: 'warning' }))).toBe('improves')
  })

  it('a heading opens each run of rows, in the order they came, and "optional" is said only when it is true', () => {
    const first = 'Do these first: they block a listing'
    const optional = 'Optional: these improve a listing'
    expect(rowHeadings(['blocks', 'blocks', 'improves', 'improves'])).toEqual([first, null, optional, null])
    // What Kuinn has is not the seller's to do, and a hidden listing is not optional.
    expect(rowHeadings(['blocks', 'kuinn', 'live', 'improves', 'done'])).toEqual([
      first,
      'Kuinn is working on these',
      'Look at these next: a listing has a serious problem',
      optional,
      'Done just now',
    ])
    expect(rowHeadings(['live', 'improves'])).toEqual(['Look at these first: a listing has a serious problem', optional])
    expect(rowHeadings([])).toEqual([])
  })

  it('says the blocking ones come first only over a list with both kinds', () => {
    expect(blockingComeFirst(['blocks', 'improves'])).toBe(true)
    expect(blockingComeFirst(['improves', 'improves'])).toBe(false)
    expect(blockingComeFirst(['blocks', 'kuinn'])).toBe(false)
    expect(blockingComeFirst(['blocks', 'done'])).toBe(false)
  })

  it('an error Kuinn is fixing comes after the ones a person must look at', () => {
    const issue = (n: number, over: Partial<Issue>) => ({ id: U(n), status: 'open', severity: 'error', source: 'amazon_adapter', marketplace: 'amazon', last_seen_at: `2026-10-0${n}T09:30:00Z`, ...over }) as Issue
    const rows = mergeInbox([], [issue(5, { severity: 'warning' }), issue(4, { source: 'monitor' }), issue(3, { lane: 'ai_field' }), issue(2, { lane: 'staff' }), issue(1, { lane: 'seller' })])
    expect(rows.map((r) => itemKind(r))).toEqual(['blocks', 'blocks', 'kuinn', 'live', 'improves'])
  })

  it('the Inbox lists photo questions after errors and before warnings', () => {
    const issue = (n: number, severity: Issue['severity']) => ({ id: U(n), severity, last_seen_at: '2026-10-05T09:30:00Z' }) as Issue
    const order = mergeInbox([q(1), reconnect], [issue(3, 'warning'), issue(4, 'error')]).map((i) => i.id)
    expect(order).toEqual([U(9), U(4), U(1), U(3)])
  })

  it('the API marking a photo question blocking wins', () => {
    const blocking = { ...q(1), blocking: true } as Task
    expect(splitTasks([blocking], false).blocking.n).toBe(1)
    expect(lead(blocking)).toBe('Blocks a listing')
  })
})

describe('marketplace cards', () => {
  const totals = { listings: 4, live: 2, partly: 0, working: 1, problem: 1 }
  const acct = (status: Schema<'MarketplaceAccountOut'>['status'], marketplace: 'amazon' | 'flipkart' = 'amazon') => ({
    id: U(status.length),
    marketplace,
    status,
    seller_id: 'S1',
    publishing_enabled: true,
    created_at: '2026-10-01T00:00:00Z',
  })
  it('picks the non-revoked account', () => {
    expect(currentAccount([acct('revoked'), acct('active')], 'amazon')?.status).toBe('active')
    expect(currentAccount([acct('revoked')], 'amazon')).toBeNull()
    expect(currentAccount([acct('active', 'flipkart')], 'amazon')).toBeNull()
  })
  it('connected: live count and what is in flight', () => {
    expect(marketplaceCard({ status: 'active' }, totals, true)).toEqual({
      chip: { status: 'live', label: '2 live' },
      sub: '1 processing · 1 to fix',
      action: null,
    })
  })
  it('names the one listing to fix and links its product (prod QA 9 Nov, item 22)', () => {
    const one = { listings: 1, live: 0, partly: 0, working: 0, problem: 1, firstProblem: { productId: 'p1', label: 'Needs you · 6 to fix' } }
    expect(marketplaceCard({ status: 'active' }, one, true)).toEqual({
      chip: { status: 'not-listed', label: 'None live yet' },
      sub: '',
      action: null,
      problem: { productId: 'p1', label: 'Needs you · 6 to fix', text: '1 listing: Needs you · 6 to fix' },
    })
    const s = summarizeListings(
      [{ product_id: 'p1', marketplace: 'amazon', status: 'blocked', status_reason: 'validation_errors', marketplace_state: 'not_submitted', display_state: 'needs_you', needs_you_count: 6 }],
      true,
    )
    expect(s.byMarketplace.amazon.firstProblem).toEqual({ productId: 'p1', label: 'Needs you · 6 to fix' })
    expect(problemLabel({ status: 'failed', status_reason: 'publish_failed', marketplace_state: 'not_submitted' })).toBe('Sending failed')
    expect(problemLabel({ status: 'published', marketplace_state: 'rejected' })).toBe('Rejected by the marketplace')
  })
  it('not connected and reconnect point to Marketplaces', () => {
    expect(marketplaceCard(null, { ...totals, live: 0 }, true)).toMatchObject({ chip: { label: 'Not connected' }, action: 'connect' })
    // Publishing not open yet (Flipkart): Coming soon, no connect link (prod QA 9 Nov)
    expect(marketplaceCard(null, { ...totals, live: 0 }, true, { reason: 'Soon.' })).toEqual({
      chip: { status: 'not-listed', label: 'Coming soon' },
      sub: 'Soon.',
      action: null,
    })
    expect(marketplaceCard({ status: 'needs_reconnect' }, totals, false)).toMatchObject({
      chip: { status: 'needs-you', label: 'Reconnect' },
      sub: '2+ live · access expired',
      action: 'reconnect',
    })
  })
  it('never shows a green chip with zero live listings', () => {
    expect(marketplaceCard({ status: 'active' }, { listings: 0, live: 0, partly: 0, working: 0, problem: 0 }, true).chip).toEqual({
      status: 'not-listed',
      label: 'None live yet',
    })
  })
})

describe('first run', () => {
  it('brand profile is done once any voice field is saved', () => {
    expect(brandProfileDone(undefined)).toBe(false)
    expect(brandProfileDone({ tone: ' ', guidelines: [], glossary: {} })).toBe(false)
    expect(brandProfileDone({ tone: 'Warm', guidelines: [], glossary: {} })).toBe(true)
    expect(brandProfileDone({ tone: null, guidelines: ['No slang'] })).toBe(true)
  })
  const base = { brandDone: true, manufacturerDone: false, activeAccounts: 1, approverDone: false, hasProducts: false }
  it('every step comes from a real read; the product is the one Next, and the brand profile is not counted', () => {
    const steps = setupSteps(base)
    expect(steps.map((s) => [s.id, s.state, s.chip])).toEqual([
      ['brand', 'done', 'Done'],
      ['manufacturer', 'todo', 'To do'],
      ['marketplace', 'done', 'Done'],
      ['approver', 'todo', 'To do'],
      ['product', 'next', 'Next'],
    ])
    expect(setupProgress(steps)).toEqual({ done: 1, total: 4, line: '3 steps left' })
    const open = setupSteps({ ...base, brandDone: false })
    expect(open[0]).toMatchObject({ state: 'todo', chip: 'Optional' })
    expect(setupProgress(open)).toEqual(setupProgress(steps))
    expect(setupSteps({ ...base, hasProducts: true }).some((s) => s.state === 'next')).toBe(false)
  })
  it('a teammate who can approve is its own step', () => {
    const steps = setupSteps({ ...base, manufacturerDone: true })
    expect(steps.find((s) => s.id === 'approver')).toMatchObject({ label: 'Add a teammate who approves', state: 'todo' })
    expect(setupProgress(setupSteps({ ...base, manufacturerDone: true, approverDone: true, hasProducts: true })).line).toBe('All done')
  })
  it('marketplace step reads To do and Done like the others, never a count', () => {
    const steps = setupSteps({ ...base, manufacturerDone: true, activeAccounts: 0 })
    expect(steps[2]).toMatchObject({ state: 'todo', chip: 'To do' })
    expect(setupSteps({ ...base, activeAccounts: 2 })[2]).toMatchObject({ state: 'done', chip: 'Done' })
    expect(setupProgress(steps).line).toBe('3 steps left')
  })
})

describe('inbox items', () => {
  const t1 = task(1, '2026-10-05T10:00:00Z')
  const t2 = task(2, '2026-10-05T12:00:00Z')
  const warn = issue(3, '2026-10-05T13:00:00Z', { severity: 'warning' })
  const err = issue(4, '2026-10-05T09:00:00Z')

  it('questions first, then errors, then warnings; newest first inside each', () => {
    expect(mergeInbox([t1, t2], [warn, err]).map(itemKey)).toEqual([`task:${U(2)}`, `task:${U(1)}`, `issue:${U(4)}`, `issue:${U(3)}`])
  })
  it('views filter by kind, and positions count within the kind', () => {
    const items = mergeInbox([t1, t2], [warn, err])
    expect(visibleItems('questions', items)).toHaveLength(2)
    expect(visibleItems('issues', items).every((i) => i.kind === 'issue')).toBe(true)
    expect(positionLabel(items, `task:${U(1)}`)).toBe('Question 2 of 2')
    expect(positionLabel(items, `issue:${U(3)}`)).toBe('Issue 2 of 2')
    expect(positionLabel(items, 'task:nope')).toBeNull()
  })
  it('item keys round-trip and reject junk', () => {
    expect(parseItemKey(`issue:${U(4)}`)).toEqual({ kind: 'issue', id: U(4) })
    expect(parseItemKey('issue:12')).toBeNull()
    expect(parseItemKey(undefined)).toBeNull()
  })
  it('group keys (G1) round-trip as opaque text, up to 200 characters', () => {
    const key = 't|missing_fact|variants[].facts.color|503f4d45ede0'
    expect(parseItemKey(`group:${key}`)).toEqual({ kind: 'group', id: key })
    expect(parseItemKey('group:')).toBeNull()
    expect(parseItemKey(`group:${'x'.repeat(201)}`)).toBeNull()
    expect(inboxSearchSchema.parse({ item: `group:${key}` })).toEqual({ item: `group:${key}` })
    expect(inboxSearchSchema.parse({ item: 'group:' })).toEqual({})
  })
  it('URL search falls back on junk, and status pickers apply only to their view', () => {
    expect(inboxSearchSchema.parse({ view: 'bogus', item: 'x', status: 'nope' })).toEqual({})
    expect(inboxStatuses({ status: 'resolved', tasks: 'answered' })).toEqual({ task: 'open', issue: 'open' })
    expect(inboxStatuses({ view: 'issues', status: 'resolved' })).toEqual({ task: 'open', issue: 'resolved' })
    expect(inboxStatuses({ view: 'questions', tasks: 'answered' })).toEqual({ task: 'answered', issue: 'open' })
  })
})

describe('issues', () => {
  it('chips carry a word for each state', () => {
    expect(issueChip({ status: 'open', severity: 'error' })).toEqual({ status: 'needs-you', label: 'Needs you' })
    expect(issueChip({ status: 'open', severity: 'warning' }).label).toBe('Warning')
    expect(issueChip({ status: 'auto_fixed', severity: 'error' })).toEqual({ status: 'live', label: 'Auto-fixed' })
    expect(issueChip({ status: 'dismissed', severity: 'warning' }).status).toBe('not-listed')
  })
  it('timeline: found, repeats, and how it closed', () => {
    const i = issue(5, '2026-10-05T09:00:00Z', {
      occurrences: 3,
      last_seen_at: '2026-10-06T09:00:00Z',
      status: 'auto_fixed',
      resolution: 'deterministic_fix',
      resolved_at: '2026-10-06T09:05:00Z',
      action_taken: 'Mapped "XXL" to "2XL"',
      value_submitted: 'XXL',
    })
    expect(issueTimeline(i, () => 'Fixed automatically')).toEqual([
      { tone: 'bad', title: 'Found', at: '2026-10-05T09:00:00Z', detail: 'Sent "XXL"' },
      { tone: 'need', title: 'Seen 3 times', at: '2026-10-06T09:00:00Z', detail: 'Latest check' },
      { tone: 'ok', title: 'Fixed automatically', at: '2026-10-06T09:05:00Z', detail: 'Mapped "XXL" to "2XL"' },
    ])
  })
})

describe('auto-fixed issues', () => {
  it('never ask anything of a person', () => {
    expect(issueNextStep({ status: 'auto_fixed', retry_class: 'user_action' })).toBe('Nothing. Kuinn fixed this on its own.')
    expect(issueNextStep({ status: 'resolved', resolution: 'human_edit', retry_class: 'user_action' })).toBe('Nothing. This is resolved.')
    expect(issueNextStep({ status: 'dismissed', retry_class: 'user_action' })).toBe('Nothing. The warning was accepted.')
    expect(issueNextStep({ status: 'open', retry_class: 'user_action' })).toBe('Needs a person. Retrying alone will not fix it.')
    expect(issueChip({ status: 'auto_fixed', severity: 'error' }).status).not.toBe('needs-you')
  })
  it('carry the trail: what changed, when, and whether the agent rewrote it', () => {
    const base = issue(6, '2026-11-07T09:00:00Z', { status: 'auto_fixed', resolution: 'deterministic_fix', resolved_at: '2026-11-07T09:00:01Z' })
    expect(issueFixTrail({ ...base, action_taken: 'Removed 2 repeated terms.' })).toEqual({
      change: 'Removed 2 repeated terms.',
      at: '2026-11-07T09:00:01Z',
      rewritten: false,
    })
    expect(issueFixTrail({ ...base, action_taken: null, resolution: 'ai_correction' })).toEqual({
      change: 'Fixed on its own. No details were recorded.',
      at: '2026-11-07T09:00:01Z',
      rewritten: true,
    })
    expect(issueFixTrail({ ...base, status: 'open' })).toBeNull()
    expect(issueFixTrail({ ...base, status: 'resolved', resolution: 'human_edit' })).toBeNull()
  })
  it('an AI rewrite (resolved with ai_correction) reads like an auto-fix', () => {
    const ai = issue(7, '2026-11-07T09:00:00Z', {
      status: 'resolved',
      resolution: 'ai_correction',
      resolved_at: '2026-11-07T09:00:01Z',
      action_taken: 'Rewrote bullet point 2 to fit.',
    })
    expect(issueFixTrail(ai)).toEqual({ change: 'Rewrote bullet point 2 to fit.', at: '2026-11-07T09:00:01Z', rewritten: true })
    expect(issueNextStep(ai)).toBe('Nothing. Kuinn fixed this on its own.')
    expect(issueChip(ai)).toEqual({ status: 'live', label: 'Auto-fixed' })
    expect(issueChip({ ...ai, resolution: 'human_edit' })).toEqual({ status: 'live', label: 'Resolved' })
  })
  it('the Auto-fixed list adds AI rewrites and no other resolved row', () => {
    const fixed = [issue(10, '2026-11-07T09:00:00Z', { status: 'auto_fixed', resolution: 'deterministic_fix' })]
    const resolved = [
      issue(11, '2026-11-07T09:00:00Z', { status: 'resolved', resolution: 'ai_correction' }),
      issue(12, '2026-11-07T09:00:00Z', { status: 'resolved', resolution: 'human_edit' }),
    ]
    expect(withAiRewrites(fixed, resolved).map((i) => i.id)).toEqual([U(10), U(11)])
  })
  it('names what was wrong only for a fixed issue; open and dismissed keep plain language', () => {
    expect(issuePlainLabel({ status: 'auto_fixed' })).toBe('What was wrong')
    expect(issuePlainLabel({ status: 'resolved' })).toBe('What was wrong')
    expect(issuePlainLabel({ status: 'open' })).toBe('In plain language')
    expect(issuePlainLabel({ status: 'dismissed' })).toBe('In plain language')
  })
  it('links a fix to the review only when it belongs to the current version', () => {
    const V = U(901)
    const listing = { current_version_id: V, content: { created_at: '2026-11-07T09:00:00Z' } }
    const fix = (over: Partial<Issue>) => issue(8, '2026-11-07T09:00:00Z', { status: 'auto_fixed', resolution: 'deterministic_fix', ...over })
    expect(issueTrailLink(fix({ listing_version_id: V, resolved_at: '2026-11-07T09:00:01Z' }), listing)).toBe('review')
    // A reused row with an older id, closed during this version's pass.
    expect(issueTrailLink(fix({ listing_version_id: U(900), resolved_at: '2026-11-07T09:00:01Z' }), listing)).toBe('review')
    expect(issueTrailLink(fix({ listing_version_id: U(900), resolved_at: '2026-11-07T08:00:00Z' }), listing)).toBe('activity')
    expect(issueTrailLink(issue(9, '2026-11-07T09:00:00Z'), listing)).toBeNull()
  })
})

describe('submission attempts', () => {
  const V1 = U(801)
  const V2 = U(802)
  /** Attempt `attempt` of version `v`, sent on day `day`. */
  const sub = (v: string, attempt: number, day: number, outcome: Submission['outcome'], error?: Partial<NonNullable<Submission['error']>>): Submission => ({
    ...submission(attempt, outcome, error),
    id: U(9100 + day),
    listing_version_id: v,
    created_at: `2026-10-${String(day).padStart(2, '0')}T10:00:00Z`,
  })
  const openIssue = (over: Partial<Issue> = {}) => issue(1, '2026-10-01T09:00:00Z', { listing_version_id: V1, ...over })
  const failed = (extra: Partial<NonNullable<Submission['error']>> = {}) => ({ error_code: 'VALUE_NOT_ALLOWED' as const, ...extra })

  it('oldest first, with the outcome in words', () => {
    const t = attemptsTimeline([submission(2, 'accepted'), submission(1, 'rejected', { error_code: 'VALUE_NOT_ALLOWED' })])
    expect(t.map((e) => e.title)).toEqual(['Attempt 1', 'Attempt 2'])
    expect(t[0]).toMatchObject({ tone: 'bad', detail: 'Rejected by the marketplace. Value not allowed.' })
    expect(t[1]).toMatchObject({ tone: 'ok' })
  })
  it('orders by time across approvals, since attempt numbers restart per version', () => {
    const subs = [
      sub(V2, 1, 10, 'accepted'),
      sub(V1, 3, 3, 'rejected', failed()),
      sub(V1, 1, 1, 'rejected', failed()),
      sub(V1, 2, 2, 'rejected', failed()),
    ]
    expect(attemptsTimeline(subs).map((e) => e.title)).toEqual([
      'Approval 1 · attempt 1',
      'Approval 1 · attempt 2',
      'Approval 1 · attempt 3',
      'Approval 2 · attempt 1',
    ])
  })
  it('retries stopped: the newest failed attempt of the issue’s version used every attempt', () => {
    expect(retriesStopped([], openIssue())).toBeNull()
    expect(retriesStopped([sub(V1, 1, 1, 'rejected', failed({ retryable: true, attempts_used: 1 }))], openIssue())).toBeNull()
    const three = [sub(V1, 1, 1, 'rejected', failed()), sub(V1, 2, 2, 'rejected', failed()), sub(V1, 3, 3, 'rejected', failed({ attempts_used: 3 }))]
    expect(retriesStopped(three, openIssue())).toEqual({ reason: 'exhausted', attempts: 3, max: 3 })
    expect(retriesStopped([sub(V1, 1, 1, 'rejected', failed({ retryable: false })), sub(V1, 2, 2, 'accepted')], openIssue())).toBeNull()
  })
  it('a newer approval that was accepted or is pending clears the banner', () => {
    const v1 = [sub(V1, 1, 1, 'rejected', failed()), sub(V1, 2, 2, 'rejected', failed()), sub(V1, 3, 3, 'rejected', failed({ retryable: false }))]
    expect(retriesStopped([...v1, sub(V2, 1, 10, 'accepted')], openIssue())).toBeNull()
    expect(retriesStopped([...v1, sub(V2, 1, 10, 'pending')], openIssue({ listing_version_id: null }))).toBeNull()
  })
  it('only for an open issue whose error the newest submission reported', () => {
    const three = [sub(V1, 3, 3, 'rejected', failed({ attempts_used: 3 }))]
    expect(retriesStopped(three, openIssue({ status: 'resolved' }))).toBeNull()
    expect(retriesStopped(three, openIssue({ status: 'auto_fixed' }))).toBeNull()
    expect(retriesStopped(three, openIssue({ status: 'dismissed' }))).toBeNull()
    expect(retriesStopped(three, openIssue({ error_code: 'FIELD_TOO_LONG' }))).toBeNull()
    expect(retriesStopped(three, openIssue({ listing_version_id: V2 }))).toBeNull()
  })
  it('not retryable on the first attempt is not "stopped after retries"', () => {
    expect(retriesStopped([sub(V1, 1, 1, 'error', failed({ retryable: false }))], openIssue())).toEqual({
      reason: 'not_retryable',
      attempts: 1,
      max: 3,
    })
  })
})

describe('isCategoryIssue', () => {
  it('matches category and product-type fields', () => {
    expect(isCategoryIssue({ field_path: 'item_type_keyword', error_code: 'VALUE_NOT_ALLOWED' })).toBe(true)
    expect(isCategoryIssue({ field_path: 'content.size', error_code: 'VALUE_NOT_ALLOWED' })).toBe(false)
  })
})

describe('walkListings', () => {
  const page = (data: Listing[], next: string | null) => ({ data, page: { has_more: !!next, next_cursor: next } })
  it('follows cursors until the end', async () => {
    const pages: Record<string, ReturnType<typeof page>> = { start: page([listing(1, 'created')], 'c2'), c2: page([listing(2, 'created')], null) }
    const seen: (string | undefined)[] = []
    const r = await walkListings(async (c) => {
      seen.push(c)
      return pages[c ?? 'start']!
    })
    expect(seen).toEqual([undefined, 'c2'])
    expect(r).toMatchObject({ complete: true })
    expect(r.rows).toHaveLength(2)
  })
  it('stops at the cap and reports the walk as incomplete', async () => {
    let calls = 0
    const r = await walkListings(async () => {
      calls++
      return page([listing(calls, 'created')], `c${calls + 1}`)
    }, 3)
    expect(calls).toBe(3)
    expect(r.complete).toBe(false)
  })
})

it('fmtCount uses Indian grouping and "+" for lower bounds', () => {
  expect(fmtCount({ n: 1200, more: true })).toBe('1,200+')
  expect(fmtCount({ n: 4, more: false })).toBe('4')
})

describe('greeting', () => {
  it('greets by first name and the local hour', () => {
    expect(greeting('Priya Raman', 9)).toBe('Good morning, Priya')
    expect(greeting('Priya', 13)).toBe('Good afternoon, Priya')
    expect(greeting('  Priya  Raman ', 20)).toBe('Good evening, Priya')
  })
  it('falls back to Home without a name', () => {
    expect(greeting(null, 9)).toBe('Home')
    expect(greeting('   ', 9)).toBe('Home')
  })
})

describe('SI11 lanes: who settles an issue', () => {
  type Lane = NonNullable<Issue['lane']>
  const open = (lane: Lane, marketplace: Issue['marketplace'] = 'amazon') => ({ status: 'open' as const, severity: 'error' as const, retry_class: 'user_action' as const, lane, marketplace })

  it('one label per lane while open', () => {
    const cases: [Lane, string, string][] = [
      ['auto_repair', 'Kuinn is fixing', 'working'],
      ['auto_content', 'Kuinn is fixing', 'working'],
      ['ai_field', 'Kuinn is rewriting', 'working'],
      ['retry', 'Needs a look', 'needs-you'],
      ['seller', 'Needs you', 'needs-you'],
      ['marketplace', 'Marketplace', 'paused'],
      ['staff', 'Needs a look', 'needs-you'],
    ]
    for (const [lane, label, status] of cases) expect(issueChip(open(lane)), lane).toEqual({ status, label })
  })

  it('the next step says who acts, in plain words', () => {
    expect(issueNextStep(open('ai_field'))).toBe('Kuinn is rewriting this field. A person approves the new text before it is sent.')
    expect(issueNextStep(open('seller'))).toMatch(/^Needs your answer/)
    expect(issueNextStep(open('marketplace'))).toBe('This needs a step outside Kuinn first. The task says what to do.')
    expect(issueNextStep(open('staff'))).toBe('Kuinn can’t fix this by itself. Read what Amazon said, correct the product or the listing if you can, or ask support.')
    // A fault at Amazon: nothing sends it again, and the server refuses a plain second send.
    expect(issueNextStep(open('retry'))).toBe('A fault at Amazon. If it is still here after a few minutes, make a small change to the listing, approve it and send it, or ask support.')
    expect(kuinnLane(open('retry'))).toBeNull()
    expect(kuinnLane(open('auto_repair'))).toBeTruthy()
    // Only a value-format repair goes out again on its own; a text change waits for a teammate.
    expect(issueNextStep(open('auto_repair'))).toMatch(/only how this value is sent to Amazon/)
    // A published listing is not sent again by itself.
    expect(issueNextStep(open('auto_repair'))).toMatch(/already published, the change goes out with your next update/)
    expect(issueNextStep(open('auto_content'))).toMatch(/A person approves the change before it is sent/)
  })

  describe('a closed fix is "Fixed for you" only with proof', () => {
    const repair = { status: 'auto_fixed' as const, severity: 'error' as const, retry_class: 'user_action' as const, resolution: 'deterministic_fix' as const, lane: 'auto_repair' as const, marketplace: 'amazon' as const, resolved_at: '2026-11-07T09:10:00Z' }
    const text = { ...repair, status: 'resolved' as const, resolution: 'ai_correction' as const, lane: 'ai_field' as const, retry_class: 'ai_correct' as const }
    const send = (at: string, outcome: string) => ({ kind: 'submission', at, outcome })
    const ctx = (attempts: ReturnType<typeof send>[], approved = false) => ({ attempts, approved })

    it('a value-format fix Amazon accepted after the resend', () => {
      expect(issueChip(repair, ctx([send('2026-11-07T09:00:00Z', 'rejected'), send('2026-11-07T09:11:00Z', 'accepted')]))).toEqual({ status: 'live', label: 'Fixed for you' })
    })

    it('a value-format fix resent and not confirmed yet', () => {
      const c = ctx([send('2026-11-07T09:00:00Z', 'rejected'), send('2026-11-07T09:11:00Z', 'pending')])
      expect(issueChip(repair, c)).toEqual({ status: 'working', label: 'Resent, waiting for Amazon' })
      // Not resent yet either: still waiting, never "Fixed".
      expect(issueChip(repair, ctx([send('2026-11-07T09:00:00Z', 'rejected')])).label).toBe('Resent, waiting for Amazon')
      // An accepted send from before the fix proves nothing.
      expect(issueChip(repair, ctx([send('2026-11-07T09:00:00Z', 'accepted')])).label).toBe('Resent, waiting for Amazon')
    })

    it('a value-format fix before any send needed no resend', () => {
      expect(issueChip(repair, ctx([])).label).toBe('Fixed for you')
    })

    it('a text fix waits for approval, then for Amazon', () => {
      expect(issueChip(text, ctx([send('2026-11-07T09:00:00Z', 'rejected')]))).toEqual({ status: 'ready', label: 'Fix ready, needs approval' })
      expect(issueNextStep(text, ctx([]))).toMatch(/A teammate who did not make the change approves it/)
      // Item 17: an owner who may approve it is never sent to a teammate.
      expect(issueNextStep(text, { ...ctx([]), ownApproval: true })).toBe('A new version is ready. You can approve it, then it is sent.')
      expect(issueChip(text, ctx([send('2026-11-07T09:00:00Z', 'rejected'), send('2026-11-07T09:20:00Z', 'pending')], true)).label).toBe('Resent, waiting for Amazon')
      expect(issueChip(text, ctx([send('2026-11-07T09:00:00Z', 'rejected'), send('2026-11-07T09:20:00Z', 'live')], true)).label).toBe('Fixed for you')
      // Never sent: approved is enough, no resend was needed.
      expect(issueChip(text, ctx([], true)).label).toBe('Fixed for you')
      expect(issueChip(text, ctx([], false)).label).toBe('Fix ready, needs approval')
    })

    it('without the listing\'s attempts it never claims "Fixed for you"', () => {
      expect(issueChip(repair)).toEqual({ status: 'draft', label: 'Kuinn changed this' })
      expect(issueChip(text, null).label).toBe('Kuinn changed this')
    })

    it('fixContext reads the approval of the current version', () => {
      expect(fixContext({ attempts: [] }, { current_version_id: 'v2', approved_version_id: 'v2' })).toEqual({ attempts: [], approved: true, ownApproval: false })
      expect(fixContext({ attempts: [] }, { current_version_id: 'v2' }, true)?.ownApproval).toBe(true)
      expect(fixContext({ attempts: [] }, { current_version_id: 'v2', approved_version_id: 'v1' })?.approved).toBe(false)
      expect(fixContext(null, { current_version_id: 'v2' })).toBeNull()
    })
  })

  it('a person closing it keeps today\'s label', () => {
    expect(issueLane({ status: 'resolved', resolution: 'human_answer', lane: 'seller', marketplace: 'amazon' })).toBeNull()
    expect(issueChip({ status: 'resolved', severity: 'error', resolution: 'human_answer', lane: 'seller', marketplace: 'amazon' }).label).toBe('Resolved')
  })

  it('a missing lane (an older API) falls back to today\'s label', () => {
    expect(issueChip({ status: 'open', severity: 'error', lane: null })).toEqual({ status: 'needs-you', label: 'Needs you' })
    expect(issueChip({ status: 'auto_fixed', severity: 'error' }).label).toBe('Auto-fixed')
    expect(issueNextStep({ status: 'open', retry_class: 'user_action' })).toBe('Needs a person. Retrying alone will not fix it.')
    const unsellable = { retry_class: 'user_action', error_code: 'LISTING_NOT_BUYABLE' } as const
    expect(issueNextStep({ ...unsellable, status: 'open' })).toBe('Check the stock in Seller Central first, then the price and listing issues.')
    expect(issueNextStep({ ...unsellable, status: 'resolved' })).toBe('Nothing. This is resolved.')
  })

  it('an unknown future lane needs a look, never reads as fixed', () => {
    expect(issueChip({ status: 'open', severity: 'error', lane: 'brand_new' as Lane, marketplace: 'amazon' }).label).toBe('Needs a look')
  })

  it('never claims Flipkart publishing: the marketplace lane points to the task', () => {
    expect(issueNextStep(open('marketplace', 'flipkart'))).toBe('This needs a step outside Kuinn first. The task says what to do.')
  })

  it('cause in plain words', () => {
    expect(issueCause({ cause: 'seller_fact', marketplace: 'amazon' })).toBe('A product fact')
    expect(issueCause({ cause: 'mapping', marketplace: 'amazon' })).toBe('How the value is sent to Amazon')
    expect(issueCause({ cause: null })).toBeNull()
    // A fault at Amazon: which part of the listing played a role, if any, is not known.
    expect(issueCause({ cause: 'mapping', marketplace: 'amazon', lane: 'retry' })).toBeNull()
  })
})

describe('QA 2026-11-09: one problem, one item', () => {
  const photoTask = task(1, '2026-11-08T10:00:00Z', { product_id: U(900), target_path: 'facts.attributes.color', image_id: U(901) })
  const linkedError = issue(2, '2026-11-08T10:01:00Z', { human_task_id: U(1), severity: 'error', source: 'rules_engine' })
  const other = issue(3, '2026-11-08T10:02:00Z', { severity: 'warning' })

  it('standaloneIssues drops an issue whose question is open', () => {
    expect(standaloneIssues([linkedError, other], [photoTask]).map((i) => i.id)).toEqual([U(3)])
    expect(standaloneIssues([linkedError, other], []).map((i) => i.id)).toEqual([U(2), U(3)])
  })

  it('mergeInbox lists a linked issue once, as its question, and ranks a blocked photo question first', () => {
    const items = mergeInbox([photoTask], [linkedError, other])
    expect(items.map(itemKey)).toEqual([`task:${U(1)}`, `issue:${U(3)}`])
  })

  it('a photo question with an open error behind it holds the listing back', () => {
    expect(splitTasks([photoTask], false, [linkedError])).toEqual({ blocking: { n: 1, more: false }, improve: { n: 0, more: false } })
    expect(splitTasks([photoTask], false, [])).toEqual({ blocking: { n: 0, more: false }, improve: { n: 1, more: false } })
    const row = { kind: 'task' as const, id: photoTask.id, at: photoTask.created_at, task: photoTask }
    expect(itemStake(row, [linkedError])).toBe('blocks')
    expect(itemStake(row, [{ ...linkedError, status: 'resolved' }])).toBe('improves')
  })

  it('a title says what kind of problem it is and the field, in plain words', () => {
    const t = (over: Partial<Issue>) => issueTitle(issue(5, '2026-11-08T10:00:00Z', { source: 'schema', field_path: 'listing', ...over }))
    expect(t({ error_code: 'MISSING_ATTRIBUTE', error_class: 'missing_data', field_path: 'attributes.sleeve_length' })).toBe('Missing: Sleeve length')
    expect(t({ error_code: 'MISSING_ATTRIBUTE', error_class: 'missing_data', field_path: 'facts.mrp' })).toBe('Missing: MRP')
    expect(t({ error_code: 'REQUIRED_FIELD_MISSING', error_class: 'missing_data' })).toBe('Missing information')
    expect(t({ error_code: 'IMAGE_NON_COMPLIANT', error_class: 'media_error', field_path: 'images[0]' })).toBe('Photo problem: Image 1')
    expect(t({ error_code: 'VALUE_NOT_ALLOWED', error_class: 'invalid_value', field_path: 'attributes.color' })).toBe('Value not accepted: Color')
    expect(t({ error_code: 'IDENTIFIER_INVALID', error_class: 'identifier_error', field_path: 'facts.identifier' })).toBe('Barcode problem')
    // Where the class would mislead or say less, the code has its own words.
    expect(t({ error_code: 'SKU_CONFLICT', error_class: 'identifier_error' })).toBe('SKU already in use')
    expect(t({ error_code: 'FIELD_TOO_LONG', error_class: 'content_error', field_path: 'content.title' })).toBe('Too long: Title')
    expect(t({ error_code: 'LISTING_SUPPRESSED', error_class: 'compliance_error', source: 'monitor' })).toBe('Hidden from search')
    expect(t({ error_code: 'HEALTH_CONTENT_WEAK', error_class: 'content_error', source: 'health', field_path: 'content.title' })).toBe('Listing health')
    // No class from the API: the code in words.
    expect(t({ error_code: 'VALUE_NOT_ALLOWED', error_class: undefined as never })).toBe('Value not allowed')
    // The line under a title names the field only when the title does not.
    expect(fieldBesideTitle({ error_code: 'HEALTH_CONTENT_WEAK', source: 'health', field_path: 'content.title' })).toBe('Title')
    // About the whole listing: its path is no field.
    expect(fieldBesideTitle({ error_code: 'CONTENT_DRIFT', source: 'monitor', field_path: 'sent_version' })).toBeNull()
    expect(fieldBesideTitle({ error_code: 'FIELD_TOO_LONG', field_path: 'content.title' })).toBeNull()
  })

  it('issue text for sellers: product first, plain field and kind, no internal path', () => {
    const i = issue(4, '2026-11-08T10:00:00Z', { field_path: 'images[0]', error_class: 'media_error', listing_item_id: null })
    expect(issueAffects(i, { sku: 'RS-KS-101-M', title: 'Kurta set' })).toBe('RS-KS-101-M · Kurta set · The whole listing · Image 1')
    expect(issueAffects({ ...i, field_path: 'facts.identifier' })).toBe('The whole listing · Barcode')
    // An issue on the listing itself names no field: "The whole listing · Listing" said it twice.
    expect(issueAffects({ ...i, field_path: 'listing' })).toBe('The whole listing')
    expect(issueClassLine(i)).toBe('Photo problem')
    expect(rawMarketplaceText({ marketplace_code: '99300', raw_message: 'Colour not allowed', message: 'x' })).toBe('code 99300 · Colour not allowed')
    expect(sentenceCase('title longer than 200 characters')).toBe('Title longer than 200 characters.')
  })

  it('hides a suggestion written for the agent', () => {
    const agent = 'Set attributes.color from the product data. If the source does not state it, leave it unset and flag the row rather than guessing.'
    expect(showSuggestion({ suggestion: agent, status: 'open' })).toBe(false)
    expect(showSuggestion({ suggestion: 'Shorten the title.', status: 'open' })).toBe(true)
    expect(showSuggestion({ suggestion: 'Shorten the title.', status: 'resolved' })).toBe(false)
    // Kuinn can't settle it: a stored text may still promise a check by the team.
    expect(showSuggestion({ suggestion: 'Kuinn\'s team checks the original SKU.', status: 'open', lane: 'staff' })).toBe(false)
    // The next step already says it, so the page says it once.
    expect(showSuggestion({ suggestion: 'Send it again.', status: 'open', lane: 'retry' })).toBe(false)
    expect(showSuggestion({ suggestion: 'Shorten the title.', status: 'open', lane: 'auto_content' })).toBe(true)
  })

  it('a barcode question is answered on the product', () => {
    expect(isIdentifierTask({ product_id: U(9), target_path: 'facts.identifier' })).toBe(true)
    expect(isIdentifierTask({ product_id: U(9), target_path: 'variants[RS-1].facts.identifier' })).toBe(true)
    expect(isIdentifierTask({ product_id: U(9), target_path: 'facts.attributes.color' })).toBe(false)
  })
})

describe('what the marketplace said (client pass 2, B13 review)', () => {
  it('only a real marketplace answer, with its code, is shown as the marketplace words', () => {
    expect(isMarketplaceResponse({ source: 'amazon_adapter', marketplace_code: '90244' })).toBe(true)
    // Kuinn's own preflight check runs in the adapter but has no marketplace code
    expect(isMarketplaceResponse({ source: 'amazon_adapter', marketplace_code: null })).toBe(false)
    expect(isMarketplaceResponse({ source: 'amazon_adapter', marketplace_code: ' ' })).toBe(false)
    expect(isMarketplaceResponse({ source: 'rules_engine', marketplace_code: '1' })).toBe(false)
  })
})

it('the next step of a listing that is not as it was sent is to compare both sides', () => {
  const issue = { status: 'open', retry_class: 'ai_correct', error_code: 'CONTENT_DRIFT', source: 'monitor', marketplace: 'amazon' } as const
  expect(issueNextStep({ ...issue, field_path: 'sent_version' })).toBe('Compare both sides on the page of the listing.')
  expect(issueNextStep({ ...issue, field_path: 'attributes' })).toMatch(/^Check this listing in Seller Central/)
})

it('names a barcode that was not sent, and where to change it', () => {
  const i = { status: 'open', severity: 'warning', source: 'amazon_adapter', error_code: 'SUBMISSION_NOT_APPLIED', error_class: 'marketplace_technical', retry_class: 'user_action', marketplace: 'amazon' } as const
  for (const field_path of ['facts.identifier', 'variants[K1-M].facts.identifier']) {
    expect(issueTitle({ ...i, field_path })).toBe('Barcode change not sent')
    expect(issueNextStep({ ...i, field_path })).toBe('Change it in Seller Central.')
  }
})
