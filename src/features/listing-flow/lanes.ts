/**
 * Lanes (SI11): who settles a problem. The backend labels every blocking issue (IssueOut.lane,
 * IssueOut.cause; AttemptFailureOut) and this file words it, the same on the Inbox, the issue
 * detail and the "What Kuinn did" timeline.
 *
 * Four groups the seller sees:
 *   Fixed for you   Kuinn's own lanes (a value-format repair, a text fix, an AI rewrite);
 *                   "Kuinn is fixing" while open. Once closed, "Fixed for you" only when Amazon
 *                   accepted the corrected version, or when the fix needed no resend (the listing
 *                   was never sent; a text fix also needs its approval). Otherwise a text fix reads
 *                   "Fix ready, needs approval" and a resent value fix "Resent, waiting for
 *                   Amazon". Without the listing's attempts the chip says only "Kuinn changed this".
 *   Needs you       a fact only the seller knows, or a photo
 *   Marketplace     only the marketplace can approve it (brand or category approval)
 *   Needs a look    Kuinn can't fix it by itself: a person reads it, or asks support. An open fault at
 *                   the marketplace (`retry`) is here too: nothing sends it again. It says nothing
 *                   about our team, because nothing here proves that someone was told.
 * Truthful: only a value-format repair is sent again without a new approval; a text change waits
 * for a teammate who did not make it. A missing lane (an older API) returns null, and the caller
 * keeps today's label.
 */
import type { ChipStatus } from '@/components/la/status-chip'
import type { Schema } from '@/api/types'
import { mpName } from './format'

export type Lane = NonNullable<Schema<'IssueOut'>['lane']>
export type Cause = NonNullable<Schema<'IssueOut'>['cause']>
export type LaneGroup = 'kuinn' | 'seller' | 'marketplace' | 'staff'

export const LANE_GROUP: Record<Lane, LaneGroup> = {
  auto_repair: 'kuinn',
  auto_content: 'kuinn',
  ai_field: 'kuinn',
  retry: 'kuinn',
  seller: 'seller',
  marketplace: 'marketplace',
  staff: 'staff',
}

/** Where a closed Kuinn fix stands (fixState). */
export type FixState = 'confirmed' | 'needs_approval' | 'waiting' | 'unknown'

/** What fixState reads: the listing's attempts (resolution read) and whether its current version is approved. */
export interface FixContext {
  attempts: readonly { kind: string; at: string; outcome: string }[]
  /** The listing's current version is approved (approved_version_id === current_version_id). */
  approved: boolean
  /** Item 17: the viewer may approve it themselves (useOwnerMayApproveOwn): never ask for a teammate. */
  ownApproval?: boolean
}

const ACCEPTED: ReadonlySet<string> = new Set(['accepted', 'partially_accepted', 'live'])
const TEXT_LANES: ReadonlySet<string> = new Set(['auto_content', 'ai_field'])

/**
 * A closed fix is confirmed only when a send at or after the fix was accepted, or when no send was
 * needed: the listing was never sent (and a text fix was approved). Null context means unknown.
 */
export function fixState(lane: string, fixedAt: string | null | undefined, ctx: FixContext | null | undefined): FixState {
  if (!ctx) return 'unknown'
  const at = fixedAt ? Date.parse(fixedAt) : Number.NaN
  const sends = ctx.attempts.filter((a) => a.kind === 'submission')
  const after = Number.isFinite(at) ? sends.filter((a) => Date.parse(a.at) >= at) : sends
  if (after.some((a) => ACCEPTED.has(a.outcome))) return 'confirmed'
  const text = TEXT_LANES.has(lane)
  if (after.length) return 'waiting'
  if (text) return !ctx.approved ? 'needs_approval' : sends.length ? 'waiting' : 'confirmed'
  // A value-format fix: before any send it needed no resend; after a send it waits for one.
  return sends.length ? 'waiting' : 'confirmed'
}

