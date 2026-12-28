/** What the last screen of the add form lists (pure): every answer in a few lines, and what is still needed. */
import type { ViewGap } from '@/features/analytics-images/images/photo-views'
import { sizeList } from '@/features/analytics-images/images/photo-views'
import { GENDER_LABEL } from '@/features/products/audience'
import { compositionValue, formatMoney, normalizeMoney, partyPlace } from '@/features/products/intake-model'
import { attributeKeyOf } from '@/features/products/schema'
import { countryName, type PackageDraft } from '@/features/products/seller-fields'
import { marketplaceNames } from '@/features/products/needs'
import type { Marketplace } from './catalog-model'
import { barcodeOf, sizesOf } from './sizes-model'
import { detailLabel, type GuidedValues, type NeededKey, type StillNeeded } from './guided-model'
import { layoutOf, stepOf, stepsFor, type GroupId, type StepFacts, type StepId } from './guided-steps'

export interface CheckRow {
  label: string
  value: string
  step: StepId
  /** The closed line to open there. */
  group?: GroupId
}

/** Something the listing needs before it is sent, and which of the chosen marketplaces need it. */
export interface SendRow extends CheckRow {
  by: Marketplace[]
}

const some = (...parts: (string | null | undefined | false)[]) => parts.map((p) => (p || '').trim()).filter(Boolean)
const box = (p: PackageDraft) => (p.length.trim() || p.breadth.trim() || p.height.trim() ? `${[p.length, p.breadth, p.height].map((d) => d.trim() || '?').join(' x ')} cm` : '')
const grams = (p: PackageDraft) => (p.weight.trim() ? `${p.weight.trim()} g` : '')
const money = (raw: string) => (raw.trim() ? (formatMoney(normalizeMoney(raw)) ?? raw.trim()) : '')

const withBarcode = (v: GuidedValues, sizes: readonly string[]) => {
  const n = sizes.filter((z) => barcodeOf(v, z)).length
  return n > 0 && `${n} of ${sizes.length} ${sizes.length === 1 ? 'size' : 'sizes'}`
}

export function answerRows(
  v: GuidedValues,
  { facts, photos, brandMaker, typeLabel }: { facts: StepFacts; photos: number; brandMaker: string | null; /** The type's name; null when none is chosen. */ typeLabel: string | null },
): CheckRow[] {
  const rows: CheckRow[] = []
  const add = (label: string, key: string, parts: string[], sep = ', ') => {
    if (!parts.length) return
    const step = stepOf(key, facts)
    const group = layoutOf(step, facts).groups.find((g) => g.keys.includes(key))?.id
    rows.push({ label, value: parts.join(sep), step, ...(group ? { group } : {}) })
  }
  const attr = (k: string) => v.attrs[k]
  const onLabel = ['fabric_type', 'wash_care', 'iron_care']
  const look = facts.fields.filter((f) => !onLabel.includes(f.key))
  add('Photos', 'images', photos ? [`${photos} ${photos === 1 ? 'photo' : 'photos'}`] : [])
  add('Name', 'title', some(v.title))
  add('Type', 'category', some(typeLabel ?? 'Not chosen yet', v.gender && GENDER_LABEL[v.gender]))
  add('Look', 'attr.color', some(...look.map((f) => attr(f.key))))
  add('SKU', 'sku', some(v.sku))
  const [price, mrp] = [money(v.sellingPrice), money(v.mrp)]
  add('Price', 'mrp', some(price && mrp ? `${price} (MRP\u00a0${mrp})` : price || (mrp && `MRP ${mrp}`)))
  const fibres = compositionValue(v.composition) || some(...v.composition.map((r) => some(r.percent && `${r.percent}%`, r.fibre).join(' '))).join(', ')
  add('Label', 'attr.fabric_type', some(attr('fabric_type'), fibres, attr('wash_care'), attr('iron_care')))
  const sold = sizesOf(v)
  if (!facts.home) rows.push({ label: 'Sizes', value: sold.join(', ') || 'One size', step: 'sizes' })
  const sizes = some(...v.sizeChart.rows.map((r) => r.size))
  add('Size chart', 'size_chart', sizes.length ? [`${sizes.length} ${sizes.length === 1 ? 'size' : 'sizes'}: ${sizeList(sizes)}`] : [])
  add('Barcode', 'barcode', some(v.barcode.exempt ? 'Amazon said I do not need one' : v.barcode.none ? 'No barcode' : sold.length ? withBarcode(v, sold) : v.barcode.value))
  add('Packing', 'package', some(box(v.pkg), grams(v.pkg)))
  add('Made in', 'country_of_origin', some(v.country && countryName(v.country.trim().toUpperCase())))
  add('Maker', 'manufacturer', v.ownManufacturer ? some(v.manufacturer.legal_name, v.manufacturer.address_line1, partyPlace(v.manufacturer)) : some(brandMaker))
  add('Tax code', 'hsn_code', some(v.hsn))
  add('Product size', 'item', some(box(v.item), grams(v.item)))
  add(
    'More details',
    'style_number',
    some(v.styleNumber && `Style number ${v.styleNumber.trim()}`, v.ownBrand && `Brand ${v.brandName.trim()}`, ...v.extra.map((x) => some(x.key && detailLabel(attributeKeyOf(x.key)), x.value).join(' '))),
  )
  return rows
}

