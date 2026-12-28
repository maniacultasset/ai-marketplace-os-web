/**
 * The sizes ticked on the add form (pure): how they are kept, what is wrong with them before the save, and
 * the small file that adds them to the saved product. It is the file of the sizes and colours page
 * (./variants-model.ts) with sizes only: no colour, and no price, so each size takes the product's own.
 *
 * The ticks are apart from the size chart, because a chart row needs a measurement and a tick does not.
 * They are kept inside the form's values, where an older form leaves them alone.
 */
import { foldSize, sizeFlags, sizeList } from '@/features/analytics-images/images/photo-views'
import { normalizeBarcode } from '@/features/products/barcode'
import { categoryGroup } from '@/features/products/categories'
import type { SizeChartDraft } from '@/features/products/intake-model'
import { attributeKeyOf, SKU_PATTERN } from '@/features/products/schema'
import type { SizeProfile } from '@/features/products/size-profile'
import type { GuidedValues } from './guided-model'
import type { TakenSkus } from './sku-batch'
import { addTag, buildFamilyCsv, cellKey, emptyVariants, gtinProblem, MAX_SIZE_RUN, sizeProblem, startingSizeSystem, variantSku, type VariantsState } from './variants-model'

export interface SizesDraft {
  /** The sizes sold, in the order shown. None: one size. */
  picked: string[]
  /** Barcodes by size. One of an unticked size stays, and is not sent. */
  barcodes: Record<string, string>
  /** Ticked for the type before, and not a size of the one chosen since: asked again. */
  again: string[]
}

export const emptySizes = (): SizesDraft => ({ picked: [], barcodes: {}, again: [] })

const has = (list: readonly string[], size: string) => list.some((z) => foldSize(z) === foldSize(size))
/** The type's own sizes first, in its order; then the person's own. */
const inOrder = (picked: readonly string[], profile: SizeProfile) => [...profile.sizes.filter((z) => has(picked, z)), ...picked.filter((z) => !has(profile.sizes, z))]

export function addSize(s: SizesDraft, raw: string, profile: SizeProfile): SizesDraft {
  return has(s.picked, raw) ? { ...s, again: [] } : { ...s, picked: inOrder(addTag(s.picked, raw), profile), again: [] }
}

export function toggleSize(s: SizesDraft, size: string, profile: SizeProfile): SizesDraft {
  return has(s.picked, size) ? { ...s, picked: s.picked.filter((z) => foldSize(z) !== foldSize(size)), again: [] } : addSize(s, size, profile)
}

const isHome = (v: Pick<GuidedValues, 'category'>) => !!v.category.trim() && categoryGroup(v.category) === 'home'
/** The sizes that go out with the product. A home product has none, whatever was ticked for a type before. */
export const sizesOf = (v: Pick<GuidedValues, 'category' | 'sizes'>): string[] => (isHome(v) ? [] : v.sizes.picked)

/** The type changed: a size of the old type's list that the new one lacks is asked again, never dropped in silence. */
export function afterTypeChange(s: SizesDraft, before: SizeProfile, after: SizeProfile): SizesDraft {
  const all = [...s.picked, ...s.again]
  const stays = (z: string) => has(after.sizes, z) || (!has(before.sizes, z) && !has(s.again, z))
  return { ...s, picked: inOrder(all.filter(stays), after), again: all.filter((z) => !stays(z)) }
}

/** The usable sizes of a size chart, each once. */
export const chartSizes = (chart: Pick<SizeChartDraft, 'rows'>): string[] => chart.rows.reduce<string[]>((out, r) => (sizeProblem(r.size) ? out : addTag(out, r.size)), [])

/** Ticks read back from this browser. A draft from before them starts with the sizes of its own chart. */
export function reviveSizes(raw: unknown, chart: SizeChartDraft): SizesDraft {
  if (raw === undefined) return { ...emptySizes(), picked: chartSizes(chart) }
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof SizesDraft, unknown>>
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((z): z is string => typeof z === 'string') : [])
  const barcodes = r.barcodes && typeof r.barcodes === 'object' ? Object.entries(r.barcodes).filter((e): e is [string, string] => typeof e[1] === 'string') : []
  return { picked: list(r.picked), barcodes: Object.fromEntries(barcodes), again: list(r.again) }
}

/** Sizes may have barcodes: the person did not say there are none. */
const mayHaveBarcodes = (v: GuidedValues) => !v.barcode.none && !v.barcode.exempt
export const barcodeOf = (v: GuidedValues, size: string) => (mayHaveBarcodes(v) ? normalizeBarcode(v.sizes.barcodes[size] ?? '') : '')

/** The barcode typed while there was one size, waiting for the size it belongs to. */
export const looseBarcode = (v: GuidedValues) => (sizesOf(v).length && mayHaveBarcodes(v) ? normalizeBarcode(v.barcode.value) : '')

