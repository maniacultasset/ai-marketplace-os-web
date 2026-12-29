/**
 * Guided form (hi-fi p09) model: sections, fields, completeness and the POST /products body.
 *
 * The form covers the client's ten V1 inputs: style number, SKU, fabric type, fabric
 * composition, colour, size chart, manufacturer (the brand default, or this product's own),
 * selling price, MRP and images, plus the barcode (or its exemption). Fields map onto `ProductCreate`
 * (backend schemas/products.py): sku, title, category, style_number, mrp, selling_price, size_chart,
 * manufacturer, product_identifier or identifier_exemption, flat
 * `attributes` and, for images uploaded before the product exists, `id` + `image_uploads`.
 * Attribute keys come from the backend attribute dictionary; `critical` mirrors `is_critical`.
 * Rules shared with the product editor live in `@/features/products/intake-model`.
 */
import {
  bodyErrorKey,
  compositionProblems,
  compositionRows,
  compositionValue,
  emptyParty,
  emptySizeChart,
  moneyProblem,
  normalizeMoney,
  partyComplete,
  partyProblems,
  priceAboveMrp,
  sizeChartCount,
  SIZE_CHART_REFUSED,
  sizeChartProblems,
  toPartyIn,
  toSizeChart,
  type FibreRow,
  type PartyDraft,
  type SizeChartDraft,
} from '@/features/products/intake-model'
import {
  ATTRIBUTE_KEY_MSG,
  ATTRIBUTE_KEY_PATTERN,
  attributeKeyOf,
  ATTRIBUTE_TEXT_MAX,
  codePoints,
  productTitleProblem,
  skuProblem,
} from '@/features/products/schema'
import { categoryGroup as pickerGroup, categoryLabel } from '@/features/products/categories'
import { isMappedCategory } from '@/features/products/category-options'
import { OTHER_CLOTHING, ownWordsProblem, shortForm } from '@/features/products/own-words'
import {
  BARCODE_KEY,
  barcodeCreateFields,
  barcodeProblem,
  barcodeServerMessage,
  emptyBarcode,
  isBarcodeErrorKey,
  normalizeBarcode,
  reviveBarcode,
  type BarcodeDraft,
} from '@/features/products/barcode'
import type { Schema } from '@/api/types'
import { PHOTO_KEYS } from '@/features/photo-facts/model'
import { attrNeededBy, marketplaceNames, recommendedBy, type Marketplace, type Need, type NeedFieldId, type Requirements } from '@/features/products/needs'
import { categoryGroup, levelsName, showsForCategory, type RequirementLevels } from '@/features/products/size-profile'
import { STYLE_CATEGORIES, STYLE_HINT } from '@/features/products/style'
import { attributeLabel } from '@/features/listing-flow/sections-model'
import { CONTROL_MSG, hasStrayControlChars } from '@/lib/validation'
import { keptCheckId, type KeptCheck } from './photo-draft'
import { barcodeOf, emptySizes, reviveSizes, sizesOf, sizesProblems, type SizesDraft } from './sizes-model'
import { audienceServerMessage, brandNameProblem, GENDERS, type Gender } from '@/features/products/audience'
import {
  countryProblem,
  emptyPackage,
  hsnProblem,
  normalizeCountry,
  packageEmpty,
  packageHasSize,
  packageHasWeight,
  packageLimitProblems,
  packageProblems,
  toPackageIn,
  type PackageDraft,
} from '@/features/products/seller-fields'

export { skuProblem }

export type SectionId = 'identity' | 'category' | 'fabric' | 'size' | 'media' | 'price' | 'shipping' | 'care' | 'variants'

export const SECTIONS: readonly { id: SectionId; label: string }[] = [
  { id: 'identity', label: 'Identity' },
  { id: 'category', label: 'Category' },
  { id: 'fabric', label: 'Fabric and colour' },
  { id: 'size', label: 'Size chart' },
  { id: 'media', label: 'Photos' },
  { id: 'price', label: 'Price' },
  { id: 'shipping', label: 'Tax and shipping' },
  { id: 'care', label: 'Care and legal' },
  { id: 'variants', label: 'Variants' },
]

/** The section's name for this category: a home product's fabric step is about its material. */
export const sectionLabelFor = (id: SectionId, home: boolean): string =>
  id === 'fabric' && home ? 'Material and colour' : SECTIONS.find((s) => s.id === id)!.label

/** A home category (lamps today), by the backend's group when it sends one. */
export const isHomeCategory = (category: string | null | undefined, group?: string | null): boolean =>
  !!category?.trim() && pickerGroup(category, group) === 'home'

/** The mark on the fields a save needs. Every other mark is "Needed for {marketplace}". */
export const NEEDED_TO_SAVE = 'Needed to save'

export interface AttrField {
  key: string
  label: string
  hint?: string
  critical: boolean
  section: 'fabric' | 'care'
  /** Suggestions shown as a pick-list with "Other"; the seller's own words are kept. */
  pick?: 'fabric' | 'colour'
  /**
   * Garment part the field belongs to (`formAttrFields`): `top` fields hide for bottomwear, `bottom`
   * fields show only for bottomwear. A field with a value, or one the category's template names,
   * always shows.
   */
  part?: 'top' | 'bottom'
  /** Shown only for these categories (a field with a value, or one the template names, still shows). */
  categories?: readonly string[]
}

/**
 * Text attributes on the form. `fiber_composition` is not here: it has its own builder
 * (`GuidedValues.composition`), but keeps its label in `ATTR_LABEL`.
 */
