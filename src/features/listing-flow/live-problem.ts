/**
 * What stops the Live page from saying a plain "is live": an open problem on the marketplace, or
 * not knowing. Pure. From the open issues the page reads (GET /issues?listing_id=), and from the
 * status answer of a backend that sends one (contract 3.1.0): it knows a problem before its alert is
 * raised, and it knows when the last read is old.
 *
 * Only the daily look (`source` monitor) raises "hidden" and "changed"; the other sources can hold rows
 * of a check before sending, and the API does not tell those apart, so they are not counted here. One
 * exception: a barcode changed after the marketplace took the listing (`barcodeNotSent`).
 * An alert marked as seen is still open.
 */
import type { Schema } from '@/api/types'
import type { Issue } from '@/features/inbox/model'
import { aboutSent, ALERT_KIND, listingLine } from '@/features/monitoring/model'
import { listingChip, STATUS_WORD, type ChipContext, type ChipView } from '@/lib/listing-chip'

/**
 * `gone`: the marketplace no longer shows the listing, or one item of it. `no-sale`: buyers cannot buy
 * it. `hidden`: not in search. `other`: changed, or a detail refused.
 */
export type ProblemKind = 'gone' | 'no-sale' | 'hidden' | 'other'

export interface LiveProblem {
  kind: ProblemKind
  /**
   * The server names the kind of a listing that is not on sale, so `text` is its real reason: out of
   * stock, stopped, or removed from the marketplace's catalogue. No fixed words fit all of these.
   */
  told: boolean
  text: string
  /** When it was last found, or for a problem with no alert yet, last read. */
  at: string | null
  /** The alert; null while only the status answer knows the problem. */
  issue: Issue | null
}

export interface LiveView {
  /** The worst open problem, and how many more are open; with a `barcode` that one has the count. */
  problem: LiveProblem | null
  more: number
  /**
   * A barcode that was not sent, told beside whatever else the page says, and how many more are open. It is
   * the `problem` only when the marketplace's own word names none and the last read is not old.
   */
  barcode: { issue: Issue; more: number } | null
  /** Why Kuinn cannot say how it is: its open problems could not be read, or the last read is old. */
  doubt: 'issues' | 'unread' | null
  /** The words for an old read. */
  unread: string | null
  /** When the last answered read showed it on sale; null when an open problem or an old read speaks against it. */
  goodAt: string | null
}

const KIND_OF: Record<string, ProblemKind> = { hidden: 'hidden', not_for_sale: 'no-sale', gone: 'gone' }
const isTold = (kind: string | null | undefined) => kind === 'not_for_sale' || kind === 'gone'

/** What a row says of the listing and its place among the problems, the worst first; null for advice. */
export function problemOf(i: Pick<Issue, 'error_code'> & Partial<Pick<Issue, 'source' | 'kind' | 'field_path'>>): { kind: ProblemKind; told: boolean; rank: number } | null {
  const found = placed(i)
  return found && { ...found, told: isTold(i.kind) }
}

/** The barcode changed after the marketplace took the listing. An update never carries it, so it is changed there. */
export const barcodeNotSent = (i: Parameters<typeof problemOf>[0] | null | undefined): boolean =>
  i?.source === 'amazon_adapter' && i.error_code === 'SUBMISSION_NOT_APPLIED' && /(^|\.)facts\.identifier$/.test(i.field_path ?? '')

export const moreLine = (more: number) => (more ? `There ${more === 1 ? 'is 1 more open problem' : `are ${more} more open problems`}.` : '')

