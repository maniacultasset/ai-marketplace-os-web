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

const PRICE_NAME: Record<string, string> = { 'facts.selling_price': 'price', 'facts.mrp': 'MRP' }
export const isPrice = (f: Pick<SentField, 'field'>): boolean => Object.hasOwn(PRICE_NAME, f.field)

const PARTS = { different: 'differ', missing_on_amazon: 'differ', same: 'same', only_on_amazon: 'only' } as const
type Part = 'differ' | 'kept' | 'same' | 'only' | 'norecord' | 'unsure'
/**
 * An update left this out because Kuinn does not know what it sent before. Only that leaves a price without a value.
 * Of a detail the same state can also say that the value cannot be told as text: so it was if there was no later
 * version, or if the value has a day of its own, which one with no record never has. A photo has its own words: what
 * was sent of it is not kept as text.
 */
const noRecord = (f: SentField, a: Pick<SentAnswer, 'sent_at'>, updated: boolean) =>
  f.sent.state === 'not_known' && f.kind !== 'image' && (isPrice(f) || (updated && (!f.sent.read_at || !a.sent_at || Date.parse(f.sent.read_at) === Date.parse(a.sent_at))))
const partOf = (f: SentField, a: Pick<SentAnswer, 'sent_at'>, updated: boolean): Part => {
  const part = Object.hasOwn(PARTS, f.result) ? PARTS[f.result as keyof typeof PARTS] : noRecord(f, a, updated) ? 'norecord' : 'unsure'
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
  /** Kuinn has no record of what it sent, so an update leaves these alone. */
  norecord: SentPart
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
/** When this value went out, if that was not with the last send; else null. */
export function ownSentDate(f: Pick<SentField, 'sent'>, a: Pick<SentAnswer, 'sent_at'>): string | null {
  const own = dayTime(f.sent.read_at)
  return f.sent.state === 'known' && own && own !== dayTime(a.sent_at) ? own : null
}
/** All that the screen shows of a row; the time of its read is not part of it. */
const rowKey = (f: SentField, a: SentAnswer) => JSON.stringify([f.field, f.label, f.kind, f.result, valueKey(f.sent), valueKey(f.amazon), dayTime(f.kept_at), ownSentDate(f, a)])

/** The rows of one part by the items that share them: what most items share comes first. */
function grouped(a: SentAnswer, part: Part, updated: boolean): SentPart {
  const items = a.items ?? []
  const rows = new Map<string, { row: SentField; skus: string[] }>()
  for (const item of items)
    for (const row of item.fields ?? []) {
      if (partOf(row, a, updated) !== part) continue
      const key = rowKey(row, a)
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

/** `mp`: the name of the listing's marketplace. `gone`: the page knows that it was not found there at the last look. `updated`: it took a later version of a listing that was sent whole (`changedThere`). */
export function sentView(a: SentAnswer, mp: string, gone = false, updated = false): SentView {
  const items = a.items ?? []
  const parts = { differ: grouped(a, 'differ', updated), kept: grouped(a, 'kept', updated), same: grouped(a, 'same', updated), only: grouped(a, 'only', updated), norecord: grouped(a, 'norecord', updated), unsure: grouped(a, 'unsure', updated) }
  const has = (i: SentItem, part: Part) => (i.fields ?? []).some((f) => partOf(f, a, updated) === part)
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

/** Amazon has more than one of these by itself, and Kuinn never takes one back, so nothing is said of removing them. */
const IDENTIFIERS: ReadonlySet<string> = new Set(['attributes.externally_assigned_product_identifier', 'attributes.supplier_declared_has_product_identifier_exemption'])

/** The marketplace can still be working on this value: counted from the day the value itself went out. */
function valueIsEarly(f: SentField, a: SentAnswer, now: Date): boolean {
  if (!a.alert_after || !a.sent_at || !f.sent.read_at) return false
  return now.getTime() < Date.parse(f.sent.read_at) + (Date.parse(a.alert_after) - Date.parse(a.sent_at))
}

/**
 * What the seller has to know of one row, and the step that works. An update sends only what changed in
 * Kuinn, so what is different, has no record or was removed stays there until it is changed there.
 * `updated`: a later version was taken; before that nothing was left out or removed. While a change waits
 * (`unsent_edits`) the answer does not say of which field, so it can be the price.
 */
export function rowAdvice(f: SentField, a: SentAnswer, mp: string, updated: boolean, now: Date = new Date()): string | null {
  const price = isPrice(f) ? PRICE_NAME[f.field]! : null
  switch (partOf(f, a, updated)) {
    case 'differ':
      if (!price || valueIsEarly(f, a, now)) return null
      if (f.result === 'missing_on_amazon') return `${mp} has no ${price} now. Set it in Seller Central.`
      if (a.unsent_edits) return `${mp} has another ${price}. You have a change in Kuinn that is not sent yet. If it has a new ${price}, ${mp} gets that one when the change is sent. If not, change the ${price} in Seller Central.`
      return `${mp} has another ${price}. Kuinn leaves it as it is. To change it, use Seller Central.`
    case 'norecord':
      return price ? `Kuinn has no record of the ${price} it sent before, so it did not send one. Check the ${price} in Seller Central.` : `Kuinn has no record of ${f.label} on ${mp}, so it was not sent. Check it in Seller Central.`
    case 'only':
      if (!updated || IDENTIFIERS.has(f.field)) return null
      return f.kind === 'image' ? 'If you removed a photo in Kuinn, remove the one that is too many in Seller Central too.' : 'If you removed it in Kuinn, remove it in Seller Central too.'
    default:
      return null
  }
}

/** The advice on a price that is different, for a place that does not show the rows. */
export function priceAdvice(a: SentAnswer, mp: string): string {
  const rows = (a.items ?? []).flatMap((i) => i.fields ?? []).filter((f) => isPrice(f) && partOf(f, a, false) === 'differ')
  return [...new Set(rows.flatMap((f) => rowAdvice(f, a, mp, false) ?? []))].join(' ')
}

/** One field as the row shows it. The marks and sentences about a difference are only for one the server found. */
export function sentRow(f: SentField, a: Pick<SentAnswer, 'sent_at'>, words: PairWords, updated = false): { missing: boolean; view: ChangeView } {
  const seen = changeView({ kind: f.kind, before: f.sent, after: f.amazon }, words)
  const part = partOf(f, a, updated)
  // After a later version "Not sent" would be false of what an older send had.
  const left = part === 'norecord' ? 'No record' : part === 'only' && updated ? 'Not in the last send' : null
  const v = left ? { ...seen, before: { ...seen.before, words: left } } : seen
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