export const ATTR_FIELDS: readonly AttrField[] = [
  { key: 'fabric_type', label: 'Fabric type', hint: 'The main fabric, like Cotton or Rayon.', critical: true, section: 'fabric', pick: 'fabric' },
  { key: 'color', label: 'Colour', hint: 'The main colour, as customers see it.', critical: false, section: 'fabric', pick: 'colour' },
  { key: 'style', label: 'Style', hint: STYLE_HINT, critical: false, section: 'fabric', categories: STYLE_CATEGORIES },
  { key: 'fit', label: 'Fit', hint: 'Relaxed, regular, slim…', critical: false, section: 'fabric' },
  { key: 'neckline', label: 'Neckline', hint: 'Round neck, V-neck…', critical: false, section: 'fabric', part: 'top' },
  { key: 'sleeve_length', label: 'Sleeve length', hint: 'Short, full, sleeveless…', critical: false, section: 'fabric', part: 'top' },
  { key: 'rise', label: 'Rise', hint: 'Low, mid, high…', critical: false, section: 'fabric', part: 'bottom' },
  { key: 'leg_style', label: 'Leg style', hint: 'Straight, skinny, bootcut, wide…', critical: false, section: 'fabric', part: 'bottom' },
  { key: 'closure', label: 'Closure', hint: 'Button and zip, drawstring, elastic…', critical: false, section: 'fabric', part: 'bottom' },
  { key: 'waist_style', label: 'Waist style', hint: 'Belt loops, elasticated, paperbag…', critical: false, section: 'fabric', part: 'bottom' },
  { key: 'pattern', label: 'Pattern', hint: 'Solid, striped, printed…', critical: false, section: 'fabric' },
  { key: 'wash_care', label: 'Wash care', hint: 'Exactly as on the care label.', critical: true, section: 'care' },
  { key: 'iron_care', label: 'Iron care', hint: 'Exactly as on the care label.', critical: true, section: 'care' },
]

/**
 * The text attributes the add form shows for a category, in form order: neckline and sleeve
 * length hide for bottomwear; rise, leg style, closure and waist style show only for it.
 */
export function formAttrFields(
  category: string | null | undefined,
  attrs: Readonly<Record<string, string>>,
  levels?: RequirementLevels | null,
): AttrField[] {
  return FORM_ATTR_FIELDS.filter(
    (f) =>
      showsForCategory(f.part, f.key, category, attrs[f.key], levels) &&
      (!f.categories || f.categories.includes((category ?? '').trim()) || !!(attrs[f.key] ?? '').trim() || levelsName(levels, f.key)),
  )
}

const LAMPS: readonly string[] = ['home_decor_lamps']

/**
 * Client feedback item 10: the product editor's fields for one category's recommended
 * attributes (edit-model `CATEGORY_ATTRS`). The add form shows the ones with `categories` for those
 * categories; the rest are typed there as extra rows.
 */
export const CATEGORY_ATTR_FIELDS: readonly AttrField[] = [
  // Critical in the dictionary (Kuinn never guesses it), but nothing needs it: an empty one does not ask for input.
  { key: 'gsm', label: 'GSM', hint: 'The weight of the fabric, like 180.', critical: false, section: 'fabric' },
  { key: 'kurta_type', label: 'Kurta style', hint: 'Straight, A-line, anarkali…', critical: false, section: 'fabric' },
  { key: 'lamp_type', label: 'Lamp type', hint: 'Table, floor, bedside…', critical: false, section: 'fabric', categories: LAMPS },
  { key: 'lamp_material', label: 'Lamp material', hint: 'What the body is made of, like brass or wood.', critical: false, section: 'fabric', categories: LAMPS },
  { key: 'shade_material', label: 'Shade material', hint: 'Fabric, glass, paper…', critical: false, section: 'fabric', categories: LAMPS },
  { key: 'light_source_type', label: 'Bulb type', hint: 'LED, E27, B22…', critical: false, section: 'fabric', categories: LAMPS },
]

/** Every text attribute the add form can hold: what is checked, sent and mapped back from an error. */
const FORM_ATTR_FIELDS: readonly AttrField[] = [...ATTR_FIELDS, ...CATEGORY_ATTR_FIELDS.filter((f) => f.categories)]

/** A field of one category's own ("Lamp type"): shown beside the colour, never folded. */
export const isOwnField = (key: string): boolean => FORM_ATTR_FIELDS.some((f) => f.key === key) && !ATTR_FIELDS.some((f) => f.key === key)

/** The fabric and care-label facts of clothes. `composition` stands for the builder. */
const CLOTHES_FACTS: readonly string[] = [
  ...ATTR_FIELDS.filter((f) => f.key !== 'color' && f.key !== 'style').map((f) => f.key),
  'composition',
]
const COMPOSITION_KEYS = ['fiber_composition', 'fabric_composition', 'material']

/**
 * The facts of clothes a home product can fold away: all of them, except any that a marketplace's
 * requirements for this category name (at any level). Empty for every other category.
 * They stay on the form: a value in one is still checked and sent.
 */
export function foldedForHome(home: boolean, req: Requirements | null | undefined): ReadonlySet<string> {
  if (!home) return new Set()
  const named = (k: string) => levelsName(req?.levels, k) || attrNeededBy(k, req, ['amazon', 'flipkart']).length > 0
  return new Set(CLOTHES_FACTS.filter((k) => !(k === 'composition' ? COMPOSITION_KEYS.some(named) : named(k))))
}

