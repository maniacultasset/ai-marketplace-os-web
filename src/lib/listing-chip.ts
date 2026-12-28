/**
 * Backend listing state → hi-fi status chip. One place, so every screen says the same word for the
 * same state. The server's `display_state` wins over `status` for "needs you" (prod QA 9 Nov: a
 * listing with open blocking issues read "Ready to approve" here while Review blocked it). "Live" is only ever derived from the marketplace's own state (`marketplace_state`
 * live), never from our `published` status alone (hi-fi build rule: "Live means confirmed").
 */
import type { ChipStatus } from '@/components/la/status-chip'
import { MARKETPLACES } from '@/components/la/marketplace'
import type { Schema } from '@/api/types'

type ListingStatus = Schema<'ListingStatus'>
type MarketplaceState = Schema<'MarketplaceState'>

export interface ChipView {
  status: ChipStatus
  label: string
}

/**
 * The words for a listing's status (docs/DESIGN.md "Words"). Every map of listing states takes its
 * words from here, so one listing never reads two ways on two screens.
 */
export const STATUS_WORD = {
  draft: 'Draft',
  writing: 'Writing',
  readyToApprove: 'Ready to approve',
  hasWarnings: 'Has warnings',
  approvedNotSent: 'Approved, not sent',
  sending: 'Sending',
  inReview: 'In marketplace review',
  live: 'Live',
  partlyLive: 'Partly live',
  liveNotBuyable: 'Live but cannot be bought',
  liveWithProblem: 'Live, with an open problem',
  needsCheck: 'Needs a check',
  needsYou: 'Needs you',
  blocked: 'Blocked',
  paused: 'Paused',
  rejected: 'Rejected',
  failed: 'Failed',
  removed: 'Removed',
} as const

/** Sent, and the marketplace has not answered yet: "Waiting for Amazon". */
export const waitingFor = (marketplace?: string) =>
  `Waiting for ${MARKETPLACES.find((m) => m.id === marketplace)?.name ?? 'the marketplace'}`

/** Published listings. `not_submitted` and `processing` have no answer yet: `waitingFor` words them. */
const BY_MARKETPLACE: Record<Exclude<MarketplaceState, 'not_submitted' | 'processing'>, ChipView> = {
  pending_review: { status: 'working', label: STATUS_WORD.inReview },
  live: { status: 'live', label: STATUS_WORD.live },
  partially_live: { status: 'partly-live', label: STATUS_WORD.partlyLive },
  // SI9: published and inactive = Amazon has the product page (ASIN) but it is not buyable yet.
  inactive: { status: 'working', label: STATUS_WORD.liveNotBuyable },
  rejected: { status: 'error', label: STATUS_WORD.rejected },
  removed: { status: 'not-listed', label: STATUS_WORD.removed },
}

const BY_STATUS: Record<Exclude<ListingStatus, 'published'>, ChipView> = {
  created: { status: 'draft', label: STATUS_WORD.draft },
  generating: { status: 'working', label: STATUS_WORD.writing },
  validated: { status: 'ready', label: STATUS_WORD.readyToApprove },
  needs_review: { status: 'needs-you', label: STATUS_WORD.hasWarnings },
  approved: { status: 'ready', label: STATUS_WORD.approvedNotSent },
  publishing: { status: 'working', label: STATUS_WORD.sending },
  blocked: { status: 'blocked', label: STATUS_WORD.blocked },
  failed: { status: 'error', label: STATUS_WORD.failed },
}

type Published = { status: ListingStatus; marketplace_state: MarketplaceState } & DisplayFields

/** Published, and the marketplace does not sell it because of an open problem the seller must correct. */
export const isStoppedByProblem = (l: Published) => l.status === 'published' && l.marketplace_state === 'inactive' && needsYourInfo(l)

/** SI9: on the marketplace (it has its ID) but not buyable yet, with nothing for the seller to correct. */
export const isNotBuyable = (l: Published) => l.status === 'published' && l.marketplace_state === 'inactive' && !needsYourInfo(l)

const marketplaceName = (id: string) => MARKETPLACES.find((m) => m.id === id)?.name ?? 'the marketplace'

/** The marketplace's own site, where the seller sets the stock. */
export const sellerSite = (marketplace: string) => (marketplace === 'amazon' ? 'Seller Central' : marketplace === 'flipkart' ? 'Flipkart Seller Hub' : 'your seller account')

/** Kuinn sends no stock or quantity to any marketplace (backend adapters, Amazon and Flipkart). */
export const NO_STOCK_SENT = 'Kuinn does not send stock.'

/** Beside a Send button, for listings the marketplace does not have yet; null when it has them all. */
export function stockToAdd(rows: readonly { marketplace: string; external_id?: string | null; live_url?: string | null }[]): string | null {
  const to = [...new Set(rows.filter((l) => !l.external_id && !l.live_url).map((l) => l.marketplace))]
  if (!to.length) return null
  return `${NO_STOCK_SENT} Once a new listing is on ${to.map(marketplaceName).join(' or ')}, add the quantity for each SKU in ${to.map(sellerSite).join(' or ')}.`
}

