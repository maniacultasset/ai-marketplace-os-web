/**
 * Home from GET /home/summary (client feedback 11 Nov 2026, item 6): pure model, unit tested.
 *
 * The backend counts every listing in one bucket (`app.services.home`), so every number here is
 * exact: no page walk, no cap and no "+". This file only words the numbers, says what each one
 * means (the tile tooltips) and says where each one leads (a filtered Products list, the Inbox
 * item, the listing review or the product).
 *
 * A tile opens Products filtered by the same listing bucket (`?listing=`, catalog-model
 * `listingBucket`, a copy of the backend's), so the list shows exactly the products that own the
 * listings the tile counts.
 */
import { isV1Marketplace } from '@/components/la/marketplace'
import type { Schema } from '@/api/types'
import type { TileTone } from '@/components/la/icons'
import type { ListingFilter } from '@/features/products-add/catalog-model'
import type { ProductsSearch } from '@/features/products-add/products-search'
import { onlyWaitsForFormat, waitingLine } from '@/lib/listing-chip'
import type { MarketplaceTotals } from './model'
import { plural } from './model'
import { withoutApiText } from '@/lib/seller-text'

export type HomeSummary = Schema<'HomeSummaryOut'>
export type NeedsYouItem = Schema<'NeedsYouItem'>
export type ActivityItem = Schema<'ActivityItem'>
type Marketplace = Schema<'Marketplace'>
type MarketplaceStatus = Schema<'MarketplaceStatus'>

const n = (x: number) => x.toLocaleString('en-IN')

/** Products filtered to the ones with a listing in `bucket`: what a tile counts. */
export const listingTarget = (bucket: ListingFilter): Target => ({ to: '/products', search: { listing: bucket } })

/* ---------------------------------------------------------------------------------------------- */
/* Tiles                                                                                           */
/* ---------------------------------------------------------------------------------------------- */

/** What each number counts, in plain words (the tooltip on the tile). Mirrors the backend. */
export const DEFINITION = {
  live: 'Listings the marketplace has confirmed live, including ones with only some variants live. Each listing is one product on one marketplace.',
  progress: 'Listings Kuinn or the marketplace is working on: being written, being sent, or sent and waiting for the marketplace to confirm. Nothing to do.',
  needsYou:
    'What waits on you: listings stopped by a check or the marketplace, questions that hold a listing back, and listings ready for you to approve or send.',
} as const

/** A link the UI turns into a router Link. */
export type Target =
  | { to: '/products'; search: ProductsSearch }
  | { to: '/inbox'; search?: { item: string } }
  | { to: '/products/$productId'; params: { productId: string } }
  | { to: '/listings/$listingId/review'; params: { listingId: string } }
  | { to: '/marketplaces'; search: { mp: Marketplace } }
  | { to: '/add' }
  | { to: '/imports/$importId'; params: { importId: string }; search?: { rows: 'failed' } }

export interface SummaryTile {
  value: string
  caption: string
  definition: string
  /** The filtered list behind the number. */
  link: { label: string; target: Target }
  /** A second, quieter line. */
  aside?: string
}

export function liveTile(s: HomeSummary): SummaryTile {
  const l = s.listings
  const parts = [`${plural(l.live + l.partly_live, 'listing')} across ${n(l.live_products)} ${plural(l.live_products, 'product')}`]
  if (l.partly_live) parts.push(`${n(l.partly_live)} partly live`)
  return {
    value: n(l.live + l.partly_live),
    caption: parts.join(', '),
    definition: DEFINITION.live,
    link: { label: 'See live products', target: listingTarget('live') },
  }
}

export function progressTile(s: HomeSummary): SummaryTile {
  const v = s.listings.in_progress
  return {
    value: n(v),
    caption: v ? 'Kuinn or the marketplace is working. No action needed.' : 'Nothing is being written or sent right now.',
    definition: DEFINITION.progress,
    link: { label: 'See in Products', target: listingTarget('in_progress') },
  }
}

/**
 * "1 blocked listing, 2 blocking questions, 1 to approve". Empty parts are left out. Client pass
 * 2, B16: each part names what it counts, so "16 blocking questions" never reads as the Inbox's
 * Questions tab (19: these plus the ones that only improve a listing).
 */
