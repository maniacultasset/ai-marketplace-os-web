/**
 * What an alert says changed, pure: each changed field before and now, in the words of the screen.
 * With `sentWords`, the same for what was sent beside what the marketplace has.
 *
 * The server names the field and says what it knows of each side (`MonitoringChangeOut`, only in the
 * answer of one alert). This file claims nothing beyond that: a state it does not know is "Not
 * known", an entry is "Removed" or "Added" only when both lists are whole, and two values that look
 * the same always come with a sentence. An image address is never compared entry by entry: the same
 * photo can get another address.
 */
import type { Schema } from '@/api/types'
import { clock } from '@/features/listing-flow/format'

export type MonitoringChange = Schema<'MonitoringChangeOut'>
type Value = MonitoringChange['before']

/** A longer value shows its first part, with the rest behind a button. */
export const FOLD_CHARS = 400
export const FOLD_ENTRIES = 10

export interface Entry {
  text: string
  mark: string | null
}
export interface SideView {
  /** The value; empty when `words` says why there is none to show. */
  entries: Entry[]
  /** Its first part; the same as `entries` when that is all. */
  short: Entry[]
  words: string | null
  /** The server sent only the first part of the value. */
  cut: boolean
  at: string | null
}
type Kind = 'text' | 'list' | 'image'
export interface ChangeView {
  kind: Kind
  before: SideView
  after: SideView
  /** Said under the two values when they alone do not show the change. */
  note: string | null
  foldable: boolean
  /** The same, while only the first parts show. */
  foldNote: string | null
}

/** How the two sides are told. `first` is the left one: before, or what was sent. */
export interface PairWords {
  names: { first: string; second: string }
  /** When a value was read, or sent. */
  time: { first: (iso: string | null) => string; second: (iso: string | null) => string }
  /** An entry of a list that the other side does not have. */
  mark: { first: string; second: string }
  /** A side with no value; `other`: the other side has one. */
  none: { first: string; second: (other: boolean) => string }
  unknown: { first: (kind: Kind) => string; second: string }
  /** The difference, as the sentences call it. */
  noun: 'change' | 'difference'
  /** The same value with other letters, units or extra words. */
  rewritten: string | null
  /** Two entries with the same key are the same one. */
  key: (text: string) => string
}

export const CHANGE_WORDS: PairWords = {
  names: { first: 'Before', second: 'Now' },
  time: { first: (iso) => readTime(iso), second: (iso) => readTime(iso) },
  mark: { first: 'Removed', second: 'Added' },
  none: { first: 'No value', second: (other) => (other ? 'No longer there' : 'No value') },
  unknown: { first: () => 'Not known', second: 'Not known' },
  noun: 'change',
  rewritten: null,
  key: (t) => t,
}

/** `&amp;`, `&#39;` as the letters they stand for. One at a time: the rest of the text is never read as markup. */
function decodeEntities(t: string): string {
  if (!t.includes('&')) return t
  const box = document.createElement('textarea')
  return t.replace(/&(?:#\d+|#x[\da-f]+|[a-z][\da-z]*);?/gi, (entity) => {
    box.innerHTML = entity
    return box.value
  })
}