/** That barcode is this size's; null: it is for none of them. */
export const giveBarcodeTo = (v: GuidedValues, size: string | null): Pick<GuidedValues, 'barcode' | 'sizes'> => ({
  barcode: { ...v.barcode, value: '' },
  sizes: size === null ? v.sizes : { ...v.sizes, barcodes: { ...v.sizes.barcodes, [size]: looseBarcode(v) } },
})

/** The extra detail called size, which a product with sizes cannot have; -1 when there is none. */
export const sizeDetailAt = (v: GuidedValues) => (sizesOf(v).length ? v.extra.findIndex((x) => attributeKeyOf(x.key) === 'size') : -1)

/**
 * Keys: `sizes` (the ticks), `sizes.barcode` (a barcode waits for its size), `sizes.extra` (an extra detail
 * called size), `sizes.barcodes.<size>`.
 */
export function sizesProblems(v: GuidedValues): Record<string, string> {
  const e: Record<string, string> = {}
  const picked = sizesOf(v)
  const { again } = v.sizes
  if (again.length && !isHome(v)) e.sizes = `${sizeList(again)} ${again.length === 1 ? 'is not a usual size' : 'are not usual sizes'} for this type. Tap the sizes you sell again.`
  if (!picked.length) return e
  const own = picked.map(sizeProblem).find(Boolean)
  if (own) e.sizes = own
  else if (picked.length > MAX_SIZE_RUN) e.sizes = `A product can have at most ${MAX_SIZE_RUN} sizes. Leave out ${picked.length - MAX_SIZE_RUN}.`
  else {
    const base = v.sku.trim()
    const by = new Map<string, string>()
    for (const { size, sku } of base ? sizeRows(base, picked) : []) {
      const other = by.get(sku)
      if (other !== undefined) e.sizes ??= `${other} and ${size} make the same SKU, ${sku}. Leave one out or write it another way.`
      else if (SKU_PATTERN.test(base) && !SKU_PATTERN.test(sku)) e.sizes ??= `The SKU is too long to add ${size} to it. Use a shorter SKU for the product.`
      by.set(sku, size)
    }
  }
  if (looseBarcode(v)) e['sizes.barcode'] = `Choose the size that has the barcode ${looseBarcode(v)}.`
  if (sizeDetailAt(v) >= 0) e['sizes.extra'] = 'Remove the extra detail “Size”. Each size is its own now.'
  const used = new Map<string, string>()
  for (const size of picked) {
    const code = barcodeOf(v, size)
    if (!code) continue
    const problem = gtinProblem(code) ?? (used.has(code) ? `This barcode is already on size ${used.get(code)}.` : null)
    if (problem) e[`sizes.barcodes.${size}`] = problem
    else used.set(code, size)
  }
  return e
}

export interface SizeSku {
  size: string
  sku: string
}
export const sizeRows = (base: string, sizes: readonly string[]): SizeSku[] => sizes.map((size) => ({ size, sku: variantSku(base, null, size) }))

/** Why a size's SKU cannot be used, by size. `ours`: the products that may hold one, because they are these sizes. */
export function takenSizes(base: string, sizes: readonly string[], taken: TakenSkus, ours: ReadonlySet<string> = new Set()): Record<string, string> {
  const out: Record<string, string> = {}
  for (const { size, sku } of sizeRows(base, sizes)) {
    const t = taken.get(sku)
    if (!t || (t.product_id && ours.has(t.product_id))) continue
    out[size] = t.deleted ? `The SKU ${sku} belonged to a deleted product.` : `The SKU ${sku} is already used by ${t.is_variant ? 'a size or colour of ' : ''}${t.title ? `“${t.title}”` : 'another product'}.`
  }
  return out
}

/** The first of them as one line under the sizes. */
export function takenLine(why: Readonly<Record<string, string>>): string | null {
  const first = Object.entries(why)[0]
  return first ? `Size ${first[0]}: ${first[1]!.charAt(0).toLowerCase()}${first[1]!.slice(1)} Leave it out, or change the product’s SKU.` : null
}

/** The ticks as the sizes and colours page holds them. */
export function asVariants(sizes: readonly string[], v: GuidedValues, category: string | null | undefined): VariantsState {
  const commercial = Object.fromEntries(sizes.flatMap((z) => (barcodeOf(v, z) ? [[cellKey('', z), { mrp: '', price: '', identifier: barcodeOf(v, z) }]] : [])))
  return { ...emptyVariants(), sizes: [...sizes], sizeSystem: startingSizeSystem(category, sizes), commercial, noBarcodes: !mayHaveBarcodes(v), exempt: v.barcode.exempt }
}

/** The file that adds these sizes to the product. */
export const buildSizesCsv = (product: { sku: string; title: string; category: string }, sizes: readonly string[], v: GuidedValues): string => buildFamilyCsv(product, asVariants(sizes, v, product.category))

/** Ticked sizes the filled size chart has no row for: the approval stops on them. */
export const chartLacks = (v: GuidedValues): string[] => {
  const rows = v.sizeChart.rows.map((r) => r.size).filter((z) => z.trim())
  return rows.length ? sizeFlags(rows, sizesOf(v)).missing : []
}
