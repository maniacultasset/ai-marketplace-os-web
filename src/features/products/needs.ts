/**
 * SI12 "Needed" chips: what each marketplace needs before it accepts a listing of a category.
 *
 *   GET /catalog/requirements?category=  (tenant:read)  {category, amazon: [key], flipkart: [key]}
 *
 * Every entry is an attribute-dictionary key. A field shows "Flipkart needs this" (or "Amazon and
 * Flipkart need this") only while it is empty, and only for the marketplaces the seller ticked in
 * "Sell on". Keys with no field on our forms are not counted: the seller could not fill them here,
 * so the count would not be true. Client item 15: `product_dimensions` (the lamp templates) is the
 * "Product itself" size now, so it counts.
 */
import { V1_MARKETPLACES, type V1Marketplace } from '@/components/la/marketplace'
import { useQuery } from '@tanstack/react-query'
import { api, unwrap } from '@/api/client'
import type { Schema } from '@/api/types'
import { useKeys } from '@/lib/query-keys'
import { fromPackageOut, packageHasSize, packageHasWeight } from './seller-fields'
import { isStyleCategory, ownStyleFacts, styleFilled } from './style'

export type Requirements = Schema<'RequirementsOut'>
export type Marketplace = Schema<'Marketplace'>

/** A form field and the dictionary keys that make it needed. */
export interface NeedField {
  id: NeedFieldId
  label: string
  keys: readonly string[]
}

export type NeedFieldId =
  | 'brand_name'
  | 'gender'
  | 'identifier'
  | 'fabric_type'
  | 'color'
  | 'mrp'
  | 'selling_price'
  | 'hsn_code'
  | 'package_size'
  | 'package_weight'
  | 'product_size'
  | 'country_of_origin'
  | 'manufacturer'
  | 'size_chart'
  | 'style'

/** In form order. */
export const NEED_FIELDS: readonly NeedField[] = [
  { id: 'brand_name', label: 'Brand', keys: ['brand_name'] },
  { id: 'identifier', label: 'Barcode', keys: ['identifier'] },
  { id: 'gender', label: 'Audience', keys: ['gender'] },
  { id: 'fabric_type', label: 'Fabric type', keys: ['fabric_type'] },
  { id: 'color', label: 'Colour', keys: ['color'] },
  { id: 'style', label: 'Style', keys: ['style'] },
  { id: 'mrp', label: 'MRP', keys: ['mrp'] },
  { id: 'selling_price', label: 'Selling price', keys: ['selling_price'] },
  { id: 'hsn_code', label: 'HSN code', keys: ['hsn_code'] },
  { id: 'package_size', label: 'Package size', keys: ['package_dimensions'] },
  { id: 'package_weight', label: 'Package weight', keys: ['package_weight'] },
  { id: 'product_size', label: 'Product size', keys: ['product_dimensions'] },
  { id: 'country_of_origin', label: 'Country of origin', keys: ['country_of_origin'] },
  { id: 'manufacturer', label: 'Manufacturer', keys: ['manufacturer'] },
  // Feedback 8: the backend names `size_measurements` where the category's checklist needs a chart.
  { id: 'size_chart', label: 'Size chart', keys: ['size_measurements'] },
]

const NAME: Record<Marketplace, string> = { amazon: 'Amazon', flipkart: 'Flipkart', myntra: 'Myntra', meesho: 'Meesho', nykaa: 'Nykaa Fashion' }
/** The requirements answer names the V1 marketplaces only. */
const ORDER: readonly V1Marketplace[] = V1_MARKETPLACES

/**
 * Client feedback item 4: the backend's slug for "no category yet". It answers each marketplace's
 * facts and extras (brand, prices, barcode, package, country, manufacturer; Flipkart's HSN), the
 * needs known before any category, with empty template levels.
 */
export const NO_CATEGORY = 'uncategorized'

/**
 * The category to ask the requirements for (pure): the chosen one; while "Let Kuinn suggest" is on
 * and none is chosen yet, NO_CATEGORY, so the seller sees what is needed before saving. Accepting a
 * suggestion sets the category, which asks again for that category's needs.
 */
export function requirementsCategory(category: string | null | undefined, kuinnSuggests: boolean): string {
  const c = (category ?? '').trim()
  return c || (kuinnSuggests ? NO_CATEGORY : '')
}

/** GET /catalog/requirements for one category; off while no category is chosen. */
export function useRequirements(category: string | null | undefined) {
  const keys = useKeys()
  const c = (category ?? '').trim()
  return useQuery({
    queryKey: [...keys.all(), 'catalog', 'requirements', c] as const,
    queryFn: () => unwrap(api.GET('/catalog/requirements', { params: { query: { category: c } } })),
    enabled: c !== '',
    staleTime: 10 * 60_000,
  })
}

/** The marketplaces in `sellOn` that need `field`, in a fixed order. */
export function neededBy(field: NeedField, req: Requirements | null | undefined, sellOn: readonly Marketplace[]): Marketplace[] {
  if (!req) return []
  if (field.id === 'style') return styleNeededBy(req, sellOn)
  return ORDER.filter((m) => sellOn.includes(m) && field.keys.some((k) => (req[m] ?? []).includes(k)))
}

/**
 * Amazon's Style (18 Nov): needed when the answer lists `style` or its template level is
 * `required`. A backend that names neither yet falls back to the apparel categories, whose Amazon
 * template needs it; one that names it at another level wins.
 */
