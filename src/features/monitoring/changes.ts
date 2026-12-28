/**
 * What an alert says changed, pure: each changed field before and now, in the words of the screen.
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
  mark: 'Removed' | 'Added' | null
}
export interface SideView {
  /** The value; empty when `words` says why there is none to show. */
  entries: Entry[]
  /** Its first part; the same as `entries` when that is all. */
  short: Entry[]
  words: 'Not known' | 'No value' | 'No longer there' | null
  /** The server sent only the first part of the value. */
  cut: boolean
  readAt: string | null
}
export interface ChangeView {
  kind: 'text' | 'list' | 'image'
  before: SideView
  after: SideView
  /** Said under the two values when they alone do not show the change. */
  note: string | null
  foldable: boolean
  /** The same, while only the first parts show. */
  foldNote: string | null
}

const textsOf = (v: Value) => (v.state === 'known' ? (v.texts ?? []).filter((t) => t.trim()) : [])

/** The entries of `own` that `other` does not have, each as often as it is missing there. */
function missingFrom(own: readonly string[], other: readonly string[]): boolean[] {
  const left = new Map<string, number>()
  for (const t of other) left.set(t, (left.get(t) ?? 0) + 1)
  return own.map((t) => {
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

function noteOf(before: Value, after: Value, was: string[], is: string[], kind: ChangeView['kind']): string | null {
  const nothing = (v: Value, texts: string[]) => !texts.length && v.state !== 'none'
  if (nothing(before, was) && nothing(after, is)) return 'Kuinn saw a change here but cannot show the values.'
  if (!was.length || !is.length) return null
  if (before.cut || after.cut) return same(was, is) ? 'What you see here is the same. The rest is cut, so the change is not shown.' : null
  if (same(was, is)) return 'These two look the same. Kuinn cannot show what is different.'
  if (same(plainSpaces(was), plainSpaces(is))) return 'Only spaces or line breaks are different.'
  if (kind === 'list' && same([...was].sort(), [...is].sort())) return 'Only the order is different.'
  return null
}

export function changeView(c: MonitoringChange): ChangeView {
  const kind = c.kind === 'list' || c.kind === 'image' ? c.kind : 'text'
  const was = textsOf(c.before)
  const is = textsOf(c.after)
  const whole = kind === 'list' && was.length > 0 && is.length > 0 && !c.before.cut && !c.after.cut
  const side = (v: Value, own: string[], other: string[], word: 'Removed' | 'Added'): SideView => {
    const missing = whole ? missingFrom(own, other) : []
    const entries = own.map((text, i): Entry => ({ text, mark: missing[i] ? word : null }))
    const gone = word === 'Added' && was.length > 0 ? 'No longer there' : 'No value'
    return {
      entries,
      short: kind === 'image' ? entries : shorten(entries),
      words: own.length ? null : v.state === 'none' ? gone : 'Not known',
      cut: own.length > 0 && v.cut === true,
      readAt: v.read_at ?? null,
    }
  }
  const before = side(c.before, was, is, 'Removed')
  const after = side(c.after, is, was, 'Added')
  const note = noteOf(c.before, c.after, was, is, kind)
  const foldable = before.short !== before.entries || after.short !== after.entries
  const texts = (entries: Entry[]) => entries.map((e) => e.text)
  const hidden = foldable && !note && same(texts(before.short), texts(after.short))
  return { kind, before, after, note, foldable, foldNote: hidden ? 'The first part is the same. Show more to see the change.' : null }
}

/** When a value was read, never when it changed: Kuinn does not know that. */
export function readTime(iso: string | null | undefined, now: Date = new Date()): string {
  const at = clock(iso, now)
  if (!iso || !at) return 'Read time not known'
  const year = new Date(iso).getFullYear()
  if (!at.includes(',')) return `Read today, ${at}`
  return `Read ${year === now.getFullYear() ? at : at.replace(',', ` ${year},`)}`
}

/** An image from outside is loaded from an https address only; null for anything else. */
export function safeImage(address: string): string | null {
  try {
    return new URL(address).protocol === 'https:' ? address : null
  } catch {
    return null
  }
}