/** The closed line over them. It says "not needed" only once the category's requirements are read. */
export function foldedLine(what: 'Fabric' | 'Care label', category: string, answered: boolean): { title: string; text: string } {
  const label = categoryLabel(category.trim())
  return answered
    ? { title: `${what} details, not needed for ${label}`, text: '' }
    : { title: `${what} details:`, text: `Most ${label.toLowerCase()} do not need them.` }
}

/** Labels for every key the form or the detail page names. */
export const ATTR_LABEL: Readonly<Record<string, string>> = {
  ...Object.fromEntries(ATTR_FIELDS.map((f) => [f.key, f.label])),
  ...Object.fromEntries(CATEGORY_ATTR_FIELDS.map((f) => [f.key, f.label])),
  fiber_composition: 'Fabric composition',
  size_chart_url: 'Size chart link',
  size_measurements: 'Size chart',
}

export interface ExtraAttr {
  key: string
  value: string
}

export interface GuidedValues {
  sku: string
  title: string
  category: string
  /** The seller's own words while `category` is `other_clothing` (features/products/own-words.ts); else ''. */
  productType: string
  /**
   * SI14: the seller skipped the category and lets Kuinn suggest one after the save. Honoured only
   * while the backend's switch is on (the form clears it otherwise); the category is then left out.
   */
  kuinnSuggests: boolean
  /**
   * The seller picked "My category isn’t here" (client feedback 17 Nov): the product saves with
   * no category, like SI14, and the category is added later.
   */
  notListed: boolean
  styleNumber: string
  attrs: Record<string, string>
  composition: FibreRow[]
  extra: ExtraAttr[]
  sizeChart: SizeChartDraft
  /** The sizes sold, ticked. An older form keeps them and sends one size. */
  sizes: SizesDraft
  mrp: string
  sellingPrice: string
  /** This product has its own manufacturer (else the brand default applies). */
  ownManufacturer: boolean
  manufacturer: PartyDraft
  /** EAN, UPC or GTIN, or "No barcode" and the GTIN exemption answer (features/products/barcode.ts). */
  barcode: BarcodeDraft
  /** SI8 audience (`gender`); '' = not chosen. */
  gender: Gender | ''
  /** SI8: lists under its own brand name (else the brand profile's). */
  ownBrand: boolean
  brandName: string
  /** SI12: HSN code (4, 6 or 8 digits). */
  hsn: string
  /** The HSN shown is the category's suggestion and the seller has not changed it. */
  hsnSuggested: boolean
  /** SI12: two-letter country of origin; '' = not chosen. */
  country: string
  /** SI12: the shipping package. */
  pkg: PackageDraft
  /** Client item 15: the product itself, beside the packed box. */
  item: PackageDraft
}

export const emptyGuided = (): GuidedValues => ({
  sku: '',
  title: '',
  category: '',
  productType: '',
  kuinnSuggests: false,
  notListed: false,
  styleNumber: '',
  attrs: {},
  composition: [],
  extra: [],
  sizeChart: emptySizeChart(),
  sizes: emptySizes(),
  mrp: '',
  sellingPrice: '',
  ownManufacturer: false,
  manufacturer: emptyParty(),
  barcode: emptyBarcode(),
  gender: '',
  ownBrand: false,
  brandName: '',
  hsn: '',
  hsnSuggested: false,
  country: '',
  pkg: emptyPackage(),
  item: emptyPackage(),
})

/**
 * A draft read back from this browser, made whole: drafts saved before these fields existed
 * get the defaults, and an old free-text composition moves into the builder.
 */
export function reviveGuided(raw: Partial<GuidedValues> & { attrs?: Record<string, string> }): GuidedValues {
  const base = emptyGuided()
  const attrs = { ...(raw.attrs ?? {}) }
  let composition = Array.isArray(raw.composition) ? raw.composition : []
  if (!composition.length && typeof attrs.fiber_composition === 'string' && attrs.fiber_composition.trim()) {
    composition = compositionRows(attrs.fiber_composition)
    if (!composition.length) composition = [{ fibre: attrs.fiber_composition.trim(), percent: '' }]
  }
  delete attrs.fiber_composition
  // A draft from before the lamp fields kept them as extra rows: they move to their own fields.
  const extra = (raw.extra ?? []).filter((x) => {
    const key = x.key.trim()
    if (!isOwnField(key) || (attrs[key] ?? '').trim()) return true
    attrs[key] = x.value
    return false
  })
  const sizeChart = raw.sizeChart?.rows ? { ...base.sizeChart, ...raw.sizeChart } : base.sizeChart
  return {
    ...base,
    ...raw,
    attrs,
    composition,
    extra,
    sizeChart,
    sizes: reviveSizes(raw.sizes, sizeChart),
    manufacturer: { ...base.manufacturer, ...(raw.manufacturer ?? {}) },
    ownManufacturer: raw.ownManufacturer === true,
    barcode: reviveBarcode(raw.barcode),
    gender: raw.gender && (GENDERS as readonly string[]).includes(raw.gender) ? raw.gender : '',
    ownBrand: raw.ownBrand === true,
    kuinnSuggests: raw.kuinnSuggests === true,
    notListed: raw.notListed === true,
    productType: typeof raw.productType === 'string' ? raw.productType : '',
    brandName: typeof raw.brandName === 'string' ? raw.brandName : '',
    hsn: typeof raw.hsn === 'string' ? raw.hsn : '',
    hsnSuggested: raw.hsnSuggested === true,
    country: typeof raw.country === 'string' ? raw.country : '',
    pkg: { ...base.pkg, ...(raw.pkg ?? {}) },
    item: { ...base.item, ...(raw.item ?? {}) },
  }
}

