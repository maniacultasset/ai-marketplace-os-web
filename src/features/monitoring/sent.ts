/**
 * What the seller sent beside what the marketplace has, pure (V2 Week 2, T62), from
 * GET /monitoring/listings/{listing_id}/sent. The server compares and says the `result` of each field;
 * this file never judges two values itself. It says the answer in one line, puts the differences first
 * and tells a row that several items share once.
 *
 * Only `different` and `missing_on_amazon` are a difference. `only_on_amazon` and `not_known` are no fault,
 * so "the same" is said of what can be compared, never of the photos. A difference the seller kept
 * (`kept_at`) is no difference to solve any more, and never "the same". A word this build does not know is
 * read as the contract says: a state as `waiting`, a result as `not_known`.
 */
import type { Schema } from '@/api/types'
import { changeView, dayTime, type ChangeView, type PairWords } from './changes'

export type SentAnswer = Schema<'MonitoringSentOut'>
type SentItem = NonNullable<SentAnswer['items']>[number]
export type SentField = NonNullable<SentItem['fields']>[number]

const PARTS = { different: 'differ', missing_on_amazon: 'differ', same: 'same', only_on_amazon: 'only' } as const
type Part = 'differ' | 'kept' | 'same' | 'only' | 'unsure'
const partOf = (f: Pick<SentField, 'result' | 'kept_at'>): Part => {
  const part = Object.hasOwn(PARTS, f.result) ? PARTS[f.result as keyof typeof PARTS] : 'unsure'
  return part === 'differ' && f.kept_at ? 'kept' : part
}

/** Rows that the same items share. `all`: every item of the listing. */
export interface SentGroup {
  skus: string[]
  all: boolean
  rows: SentField[]
}
export interface SentPart {
  groups: SentGroup[]
  /** How many fields; one that several items have counts once. */
  fields: number
}

/** Why there is nothing to compare. */
const REASON = {
  not_sent: () => 'Kuinn has not sent this listing, so there is nothing to compare.',
  not_recorded: () => 'Kuinn has no copy of what it sent for this listing. It keeps one from the next send on.',
  waiting: (mp: string) => `Waiting for ${mp}. Both sides show here once ${mp} is done with what was sent and Kuinn has read the listing again.`,
  sending: (mp: string) => `Waiting for ${mp}. Your version is going out again. Kuinn reads the listing after that and shows both sides here.`,
  last_send_unfinished: (mp: string) => `The last send is not finished, or ${mp} did not take all of it. Kuinn compares after a send that ${mp} took in full.`,
  not_available: () => 'Kuinn could not open its copy of what was sent just now.',
} as const
type Reason = keyof typeof REASON

export interface SentView {
  /**
   * `nothing`: it was read, and no field of it can be compared. `gone`: the marketplace did not show it,
   * or one item of it, at the last look. That look stores no read, so the answer is from an older one.
   */
  kind: 'same' | 'differ' | 'kept' | 'nothing' | 'gone' | Reason
  line: string
  differ: SentPart
  /** Differences where the seller kept what the marketplace has. */
  kept: SentPart
  same: SentPart
  only: SentPart
  unsure: SentPart
  /** The listing has more than one item (sizes or colours). */
  several: boolean
  /** Items with something that is the same and no difference. */
  clean: string[]
  /** Items Kuinn has not read since the send. */
  unread: string[]
  /** An item has more fields than the answer holds. */
  cut: boolean
}

const valueKey = (v: SentField['sent']) => [v.state, v.texts ?? [], v.cut ?? false]
/** All that the screen shows of a row; the time of its read is not part of it. */
const rowKey = (f: SentField) => JSON.stringify([f.field, f.label, f.kind, f.result, valueKey(f.sent), valueKey(f.amazon), dayTime(f.kept_at)])

/** The rows of one part by the items that share them: what most items share comes first. */
function grouped(items: readonly SentItem[], part: Part): SentPart {
  const rows = new Map<string, { row: SentField; skus: string[] }>()
  for (const item of items)
    for (const row of item.fields ?? []) {
      if (partOf(row) !== part) continue
      const key = rowKey(row)
      const held = rows.get(key)
      if (!held) rows.set(key, { row, skus: [item.seller_sku] })
      else if (!held.skus.includes(item.seller_sku)) held.skus.push(item.seller_sku)
    }
  const groups = new Map<string, SentGroup>()
  for (const { row, skus } of rows.values()) {
    const key = JSON.stringify(skus)
    const held = groups.get(key)
    if (held) held.rows.push(row)
    else groups.set(key, { skus, all: skus.length === items.length, rows: [row] })
  }
  return {
    groups: [...groups.values()].sort((a, b) => b.skus.length - a.skus.length),
    fields: new Set([...rows.values()].map((r) => r.row.field)).size,
  }
}

