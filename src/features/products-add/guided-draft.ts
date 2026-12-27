/**
 * What the add form keeps in this browser, for one person in one brand (@/lib/kept-forms says when it goes).
 * With nobody signed in nothing is read or kept. Two records, never mixed:
 *
 * - The draft (`la.guided-draft.<brand>.<person>`): the answers of a product that is not saved yet. Its
 *   `{ values, savedAt }` never change, so a draft from an older or newer form always opens. Newer facts sit
 *   beside `values`, where an older form does not look. Its `id` ties the photos in this tab's memory to it.
 * - The unfinished saves (`la.guided-saved.<brand>.<person>`): the product exists, but photos, sizes or its listing do not
 *   yet. One note per product, written the moment the server answers, before anything else is sent, so a reload
 *   never makes a second product. It keeps the request key of each listing asked for, so asking again is not
 *   paid twice.
 *
 * A note is changed in one way only: a writer names its product and the fields it changes, and they go into the
 * note as it is stored at that moment (`changeUnfinished`). Nobody writes back a copy from memory: it may be
 * old. A product the person let go (`letGoUnfinished`) takes no more changes from a form.
 *
 * Photos are files and cannot be kept here (./kept-photos.ts holds them while the page is open): only their
 * places and names are, to ask for them again.
 */
import { getSession } from '@/api/session'
import { keptDraftKey, keptSavesKey, oldDraftKey } from '@/lib/kept-forms'
import { OTHER_CLOTHING, shortForm } from '@/features/products/own-words'
import type { Marketplace, Product } from './catalog-model'
import { emptyGuided, isEmptyGuided, reviveGuided, toProductCreate, type GuidedValues } from './guided-model'
import type { PhotoRef } from './new-images-model'

type KeyOf = (tenantId: string, userId: string) => string
type Person = string | null
const now = (): Person => getSession().userId
/** A form or a save that ends late still keeps things for the person who began it, unless they signed out or another person is here. */
const mayKeep = (person: Person) => {
  const s = getSession()
  return s.userId === person || (s.userId === null && s.endReason === 'expired')
}
const keyFor = (tenantId: string | null, person: Person, keyOf: KeyOf) => (tenantId && person && mayKeep(person) ? keyOf(tenantId, person) : null)
/** `person`: who it is for, when a form or save began with them. Null when nothing may be read or kept. */
export const draftKey = (tenantId: string | null, person = now()) => keyFor(tenantId, person, keptDraftKey)
export const unfinishedKey = (tenantId: string | null, person = now()) => keyFor(tenantId, person, keptSavesKey)

/** One try to create the product, noted before it is sent: its answer may never come back. */
export interface SaveAttempt {
  sku: string
  title: string
  category: string
  productType: string
  /** The product id sent with it (a Front that was in the store already). */
  id: string | null
  /** The server said the SKU was free just before. */
  wasFree: boolean
  /** This computer's clock, which may be wrong. */
  at: number
  /** The answers that were sent, to tell later changes from them. */
  sent: string
}

export interface GuidedDraft {
  values: GuidedValues
  savedAt: string
  /** Which draft this is, so photos chosen for it never join another one. */
  id: string
  /** Photos that were chosen; the files are gone after a reload. */
  photos: PhotoRef[]
  attempts: SaveAttempt[]
}

export type SavedProduct = Pick<Product, 'id' | 'sku' | 'title' | 'category' | 'created_at' | 'parent_product_id'>

/** A listing the person asked for and the server has not confirmed. */
export interface WriteLeft {
  marketplace: Marketplace
  key: string
}

/** Sizes that were ticked and that the product does not have yet. */
export interface SizesLeft {
  left: string[]
  /** The file that went out, word for word: sent again under its own key it is answered with the same job. */
  file: { text: string; key: string } | null
  /** The job that adds them. */
  job: { importId: string; jobId: string } | null
  /** Why a size was refused. */
  why: Record<string, string>
  /** Why none was added. */
  reason: string | null
  /** The listing was asked for without them: they are never sent after it. */
  closed: boolean
}

export interface UnfinishedSave {
  product: SavedProduct
  /** The answers as they were saved, shown but locked. */
  values: GuidedValues
  /** Photos the product does not have yet. */
  photos: PhotoRef[]
  /** The person pressed the button that writes. */
  asked: boolean
  writes: WriteLeft[]
  /** Null: none was ticked, or all are added. */
  sizes: SizesLeft | null
  /** The person went on to another product. Only its sizes still wait, for the product's own pages. */
  letGo?: true
}

