/**
 * What stops the Live page from saying a plain "is live": an open problem on the marketplace, or
 * not knowing. Pure. From the open issues the page reads (GET /issues?listing_id=), and from the
 * status answer of a backend that sends one (contract 3.1.0): it knows a problem before its alert is
 * raised, and it knows when the last read is old.
 *
 * Only the daily look (`source` monitor) raises "hidden" and "changed"; the other sources can hold rows
 * of a check before sending, and the API does not tell those apart, so they are not counted here.
 * An alert marked as seen is still open.
 */
import type { Schema } from '@/api/types'
import type { Issue } from '@/features/inbox/model'
import { listingLine } from '@/features/monitoring/model'

/** `no-sale`: buyers cannot buy it. `hidden`: not in search. `other`: changed, or a detail refused. */
export interface LiveProblem {
  kind: 'no-sale' | 'hidden' | 'other'
  text: string
  /** When it was last found, or for a problem with no alert yet, last read. */
  at: string | null
  /** The alert; null while only the status answer knows the problem. */
  issue: Issue | null
}

export interface LiveView {
  /** The worst open problem, and how many more are open. */
  problem: LiveProblem | null
  more: number
  /** Why Kuinn cannot say how it is: its open problems could not be read, or the last read is old. */
  doubt: 'issues' | 'unread' | null
  /** The words for an old read. */
  unread: string | null
}

const KIND_OF: Record<string, LiveProblem['kind']> = { hidden: 'hidden', not_for_sale: 'no-sale', gone: 'no-sale' }

/** The kind of an open row and its place among the problems, the worst first; null for advice. */
function placed(i: Issue): { kind: LiveProblem['kind']; rank: number } | null {
  if (i.error_code === 'LISTING_NOT_BUYABLE') return { kind: 'no-sale', rank: 0 }
  if (i.source !== 'monitor') return null
  switch (i.error_code) {
    case 'LISTING_SUPPRESSED':
      // Its text can now tell of a stop of the buying: the server then names that kind.
      return i.kind === 'not_for_sale' ? { kind: 'no-sale', rank: 1 } : { kind: 'hidden', rank: 2 }
    case 'CONTENT_DRIFT':
      // Another product number, then a lost detail, then changed text.
      return { kind: 'other', rank: i.field_path === 'asin' ? 3 : i.field_path === 'attributes' || i.field_path === 'content.title' ? 6 : 4 }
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
      const p = placed(issue)
      return p ? [{ issue, ...p }] : []
    })
    .sort((a, b) => a.rank - b.rank)
  const none = { problem: null, more: 0, doubt: null, unread: null }
  if (rows.length) {
    const { issue, kind } = rows[0]!
    return { ...none, problem: { kind, text: issue.message, at: issue.last_seen_at, issue }, more: rows.length - 1 }
  }
  const a = c.answer
  const line = a ? listingLine({ answer: a, marketplace: c.listing.marketplace }) : null
  if (a && line?.state === 'needs')
    return { ...none, problem: { kind: KIND_OF[a.kind ?? ''] ?? 'other', text: a.reason || 'Kuinn found a problem with this listing.', at: a.last_read_at ?? null, issue: null } }
  if (line?.state === 'unread') return { ...none, doubt: 'unread', unread: line.text }
  // "Good" says that no problem is open, so it stands in for the issues.
  if (c.issuesFailed && !(line?.state === 'good' && !c.answerOld)) return { ...none, doubt: 'issues' }
  return none
}