function styleNeededBy(req: Requirements, sellOn: readonly Marketplace[]): Marketplace[] {
  const named = (m: V1Marketplace) => (req[m] ?? []).includes('style') || req.levels?.[m]?.style != null
  const needs = (m: V1Marketplace) =>
    (req[m] ?? []).includes('style') || req.levels?.[m]?.style === 'required' || (m === 'amazon' && !named(m) && isStyleCategory(req.category))
  return ORDER.filter((m) => sellOn.includes(m) && needs(m))
}

/** "Flipkart needs this", "Amazon and Flipkart need this"; null when no ticked marketplace needs it. */
export function neededText(ms: readonly Marketplace[]): string | null {
  if (!ms.length) return null
  if (ms.length === 1) return `${NAME[ms[0]!]} needs this`
  return `${ms.map((m) => NAME[m]).join(' and ')} need this`
}

/** "Amazon", "Amazon and Flipkart", in a fixed order. */
export const marketplaceNames = (ms: readonly Marketplace[]) =>
  ORDER.filter((m) => ms.includes(m))
    .map((m) => NAME[m])
    .join(' and ')

/** The guided form's mark beside an empty field: "Needed for Amazon"; undefined when nobody needs it. */
export const neededForText = (ms: readonly Marketplace[]): string | undefined => (marketplaceNames(ms) ? `Needed for ${marketplaceNames(ms)}` : undefined)

/**
 * Client feedback item 10: the ticked marketplaces whose category template recommends `key`
 * (`levels`: `recommended`). Recommended never means needed: approval does not wait for it.
 */
export function recommendedBy(key: string, req: Requirements | null | undefined, sellOn: readonly Marketplace[]): Marketplace[] {
  if (!req?.levels) return []
  return ORDER.filter((m) => sellOn.includes(m) && req.levels?.[m]?.[key] === 'recommended')
}

/** "Recommended for Amazon", "Recommended for Amazon and Flipkart"; null when none recommends it. */
export function recommendedText(ms: readonly Marketplace[]): string | null {
  if (!ms.length) return null
  return `Recommended for ${ms.map((m) => NAME[m]).join(' and ')}.`
}

/** The ticked marketplaces that will not take the category without the attribute `key`. */
export function attrNeededBy(key: string, req: Requirements | null | undefined, sellOn: readonly Marketplace[]): Marketplace[] {
  if (!req) return []
  return ORDER.filter((m) => sellOn.includes(m) && ((req[m] ?? []).includes(key) || req.levels?.[m]?.[key] === 'required'))
}

/** "Required for Amazon"; null when no ticked marketplace needs it. */
export function requiredText(ms: readonly Marketplace[]): string | null {
  if (!ms.length) return null
  return `Required for ${ms.map((m) => NAME[m]).join(' and ')}`
}

export type Filled = Partial<Record<NeedFieldId, boolean>>

export interface Need {
  field: NeedField
  by: Marketplace[]
  text: string
}

/** Every empty field a ticked marketplace needs, in form order. A field missing from `filled` counts as filled. */
export function missingNeeds(req: Requirements | null | undefined, sellOn: readonly Marketplace[], filled: Filled): Need[] {
  return NEED_FIELDS.flatMap((field) => {
    if (filled[field.id] !== false) return []
    const by = neededBy(field, req, sellOn)
    const text = field.id === 'style' ? requiredText(by) : neededText(by)
    return text ? [{ field, by, text }] : []
  })
}

/** The "Needed" text for one field id, when it is missing and needed. */
export function needText(needs: readonly Need[], id: NeedFieldId): string | undefined {
  return needs.find((n) => n.field.id === id)?.text
}

/** "2 missing for Flipkart", "3 missing for Amazon and Flipkart". */
export function missingSummary(needs: readonly Need[]): string | null {
  if (!needs.length) return null
  const by = ORDER.filter((m) => needs.some((n) => n.by.includes(m)))
  return `${needs.length} missing for ${by.map((m) => NAME[m]).join(' and ')}`
}

type ProductOut = Schema<'ProductOut'>

/**
 * What a saved product has, for the "Needed" chips. A style holds no barcode (each variant does)
 * and a variant takes its colour and audience from its style, so those count as filled there.
 */
export function productFilled(p: ProductOut, opts: { isVariant: boolean; isStyle: boolean }): Filled {
  const text = (k: string) => {
    const v = p.attributes?.[k]
    return typeof v === 'string' ? v.trim() !== '' : v !== null && v !== undefined
  }
  const pkg = fromPackageOut(p.package)
  const item = fromPackageOut(p.item)
  return {
    brand_name: !('brand_name_inherited' in p) || !!p.brand_name?.trim(),
    identifier: opts.isStyle || !!p.product_identifier || p.identifier_exemption === true,
    gender: opts.isVariant || !('gender' in p) || !!p.gender,
    fabric_type: text('fabric_type'),
    color: opts.isVariant || text('color'),
    mrp: !!p.mrp,
    selling_price: !!p.selling_price,
    hsn_code: !!p.hsn_code,
    package_size: packageHasSize(pkg),
    package_weight: packageHasWeight(pkg),
    // a free-text product size (an older lamp) is filled too
    product_size: packageHasSize(item) || text('product_dimensions'),
    country_of_origin: !!p.country_of_origin,
    manufacturer: !!p.manufacturer?.legal_name,
    // A variant's chart is its style's.
    size_chart: opts.isVariant || (p.size_chart?.rows.length ?? 0) > 0,
    // A variant's Style is its style's; an empty one Kuinn derives from the seller's own neckline
    // or fit counts (never from a photo read, which the backend does not derive from).
    style: opts.isVariant || text('style') || styleFilled(p.category, ownStyleFacts(p)),
  }
}
