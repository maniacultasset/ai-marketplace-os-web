/**
 * The photo and the typed details must agree before Kuinn writes: when they clash, and what is said then. Pure.
 *
 * An open clash is a `photo_match` that says `mismatch` and that nobody kept, on a photo the listing starts
 * from: a Front (each colour has its own), or any product photo while there is no Front. The server refuses to
 * write on the same rule (409 IMAGE_NON_COMPLIANT), so a question here is one the server would stop at too.
 * Every other photo keeps its own note (@/features/analytics-images/images/photo-match): it holds back the
 * approval, never the writing. `unsure` never stops anything.
 *
 * A check of a colour that the name gave, on a product whose name no longer gives it, asks nothing: the server
 * checks the photo again with the next request for a listing, so that request must go out (`openClashes`).
 *
 * The question is about the product when the photo may show another product, else about the colour. Keeping a
 * photo keeps it for both, so the product is asked about first and nobody keeps a wrong product by its colour.
 */
import type { Schema } from '@/api/types'
import { imageLabel } from '@/features/analytics-images/images/report'
import type { Product } from './api'
import { coloursFor } from './colours'
import { OTHER_CLOTHING } from './own-words'

type Photo = NonNullable<Product['image_details']>[number]
type PhotoMatch = Schema<'PhotoMatchOut'>
type WithPhotos = { image_details?: readonly Photo[] }

/** Below this score the check says the photo is of something else: the lower band of the photo check. */
const MISMATCH_BELOW = 0.3

/* ---------------------------------------------------------------------------- Colour words */

/**
 * The colours a photo or a name may hold, also those Kuinn does not offer (./colours), and the kinds each
 * belongs to. Two colours that share a kind may be the same shade in other words.
 */
const KINDS = {
  Black: ['black'],
  Charcoal: ['black', 'grey'],
  Grey: ['grey'],
  Silver: ['grey'],
  White: ['white'],
  'Off White': ['white', 'beige'],
  Cream: ['white', 'beige', 'yellow'],
  Beige: ['beige', 'brown'],
  Brown: ['brown'],
  Rust: ['brown', 'orange', 'red'],
  'Navy Blue': ['blue'],
  Blue: ['blue'],
  'Sky Blue': ['blue'],
  Indigo: ['blue', 'purple'],
  Teal: ['blue', 'green'],
  Turquoise: ['blue', 'green'],
  Green: ['green'],
  Olive: ['green'],
  Mint: ['green'],
  Yellow: ['yellow'],
  Mustard: ['yellow', 'brown'],
  Gold: ['yellow'],
  Orange: ['orange'],
  Peach: ['orange', 'pink'],
  Coral: ['orange', 'pink', 'red'],
  Red: ['red'],
  Maroon: ['red', 'brown'],
  Pink: ['pink'],
  Magenta: ['pink', 'purple'],
  Purple: ['purple'],
  Lavender: ['purple'],
  Multicolour: [],
} satisfies Record<string, readonly string[]>
type Colour = keyof typeof KINDS
const kindsOf = (c: Colour): readonly string[] => KINDS[c]

/** Other words for the same colours, as the server reads them. */
const SAME: Record<string, Colour> = {
  navy: 'Navy Blue',
  'dark blue': 'Navy Blue',
  gray: 'Grey',
  offwhite: 'Off White',
  wine: 'Maroon',
  burgundy: 'Maroon',
  golden: 'Gold',
  multi: 'Multicolour',
  multicolor: 'Multicolour',
  'multi colour': 'Multicolour',
  'multi color': 'Multicolour',
  violet: 'Purple',
  'mustard yellow': 'Mustard',
}

/** Lower case, with every dash and underscore as a space. */
const fold = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\p{Pd}_\u2212]/gu, ' ').replace(/\s+/g, ' ').trim()

const BY_WORD = new Map<string, Colour>([...(Object.keys(KINDS) as Colour[]).map((c) => [fold(c), c] as const), ...Object.entries(SAME)])
/** The longest first, so "navy blue" is one colour and never also "blue". */
const ANY_COLOUR = new RegExp(`(?:^|[^\\p{L}\\p{N}])(${[...BY_WORD.keys()].sort((a, b) => b.length - a.length).join('|')})(?![\\p{L}\\p{N}])`, 'gu')

