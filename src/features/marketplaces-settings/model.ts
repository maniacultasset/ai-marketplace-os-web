/**
 * Pure logic for the Marketplaces (p04 layout), Settings and Activity screens. No React here, so
 * every rule is unit tested (model.test.ts).
 */
import { hasAdapter, MARKETPLACES, V1_MARKETPLACES, type MarketplaceId, type V1Marketplace } from '@/components/la/marketplace'
import { ROADMAP } from '@/components/la/roadmap'
import { NOT_YET } from '@/components/la/unavailable'
import type { StoppedSend } from '@/features/listings/stopped-send'
import type { CurrentAccounts, Marketplace, MarketplaceAccount } from '@/features/marketplaces/api'

/**
 * The marketplaces with a connect row: those Kuinn has an adapter for (`hasAdapter`). Myntra,
 * Meesho and Nykaa are in the contract enum but staged, so they are not here.
 */
export const SUPPORTED: readonly V1Marketplace[] = V1_MARKETPLACES

export function isSupported(id: string): id is V1Marketplace {
  return hasAdapter(id)
}

/** What one supported marketplace row shows (left list) and what its detail card offers. */
export type ConnectionKind = 'connected' | 'reconnect' | 'not-connected'

export interface Connection {
  marketplace: V1Marketplace
  kind: ConnectionKind
  /** The live (non-revoked) account, if any. */
  account: MarketplaceAccount | null
  /** The newest revoked account, shown as context when nothing is live. */
  previous: MarketplaceAccount | null
}

export function connectionFor(current: CurrentAccounts, marketplace: V1Marketplace): Connection {
  const account = current.live[marketplace]
  const kind: ConnectionKind = !account
    ? 'not-connected'
    : account.status === 'needs_reconnect'
      ? 'reconnect'
      : 'connected'
  return { marketplace, kind, account, previous: current.previous[marketplace] }
}

/**
 * The row selected when the URL names none: the first that needs the seller (reconnect), then the
 * first connected one, then Amazon. Matches p04, which opens on the row with something to do.
 */
export function defaultSelection(current: CurrentAccounts | undefined): V1Marketplace {
  if (!current) return 'amazon'
  const rows = SUPPORTED.map((m) => connectionFor(current, m))
  return (rows.find((r) => r.kind === 'reconnect') ?? rows.find((r) => r.kind === 'connected') ?? rows[0]!).marketplace
}

/**
 * The account's region in words (Chrome pass 2: Region read "—"). The API's `region`, else the
 * deployment's one marketplace for it: Kuinn connects Amazon India (marketplace A21TJRUUN4KGV)
 * and Flipkart India only. The API's `marketplace_id` is a code for support, not part of this text.
 */
export const DEFAULT_REGION: Record<Marketplace, string> = { amazon: 'India', flipkart: 'India', myntra: 'India', meesho: 'India', nykaa: 'India' }

export function regionText(account: Pick<MarketplaceAccount, 'marketplace' | 'region'>): string {
  return account.region?.trim() || DEFAULT_REGION[account.marketplace]
}

export const PUBLISHING_PAUSED_NOTE = (name: string) =>
  `Sending to ${name} is paused by Kuinn for now. You can still write, fix and approve listings; approved listings wait here and nothing is sent.`

/**
 * What the seller does next on a connected marketplace (Chrome pass 2: "no next step"). An
 * account that needs reconnecting has its own banner, so it gets none here.
 */
export function connectedNext(account: Pick<MarketplaceAccount, 'status' | 'publishing_enabled'>, name: string): {
  paused: string | null
  text: string
} | null {
  if (account.status !== 'active') return null
  return {
    paused: account.publishing_enabled === false ? PUBLISHING_PAUSED_NOTE(name) : null,
    text: `Next: add a product, or open one and choose “Write for ${name}”. Kuinn writes the listing and checks it. Nothing goes to ${name} until you approve.`,
  }
}

/** An active account whose token time has passed (refresh is due or failed silently). */
export function isTokenExpired(account: MarketplaceAccount | null, now: number): boolean {
  return !!account && account.status === 'active' && !!account.expires_at && new Date(account.expires_at).getTime() <= now
}

/**
 * Every marketplace with no adapter, in the order p04 lists them: the staged contract members
 * (Myntra, Meesho, Nykaa) and AJIO. Myntra and Meesho show "Connect" in the design; with no adapter
 * there is nothing to connect, so each reads "On the roadmap" with one disabled "Join waitlist"
 * (la/unavailable `ROADMAP`, the landing page's wording; prod QA 9 Nov). A roadmap tile never
 * shows Connect, even when an account for it comes back from the API.
 */
export interface WaitlistRow {
  id: Exclude<MarketplaceId, V1Marketplace>
  /** Sub line under the name. */
  note: string
  reason: string
}

export const WAITLIST: readonly WaitlistRow[] = MARKETPLACES.filter((m) => !m.supported).map((m) => ({
  id: m.id as WaitlistRow['id'],
  note: ROADMAP.label,
  reason: ROADMAP.reason,
}))

/**
 * Hi-fi 19 "The agent may fix these on its own", as SI11 runs it in production (prod QA 9 Nov:
 * the page said "Coming soon" while it was live):
 * - `auto`: a marketplace data fix (a value mapped to the accepted list, a format or unit) is
 *   written and the listing is checked or sent again on its own;
 * - `approval`: a content change (title, bullets, description) becomes a new version a person
 *   approves;
 * - `planned`: not built yet.
 */