/** The names the screens use, where the shared lists have other ones. */
const LABEL: Partial<Record<NeededKey, string>> = {
  gender: 'Who is it for',
  fabric_type: 'Main fabric',
  package_size: 'Box size',
  package_weight: 'Packed weight',
  country_of_origin: 'Made in',
  manufacturer: 'Maker',
  hsn_code: 'Tax code',
  brand_name: 'Brand name',
}
const KEY: Partial<Record<NeededKey, string>> = {
  front_photo: 'images',
  identifier: 'barcode',
  fabric_type: 'attr.fabric_type',
  color: 'attr.color',
  style: 'attr.style',
  package_size: 'package',
  package_weight: 'package.weight',
  product_size: 'item',
}

/**
 * What is still needed, in two groups: the needed photos and the size chart hold back the approval, the
 * rest is needed before the listing is sent. `lacks`: ticked sizes that the needed size chart has no row for.
 */
export function neededRows(missing: readonly StillNeeded[], gaps: readonly ViewGap[], facts: StepFacts, lacks: readonly string[] = []): { approve: CheckRow[]; send: SendRow[] } {
  const row = (label: string, key: string): CheckRow => {
    const step = stepOf(key, facts)
    const group = layoutOf(step, facts).groups.find((g) => g.keys.includes(key))?.id
    return { label, value: '', step, ...(group ? { group } : {}) }
  }
  const needed = gaps.filter((g) => g.requirement === 'required')
  const approve = needed.map((g) =>
    g.view === 'size_chart' ? row(g.why === 'unsaved' ? 'Size chart (save the sizes)' : 'Size chart', 'size_chart') : row(g.view === 'front' ? 'Front photo' : g.label, 'images'),
  )
  const has = (view: string) => needed.some((g) => g.view === view)
  for (const m of missing) {
    if (m.key === 'front_photo' && !has('front')) approve.unshift(row('Front photo', 'images'))
    if (m.key === 'size_chart' && !has('size_chart')) approve.push(row('Size chart', 'size_chart'))
  }
  if (lacks.length) approve.push(row(`Size chart for ${sizeList(lacks)}`, 'size_chart'))
  const send = missing.filter((m) => m.key !== 'front_photo' && m.key !== 'size_chart').map((m) => ({ ...row(LABEL[m.key] ?? m.label, KEY[m.key] ?? m.key), by: m.by }))
  const at = (r: CheckRow) => stepsFor(facts).indexOf(r.step)
  return { approve, send: [...send].sort((a, b) => at(a) - at(b)) }
}

/** What is needed before the listing is sent, each thing once: first what every chosen marketplace needs, then what only one does. */
export function sendGroups(send: readonly SendRow[], listOn: readonly Marketplace[]): { title: string; rows: SendRow[] }[] {
  const forAll = (r: SendRow) => listOn.every((m) => r.by.includes(m))
  const before = (to: readonly Marketplace[]) => `Needed before it goes to ${marketplaceNames(to) || 'a marketplace'}`
  const shared = send.filter(forAll)
  const rest = send.filter((r) => !forAll(r))
  return [{ title: before(listOn), rows: shared }, ...listOn.map((m) => ({ title: shared.length ? `Only for ${marketplaceNames([m])}` : before([m]), rows: rest.filter((r) => r.by.includes(m)) }))].filter((g) => g.rows.length)
}
