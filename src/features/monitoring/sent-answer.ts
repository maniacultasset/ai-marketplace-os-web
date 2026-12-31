/**
 * The seller's answers to a difference between what was sent and what the marketplace has, pure (V2
 * Week 2, T67): what can be chosen, what a send again came to, who may answer, and what a refusal says.
 *
 * "Fixed" is told from the server alone, so it is the same after a reload and for another person: the
 * version sent last was made by a request to send again (the listing's history), and every field that
 * request names is the same on a read newer than the send. When any of that is not known, nothing is said.
 */
import { describeError, isApiError } from '@/api/errors'
import { ITEM_ERROR_COPY, type AuditEvent } from '@/features/listings/model'
import type { ListingVersion } from '@/features/listings/versions'
import { dayTime } from './changes'
import { isPrice, type SentAnswer, type SentField } from './sent'

/** One field of one item. */
export interface SentRow {
  sku: string
  readAt: string | null
  field: SentField
}
const rowsOf = (a: SentAnswer): SentRow[] => (a.items ?? []).flatMap((i) => (i.fields ?? []).map((field) => ({ sku: i.seller_sku, readAt: i.read_at ?? null, field })))
const labels = (rows: readonly SentRow[]) => [...new Set(rows.map((r) => r.field.label))].join(', ')

/** A field to answer for, on every item that has the difference. */
export interface Choice {
  key: string
  label: string
  skus: string[]
  /** Every item of the listing. */
  all: boolean
  ids: string[]
  /** The seller kept the marketplace's version of it before. */
  kept: boolean
}

/** What can be sent again, or kept. `waits`: what a send again on its way carries, so it cannot be kept. */
export function choicesFor(a: SentAnswer, act: 'send' | 'keep', waits: readonly SentRow[] = []): Choice[] {
  const out = new Map<string, Choice>()
  for (const { sku, field: f } of rowsOf(a)) {
    const kept = !!f.kept_at
    if (!f.difference_id || !(act === 'send' ? f.can_resend : f.can_keep && !kept)) continue
    if (waits.some((w) => w.sku === sku && w.field.field === f.field)) continue
    const key = `${kept ? 'kept' : 'open'}|${f.field}`
    const held = out.get(key) ?? { key, label: f.label, skus: [], all: false, ids: [], kept }
    held.skus.push(sku)
    held.ids.push(f.difference_id)
    held.all = held.skus.length === a.items!.length
    out.set(key, held)
  }
  return [...out.values()].sort((x, y) => Number(x.kept) - Number(y.kept))
}

/** The names of the fields with a difference to solve that cannot be sent again alone. Not the price: what to do about it has its own words (`rowAdvice`). */
export const notSendable = (a: SentAnswer): string =>
  labels(rowsOf(a).filter(({ field: f }) => !!f.difference_id && !f.can_resend && !f.kept_at && !isPrice(f)))

const ASKED = 'listing.resend_requested'
/** The request and the version it made are one transaction, so they have one time. */
const ONE_WRITE_MS = 1000

/**
 * The fields that version `versionId` sends again; null when it was not made by such a request, or when
 * not every field the request names is in the answer. `versions` and `events` are the newest page of each.
 */
export function askedAgain(
  a: SentAnswer,
  versionId: string | null | undefined,
  events: readonly AuditEvent[],
  versions: readonly Pick<ListingVersion, 'id' | 'created_at'>[],
): { rows: SentRow[] } | null {
  const made = versions.find((v) => v.id === versionId)
  if (!made) return null
  const asked = events.find((e) => e.action === ASKED && Math.abs(Date.parse(e.occurred_at) - Date.parse(made.created_at)) < ONE_WRITE_MS)
  // "content.title of SKU-1, content.description of SKU-1". A SKU can hold any sign, so the names are looked up, never split.
  let left = `, ${asked?.reason ?? ''}, `
  const rows = rowsOf(a)
  const found = new Set<SentRow>()
  for (const row of rows) {
    const name = `, ${row.field.field} of ${row.sku}, `
    if (!left.includes(name)) continue
    left = left.replace(name, () => ', ')
    found.add(row)
  }
  return found.size && left === ', ' ? { rows: rows.filter((r) => found.has(r)) } : null
}