/** What to do for "Live but cannot be bought". The cause is not known: stock is only the first thing to check. */
export const notBuyableNext = (marketplace: string) =>
  `${marketplaceName(marketplace)} has the product page but is not selling it. ${NO_STOCK_SENT} First, add the quantity for each SKU in ${sellerSite(marketplace)} if it is missing. If it still cannot be bought, check the price and any listing problem there.`

type DisplayFields = Partial<Pick<Schema<'ListingOut'>, 'display_state' | 'needs_you_count'>>

/**
 * The server's display state says open blocking issues keep a person from approving this version
 * (whatever `status` says: a stored "passed" can be stale). Older API builds omit it: false.
 */
export function needsYourInfo(l: DisplayFields): boolean {
  return l.display_state === 'needs_you'
}

/**
 * The one headline of a listing that waits for the seller: "Needs you · 6 to fix". The count is
 * the server's (the open blocking issues on the current version); no screen counts its own.
 */
export function needsYourInfoLabel(l: DisplayFields): string {
  const n = l.needs_you_count ?? 0
  return n > 0 ? `${STATUS_WORD.needsYou} · ${n} to fix` : STATUS_WORD.needsYou
}

type WaitingFields = Pick<Schema<'ListingOut'>, 'status'> & Partial<Pick<Schema<'ListingOut'>, 'status_reason' | 'publish_state' | 'display_state' | 'needs_you_count'>>

/** `blocked` by a check, not by a person or the marketplace (backend `repositories/home.py`). */
const CHECK_REASONS: readonly string[] = ['validation_errors', 'corrections_exhausted']

/**
 * A written draft held back by nothing but the marketplace's format, which Kuinn does not hold for
 * this type yet: a draft, with nothing for a person to fix or approve (backend `listing_display.waits`).
 */
export function onlyWaitsForFormat(l: WaitingFields): boolean {
  if (l.publish_state !== 'waiting_for_format' || needsYourInfo(l)) return false
  return l.status === 'validated' || l.status === 'needs_review' || (l.status === 'blocked' && CHECK_REASONS.includes(l.status_reason ?? ''))
}

/**
 * The draft waits for the marketplace's format, whatever else is open on it: every screen shows
 * `waitingLine` beside its chip. False from an older API, which sends no `publish_state`.
 */
export function waitsForFormat(l: WaitingFields): boolean {
  return l.publish_state === 'waiting_for_format' && l.status !== 'published' && (needsYourInfo(l) || onlyWaitsForFormat(l))
}

/** What every screen says about a draft that waits for the marketplace's format (or for two of them). */
export const waitingLine = (...marketplaces: string[]) =>
  `Your draft is ready. Sending to ${marketplaces.map((id) => MARKETPLACES.find((m) => m.id === id)?.name ?? 'the marketplace').join(' and ')} is not open for this type yet.`

/** The same as a short reason, for lists that count skipped listings. */
export const WAITING_REASON = 'Waiting: sending is not open for this type yet'

/**
 * The findings without the missing marketplace format while the draft waits for it: the waiting line
 * says it, and the seller has nothing to fix. Any other listing keeps every finding.
 */
export function withoutFormatGap<F extends { error_code: string }>(l: WaitingFields | null | undefined, items: readonly F[]): F[] {
  return l && waitsForFormat(l) ? items.filter((f) => f.error_code !== 'CATEGORY_NOT_MAPPED') : (items as F[])
}

/** What every screen says about an approved Amazon listing while Amazon publishing is switched off. */
export const APPROVED_PAUSED_LABEL = 'Approved · sending paused'

/** Deployment switches that change what a chip may promise (GET /tenants/me capabilities). */
export interface ChipContext {
  /** Amazon publishing is switched off: an approved Amazon listing waits, nobody can send it. */
  amazonPublishingPaused?: boolean
}

type ChipInput = { status: ListingStatus; marketplace_state: MarketplaceState; marketplace?: string } & DisplayFields & WaitingFields

/** An approved Amazon listing that cannot be sent while Amazon publishing is off. */
export const isApprovedPaused = (l: Pick<ChipInput, 'status' | 'marketplace'>, ctx?: ChipContext) =>
  !!ctx?.amazonPublishingPaused && l.marketplace === 'amazon' && l.status === 'approved'

export function listingChip(l: ChipInput, ctx?: ChipContext): ChipView {
  if (l.status === 'published' && !isStoppedByProblem(l)) {
    const state = l.marketplace_state
    if (state === 'not_submitted' || state === 'processing') return { status: 'working', label: waitingFor(l.marketplace) }
    return BY_MARKETPLACE[state]
  }
  if (needsYourInfo(l)) return { status: 'needs-you', label: needsYourInfoLabel(l) }
  if (onlyWaitsForFormat(l)) return { status: 'draft', label: STATUS_WORD.draft }
  if (isApprovedPaused(l, ctx)) return { status: 'paused', label: APPROVED_PAUSED_LABEL }
  return BY_STATUS[l.status as Exclude<ListingStatus, 'published'>]
}

/** Listing statuses where Kuinn is actively working (drives the sidebar card). */
export const AGENT_BUSY_STATUSES = ['generating', 'publishing'] as const satisfies readonly ListingStatus[]
