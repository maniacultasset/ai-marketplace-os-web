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

/** SI9: on the marketplace (it has its ID) but not buyable yet. */
export const isNotBuyable = (l: { status: ListingStatus; marketplace_state: MarketplaceState }) =>
  l.status === 'published' && l.marketplace_state === 'inactive'

/** The one next step for "Live but cannot be bought". */
export const NOT_BUYABLE_NEXT =
  'Amazon made the product page but is not selling it yet. This often clears within a day. If it does not, check price, stock and any listing issue in Seller Central, then check status here.'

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

/** What every screen says about an approved Amazon listing while Amazon publishing is switched off. */
export const APPROVED_PAUSED_LABEL = 'Approved · publishing paused'

/** Deployment switches that change what a chip may promise (GET /tenants/me capabilities). */
export interface ChipContext {
  /** Amazon publishing is switched off: an approved Amazon listing waits, nobody can send it. */
  amazonPublishingPaused?: boolean
}

type ChipInput = { status: ListingStatus; marketplace_state: MarketplaceState; marketplace?: string } & DisplayFields

/** An approved Amazon listing that cannot be sent while Amazon publishing is off. */
export const isApprovedPaused = (l: Pick<ChipInput, 'status' | 'marketplace'>, ctx?: ChipContext) =>
  !!ctx?.amazonPublishingPaused && l.marketplace === 'amazon' && l.status === 'approved'

export function listingChip(l: ChipInput, ctx?: ChipContext): ChipView {
  if (l.status === 'published') {
    const state = l.marketplace_state
    if (state === 'not_submitted' || state === 'processing') return { status: 'working', label: waitingFor(l.marketplace) }
    return BY_MARKETPLACE[state]
  }
  if (needsYourInfo(l)) return { status: 'needs-you', label: needsYourInfoLabel(l) }
  if (isApprovedPaused(l, ctx)) return { status: 'paused', label: APPROVED_PAUSED_LABEL }
  return BY_STATUS[l.status]
}

/** Listing statuses where Kuinn is actively working (drives the sidebar card). */
export const AGENT_BUSY_STATUSES = ['generating', 'publishing'] as const satisfies readonly ListingStatus[]
