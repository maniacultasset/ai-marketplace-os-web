/**
 * The photo check before a product is saved, pure part.
 * Contract:
 *   POST /catalog/photo-checks  (product:import, Idempotency-Key)  {form_id, storage_key, title, category, colour, product_type?}
 *     202 {check_id, status: queued}; 200 with the earlier answer of the same photo, colour and type, or
 *     {status: unavailable} when no check can run
 *   GET  /catalog/photo-checks/{check_id}  {status: queued|checked|unavailable|failed, photo_match}
 * The question it asks is the one the saved product would ask (@/features/products/photo-clash.ts), so the
 * words and the answers are the same. Anything but a finished check that says `mismatch` says nothing.
 */
import type { Schema } from '@/api/types'
import type { Product } from '@/features/products/api'
import { OTHER_CLOTHING, ownWordsProblem, shortForm } from '@/features/products/own-words'
import { openClash, type PhotoClash } from '@/features/products/photo-clash'

export type DraftCheck = Schema<'PhotoCheckOut'>

/** The details one check is about. A new name alone is another check only while the product is in question: the server says when. */
export interface CheckedDetails {
  category: string
  /** The seller's own words: with `other_clothing` they are the type the photo is checked to be. */
  productType?: string
  colour: string
}

export interface DraftAsk extends CheckedDetails {
  /** The Front in the store: one key is one file. */
  storageKey: string
  title: string
}

/** What was asked, and its answer; null when none came. */
export interface DraftAnswer {
  asked: DraftAsk
  check: DraftCheck | null
}

/** The person kept the photo on the form: which check asked, and about what. It counts for these details only. */
export interface KeptCheck extends CheckedDetails {
  checkId: string
}

/** How often a running check is read, and when the form stops waiting for it. */
export const CHECK_POLL_MS = 2000
export const CHECK_WAIT_MS = 90_000
/** How long the button that writes waits for a check that runs. The save goes ahead then, and the check before writing asks. */
export const WRITE_WAIT_MS = 10_000

export const sameColour = (colour: string) => colour.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()

/** The own words as the server gets them; null with a type from the list, which needs none. */
export const wordsToCheck = (d: Pick<CheckedDetails, 'category' | 'productType'>) => (d.category.trim() === OTHER_CLOTHING ? shortForm(d.productType ?? '') : null)

/** What the photo is checked to be; '' while there is nothing to check it against. */
export function typeToCheck(d: Pick<CheckedDetails, 'category' | 'productType'>): string {
  const words = wordsToCheck(d)
  if (words === null) return d.category.trim()
  return ownWordsProblem(d.productType ?? '') ? '' : words
}

export const sameDetails = (a: CheckedDetails, b: CheckedDetails) => typeToCheck(a) === typeToCheck(b) && sameColour(a.colour) === sameColour(b.colour)

type Photo = NonNullable<Product['image_details']>[number]

/** The question of this answer, or null. */
export function draftClash(answer: DraftAnswer | null | undefined): PhotoClash | null {
  const { asked, check } = answer ?? {}
  if (!asked || check?.status !== 'checked' || !check.photo_match) return null
  const front = { image_id: check.check_id ?? asked.storageKey, slot: 'main', role: null, colourway_id: null, photo_match: check.photo_match } as Photo
  return openClash({ title: asked.title, category: asked.category, parent_product_id: null, colourways: [], attributes: { color: asked.colour }, image_details: [front] })
}