export type AutoFixMode = 'auto' | 'approval' | 'planned'

export const AUTO_FIX_SCOPE: readonly { label: string; mode: AutoFixMode }[] = [
  { label: 'Match colours and sizes to the marketplace’s own list', mode: 'auto' },
  { label: 'Fix the format of units and barcodes', mode: 'auto' },
  { label: 'Work out values that follow from others', mode: 'planned' },
  { label: 'Group sizes and colours under one product again', mode: 'planned' },
  { label: 'Rewrite titles that break a marketplace rule', mode: 'approval' },
]

/** Client item 20: the brand setting on Settings > Approvals and auto-fix (`./auto-fix-setting`). */
export const AUTO_FIX_HASH = 'auto-fix'
export const AUTO_FIX_SETTING = {
  label: 'Let Kuinn fix safe listing errors automatically',
  help: 'When a marketplace refuses a value Kuinn can safely correct, such as a colour or size spelling, Kuinn fixes it and checks again on its own.',
  offHelp: 'Off: Kuinn suggests each fix and waits. You apply it from the listing.',
} as const

/** With the setting off, a fix that ran on its own becomes one the seller approves. */
export const modeWith = (mode: AutoFixMode, enabled: boolean): AutoFixMode => (mode === 'auto' && !enabled ? 'approval' : mode)

/** SI11's cap (backend resolution/read.py MAX_CYCLES): automatic tries before it stops and asks. */
export const AUTO_FIX_TRIES = 3

export const ALWAYS_FROM_YOU = 'Fabric, measurements, origin, tax codes and care always come from you.'

export const AUTONOMY_REASON = {
  scope: 'Choosing what Kuinn fixes on its own is not available yet.',
  retry: 'Changing the number of automatic tries is not available yet.',
  notify: NOT_YET.notifications,
  perMarketplace: 'Per-marketplace settings are not available yet. Approval is required on every marketplace.',
} as const

/**
 * Who did it. "You" for the signed-in user; a teammate by the `actor_name` the API sends (item 17:
 * a member's display name, else email); "Your team" when the API names nobody (an older backend,
 * an erased account).
 */
export function auditActorLabel(
  e: { actor_type: 'user' | 'system' | 'staff'; actor_user_id?: string | null; actor_name?: string | null },
  meId: string | null | undefined,
): string {
  if (e.actor_type === 'system') return 'Kuinn'
  if (e.actor_type === 'staff') return 'Support team'
  if (meId && e.actor_user_id === meId) return 'You'
  return e.actor_name?.trim() || 'Your team'
}

/** One row of a listing's history in Activity: an audit event or a marketplace submission. */
export interface ActivityEvent {
  id: string
  at: string
  label: string
  by: string
  reason: string | null
}

type SubmissionLike = {
  id: string
  attempt: number
  operation: 'create' | 'update' | 'patch'
  outcome: 'pending' | 'accepted' | 'partially_accepted' | 'rejected' | 'error' | 'live' | 'superseded'
  created_at: string
  sent_at?: string | null
  responded_at?: string | null
  resolved_at?: string | null
  error?: { errors?: { message?: string | null }[] | null } | null
}

const OUTCOME_LABEL: Partial<Record<SubmissionLike['outcome'], (mp: string) => string>> = {
  accepted: (mp) => `Accepted by ${mp}`,
  partially_accepted: (mp) => `Partly accepted by ${mp}`,
  rejected: (mp) => `Rejected by ${mp}`,
  error: (mp) => `${mp} answered with an error`,
  live: (mp) => `Live on ${mp}`,
}

/**
 * What the marketplace said, from GET /listings/{id}/submissions: the audit history records only
 * people's actions, so sends, refusals and Live come from here. Each send is one row, and its
 * outcome another once the marketplace answered.
 */
export function submissionEvents(subs: readonly SubmissionLike[], mp: string): ActivityEvent[] {
  const out: ActivityEvent[] = []
  for (const s of subs) {
    const resend = s.operation === 'patch' || s.attempt > 1
    out.push({ id: `${s.id}:sent`, at: s.sent_at ?? s.created_at, label: resend ? `Sent the fixes to ${mp} again` : `Sent to ${mp}`, by: 'Kuinn', reason: null })
    const outcome = OUTCOME_LABEL[s.outcome]
    const at = s.resolved_at ?? s.responded_at
    if (outcome && at) {
      const why = s.outcome === 'rejected' || s.outcome === 'error' ? (s.error?.errors?.[0]?.message ?? null) : null
      out.push({ id: `${s.id}:outcome`, at, label: outcome(mp), by: mp, reason: why })
    }
  }
  return out
}

/** A send that stopped before anything went out leaves no submission row: the run this tab started says it. */
export const stoppedEvents = (s: StoppedSend | null): ActivityEvent[] =>
  s ? [{ id: `${s.jobId}:stopped`, at: s.at, label: s.title, by: 'Kuinn', reason: [s.message, s.note].filter(Boolean).join(' ') }] : []

/** Audit rows and submission rows, newest first. Stable for equal times. */
export function mergeActivity(a: readonly ActivityEvent[], b: readonly ActivityEvent[]): ActivityEvent[] {
  return [...a, ...b]
    .map((x, i) => ({ x, i }))
    .sort((p, q) => q.x.at.localeCompare(p.x.at) || p.i - q.i)
    .map(({ x }) => x)
}