/** Nothing typed yet (an empty draft is not kept). */
export function isEmptyGuided(v: GuidedValues): boolean {
  return (
    !v.sku &&
    !v.title &&
    !v.category &&
    !v.kuinnSuggests &&
    !v.notListed &&
    !v.styleNumber &&
    !v.mrp &&
    !v.sellingPrice &&
    !Object.values(v.attrs).some(Boolean) &&
    !v.composition.some((r) => r.fibre || r.percent) &&
    v.extra.length === 0 &&
    sizeChartCount(v.sizeChart) === 0 &&
    v.sizes.picked.length === 0 &&
    v.sizes.again.length === 0 &&
    !v.ownManufacturer &&
    !normalizeBarcode(v.barcode.value) &&
    !v.barcode.exempt &&
    !v.barcode.none &&
    !v.gender &&
    !v.ownBrand &&
    (!v.hsn.trim() || v.hsnSuggested) &&
    !v.country &&
    packageEmpty(v.pkg) &&
    packageEmpty(v.item)
  )
}

export type GuidedErrors = Partial<Record<string, string>>

/** What the form knows beyond its values: the brand default manufacturer and the images. */
export interface GuidedContext {
  /** The brand has a default manufacturer (null while it loads). */
  brandManufacturer: boolean | null
  /** A Front (main) image is picked for this product. */
  hasMain: boolean
  /** Images picked, any slot. */
  imageCount: number
  /** The categories the backend offers (`GET /catalog/categories`); absent: the built-in list. */
  listable?: readonly string[] | null
  /** Amazon is ticked under "Sell on": its packed box is then a critical input (item 15). */
  amazon?: boolean
}

export const noContext: GuidedContext = { brandManufacturer: null, hasMain: false, imageCount: 0 }

/** A free-text value (title, attribute): trimmed, at most `max` code points, no control characters. */
function textProblem(raw: string, label: string, max: number): string | null {
  const v = raw.trim()
  if (hasStrayControlChars(v)) return CONTROL_MSG
  if (codePoints(v) > max) return `Shorten ${label} to ${max.toLocaleString('en-IN')} characters or fewer.`
  return null
}

const SELLING_ABOVE_MRP = 'Keep the selling price at or below the MRP.'

/**
 * Client checks mirroring ProductCreate. Keys: sku, title, category, style_number, mrp,
 * selling_price, attr.<key>, composition.rows.<i>.fibre|percent, attr.fiber_composition (the
 * composition as a whole), size_chart[.rows.<i>.<field>], manufacturer.<field>, extra.<i>.key|value.
 * The sizes: ./sizes-model.ts.
 */
export function validateGuided(v: GuidedValues, listable?: readonly string[] | null): GuidedErrors {
  const e: GuidedErrors = {}
  const sku = skuProblem(v.sku)
  if (sku) e.sku = sku
  const title = productTitleProblem(v.title, 'the product name')
  if (title) e.title = title
  // A dropdown of mapped categories: any other value (an old draft) would save but never list.
  if (!v.category.trim()) {
    if (!v.kuinnSuggests && !v.notListed) e.category = 'Choose a category.'
  } else if (!(listable ? listable.includes(v.category.trim()) : v.category.trim() === OTHER_CLOTHING || isMappedCategory(v.category))) e.category = 'Choose a category from the list. Kuinn can’t list this one.'
  else if (v.category.trim() === OTHER_CLOTHING) {
    const words = ownWordsProblem(v.productType)
    if (words) e.category = words
  }
  const style = v.styleNumber.trim()
  if (style) {
    if (hasStrayControlChars(style)) e.style_number = CONTROL_MSG
    else if (codePoints(style) > 64) e.style_number = 'Shorten the style number to 64 characters or fewer.'
  }
  if (v.ownBrand) {
    const b = brandNameProblem(v.brandName)
    if (b) e.brand_name = b
  }
  for (const f of FORM_ATTR_FIELDS) {
    const p = textProblem(v.attrs[f.key] ?? '', f.label.toLowerCase(), ATTRIBUTE_TEXT_MAX)
    if (p) e[`attr.${f.key}`] = p
  }
  for (const [k, msg] of Object.entries(compositionProblems(v.composition)))
    e[k === 'total' ? 'attr.fiber_composition' : `composition.${k}`] = msg
  Object.assign(e, sizeChartProblems(v.sizeChart))
  const mrp = moneyProblem(v.mrp, 'the MRP')
  if (mrp) e.mrp = mrp
  const price = moneyProblem(v.sellingPrice, 'the selling price')
  if (price) e.selling_price = price
  else if (!mrp && priceAboveMrp(v.sellingPrice, v.mrp)) e.selling_price = SELLING_ABOVE_MRP
  if (v.ownManufacturer) for (const [k, msg] of Object.entries(partyProblems(v.manufacturer))) e[`manufacturer.${k}`] = msg
  Object.assign(e, sizesProblems(v))
  // With sizes, a barcode typed before them waits for its size (`sizes.barcode`).
  const barcode = v.barcode.exempt || v.barcode.none || sizesOf(v).length ? null : barcodeProblem(v.barcode.type, v.barcode.value)
  if (barcode) e[BARCODE_KEY] = barcode
  const hsn = hsnProblem(v.hsn)
  if (hsn) e.hsn_code = hsn
  const country = countryProblem(v.country)
  if (country) e.country_of_origin = country
  Object.assign(e, packageProblems(v.pkg))
  Object.assign(e, packageLimitProblems(v.pkg, v.category))
  Object.assign(e, packageProblems(v.item, 'item'))
  // item 15: the product size has its own field ("Product itself"), so it is never an extra
  const seen = new Set([...formAttrFields(v.category, v.attrs).map((f) => f.key), 'fiber_composition', 'fabric_composition', 'size_measurements', 'product_dimensions'])
  v.extra.forEach((x, i) => {
    const key = attributeKeyOf(x.key)
    const val = x.value.trim()
    if (!key && !val) return
    if (!key) e[`extra.${i}.key`] = 'Choose a detail, or clear the value.'
    else if (!ATTRIBUTE_KEY_PATTERN.test(key)) e[`extra.${i}.key`] = ATTRIBUTE_KEY_MSG
    else if (seen.has(key)) e[`extra.${i}.key`] = 'This detail is already on the form. Fill it there instead.'
    else seen.add(key)
    if (key && !val) e[`extra.${i}.value`] = 'Enter a value or remove the row.'
    else {
      const p = textProblem(val, 'the value', ATTRIBUTE_TEXT_MAX)
      if (p) e[`extra.${i}.value`] = p
    }
  })
  return e
}

