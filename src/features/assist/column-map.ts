/**
 * SI14 spreadsheet column map: the seller checks how each header was matched before any row is
 * processed. Contract (backend services/imports/column_maps.py):
 *   POST /imports/column-maps {headers}          201 ready | 202 mapping (Kuinn maps the leftovers)
 *   GET  /imports/column-maps/{map_id}           poll while `mapping`
 *   POST /imports/column-maps/{map_id}/confirm   {mappings:[{position, key|null}]}, from ready|failed
 *   POST /products/bulk  `column_map_id`          applies the confirmed map before the header check
 * A backend without these routes answers 404 or 405: the upload then works exactly as before.
 * The routes have no switch of their own (only `COLUMN_MAP_AI_ENABLED` for the leftovers), so the
 * review shows when a column was matched by more than its exact name (`columnReviewOn`). A sheet of
 * exact names keeps today's read-only table and name matching, and no `column_map_id` is sent.
 * Sample cells are never sent: the review needs only the headers.
 */
import { useMutation, useQuery } from '@tanstack/react-query'
import { api, unwrap } from '@/api/client'
import { idempotencyHeader, newIdempotencyKey } from '@/api/idempotency'
import type { Schema } from '@/api/types'
import { COLUMN_ALIASES, COLUMN_GROUPS, type SheetPhotosOpt } from '@/features/imports/csv-template'
import { useKeys } from '@/lib/query-keys'

export type ColumnMap = Schema<'ColumnMapOut'>
export type ColumnMapEntry = Schema<'ColumnMapEntry'>
export type MapMethod = ColumnMapEntry['method']

/** Below this a mapping is confirmed or changed by the seller first. */
export const REVIEW_BELOW = 0.8

export const METHOD_LABEL: Record<MapMethod, string> = {
  exact: 'Exact name',
  alias: 'Known name',
  fuzzy: 'Close match',
  ai: 'Kuinn',
  none: 'No match',
}

/** Our fields in the seller's words. The code stays the value that is sent, and the title on screen. */
const FIELD_LABEL: Record<string, string> = {
  seller_sku: 'Seller SKU',
  parent_style_id: 'Style SKU',
  style_number: 'Style number',
  product_name: 'Product name',
  brand_name: 'Brand',
  manufacturer_name: 'Manufacturer name',
  manufacturer_address: 'Manufacturer address',
  product_identifier_type: 'Barcode type',
  product_identifier: 'Barcode number',
  ean: 'EAN barcode',
  upc: 'UPC barcode',
  gtin: 'GTIN barcode',
  barcode: 'Barcode, any type',
  identifier_exemption: 'No barcode, Amazon exemption',
  gender: 'Audience',
  sub_category: 'Sub-category',
  color_name: 'Colour',
  normalized_color: 'Standard colour',
  size_name: 'Size',
  normalized_size: 'Standard size',
  fiber_composition: 'Fabric composition',
  mrp: 'MRP',
  consumer_care_email: 'Customer care email',
  consumer_care_phone: 'Customer care phone',
  hsn_code: 'HSN code',
  tax_rate: 'GST rate',
  package_length_cm: 'Package length in cm',
  package_breadth_cm: 'Package breadth in cm',
  package_height_cm: 'Package height in cm',
  main_image: 'Main photo link',
  additional_images: 'More photo links',
  size_chart: 'Size chart link',
  title: 'Listing title',
  description: 'Listing description',
  marketplace_sku: 'Marketplace SKU',
  marketplace_listing_id: 'Marketplace listing ID',
  live_url: 'Live link',
  // The backend may answer with another accepted name of a column: it reads as the column it fills.
  parent_sku: 'Style SKU',
  mrp_inr: 'MRP',
  price_inr: 'Selling price',
  weight_grams: 'Package weight in grams',
  package_weight_g: 'Package weight in grams',
}

/** A field with no label of its own still reads as words: "sleeve_length" → "Sleeve length". */
export function columnFieldLabel(key: string): string {
  const words = key.replace(/_+/g, ' ').trim()
  return FIELD_LABEL[key] ?? words.charAt(0).toUpperCase() + words.slice(1)
}

/** position -> chosen key; null means "don't import this column". */
export type Answers = Readonly<Record<number, string | null>>

/**
 * Whether the column review is on: the create answered `mapping` (Kuinn maps the leftovers), or a
 * column was matched by anything other than its exact name (a known name, a close match or Kuinn).
 * B18: a seller sheet whose headers all match known names ("SKU", "Colour", "GST") needs no Kuinn
 * call, and without the map the upload falls back to exact names and refuses the whole file.
 * A map of exact names only, or exact names plus unmatched ones, keeps today's read-only table.
 */