/** As the server compares two texts: entities, markup, letters nobody can see, case, spaces and the shape of a quote or a dash are no difference. */
const loose = (t: string) =>
  decodeEntities(t)
    .replace(/<\/?[a-z][^<>]*>/gi, ' ')
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201b\u2032]/g, "'")
    .replace(/[\u201c-\u201e\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

/** What was sent beside what the marketplace has; `mp` is its name. Kuinn keeps no address of a photo it sent. */
export const sentWords = (mp: string): PairWords => ({
  names: { first: 'You sent', second: `On ${mp}` },
  time: { first: (iso) => timeOf('Sent', iso) ?? 'Send time not known', second: (iso) => readTime(iso) },
  mark: { first: `Not on ${mp}`, second: 'Not sent' },
  none: { first: 'Not sent', second: () => 'Not there' },
  unknown: { first: (kind) => (kind === 'image' ? 'A photo' : 'Kuinn cannot show this value'), second: 'Not known' },
  noun: 'difference',
  rewritten: `Written in another way, but ${mp} has what you sent.`,
  key: loose,
})

const textsOf = (v: Value) => (v.state === 'known' ? (v.texts ?? []).filter((t) => t.trim()) : [])

/** The entries of `own` that `other` does not have, each as often as it is missing there. */
function missingFrom(own: readonly string[], other: readonly string[], key: PairWords['key']): boolean[] {
  const left = new Map<string, number>()
  for (const t of other.map(key)) left.set(t, (left.get(t) ?? 0) + 1)
  return own.map(key).map((t) => {
    const n = left.get(t) ?? 0
    if (n) left.set(t, n - 1)
    return !n
  })
}

/** The first part of a long text: whole words, and never half of a letter pair. */
function firstPart(text: string, room: number): string {
  const part = text.slice(0, room)
  const space = part.lastIndexOf(' ')
  return `${(space > room - 60 ? part.slice(0, space) : part.replace(/[\uD800-\uDBFF]$/, '')).trimEnd()}…`
}

function shorten(entries: Entry[]): Entry[] {
  const out: Entry[] = []
  let room = FOLD_CHARS
  for (const e of entries.slice(0, FOLD_ENTRIES)) {
    if (e.text.length > room) {
      // A few letters of one more entry would say nothing.
      if (!out.length || room > 60) out.push({ ...e, text: firstPart(e.text, room) })
      break
    }
    out.push(e)
    room -= e.text.length
  }
  return out.length === entries.length && out.every((e, i) => e === entries[i]) ? entries : out
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((t, i) => t === b[i])
const plainSpaces = (texts: readonly string[]) => texts.map((t) => t.replace(/\s+/g, ' ').trim())

function noteOf(before: Value, after: Value, was: string[], is: string[], kind: Kind, { noun, key }: PairWords): string | null {
  const nothing = (v: Value, texts: string[]) => !texts.length && v.state !== 'none'
  if (nothing(before, was) && nothing(after, is)) return `Kuinn saw a ${noun} here but cannot show the values.`
  if (!was.length || !is.length) return null
  if (before.cut || after.cut) return same(was, is) ? `What you see here is the same. The rest is cut, so the ${noun} is not shown.` : null
  if (same(was, is)) return 'These two look the same. Kuinn cannot show what is different.'
  if (same(plainSpaces(was), plainSpaces(is))) return 'Only spaces or line breaks are different.'
  if (kind === 'list' && same(was.map(key).sort(), is.map(key).sort())) return 'Only the order is different.'
  return null
}

export function changeView(c: Pick<MonitoringChange, 'kind' | 'before' | 'after'>, words: PairWords = CHANGE_WORDS): ChangeView {
  const kind = c.kind === 'list' || c.kind === 'image' ? c.kind : 'text'
  const was = textsOf(c.before)
  const is = textsOf(c.after)
  const whole = kind === 'list' && was.length > 0 && is.length > 0 && !c.before.cut && !c.after.cut
  const side = (v: Value, own: string[], other: string[], place: 'first' | 'second'): SideView => {
    const missing = whole ? missingFrom(own, other, words.key) : []
    const entries = own.map((text, i): Entry => ({ text, mark: missing[i] ? words.mark[place] : null }))
    const none = place === 'first' ? words.none.first : words.none.second(other.length > 0)
    const unknown = place === 'first' ? words.unknown.first(kind) : words.unknown.second
    return {
      entries,
      short: kind === 'image' ? entries : shorten(entries),
      words: own.length ? null : v.state === 'none' ? none : unknown,
      cut: own.length > 0 && v.cut === true,
      at: v.read_at ?? null,
    }
  }
  const before = side(c.before, was, is, 'first')
  const after = side(c.after, is, was, 'second')
  const note = noteOf(c.before, c.after, was, is, kind, words)
  const foldable = before.short !== before.entries || after.short !== after.entries
  const texts = (entries: Entry[]) => entries.map((e) => e.text)
  const hidden = foldable && !note && same(texts(before.short), texts(after.short))
  return { kind, before, after, note, foldable, foldNote: hidden ? `The first part is the same. Show more to see the ${words.noun}.` : null }
}

/** "today, 12:10", "23 Dec, 12:10", with the year once it is another one; null when not known. */
export function dayTime(iso: string | null | undefined, now: Date = new Date()): string | null {
  const at = clock(iso, now)
  if (!iso || !at) return null
  const year = new Date(iso).getFullYear()
  if (!at.includes(',')) return `today, ${at}`
  return year === now.getFullYear() ? at : at.replace(',', ` ${year},`)
}

const timeOf = (verb: string, iso: string | null | undefined, now?: Date) => {
  const at = dayTime(iso, now)
  return at && `${verb} ${at}`
}

/** When a value was read, never when it changed: Kuinn does not know that. */
export const readTime = (iso: string | null | undefined, now?: Date): string => timeOf('Read', iso, now) ?? 'Read time not known'

/** An image from outside is loaded from an https address only; null for anything else. */
export function safeImage(address: string): string | null {
  try {
    return new URL(address).protocol === 'https:' ? address : null
  } catch {
    return null
  }
}