/** The change one step makes to the note as it is now. */
export type NoteChange = (now: UnfinishedSave) => Partial<Omit<UnfinishedSave, 'letGo'>>

function read(key: string | null): unknown {
  if (!key) return null
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

/** False when the browser keeps nothing (blocked or full storage), or nobody is signed in. */
function write(key: string | null, value: object | null): boolean {
  if (!key) return false
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value))
    else localStorage.removeItem(key)
    return true
  } catch {
    return false
  }
}

const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
const answers = (v: unknown): GuidedValues | null => {
  try {
    return v && typeof (v as GuidedValues).sku === 'string' ? reviveGuided(v as GuidedValues) : null
  } catch {
    return null
  }
}

/** A draft from before drafts named their person goes to the one who opens the form first, once. */
function takeOldDraft(tenantId: string | null, key: string | null): void {
  const old = tenantId && read(oldDraftKey(tenantId))
  if (!key || !old) return
  if (read(key) || write(key, old)) write(oldDraftKey(tenantId), null)
}

export function readDraft(tenantId: string | null, person = now()): GuidedDraft | null {
  const key = draftKey(tenantId, person)
  takeOldDraft(tenantId, key)
  const d = read(key) as Partial<Record<keyof GuidedDraft, unknown>> | null
  const values = answers(d?.values)
  if (!d || !values || typeof d.savedAt !== 'string' || !d.savedAt) return null
  // A draft from before it had an id goes by the time it was kept.
  return { values, savedAt: d.savedAt, id: typeof d.id === 'string' && d.id ? d.id : d.savedAt, photos: list(d.photos), attempts: list(d.attempts) }
}

/** Keep the draft, or remove it when it holds nothing. Returns when it was kept, or null. */
export function writeDraft(tenantId: string | null, draft: Omit<GuidedDraft, 'savedAt'> | null, person = now()): string | null {
  const key = draftKey(tenantId, person)
  if (!draft || (isEmptyGuided(draft.values) && !draft.photos.length)) {
    write(key, null)
    return null
  }
  const savedAt = new Date().toISOString()
  return write(key, { ...draft, savedAt }) ? savedAt : null
}

function sizesLeft(raw: unknown): SizesLeft | null {
  const s = raw as Partial<SizesLeft> | null | undefined
  const left = list<unknown>(s?.left).filter((z): z is string => typeof z === 'string')
  if (!s || !left.length) return null
  return { left, file: s.file ?? null, job: s.job ?? null, why: s.why ?? {}, reason: s.reason ?? null, closed: s.closed === true }
}

const somethingLeft = (n: UnfinishedSave) => n.photos.length > 0 || n.writes.length > 0 || !!n.sizes?.left.length

/** Every note of the brand, the newest last. */
const readNotes = (tenantId: string | null, person = now()): UnfinishedSave[] =>
  list<Partial<Record<keyof UnfinishedSave, unknown>> | null>(read(unfinishedKey(tenantId, person))).flatMap((d) => {
    const values = answers(d?.values)
    const product = d?.product as SavedProduct | undefined
    if (!d || !values || typeof product?.id !== 'string') return []
    return [{ product, values, photos: list(d.photos), asked: d.asked === true, writes: list(d.writes), sizes: sizesLeft(d.sizes), ...(d.letGo === true ? { letGo: true as const } : {}) }]
  })

const writeNotes = (tenantId: string | null, notes: readonly UnfinishedSave[], person = now()) => {
  const key = unfinishedKey(tenantId, person)
  // When each note began: it is stored with the note and is nobody's business but `dropOldKeptForms`.
  const began = new Map(list<{ product?: { id?: unknown }; at?: unknown } | null>(read(key)).map((n) => [n?.product?.id, n?.at]))
  const kept = notes.filter((n) => !n.letGo || somethingLeft(n)).map((n) => ({ ...n, at: began.get(n.product.id) ?? Date.now() }))
  write(key, kept.length ? kept : null)
}