export const columnReviewOn = (m: Pick<ColumnMap, 'status' | 'mappings'>) =>
  m.status === 'mapping' || m.mappings.some((e) => e.method === 'ai' || e.method === 'alias' || e.method === 'fuzzy')

export const needsAnswer = (e: ColumnMapEntry) => e.needs_review || e.confidence < REVIEW_BELOW

export function resolvedKey(e: ColumnMapEntry, answers: Answers): string | null {
  return e.position in answers ? (answers[e.position] ?? null) : (e.key ?? null)
}

/** How many columns the import fills a field from. */
export const usedColumns = (map: Pick<ColumnMap, 'mappings'>, answers: Answers = {}) => map.mappings.filter((e) => resolvedKey(e, answers) !== null).length

/**
 * A column as the seller wrote it when the file is at hand in this browser ("Weight (g)"), else the
 * API's `header_shown`, which names a header it does not echo by its position ("column 18").
 */
export function headerText(entry: Pick<ColumnMapEntry, 'position' | 'header_shown'>, headers?: readonly string[]): string {
  const own = headers?.[entry.position - 1]?.replace(/^\uFEFF/, '').trim()
  return own || entry.header_shown
}

/** Columns that still wait for the seller. */
export function unanswered(map: Pick<ColumnMap, 'mappings'>, answers: Answers): ColumnMapEntry[] {
  return map.mappings.filter((e) => needsAnswer(e) && !(e.position in answers))
}

/** The column a key fills: two accepted names of one column ("mrp_inr", "mrp") are the same field. */
const filledColumn = (key: string) => COLUMN_ALIASES.find((a) => a.alias === key)?.column ?? key

/** Positions whose field another column already fills (the backend refuses two columns per field). */
export function duplicatePositions(map: Pick<ColumnMap, 'mappings'>, answers: Answers): Set<number> {
  const by = new Map<string, number[]>()
  for (const e of map.mappings) {
    const key = resolvedKey(e, answers)
    if (!key) continue
    const column = filledColumn(key)
    by.set(column, [...(by.get(column) ?? []), e.position])
  }
  return new Set([...by.values()].filter((p) => p.length > 1).flat())
}

export function confirmBody(map: Pick<ColumnMap, 'mappings'>, answers: Answers): Schema<'ColumnMapConfirm'> {
  return { mappings: map.mappings.map((e) => ({ position: e.position, key: resolvedKey(e, answers) })) }
}

/**
 * The fields a column may fill, in the template's order. The photo link columns (main_image,
 * additional_images) only while their photos are downloaded (G2 sheet photos on).
 */
export function fieldChoices({ sheetPhotos = false }: SheetPhotosOpt = {}): readonly string[] {
  return [...new Set(COLUMN_GROUPS.filter((g) => !g.notStored && (sheetPhotos || !g.photoLinks)).flatMap((g) => g.columns))]
}

/** The fields a column may fill while sheet photos are off. */
export const FIELD_CHOICES: readonly string[] = fieldChoices()

/** The backend takes 1 to 200 headers of 1 to 120 characters, distinct once trimmed and lower-cased. */
export function mappableHeaders(headers: readonly string[]): boolean {
  if (headers.length < 1 || headers.length > 200) return false
  const norm = headers.map((h) => h.replace(/^﻿/, '').trim().toLowerCase())
  return norm.every((h, i) => h.length >= 1 && headers[i]!.length <= 120) && new Set(norm).size === norm.length
}

export function useCreateColumnMap() {
  return useMutation({
    meta: { toast: false },
    mutationFn: (headers: string[]) =>
      unwrap(api.POST('/imports/column-maps', { params: { header: idempotencyHeader(newIdempotencyKey()) }, body: { headers } })),
  })
}

const POLL_MS = 1500

/** The map, read again while Kuinn maps the leftovers. */
export function useColumnMap(seed: ColumnMap | null) {
  const keys = useKeys()
  return useQuery({
    queryKey: [...keys.imports.all(), 'column-map', seed?.id ?? null] as const,
    queryFn: () => unwrap(api.GET('/imports/column-maps/{map_id}', { params: { path: { map_id: seed!.id } } })),
    enabled: !!seed,
    initialData: seed ?? undefined,
    refetchInterval: (q) => (q.state.data?.status === 'mapping' ? POLL_MS : false),
    staleTime: Infinity,
  })
}

export function useConfirmColumnMap() {
  return useMutation({
    meta: { toast: false },
    mutationFn: ({ id, body, key }: { id: string; body: Schema<'ColumnMapConfirm'>; key: string }) =>
      unwrap(
        api.POST('/imports/column-maps/{map_id}/confirm', {
          params: { path: { map_id: id }, header: idempotencyHeader(key) },
          body,
        }),
      ),
  })
}