/** The one colour a text holds; null when it holds none, or more than one. */
export function oneColourIn(text: string | null | undefined): Colour | null {
  const found = new Set([...fold(text ?? '').matchAll(ANY_COLOUR)].map((m) => BY_WORD.get(m[1]!)!))
  return found.size === 1 ? [...found][0]! : null
}

/**
 * The colour the server takes from a name when there is no Colour answer. It reads word by word, so "navy/blue" is
 * navy blue, and "multi" alone is no colour ("multi pocket").
 */
export function colourOfName(title: string): Colour | null {
  const words = fold(title).split(/[^\p{L}\p{N}]+/u)
  return oneColourIn(words.filter((w, i) => w !== 'multi' || /^colou?r$/.test(words[i + 1] ?? '')).join(' '))
}

/**
 * The name and the Colour answer say different colours: seen before anything is saved, with no photo. Null when
 * either holds no colour, or more than one, and when they are of one kind ("Navy" and "Blue").
 */
export function nameAgainstColour(title: string, colour: string | null | undefined): string | null {
  const [inName, answer] = [oneColourIn(title), oneColourIn(colour)]
  if (!inName || !answer || inName === answer) return null
  // Many colours at once agree with any one of them.
  const [a, b] = [kindsOf(inName), kindsOf(answer)]
  if (!a.length || !b.length || a.some((k) => b.includes(k))) return null
  return `The name says ${inName}. Colour says ${answer}.`
}

/* ---------------------------------------------------------------------------------- The rule */

export interface PhotoClash {
  imageId: string
  /** Where the photo sits, so another one can take its place. */
  slot: Photo['slot']
  role: Photo['role']
  colourwayId: string | null
  /** "Front", "Back": which photo is asked about. */
  photo: string
  about: 'colour' | 'product'
  /** The colour it was checked against, in the seller's words. */
  typed: string | null
  seen: string | null
  reason: string | null
  /** The Colour to change to; null when the photo does not say one clearly, Kuinn does not offer it for the category, or the colour is not the product's own. */
  changeTo: string | null
  /** The field that says it, for the product editor; null when no field does (one of several colours). */
  field: 'color' | 'title' | null
  /** When it was checked: a later check is another question. */
  checkedAt: string | null
}

/** The photos whose check may stop the writing. */
export function askedPhotos(p: WithPhotos | null | undefined): Photo[] {
  const all = p?.image_details ?? []
  const fronts = all.filter((d) => d.slot === 'main')
  return fronts.length ? fronts : all.filter((d) => d.slot === 'secondary' || d.slot === 'lifestyle')
}

type Asked = WithPhotos & Partial<Pick<Product, 'attributes' | 'category' | 'parent_product_id' | 'title'>> & { colourways?: readonly unknown[] }

/** The Colour answer is the colour that was checked. */
const isColourAnswer = (p: Asked, typed: string) => typeof p.attributes?.color === 'string' && fold(p.attributes.color) === fold(typed)

/** One press must not save a colour that a marketplace refuses for the category. */
const offered = (p: Asked, colour: string) => p.category === OTHER_CLOTHING || coloursFor(p.category ?? '').includes(colour)

/** The colour that was checked came from the name, and the name does not give it any more. In doubt, no. */
function nameChangedSince(p: Asked, d: Photo, typed: string | null): boolean {
  if (!typed || typeof p.title !== 'string' || d.colourway_id || p.colourways?.length || isColourAnswer(p, typed)) return false
  // The server writes a colour from a name as its own word for it; any other text was typed.
  const checked = oneColourIn(typed)
  return checked !== null && fold(checked) === fold(typed) && colourOfName(p.title) !== checked
}