/** The section an error key belongs to (to open it when a save fails). */
export function sectionOfError(key: string): SectionId {
  if (key === 'sku' || key === 'title' || key === 'style_number' || key === 'brand_name' || key === BARCODE_KEY) return 'identity'
  if (key === 'category' || key === 'gender') return 'category'
  if (key === 'mrp' || key === 'selling_price') return 'price'
  if (key.startsWith('size_chart') || /^sizes(\.|$)/.test(key)) return 'size'
  if (key === 'images') return 'media'
  if (key === 'hsn_code' || key === 'country_of_origin' || /^(package|item)(\.|$)/.test(key)) return 'shipping'
  if (key.startsWith('manufacturer')) return 'care'
  if (key.startsWith('composition.') || key === 'attr.fiber_composition' || key.startsWith('extra.')) return 'fabric'
  if (key.startsWith('attr.')) return FORM_ATTR_FIELDS.find((f) => `attr.${f.key}` === key)?.section ?? 'fabric'
  return 'fabric'
}

const WITHIN: readonly string[] = [
  'title',
  'brand_name',
  'style_number',
  'sku',
  BARCODE_KEY,
  'category',
  'gender',
  'attr.fabric_type',
  'composition',
  'attr.fiber_composition',
  'attr.color',
  'attr.style',
  'attr.lamp_type',
  'attr.lamp_material',
  'attr.shade_material',
  'attr.light_source_type',
  'attr.fit',
  'attr.neckline',
  'attr.sleeve_length',
  'attr.rise',
  'attr.leg_style',
  'attr.closure',
  'attr.waist_style',
  'attr.pattern',
  'extra',
  'sizes',
  'size_chart',
  'images',
  'mrp',
  'selling_price',
  'hsn_code',
  'package',
  'package.length',
  'package.breadth',
  'package.height',
  'package.weight',
  'item',
  'item.length',
  'item.breadth',
  'item.height',
  'item.weight',
  'country_of_origin',
  'attr.wash_care',
  'attr.iron_care',
  'manufacturer',
]

/** Error keys in the order the form shows them (the first one is focused on save). */
export function errorOrder(keys: readonly string[]): string[] {
  const rank = (k: string) => {
    const s = SECTIONS.findIndex((x) => x.id === sectionOfError(k))
    let w = WITHIN.indexOf(k)
    if (w < 0) w = WITHIN.findIndex((p) => k.startsWith(`${p}.`))
    // Rows keep their order: composition.rows.3.percent after composition.rows.1.fibre.
    const row = /\.(\d+)\./.exec(k)
    return s * 100000 + (w < 0 ? 999 : w) * 100 + (row ? Number(row[1]) : 0)
  }
  return [...keys].sort((a, b) => rank(a) - rank(b))
}

export type ProductCreateBody = Schema<'ProductCreate'>
export type ImageUploadIn = Schema<'ImageUploadIn'>

/**
 * A suggestion for an extra detail, as the seller reads it: "sleeve_type" → "Sleeve type", and "colour"
 * as the form's own field spells it. `attributeKeyOf` turns it back.
 */
export const detailLabel = (key: string): string => (key === 'gsm' ? 'GSM' : attributeLabel(key.replace(/(^|_)color(?=_|$)/g, '$1colour')))

const UNKNOWN_DETAIL = 'Kuinn does not know this detail. Choose one from the list or remove it.'

/**
 * The exact POST /products body: blank fields are left out, never sent empty. `uploads` are the
 * images already in the store under the minted product `id` (sent together or not at all). `kept`: the Front was
 * kept on the form, for the colour and type of then (./photo-draft.ts `keptCheckId`).
 */