/** What the last send again came to, once the marketplace was read after it; null while that is not known. */
export function outcomeOf(a: SentAnswer, asked: { rows: SentRow[] } | null, mp: string): { kind: 'fixed' | 'still'; line: string } | null {
  if (!asked || a.state !== 'compared' || (a.resend && a.resend.state !== 'none') || !a.sent_at) return null
  const sentAt = Date.parse(a.sent_at)
  if (asked.rows.some((r) => !r.readAt || !(Date.parse(r.readAt) > sentAt))) return null
  const wrong = asked.rows.filter(({ field: f }) => !f.kept_at && (f.result === 'different' || f.result === 'missing_on_amazon'))
  if (wrong.length) return { kind: 'still', line: `Your version went out again, but ${mp} still shows something else for ${labels(wrong)}.` }
  if (asked.rows.some((r) => r.field.result !== 'same')) return null
  const seen = asked.rows.map((r) => r.readAt!).sort((x, y) => Date.parse(y) - Date.parse(x))[0]
  const at = dayTime(seen)
  if (!at) return null
  const today = 'today, '
  return { kind: 'fixed', line: `Fixed, seen at ${at.startsWith(today) ? `${at.slice(today.length)} today` : at}. ${mp} shows your version of ${labels(asked.rows)}.` }
}

/** One line for a person who may not give an answer that is open here; null when there is nothing to say. */
export function whoCanLine(open: { send: boolean; keep: boolean }, may: { send: boolean; keep: boolean }, mp: string): string | null {
  const lines = [
    open.send && !may.send ? 'An owner or operator can send your version again.' : null,
    open.keep && !may.keep ? `An owner or reviewer can keep ${mp}’s version.` : null,
  ].filter(Boolean)
  return lines.length ? lines.join(' ') : null
}

export interface Refusal {
  text: string
  /** `reload`: look at both sides again. `open`, `edit`: on the listing's own page. */
  next: 'reload' | 'open' | 'edit' | null
  /** The same request can be sent again as it is. */
  again: boolean
}
const NEXT: Record<string, Refusal['next']> = {
  unsent_change: 'open',
  not_published: 'open',
  resend_waiting: 'open',
  resend_not_sent: 'open',
  product_changed: 'edit',
  not_sendable: 'edit',
}

/**
 * The server says "busy" while the listing is written or sent, and while a Listing Health fix of it is
 * open: a sent one stays open until the marketplace shows it, or for 3 days. It does not say which, so
 * the words hold for both. An edit is the way on: a reload would show the same difference again.
 */
const BUSY = 'Kuinn is still working on this listing, or still checking the last fix it sent. That check can take up to 3 days. You can wait, or edit the listing.'

/** No answer, or one that says nothing of the request: it may have been done. */
export const isLost = (e: unknown): boolean => isApiError(e) && (e.isNetwork || (e.status >= 500 && e.status !== 501))

/** Why an answer was not taken, in the server's words where it has some. */
export function answerRefusal(e: unknown): Refusal {
  if (isLost(e)) return { text: 'Kuinn’s answer did not come through. Try again: it is asked only once.', next: null, again: true }
  if (!isApiError(e)) return { text: describeError(e), next: null, again: true }
  if (e.type === 'INVALID_STATUS_TRANSITION') {
    const cause = String(e.details[0]?.loc[1] ?? '')
    return { text: e.message, next: Object.hasOwn(NEXT, cause) ? NEXT[cause]! : 'reload', again: false }
  }
  if (e.type === 'STALE_VERSION') return { text: e.message, next: 'reload', again: false }
  if (e.type === 'LISTING_BUSY') return { text: BUSY, next: 'edit', again: false }
  if (e.type === 'LISTING_PAUSED' || e.type === 'LISTING_ARCHIVED') return { text: ITEM_ERROR_COPY[e.type]!, next: 'open', again: false }
  if (e.status === 422) return { text: describeError(e), next: 'edit', again: false }
  return { text: describeError(e), next: null, again: true }
}