/** What is left to do for this product; with no product named, for the one the form goes on with. */
export function readUnfinished(tenantId: string | null, productId?: string): UnfinishedSave | null {
  return readNotes(tenantId).findLast((n) => (productId === undefined ? !n.letGo : n.product.id === productId) && somethingLeft(n)) ?? null
}

/** So the notes of products that were let go never fill the browser. */
const MOST_NOTES = 50

/** The product was just saved: its note begins, also when nothing is left yet. Older notes that are done go. */
export function writeUnfinished(tenantId: string | null, save: UnfinishedSave, person = now()): void {
  writeNotes(tenantId, [...readNotes(tenantId, person).filter((n) => somethingLeft(n) && n.product.id !== save.product.id), save].slice(-MOST_NOTES), person)
}

/** Change the note of this product as it is stored now. Null, and nothing is written: it was let go, or was never kept. */
export function changeUnfinished(tenantId: string | null, productId: string, change: NoteChange, person = now()): UnfinishedSave | null {
  const notes = readNotes(tenantId, person)
  const note = notes.find((n) => n.product.id === productId && !n.letGo)
  if (!note) return null
  const next = { ...note, ...change(note) }
  writeNotes(tenantId, notes.map((n) => (n === note ? next : n)), person)
  return next
}

/** Of the answers, what the page for sizes needs (./sizes-model.ts `asVariants`): no price, no maker, no text. */
const forSizes = ({ sku, title, category, productType, sizes, barcode }: GuidedValues): GuidedValues => ({
  ...emptyGuided(),
  sku,
  title,
  category,
  productType,
  sizes,
  barcode: { ...barcode, value: '' },
})

/** The person moves on. Sizes that were ticked and not added stay known, for the product's own pages. */
export function letGoUnfinished(tenantId: string | null, productId: string, person = now()): void {
  writeNotes(
    tenantId,
    readNotes(tenantId, person).flatMap((n) => (n.product.id !== productId ? [n] : n.sizes && !n.sizes.closed ? [{ ...n, values: forSizes(n.values), photos: [], writes: [], letGo: true as const }] : [])),
    person,
  )
}

export function newAttempt(values: GuidedValues, { id, wasFree }: { id: string | null; wasFree: boolean }): SaveAttempt {
  return {
    sku: values.sku.trim(),
    title: values.title.trim(),
    category: values.category.trim(),
    productType: values.category === OTHER_CLOTHING ? shortForm(values.productType) : '',
    id,
    wasFree,
    at: Date.now(),
    sent: JSON.stringify(toProductCreate(values)),
  }
}

/**
 * The try that made this product, or null: then the SKU is someone else's and the person needs another.
 * Sure when the id is the one that was sent. Else the name and the type must match, and the SKU was free just
 * before that try; when the server could not say so, the product must be newer than the try.
 */
export function madeBy(product: Pick<Product, 'id' | 'sku' | 'title' | 'category' | 'product_type' | 'created_at'>, attempts: readonly SaveAttempt[]): SaveAttempt | null {
  return (
    attempts.find((a) => {
      if (a.sku !== product.sku) return false
      if (a.id && a.id === product.id) return true
      // Saved with no type: the product has none, or the one Kuinn found for it since.
      const sameType = !a.category || (a.category === product.category && (a.category !== OTHER_CLOTHING || a.productType === product.product_type))
      return a.title === product.title && sameType && (a.wasFree || Date.parse(product.created_at) >= a.at - 5_000)
    }) ?? null
  )
}

/** The answers of a saved product, with the type it has now: one chosen on its own page counts here too. */
export function withType(values: GuidedValues, p: Pick<Product, 'category' | 'product_type'>): GuidedValues {
  if (!p.category || p.category === values.category) return values
  return { ...values, category: p.category, productType: p.category === OTHER_CLOTHING ? (p.product_type ?? '') : '', kuinnSuggests: false, notListed: false }
}

/** The answers changed after that try was sent, so the saved product does not have the changes. */
export const changedSince = (attempt: SaveAttempt, values: GuidedValues) => attempt.sent !== JSON.stringify(toProductCreate(values))

/** The page for sizes and colours has saved this product's sizes itself: they are not left to do any more. */
export function dropSizesLeft(tenantId: string | null, productId: string): void {
  writeNotes(tenantId, readNotes(tenantId).map((n) => (n.product.id === productId ? { ...n, sizes: null } : n)))
}