export function toProductCreate(v: GuidedValues, uploads?: { id: string; images: ImageUploadIn[]; kept?: KeptCheck }): ProductCreateBody {
  const attributes: Record<string, string> = {}
  for (const f of FORM_ATTR_FIELDS) {
    const val = (v.attrs[f.key] ?? '').trim()
    if (val) attributes[f.key] = val
  }
  const composition = compositionValue(v.composition)
  if (composition) attributes.fiber_composition = composition
  for (const x of v.extra) {
    const key = attributeKeyOf(x.key)
    const val = x.value.trim()
    if (key && val) attributes[key] = val
  }
  const body: ProductCreateBody = { sku: v.sku.trim(), title: v.title.trim(), attributes }
  // Left out only when the seller lets Kuinn suggest it (SI14): the backend classifies it then.
  if (v.category.trim() || !(v.kuinnSuggests || v.notListed)) body.category = v.category.trim()
  // Only with the row that takes them: an older backend never sees the field.
  if (body.category === OTHER_CLOTHING) body.product_type = shortForm(v.productType)
  const style = v.styleNumber.trim()
  if (style) body.style_number = style
  if (v.gender) body.gender = v.gender
  if (v.ownBrand && v.brandName.trim()) body.brand_name = v.brandName.trim()
  if (v.mrp.trim()) body.mrp = normalizeMoney(v.mrp)
  if (v.sellingPrice.trim()) body.selling_price = normalizeMoney(v.sellingPrice)
  const chart = toSizeChart(v.sizeChart)
  if (chart) body.size_chart = chart
  if (v.ownManufacturer) body.manufacturer = toPartyIn(v.manufacturer)
  // A product with sizes has no barcode of its own: each size has one.
  Object.assign(body, barcodeCreateFields(v.barcode, sizesOf(v).length ? 'style' : 'item'))
  if (v.hsn.trim()) body.hsn_code = v.hsn.trim()
  if (v.country.trim()) body.country_of_origin = normalizeCountry(v.country)
  const pkg = toPackageIn(v.pkg)
  if (pkg) body.package = pkg
  const item = toPackageIn(v.item)
  if (item) body.item = item
  if (uploads && uploads.images.length) {
    body.id = uploads.id
    body.image_uploads = uploads.images
    const kept = keptCheckId(uploads.kept, { category: v.category, productType: v.productType, colour: v.attrs.color ?? '', title: v.title })
    if (kept) body.kept_photo_check = kept
  }
  return body
}

export type SectionState = { kind: 'done' } | { kind: 'missing'; count: number } | { kind: 'error'; count: number } | { kind: 'todo' }

/**
 * The product has a manufacturer: its own once every required field is typed (opening "Enter for
 * this product" alone gives none), else the brand default. `brandManufacturer` null (the brand
 * still loading) is not counted as missing.
 */
export const manufacturerGiven = (v: Pick<GuidedValues, 'ownManufacturer' | 'manufacturer'>, brandManufacturer: boolean | null) =>
  v.ownManufacturer ? partyComplete(v.manufacturer) : brandManufacturer !== false

/** What Amazon takes: a barcode (with sizes, one on each), or its word that none is needed. */
export const barcodeGiven = (v: GuidedValues): boolean => {
  const sizes = sizesOf(v)
  return v.barcode.exempt || (sizes.length ? sizes.every((z) => barcodeOf(v, z)) : normalizeBarcode(v.barcode.value) !== '')
}

/** A thing a listing needs and the form does not have yet. */
export type NeededKey = NeedFieldId | 'front_photo'
interface MissingFact {
  key: NeededKey
  label: string
  section: SectionId
  /** Needed for Amazon only; else for every ticked marketplace. */
  amazonOnly?: boolean
}

/**
 * What every listing needs whatever its category, still empty, by label and section. The other
 * facts Kuinn never fills keep their star but are not here: fabric type counts only when the
 * category's requirements name it (a lamp's do not), and no marketplace asks for the fabric
 * composition, wash care or iron care.
 */
export function missingCriticalBy(v: GuidedValues, ctx: GuidedContext = noContext): MissingFact[] {
  const out: MissingFact[] = []
  if (!ctx.hasMain) out.push({ key: 'front_photo', label: 'Front photo', section: 'media' })
  if (!v.mrp.trim()) out.push({ key: 'mrp', label: 'MRP', section: 'price' })
  if (ctx.amazon && !packageHasSize(v.pkg)) out.push({ key: 'package_size', label: 'Package size', section: 'shipping', amazonOnly: true })
  if (ctx.amazon && !packageHasWeight(v.pkg)) out.push({ key: 'package_weight', label: 'Package weight', section: 'shipping', amazonOnly: true })
  if (!manufacturerGiven(v, ctx.brandManufacturer)) out.push({ key: 'manufacturer', label: 'Manufacturer', section: 'care' })
  return out
}

export function missingCritical(v: GuidedValues, ctx: GuidedContext = noContext): string[] {
  return missingCriticalBy(v, ctx).map((m) => m.label)
}

const NEED_SECTION: Record<NeedFieldId, SectionId> = {
  brand_name: 'identity',
  identifier: 'identity',
  gender: 'category',
  fabric_type: 'fabric',
  color: 'fabric',
  style: 'fabric',
  size_chart: 'size',
  mrp: 'price',
  selling_price: 'price',
  hsn_code: 'shipping',
  package_size: 'shipping',
  package_weight: 'shipping',
  product_size: 'shipping',
  country_of_origin: 'shipping',
  manufacturer: 'care',
}

export interface StillNeeded {
  key: NeededKey
  label: string
  section: SectionId
  /** The ticked marketplaces that need it; empty while none is ticked. */
  by: Marketplace[]
}

/**
 * Everything the ticked marketplaces still need, once each and in form order: what every listing
 * needs, what the category's requirements name (`missingNeeds`), and the barcode, which Amazon asks for
 * whatever the category. The one list behind the side card, the section counts and the field marks,
 * so no two of them disagree.
 */