function placed(i: Parameters<typeof problemOf>[0]): { kind: ProblemKind; rank: number } | null {
  if (i.error_code === 'LISTING_NOT_BUYABLE') return i.kind === 'gone' ? { kind: 'gone', rank: -1 } : { kind: 'no-sale', rank: 0 }
  if (barcodeNotSent(i)) return { kind: 'other', rank: 5 }
  if (i.source !== 'monitor') return null
  switch (i.error_code) {
    case 'LISTING_SUPPRESSED':
      // Its text can now tell of a stop of the buying: the server then names that kind.
      return i.kind === 'not_for_sale' ? { kind: 'no-sale', rank: 1 } : { kind: 'hidden', rank: 2 }
    case 'CONTENT_DRIFT':
      // Another product number, then a lost detail, then changed text and a listing that is not as it was sent.
      return { kind: 'other', rank: i.field_path === 'asin' ? 3 : i.field_path === 'attributes' || aboutSent(i) || i.field_path === 'content.title' ? 6 : 4 }
    case 'VALUE_NOT_ALLOWED':
      return { kind: 'other', rank: 5 }
    default:
      return null
  }
}

export function liveView(c: {
  listing: { id: string; marketplace: Schema<'Marketplace'> }
  issues: readonly Issue[] | undefined
  issuesFailed: boolean
  answer: Schema<'ListingAnswerOut'> | null | undefined
  /** The status read failed after this answer: it is an old one. */
  answerOld: boolean
}): LiveView {
  const rows = (c.issues ?? [])
    .filter((i) => i.status === 'open' && i.listing_id === c.listing.id)
    .flatMap((issue) => {
      const p = problemOf(issue)
      return p ? [{ issue, ...p }] : []
    })
    .sort((a, b) => a.rank - b.rank)
  const asProblem = ({ issue, kind, told }: (typeof rows)[number]): LiveProblem => ({ kind, told, text: issue.message, at: issue.last_seen_at, issue })
  const unsent = rows.find((r) => barcodeNotSent(r.issue))
  const others = rows.filter((r) => !barcodeNotSent(r.issue))
  const barcode = unsent ? { issue: unsent.issue, more: rows.length - (others.length ? 2 : 1) } : null
  const none = { problem: null, more: 0, barcode, doubt: null, unread: null, goodAt: null }
  if (others[0]) return { ...none, problem: asProblem(others[0]), more: barcode ? 0 : others.length - 1 }
  const a = c.answer
  const line = a ? listingLine({ answer: a, marketplace: c.listing.marketplace }) : null
  if (a && line?.state === 'needs')
    return { ...none, problem: { kind: KIND_OF[a.kind ?? ''] ?? 'other', told: isTold(a.kind), text: a.reason || 'Kuinn found a problem with this listing.', at: a.last_read_at ?? null, issue: null } }
  if (line?.state === 'unread') return { ...none, doubt: 'unread', unread: line.text }
  // "Good" says that no problem is open, so it stands in for the issues.
  const good = line?.state === 'good'
  const goodAt = good ? (a?.last_read_at ?? null) : null
  if (unsent) return { ...none, problem: asProblem(unsent), goodAt }
  if (c.issuesFailed && !(good && !c.answerOld)) return { ...none, doubt: 'issues', goodAt }
  return { ...none, goodAt }
}

/** The listing's chip with its worst open problem: the marketplace can still report it live. */
export function chipWithProblem(l: Parameters<typeof listingChip>[0], problem: Pick<LiveProblem, 'kind' | 'told'> | null, ctx?: ChipContext): ChipView {
  const live = l.marketplace_state === 'live'
  const chip = listingChip(live && problem?.kind === 'no-sale' ? { ...l, marketplace_state: 'inactive' } : l, ctx)
  // Only a chip that says it is on the marketplace is corrected; "Needs you" and Kuinn's own steps stay.
  if (!problem || l.status !== 'published' || chip.status === 'needs-you') return chip
  if (problem.kind === 'gone') return live || l.marketplace_state === 'partially_live' || l.marketplace_state === 'inactive' ? { status: 'needs-you', label: STATUS_WORD.needsCheck } : chip
  if (problem.kind === 'no-sale') return problem.told && chip.label === STATUS_WORD.liveNotBuyable ? { ...chip, label: ALERT_KIND.not_for_sale } : chip
  if (!live) return chip
  return { status: 'needs-you', label: problem.kind === 'hidden' ? ALERT_KIND.hidden : STATUS_WORD.liveWithProblem }
}