export interface LaneView {
  lane: Lane
  group: LaneGroup
  chip: { status: ChipStatus; label: string }
  /** One line: who does what next. */
  next: string
}

/** The one sentence for a problem Kuinn can't settle: the same on the listing and in the Inbox. */
export const cantFixAlone = (marketplace: string | null) =>
  `Kuinn can’t fix this by itself. Read what ${marketplace ? mpName(marketplace) : 'the marketplace'} said, correct the product or the listing if you can, or ask support.`

/** A fault at the marketplace. Kuinn does not send it again by itself. A plain second send is refused for some codes; a changed, approved version is always taken. */
export const faultAt = (marketplace: string) =>
  `A fault at ${mpName(marketplace)}. If it is still here after a few minutes, make a small change to the listing, approve it and send it, or ask support.`

/** A step at the marketplace: an approval, a proof or a limit. Only the task knows which. */
export const OUTSIDE_STEP = 'This needs a step outside Kuinn first. The task says what to do.'

/** A lane we do not know yet (a newer API) needs a look: never reads as "fixed". */
const known = (lane: string): lane is Lane => lane in LANE_GROUP

export function laneView(
  lane: string | null | undefined,
  opts: { closed: boolean; marketplace: string; fix?: FixState; ownApproval?: boolean },
): LaneView | null {
  if (!lane) return null
  const l: Lane = known(lane) ? lane : 'staff'
  const mp = mpName(opts.marketplace)
  const v = (status: ChipStatus, label: string, next: string): LaneView => ({ lane: l, group: LANE_GROUP[l], chip: { status, label }, next })
  if (opts.closed && LANE_GROUP[l] === 'kuinn') {
    const text = TEXT_LANES.has(l)
    switch (opts.fix ?? 'unknown') {
      case 'confirmed':
        return v('live', 'Fixed for you', text ? 'Kuinn fixed it and the new text was approved.' : `Kuinn fixed it. It changed only how the value is sent to ${mp}.`)
      case 'needs_approval':
        return v(
          'ready',
          'Fix ready, needs approval',
          opts.ownApproval
            ? 'A new version is ready. You can approve it, then it is sent.'
            : 'A new version is ready. A teammate who did not make the change approves it, then it is sent.',
        )
      case 'waiting':
        return v('working', `Resent, waiting for ${mp}`, `Kuinn sent the corrected listing to ${mp}. Waiting for ${mp} to accept it.`)
      case 'unknown':
        return v('draft', 'Kuinn changed this', `Kuinn changed this. Open the issue to see whether ${mp} accepted it.`)
    }
  }
  switch (l) {
    case 'auto_repair':
      return v('working', 'Kuinn is fixing', `Kuinn changes only how this value is sent to ${mp}. If the listing is already published, the change goes out with your next update. Your product facts stay the same.`)
    case 'auto_content':
      return v('working', 'Kuinn is fixing', 'Kuinn is fixing the text. A person approves the change before it is sent.')
    case 'ai_field':
      return v('working', 'Kuinn is rewriting', 'Kuinn is rewriting this field. A person approves the new text before it is sent.')
    case 'retry':
      return { ...v('needs-you', 'Needs a look', faultAt(opts.marketplace)), group: 'staff' }
    case 'seller':
      return v('needs-you', 'Needs you', 'Needs your answer. Kuinn fixes the listing once you answer.')
    case 'marketplace':
      return v('paused', 'Marketplace', OUTSIDE_STEP)
    case 'staff':
      return v('needs-you', 'Needs a look', cantFixAlone(opts.marketplace))
  }
}

export function causeLabel(cause: string | null | undefined, marketplace: string): string | null {
  if (!cause) return null
  const mp = mpName(marketplace)
  switch (cause) {
    case 'seller_fact':
      return 'A product fact'
    case 'ai_content':
      return 'The listing text'
    case 'mapping':
      return `How the value is sent to ${mp}`
    case 'image':
      return 'A photo'
    case 'marketplace':
      return `${mp}'s own rules`
    default:
      return 'Not known yet'
  }
}