export function stillNeeded(v: GuidedValues, ctx: GuidedContext, needs: readonly Need[], sellOn: readonly Marketplace[]): StillNeeded[] {
  const out = new Map<NeededKey, StillNeeded>()
  const add = (key: NeededKey, label: string, section: SectionId, by: readonly Marketplace[]) => {
    const had = out.get(key)?.by ?? []
    out.set(key, { key, label, section, by: sellOn.filter((m) => had.includes(m) || by.includes(m)) })
  }
  if (sellOn.includes('amazon') && !barcodeGiven(v)) add('identifier', 'Barcode', 'identity', ['amazon'])
  for (const m of missingCriticalBy(v, ctx)) add(m.key, m.label, m.section, m.amazonOnly ? ['amazon'] : sellOn)
  for (const n of needs) add(n.field.id, n.field.label, NEED_SECTION[n.field.id], n.by)
  const at = (s: SectionId) => SECTIONS.findIndex((x) => x.id === s)
  return [...out.values()].sort((a, b) => at(a.section) - at(b.section))
}

/** "To list on Amazon, Kuinn will also need 8 things". */
export function stillNeededTitle(n: number, sellOn: readonly Marketplace[]): string {
  const where = marketplaceNames(sellOn)
  return `To list ${where ? `on ${where}` : 'this product'}, Kuinn will also need ${n} ${n === 1 ? 'thing' : 'things'}`
}

export interface NeedsCard {
  kind: 'list' | 'so_far' | 'photos' | 'done'
  title: string
  text: string
}

/**
 * The side card's words. `answered`: the requirements of the chosen category are read. Until then,
 * or while no marketplace is ticked, the list can still grow, so the card says so and never claims
 * that everything is filled. Photos approval still needs (`photosNeeded`) hold that claim back too.
 */
export function needsCard(
  v: GuidedValues,
  missing: readonly unknown[],
  sellOn: readonly Marketplace[],
  { answered, photosNeeded }: { answered: boolean; photosNeeded: number },
): NeedsCard {
  const category = v.category.trim()
  const more = !sellOn.length ? 'Each marketplace can ask for more.' : !category || !answered ? 'Your category can add more.' : ''
  if (missing.length) {
    const later = `You can save without ${missing.length === 1 ? 'it and add it' : 'them and add them'} later.`
    return { kind: 'list', title: stillNeededTitle(missing.length, sellOn), text: more ? `${later} ${more}` : later }
  }
  if (!v.title.trim() || !v.sku.trim() || (!category && !v.kuinnSuggests && !v.notListed))
    return { kind: 'so_far', title: 'Good so far', text: 'Add the name, SKU and category to save.' }
  if (more) return { kind: 'so_far', title: 'Good so far', text: more }
  if (photosNeeded) return { kind: 'photos', title: 'All the needed details are filled', text: 'Some photos are still needed.' }
  return { kind: 'done', title: 'All the needed details are filled', text: 'You can change them any time.' }
}

/**
 * Completeness per section (p09 section list), one rule for all:
 * - an error mark (with a count) when the section has errors the person can see (`shown`: the
 *   errors the form displays, after a touch or a save attempt);
 * - else a number when something a listing needs is missing (`missing`);
 * - else a done dot when the section has content and no errors (seen or not);
 * - else a dash (empty, or not finished).
 */
export function sectionStates(
  v: GuidedValues,
  ctx: GuidedContext = noContext,
  shown: GuidedErrors = {},
  missing: readonly { section: SectionId }[] = missingCriticalBy(v, ctx),
): Record<SectionId, SectionState> {
  const errs = validateGuided(v, ctx.listable)
  const content: Record<SectionId, boolean> = {
    identity: !!(v.sku.trim() || v.title.trim() || v.styleNumber.trim() || normalizeBarcode(v.barcode.value) || v.barcode.none || v.barcode.exempt),
    category: !!v.category.trim() || v.kuinnSuggests || v.notListed,
    fabric:
      FORM_ATTR_FIELDS.some((f) => f.section === 'fabric' && (v.attrs[f.key] ?? '').trim()) ||
      v.composition.some((r) => r.fibre.trim() || r.percent.trim()) ||
      v.extra.some((x) => x.key.trim() || x.value.trim()),
    size: sizeChartCount(v.sizeChart) > 0,
    media: ctx.imageCount > 0,
    price: !!(v.mrp.trim() || v.sellingPrice.trim()),
    shipping: !!(v.hsn.trim() || v.country.trim()) || !packageEmpty(v.pkg) || !packageEmpty(v.item),
    care: ATTR_FIELDS.some((f) => f.section === 'care' && (v.attrs[f.key] ?? '').trim()) || v.ownManufacturer,
    variants: false,
  }
  // Identity is complete only with both required fields.
  const complete: Partial<Record<SectionId, boolean>> = { identity: !!(v.sku.trim() && v.title.trim()) }
  const out = {} as Record<SectionId, SectionState>
  for (const { id } of SECTIONS) {
    const seen = Object.keys(shown).filter((k) => shown[k] && sectionOfError(k) === id).length
    const n = missing.filter((m) => m.section === id).length
    const hidden = Object.keys(errs).some((k) => sectionOfError(k) === id)
    out[id] = seen
      ? { kind: 'error', count: seen }
      : n
        ? { kind: 'missing', count: n }
        : content[id] && (complete[id] ?? true) && !hidden
          ? { kind: 'done' }
          : { kind: 'todo' }
  }
  return out
}