export function needsYouCaption(y: HomeSummary['needs_you']): string {
  const out: string[] = []
  if (y.blocked) out.push(`${n(y.blocked)} blocked ${plural(y.blocked, 'listing')}`)
  if (y.questions) out.push(`${n(y.questions)} blocking ${plural(y.questions, 'question')}`)
  if (y.ready_to_approve) out.push(`${n(y.ready_to_approve)} to approve`)
  if (y.ready_to_publish) out.push(`${n(y.ready_to_publish)} to send`)
  if (out.length) return out.join(', ')
  return y.improve ? 'Nothing blocks your listings.' : 'Nothing needs you right now.'
}

/** "3 listings wait" / "1 listing waits". */
const wait = (x: number) => `${n(x)} ${plural(x, 'listing')} ${x === 1 ? 'waits' : 'wait'}`

export function needsYouTile(s: HomeSummary): SummaryTile & { inbox: boolean; listings: { label: string; target: Target } | null } {
  const y = s.needs_you
  const asides: string[] = []
  if (y.improve) asides.push(`${n(y.improve)} more ${plural(y.improve, 'question')} would improve a listing.`)
  if (y.own_work) asides.push(`${wait(y.own_work)} for someone else to approve, since you made or edited ${y.own_work === 1 ? 'it' : 'them'}.`)
  if (y.publishing_paused) asides.push(`${wait(y.publishing_paused)} while sending is paused.`)
  if (y.waiting_on_account) asides.push(`${wait(y.waiting_on_account)} for the marketplace to be connected.`)
  // B16: the Inbox's own number, named as the Inbox names it, so the two screens reconcile.
  const box = s.inbox?.open_items ?? 0
  if (box) asides.push(`The Inbox has ${n(box)} open ${plural(box, 'item')}.`)
  // Fixes with an issue and answers are in the Inbox. A listing stopped with no issue row (a failed
  // step, a marketplace rejection) and listings to approve or publish are on Products.
  const inbox = y.blocked - y.blocked_without_issue + y.questions > 0
  const products: { label: string; target: Target }[] = []
  if (y.blocked_without_issue) products.push({ label: 'See stopped listings', target: listingTarget('problem') })
  if (y.ready_to_approve) products.push({ label: 'Approve in Products', target: listingTarget('ready_to_approve') })
  if (y.ready_to_publish) products.push({ label: 'Send in Products', target: listingTarget('ready_to_publish') })
  const inboxLink = { label: 'Open Inbox', target: { to: '/inbox' } as Target }
  return {
    value: n(y.total),
    caption: needsYouCaption(y),
    definition: DEFINITION.needsYou,
    aside: asides.join(' ') || undefined,
    link: inbox || products.length === 0 ? inboxLink : products[0]!,
    inbox,
    listings: (inbox ? products[0] : products[1]) ?? null,
  }
}

/** How many drafts wait for each marketplace's format. */
export type WaitingDrafts = Partial<Record<Marketplace, number>>

export function waitingDrafts(rows: readonly Schema<'ListingOut'>[]): WaitingDrafts {
  const out: WaitingDrafts = {}
  for (const l of rows) if (onlyWaitsForFormat(l)) out[l.marketplace] = (out[l.marketplace] ?? 0) + 1
  return out
}

/** The marketplace card's line about them, or null when none waits. No count: one page may not hold them all. */
export function waitingDraftsLine(m: Marketplace, waiting: WaitingDrafts | null | undefined): string | null {
  const count = waiting?.[m] ?? 0
  if (!count) return null
  return count === 1 ? waitingLine(m) : waitingLine(m).replace('Your draft is ready.', 'Your drafts are ready.').replace('this type', 'these types')
}

/* ---------------------------------------------------------------------------------------------- */
/* Waiting for you                                                                                 */
/* ---------------------------------------------------------------------------------------------- */

export const ACTION_LABEL: Record<NeedsYouItem['action'], string> = {
  fix: 'Fix',
  answer: 'Answer',
  approve: 'Review',
  publish: 'Send',
}

const KIND_ICON: Record<NeedsYouItem['kind'], { icon: 'alert' | 'info' | 'check' | 'upload'; tone: TileTone }> = {
  blocked: { icon: 'alert', tone: 'fail' },
  question: { icon: 'info', tone: 'warn' },
  approve: { icon: 'check', tone: 'brand' },
  publish: { icon: 'upload', tone: 'brand' },
}