function clashOf(p: Asked, d: Photo, m: PhotoMatch): PhotoClash {
  const typed = m.colour?.trim() || null
  const seen = m.seen_colour?.trim() || null
  const low = (score: number | null | undefined) => typeof score === 'number' && score < MISMATCH_BELOW
  const about = typed && low(m.colour_match) && !low(m.product_match) && !(seen && fold(seen) === fold(typed)) ? 'colour' : 'product'
  // A colour that came from the name, or from one of several colours, is not changed by the Colour answer.
  const own = !!typed && isColourAnswer(p, typed) && !p.colourways?.length && !p.parent_product_id
  const colour = oneColourIn(seen)
  return {
    imageId: d.image_id,
    slot: d.slot,
    role: d.role ?? null,
    colourwayId: d.colourway_id ?? null,
    photo: imageLabel(d.slot, d.role ?? null),
    about,
    typed,
    seen,
    reason: m.reason?.trim() || null,
    changeTo: about === 'colour' && own && colour && fold(colour) !== fold(typed ?? '') && offered(p, colour) ? colour : null,
    field: about === 'product' ? 'title' : own ? 'color' : d.colourway_id ? null : 'title',
    checkedAt: m.checked_at ?? null,
  }
}

const clashesOf = (p: Asked, counts: (d: Photo, m: PhotoMatch) => boolean): PhotoClash[] =>
  askedPhotos(p).flatMap((d) => (d.photo_match?.status === 'mismatch' && !d.photo_match.kept && counts(d, d.photo_match) ? [clashOf(p, d, d.photo_match)] : []))

/** Every question that holds back the writing, in the order of the photos. */
export const openClashes = (p: Asked | null | undefined): PhotoClash[] => (p ? clashesOf(p, (d, m) => !nameChangedSince(p, d, m.colour?.trim() || null)) : [])

export const openClash = (p: Asked | null | undefined): PhotoClash | null => openClashes(p)[0] ?? null

/** Also the ones about a name that was changed since: the server refuses on them while it could not check again. */
export const storedClashes = (p: Asked | null | undefined): PhotoClash[] => (p ? clashesOf(p, () => true) : [])

export const storedClash = (p: Asked | null | undefined): PhotoClash | null => storedClashes(p)[0] ?? null

/** Still the question that was shown: the same photo, checked against the same words. */
export const sameClash = (a: PhotoClash, b: PhotoClash) =>
  a.imageId === b.imageId && a.about === b.about && a.typed === b.typed && a.seen === b.seen && a.checkedAt === b.checkedAt

/** No upload check of any photo and no photo match of an asked one is running. No photos yet is not settled. */
export function photosSettled(p: WithPhotos): boolean {
  const all = p.image_details ?? []
  return all.length > 0 && !all.some((d) => d.compliance_status === 'pending') && !askedPhotos(p).some((d) => d.photo_match?.status === 'checking')
}

/** An asked photo has no match yet. It is queued a moment after the upload checks, so this may still change. */
export const matchMayCome = (p: WithPhotos): boolean => askedPhotos(p).some((d) => !d.photo_match)

/** The check of an asked photo ended without an answer. */
export const matchFailed = (p: WithPhotos | null | undefined): boolean => askedPhotos(p).some((d) => d.photo_match?.status === 'failed')

/* --------------------------------------------------------------------------------- The words */

/** The check gave no answer. Writing goes on. */
export const NOT_CHECKED = 'Kuinn could not check this photo against your details.'

export interface ClashWords {
  title: string
  /** What the photo check saw. */
  detail: string | null
  keep: string
  /** Null: there is no colour to change to with one press. */
  change: string | null
}

export function clashWords(c: PhotoClash): ClashWords {
  if (c.about === 'colour') {
    return {
      title: c.seen ? `Your photo looks ${c.seen.toLowerCase()}. You wrote ${c.typed}.` : `Your photo may be another colour. You wrote ${c.typed}.`,
      detail: null,
      keep: `Keep ${c.typed}`,
      change: c.changeTo ? `Change colour to ${c.changeTo}` : null,
    }
  }
  return { title: 'This photo may not show your product.', detail: c.reason, keep: 'Keep this photo', change: null }
}