/** Indexes of the draft rows that were sent (blank rows are dropped), so a 422 row index maps back. */
function sentIndexes<T>(rows: readonly T[], filled: (r: T) => boolean): number[] {
  return rows.flatMap((r, i) => (filled(r) ? [i] : []))
}

/**
 * Map a 422 / 409 from POST /products onto form keys. Returns the keyed messages and whether
 * anything was left unmapped (shown in the form banner with the reference id).
 */
export function mapCreateErrors(
  err: { status: number; type: string; details: readonly { loc: readonly (string | number)[]; msg: string }[] },
  v: GuidedValues,
): { fields: GuidedErrors; unmapped: boolean } {
  const fields: GuidedErrors = {}
  let unmapped = false
  if (err.type === 'SKU_CONFLICT') {
    fields.sku = 'This SKU already exists in this brand.'
    return { fields, unmapped }
  }
  const sizeRows = sentIndexes(v.sizeChart.rows, (r) => Object.values(r).some((x) => x.trim() !== ''))
  for (const d of err.details) {
    let key = bodyErrorKey(d.loc)
    if (!key) {
      unmapped = true
      continue
    }
    let msg = d.msg
    // The seller's own words are the category field's value.
    if (key === 'product_type') key = 'category'
    if (key.startsWith('size_chart.rows.')) {
      const [, , i, field] = key.split('.')
      const draftIndex = sizeRows[Number(i)]
      key = draftIndex === undefined ? 'size_chart' : `size_chart.rows.${draftIndex}.${field}`
    }
    if (key === 'size_chart') msg = SIZE_CHART_REFUSED
    if (key === 'selling_price' && priceAboveMrp(v.sellingPrice, v.mrp)) msg = SELLING_ABOVE_MRP
    if (key.startsWith('attr.')) {
      const attr = key.slice(5)
      if (err.type === 'UNKNOWN_FACT_KEY') msg = 'Unknown attribute.'
      if (!(FORM_ATTR_FIELDS.some((f) => f.key === attr) || attr === 'fiber_composition')) {
        const i = v.extra.findIndex((x) => attributeKeyOf(x.key) === attr)
        if (i < 0) {
          unmapped = true
          continue
        }
        key = `extra.${i}.key`
        if (err.type === 'UNKNOWN_FACT_KEY') msg = UNKNOWN_DETAIL
      }
    }
    if (key.startsWith('manufacturer') && !v.ownManufacturer) {
      unmapped = true
      continue
    }
    if (key === 'images') msg = 'A photo could not be attached. Remove it and add it again.'
    // `package.length_cm` → the editor's `package.length`; the product itself (`item`) alike.
    if (/^(package|item)\./.test(key)) key = key.replace(/_(cm|g)$/, '')
    if (key === 'brand_name' || key === 'gender') msg = audienceServerMessage(key, err.type, msg)
    if (isBarcodeErrorKey(key)) {
      key = BARCODE_KEY
      msg = barcodeServerMessage(err.type, v.barcode)
    }
    const known = ['sku', 'title', 'category', 'style_number', 'brand_name', 'gender', 'mrp', 'selling_price', 'size_chart', 'images', 'hsn_code', 'country_of_origin', 'package', 'item', BARCODE_KEY]
    if (!(known.includes(key) || /^(attr|extra|size_chart|manufacturer|package|item)\./.test(key))) {
      unmapped = true
      continue
    }
    fields[key] ??= msg
  }
  if (err.details.length === 0) unmapped = true
  return { fields, unmapped }
}

/**
 * The "More details" line: how many are optional and why they can wait. It names a marketplace only
 * when that one's template recommends them, and photos only for the facts Kuinn reads from photos.
 * Kuinn reads the photos of clothes only (backend `services/photo_facts.py`, APPAREL_SIGNAL), so a
 * lamp's line says that lamps do not need these instead.
 */
export function moreDetailsText(
  fields: readonly string[],
  req: Requirements | null | undefined,
  sellOn: readonly Marketplace[],
  category: string | null | undefined,
): string {
  const needed = fields.filter((k) => attrNeededBy(k, req, sellOn).length)
  const optional = fields.filter((k) => !needed.includes(k))
  const by = sellOn.filter((m) => optional.some((k) => recommendedBy(k, req, [m]).length))
  const all = by.every((m) => optional.every((k) => recommendedBy(k, req, [m]).length))
  const home = categoryGroup(category) === 'home'
  const read = home ? 0 : optional.filter((k) => (PHOTO_KEYS as readonly string[]).includes(k)).length
  const why = [
    by.length ? `${marketplaceNames(by)} ${by.length === 1 ? 'recommends' : 'recommend'} ${all ? 'them' : 'some'}` : '',
    read ? `Kuinn reads ${read * 2 > optional.length ? 'most' : 'some'} from your photos` : '',
    home && !by.length && optional.length ? `Most ${categoryLabel(category!.trim()).toLowerCase()} do not need them` : '',
  ].filter(Boolean)
  const count = [
    needed.length ? `${needed.length} needed for ${marketplaceNames(sellOn.filter((m) => needed.some((k) => attrNeededBy(k, req, [m]).length)))}` : '',
    optional.length ? `${optional.length} optional` : '',
  ].filter(Boolean)
  return `${count.join(', ')}.${why.length ? ` ${why.join(' and ')}.` : ''}`
}