const MARKETPLACE_NAME: Record<Marketplace, string> = { amazon: 'Amazon', flipkart: 'Flipkart', myntra: 'Myntra', meesho: 'Meesho', nykaa: 'Nykaa Fashion' }

export interface WaitingRow {
  key: string
  /** The product (its title, else its SKU). */
  title: string
  /** What is wrong, in the seller's words. */
  issue: string
  /** "KURTA-001 · Amazon · 2 issues". */
  meta: string
  action: string
  target: Target
  icon: (typeof KIND_ICON)[NeedsYouItem['kind']]
}

/** Where an item's action leads: the Inbox item, the listing review, else the product. */
export function itemTarget(i: NeedsYouItem): Target {
  if (i.kind === 'question' && i.task_id) return { to: '/inbox', search: { item: `task:${i.task_id}` } }
  if (i.kind === 'blocked' && i.issue_id) return { to: '/inbox', search: { item: `issue:${i.issue_id}` } }
  if ((i.kind === 'approve' || i.kind === 'publish') && i.listing_id) return { to: '/listings/$listingId/review', params: { listingId: i.listing_id } }
  if (i.product_id) return { to: '/products/$productId', params: { productId: i.product_id } }
  return { to: '/inbox' }
}

export function waitingRow(i: NeedsYouItem): WaitingRow {
  const title = i.product_title?.trim() || i.product_sku || (i.kind === 'question' ? 'A question for you' : 'A listing')
  const meta = [
    i.product_title ? i.product_sku : null,
    i.marketplace ? MARKETPLACE_NAME[i.marketplace] : null,
    i.kind === 'blocked' && (i.issue_count ?? 0) > 1 ? `${n(i.issue_count ?? 0)} issues` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  return {
    key: `${i.kind}:${i.task_id ?? i.issue_id ?? i.listing_id ?? i.product_id ?? i.at}`,
    title,
    issue: withoutApiText(i.issue),
    meta,
    action: ACTION_LABEL[i.action],
    target: itemTarget(i),
    icon: KIND_ICON[i.kind],
  }
}

export type WaitingEmpty = 'add-product' | 'connect' | 'clear'

/** Why the list is empty, so the empty state can say how to go on. */
export function waitingEmpty(s: HomeSummary): WaitingEmpty {
  if (s.products === 0) return 'add-product'
  if (!s.marketplaces.some((m) => m.account !== 'not_connected')) return 'connect'
  return 'clear'
}

/* ---------------------------------------------------------------------------------------------- */
/* What the agent did                                                                              */
/* ---------------------------------------------------------------------------------------------- */

export const STATE_WORD: Record<ActivityItem['state'], string> = { completed: 'Done', failed: 'Failed', pending: 'In progress' }

const STATE_ICON: Record<ActivityItem['state'], { icon: 'check' | 'alert' | 'clock'; tone: TileTone }> = {
  completed: { icon: 'check', tone: 'ok' },
  failed: { icon: 'alert', tone: 'fail' },
  pending: { icon: 'clock', tone: 'brand' },
}
const NEEDS_FIX_ICON = { icon: 'alert', tone: 'warn' } as const satisfies { icon: 'alert'; tone: TileTone }

export interface FeedRow {
  key: string
  text: string
  state: ActivityItem['state']
  /** A finished import with rows that failed: done, but not all of it (prod Chrome pass 12 Nov, B3). */
  needsFix: boolean
  /** What the screen reader hears before the text: "Done", "Failed", "Partly done", "In progress". */
  word: string
  at: string
  icon: { icon: 'check' | 'alert' | 'clock'; tone: TileTone }
  /** The import's rows (an import with failed rows opens on them), else the product, when there is one. */
  target: Target | null
}

function feedTarget(a: ActivityItem): Target | null {
  if (a.kind === 'import' && a.import_id) {
    const failed = a.state === 'failed' || a.needs_fix > 0
    return { to: '/imports/$importId', params: { importId: a.import_id }, ...(failed ? { search: { rows: 'failed' as const } } : {}) }
  }
  return a.product_id ? { to: '/products/$productId', params: { productId: a.product_id } } : null
}

export function feedRows(items: readonly ActivityItem[]): FeedRow[] {
  return items.map((a, i) => {
    const needsFix = a.state === 'completed' && a.needs_fix > 0
    return {
      key: `${a.at}-${a.kind}-${i}`,
      text: a.text,
      state: a.state,
      needsFix,
      word: needsFix ? 'Partly done' : STATE_WORD[a.state],
      at: a.at,
      icon: needsFix ? NEEDS_FIX_ICON : STATE_ICON[a.state],
      target: feedTarget(a),
    }
  })
}

/** "2 pending · 1 failed · 1 needs a fix" over the feed, or null when every action finished well. */
export function feedSummary(items: readonly ActivityItem[]): string | null {
  const pending = items.filter((a) => a.state === 'pending').length
  const failed = items.filter((a) => a.state === 'failed').length
  const fix = items.filter((a) => a.state === 'completed' && a.needs_fix > 0).length
  const out = [pending ? `${pending} in progress` : null, failed ? `${failed} failed` : null, fix ? `${fix} ${fix === 1 ? 'needs' : 'need'} a fix` : null].filter(Boolean)
  return out.length ? out.join(' · ') : null
}

/* ---------------------------------------------------------------------------------------------- */
/* Marketplace cards                                                                               */
/* ---------------------------------------------------------------------------------------------- */

/** The existing card's inputs, from the summary: the account and the exact totals. */
export function cardInputs(
  s: HomeSummary,
  m: Marketplace,
): { account: { status: 'active' | 'needs_reconnect' } | null; totals: MarketplaceTotals; status: MarketplaceStatus | undefined } {
  const status = s.marketplaces.find((x) => x.marketplace === m)
  const c = s.by_marketplace.find((x) => x.marketplace === m)
  const account = !status || status.account === 'not_connected' ? null : { status: status.account === 'needs_reconnect' ? ('needs_reconnect' as const) : ('active' as const) }
  const first = s.needs_you_items.find((i) => i.kind === 'blocked' && i.marketplace === m && i.product_id)
  const totals: MarketplaceTotals = {
    listings: c?.listings ?? 0,
    live: c?.live ?? 0,
    partly: c?.partly_live ?? 0,
    working: c?.in_progress ?? 0,
    problem: c?.problem ?? 0,
    ...(first?.product_id ? { firstProblem: { productId: first.product_id, label: withoutApiText(first.issue) } } : {}),
  }
  return { account, totals, status }
}

/** The card's last line: the one next step that is not connect, reconnect or a fix. */
export function cardNext(
  m: Marketplace,
  status: MarketplaceStatus | undefined,
  totals: MarketplaceTotals,
): { label: string; target: Target; definition?: string } | null {
  if (status?.next_step === 'add_listing') return { label: 'Add a product to list here', target: { to: '/add' } }
  if (status?.next_step === 'none' && totals.listings > 0) {
    return {
      label: `See ${n(totals.listings)} ${plural(totals.listings, 'listing')}`,
      target: { to: '/products', search: { marketplace: isV1Marketplace(m) ? m : undefined } },
      definition: CARD_DEFINITION.all,
    }
  }
  return null
}

/** What each marketplace-card number counts, in one line (the tooltip on the number). */
export const CARD_DEFINITION = {
  live: 'Listings this marketplace confirmed live, every variant.',
  partly: 'Listings with only some of their variants live here.',
  working: 'Being written or sent, or sent and waiting for this marketplace to confirm. Nothing to do.',
  approve: 'Written and checked with no blocking issue. A person approves next.',
  approved: 'Approved and ready to send to this marketplace.',
  approvedPaused: 'Approved and ready. They wait here while sending is paused.',
  fix: 'Listings stopped by a check, a failed step or the marketplace, including ones that wait on your answer to a question.',
  all: 'Every listing on this marketplace, in any state.',
} as const

export const PUBLISHING_PAUSED = 'Sending is paused by Kuinn for now'

/** One number on a marketplace card: its words, what it counts and the list behind it. */
export interface CardStat {
  key: 'live' | 'partly' | 'working' | 'approve' | 'approved' | 'fix'
  label: string
  definition: string
  target: Target
  /** Something to do (the fix count): the attention link style. */
  attention: boolean
}

export interface MarketCardView {
  chip: { status: 'live' | 'not-listed' | 'needs-you'; label: string; definition?: string; target?: Target }
  /** The card's other numbers, each linked to its filtered list. */
  stats: CardStat[]
  /** Plain words when there is no number to show ("Connect to list here"). */
  sub: string | null
  /** Publishing to this marketplace is off: said plainly, with whether approved listings wait. */
  paused: string | null
  /** The one listing to fix, named and linked to its product (prod QA 9 Nov, item 22). */
  problem: { productId: string; text: string } | null
  /** Connect or reconnect on Marketplaces. */
  action: 'connect' | 'reconnect' | null
  /** The card's last step that is not a connect or a fix (add a product, see the listings). */
  next: { label: string; target: Target; definition?: string } | null
  /** The account is connected and working (Chrome pass 2: the card never said so). */
  connected: boolean
}

/** Products filtered to this marketplace's listings in `bucket`. */
const marketTarget = (bucket: ListingFilter, m: Marketplace): Target => ({
  to: '/products',
  search: { listing: bucket, marketplace: isV1Marketplace(m) ? m : undefined },
})

/**
 * A marketplace card from the summary (client feedback item 6): every number says what it counts
 * and opens its filtered list; a paused marketplace says so and shows its approved listings; more
 * than one listing to fix links to all of them. `soon`: the marketplace is not open yet here.
 */
export function marketCard(s: HomeSummary, m: Marketplace, soon: { reason: string } | null = null): MarketCardView {
  const { account, totals: t, status } = cardInputs(s, m)
  const c = s.by_marketplace.find((x) => x.marketplace === m)
  const view: MarketCardView = { chip: { status: 'not-listed', label: 'Not connected' }, stats: [], sub: null, paused: null, problem: null, action: null, next: null, connected: false }
  const live = t.live ? { status: 'live' as const, label: `${n(t.live)} live`, definition: CARD_DEFINITION.live, target: marketTarget('fully_live', m) } : null
  const stat = (key: CardStat['key'], count: number, words: string, definition: string, bucket: ListingFilter, attention = false) => {
    if (count > 0) view.stats.push({ key, label: `${n(count)} ${words}`, definition, target: marketTarget(bucket, m), attention })
  }
  if (!account && soon && !t.live) return { ...view, chip: { status: 'not-listed', label: 'Coming soon' }, sub: soon.reason }
  if (!account) {
    return { ...view, chip: live ?? view.chip, sub: t.live ? 'Account disconnected. Connect to keep listing.' : 'Connect to list here', action: 'connect' }
  }
  if (account.status === 'needs_reconnect') {
    stat('live', t.live, 'live', CARD_DEFINITION.live, 'fully_live')
    return { ...view, chip: { status: 'needs-you', label: 'Reconnect' }, sub: 'Access expired', action: 'reconnect' }
  }
  view.connected = true
  const publishing = status?.publishing_enabled !== false
  const approved = c?.ready_to_publish ?? 0
  stat('partly', t.partly, 'partly live', CARD_DEFINITION.partly, 'partly_live')
  stat('working', t.working, 'in progress', CARD_DEFINITION.working, 'in_progress')
  stat('approve', c?.ready_to_approve ?? 0, 'to approve', CARD_DEFINITION.approve, 'ready_to_approve')
  stat('approved', approved, publishing ? 'ready to send' : 'approved', publishing ? CARD_DEFINITION.approved : CARD_DEFINITION.approvedPaused, publishing ? 'ready_to_publish' : 'approved')
  // One listing to fix: name it and open its product; more: the count opens all of them.
  const one = t.problem === 1 && t.firstProblem ? t.firstProblem : null
  // B16: "listings to fix", not "to fix": the card counts listings, Home's tile counts work.
  if (one) view.problem = { productId: one.productId, text: `1 listing to fix: ${one.label}` }
  else stat('fix', t.problem, plural(t.problem, 'listing to fix', 'listings to fix'), CARD_DEFINITION.fix, 'problem', true)
  view.chip = live ?? { status: 'not-listed', label: 'None live yet' }
  if (!publishing) view.paused = approved ? `${PUBLISHING_PAUSED}; approved listings are ready.` : `${PUBLISHING_PAUSED}.`
  if (!t.listings) view.sub = 'Connected. No listings yet.'
  else if (!view.stats.length && !one) view.sub = 'Nothing else in progress'
  view.next = cardNext(m, status, t)
  return view
}
