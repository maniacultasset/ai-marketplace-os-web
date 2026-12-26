/**
 * Import row errors in the seller's words. The backend's row messages are written for developers
 * and name CSV column keys ("selling_price is above mrp"); the API and the full report keep them.
 * Here they read as plain sentences, and warnings (for example "no image URL") are not problems:
 * they are notes (`rowNotes`), shown apart and softer.
 */
import type { Schema } from '@/api/types'
import { sentenceCase } from '@/features/listing-flow/format'

type RowError = { error_code: string; message: string; severity?: string | null }
export type PhotoLink = Schema<'PhotoLinkResult'>

const ACRONYM: Record<string, string> = { mrp: 'MRP', sku: 'SKU', hsn: 'HSN', gtin: 'GTIN', ean: 'EAN', upc: 'UPC', url: 'URL', urls: 'URLs', id: 'ID' }

const COLUMN_WORDS: Record<string, string> = {
  seller_sku: 'SKU',
  parent_style_id: 'style',
  product_identifier: 'barcode',
  product_name: 'product name',
  country_of_origin: 'country of origin',
  package_weight_g: 'package weight (grams)',
  tax_rate: 'GST rate',
}

/** "selling_price" → "selling price", "mrp" → "MRP". */
function words(text: string): string {
  return text
    .replace(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g, (k) => COLUMN_WORDS[k] ?? k.replace(/_/g, ' '))
    .replace(/\b(mrp|sku|hsn|gtin|ean|upc|urls?|id)\b/gi, (w) => ACRONYM[w.toLowerCase()] ?? w)
}

/** Where the server starts to say what to type in the cell (services/imports/row_model.py `category_hint`). */
const TO_TYPE = / (?:Did you mean |Write other_clothing )/

/** The sentence in words, but what to type stays a code: the sheet accepts nothing else. */
function rowWords(message: string): string {
  const at = message.search(TO_TYPE)
  return at < 0 ? words(message) : words(message.slice(0, at)) + message.slice(at)
}

const KNOWN: { test: (e: RowError) => boolean; text: string }[] = [
  { test: (e) => e.error_code === 'PRICE_ABOVE_MRP', text: 'Selling price is above the MRP.' },
  { test: (e) => /^country_of_origin\b/.test(e.message), text: 'Country of origin: use a two-letter code like IN.' },
  { test: (e) => /^(?:barcode|product_identifier)\b.*\b8, 12, 13 or 14 digits/.test(e.message), text: 'Barcode must be 8, 12, 13 or 14 digits.' },
  { test: (e) => /family needs size_name or color_name/.test(e.message), text: 'Each size or colour in a style needs a size or colour name.' },
  { test: (e) => /^product_name differs from the rest of its parent_style_id family/.test(e.message), text: 'Product name must match the rest of its style.' },
  { test: (e) => /^package_weight needs a unit/.test(e.message), text: 'Package weight needs a unit (450 g or 0.45 kg), or use the package_weight_g column for whole grams.' },
  { test: (e) => /^package_weight_g must be whole grams/.test(e.message), text: 'Package weight in grams must be a whole number, like 500, with no unit.' },
  {
    test: (e) => e.error_code === 'DUPLICATE_SKU_IN_FILE' || /^seller_sku repeats an earlier row/.test(e.message),
    text: 'This SKU is already on an earlier row of the file. Give this row its own SKU.',
  },
  { test: (e) => /^no image URL/.test(e.message), text: 'No photo yet. Add photos on the product’s Photos tab.' },
  {
    test: (e) => /^tax_rate is not a GST rate/.test(e.message),
    text: 'The GST rate is not one of the GST rates (0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28 or 40), so it was not saved. Set the GST rate on the product.',
  },
  {
    test: (e) => /^fiber_composition has no percents/.test(e.message),
    text: 'The fabric composition has no percents (like 60% cotton, 40% viscose), so it was not saved. Add it on the product.',
  },
]

/** With photos read from the file (G2), a row with no photo link says so, and where to add photos. */
const NO_PHOTO_LINK = 'No photo link in the file. Add photos on the product’s Photos tab.'

/**
 * A row error as a plain sentence. `sheetPhotos`: photos are downloaded from the file's photo
 * links (GET /tenants/me `capabilities.sheet_photos_enabled`).
 */
export function plainRowError(e: RowError, opts: { sheetPhotos?: boolean } = {}): string {
  if (opts.sheetPhotos && /^no image URL/.test(e.message)) return NO_PHOTO_LINK
  return KNOWN.find((k) => k.test(e))?.text ?? sentenceCase(rowWords(e.message))
}

/** What a saved photo became, from its live `view`. */
export const PHOTO_VIEW_WORDS: Record<NonNullable<PhotoLink['view']>, string> = {
  front: 'Front',
  back: 'Back',
  close_up: 'Close-up',
  lifestyle: 'Lifestyle',
  size_chart: 'Size chart',
  packaging_label: 'Packaging label',
  extra: 'an extra photo',
}

/** One photo link's state in a few words, no "Photo N" prefix. Failed and skipped links use the server's sentence. */
export function photoLinkStatus(link: Pick<PhotoLink, 'status' | 'view' | 'message'>): string {
  switch (link.status) {
    case 'queued':
      return 'Waiting to download'
    case 'downloading':
      return 'Downloading'
    case 'saved':
      return link.view ? `Saved as ${PHOTO_VIEW_WORDS[link.view]}` : (link.message ?? 'Saved')
    case 'failed':
      return link.message ?? 'It could not be downloaded.'
    case 'skipped':
      return link.message ?? 'It was not downloaded.'
  }
}

/**
 * "Photo 2: The link returned 404. Check the link is right and public." The server's sentence is
 * used as it comes, never the problem code; a waiting link reads "Photo 2: waiting to download".
 */
export function photoLinkText(link: Pick<PhotoLink, 'position' | 'status' | 'view' | 'message'>): string {
  const status = photoLinkStatus(link)
  const text = link.status === 'queued' || link.status === 'downloading' ? status.toLowerCase() : status
  return `Photo ${link.position}: ${text}`
}

/** Links that still download (queued or downloading). */
export const isPhotoWaiting = (link: Pick<PhotoLink, 'status'>) => link.status === 'queued' || link.status === 'downloading'
/** Links that did not become a photo (failed, or skipped). */
export const isPhotoProblem = (link: Pick<PhotoLink, 'status'>) => link.status === 'failed' || link.status === 'skipped'

/** The row's problems only: warnings are left out. */
export function rowProblems<E extends RowError>(errors: readonly E[] | null | undefined): E[] {
  return (errors ?? []).filter((e) => e.severity !== 'warning')
}

/** The row's notes: warnings, which never stop the row ("no image URL"). */
export function rowNotes<E extends RowError>(errors: readonly E[] | null | undefined): E[] {
  return (errors ?? []).filter((e) => e.severity === 'warning')
}