export const fieldCount = (n: number) => `${n} ${n === 1 ? 'field' : 'fields'}`
const are = (n: number) => (n === 1 ? 'is' : 'are')

function differLine(part: SentPart, mp: string): string {
  const count = (result: string) => new Set(part.groups.flatMap((g) => g.rows.filter((r) => r.result === result).map((r) => r.field))).size
  const other = count('different')
  const gone = count('missing_on_amazon')
  if (!gone) return `${fieldCount(other)} ${are(other)} different on ${mp}.`
  if (!other) return `${fieldCount(gone)} ${are(gone)} missing on ${mp}.`
  return `${fieldCount(other)} ${are(other)} different on ${mp} and ${gone} ${are(gone)} missing.`
}

/** `mp`: the name of the listing's marketplace. `gone`: the page knows that it was not found there at the last look. */
export function sentView(a: SentAnswer, mp: string, gone = false): SentView {
  const items = a.items ?? []
  const parts = { differ: grouped(items, 'differ'), kept: grouped(items, 'kept'), same: grouped(items, 'same'), only: grouped(items, 'only'), unsure: grouped(items, 'unsure') }
  const has = (i: SentItem, part: Part) => (i.fields ?? []).some((f) => partOf(f) === part)
  const unread = items.filter((i) => !i.read_at).map((i) => i.seller_sku)
  const rest = {
    ...parts,
    several: items.length > 1,
    clean: items.filter((i) => has(i, 'same') && !has(i, 'differ') && !has(i, 'kept')).map((i) => i.seller_sku),
    unread,
    cut: items.some((i) => i.cut),
  }
  if (a.state !== 'compared' || (items.length > 0 && unread.length === items.length)) {
    const reason: Reason = a.resend?.state === 'sending' ? 'sending' : Object.hasOwn(REASON, a.state) ? (a.state as Reason) : 'waiting'
    return { ...rest, kind: reason, line: REASON[reason](mp) }
  }
  if (gone) return { ...rest, kind: 'gone', line: `Kuinn did not find this listing, or one item of it, on ${mp}. Both sides show here once Kuinn finds and reads it again.` }
  if (parts.differ.fields) return { ...rest, kind: 'differ', line: differLine(parts.differ, mp) }
  if (parts.kept.fields) {
    const same = !parts.same.fields ? '' : unread.length ? ' The rest of what Kuinn has read since the send is the same.' : ' Everything else Kuinn can compare is the same.'
    return { ...rest, kind: 'kept', line: `You kept what ${mp} has for ${fieldCount(parts.kept.fields)}.${same}` }
  }
  if (!parts.same.fields) return { ...rest, kind: 'nothing', line: 'Kuinn read this listing, but found nothing it can compare.' }
  return { ...rest, kind: 'same', line: unread.length ? `What Kuinn has read since the send is the same on ${mp}.` : `Everything Kuinn can compare is the same on ${mp}.` }
}

/** One field as the row shows it. The marks and sentences about a difference are only for one the server found. */
export function sentRow(f: SentField, words: PairWords): { missing: boolean; view: ChangeView } {
  const v = changeView({ kind: f.kind, before: f.sent, after: f.amazon }, words)
  const missing = f.result === 'missing_on_amazon'
  if (f.result === 'different') return { missing, view: v }
  const plain = (side: ChangeView['before']) => {
    const entries = side.entries.map((e) => ({ ...e, mark: null }))
    return { ...side, entries, short: side.short === side.entries ? entries : side.short.map((e) => ({ ...e, mark: null })) }
  }
  const texts = (side: ChangeView['before']) => JSON.stringify(side.entries.map((e) => e.text))
  const rewritten = f.result === 'same' && v.before.entries.length > 0 && v.after.entries.length > 0 && texts(v.before) !== texts(v.after)
  return { missing, view: { ...v, before: plain(v.before), after: plain(v.after), note: rewritten ? words.rewritten : null, foldNote: null } }
}

/** Reads this close together are one read of the listing. */
const ONE_READ_MS = 60 * 60 * 1000

/** When the marketplace was last read: one time, or both ends when the items were read far apart. */
export function readSpan(a: SentAnswer, now?: Date): string | null {
  const times = (a.items ?? []).flatMap((i) => (i.read_at ? [i.read_at] : [])).sort((x, y) => Date.parse(x) - Date.parse(y))
  const newest = a.read_at ?? times.at(-1)
  const oldest = times[0]
  const last = dayTime(newest, now)
  const first = dayTime(oldest, now)
  if (!last || !first || Date.parse(newest!) - Date.parse(oldest!) < ONE_READ_MS) return last
  return `between ${first} and ${last}`
}

/** A difference this soon after the send can go away by itself. */
export const isEarly = (a: SentAnswer, now: Date = new Date()): boolean => !!a.alert_after && now.getTime() < Date.parse(a.alert_after)
