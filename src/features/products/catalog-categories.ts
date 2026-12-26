/**
 * The categories a seller can pick, read from the backend (`GET /catalog/categories`, client
 * feedback 11 Nov). Each carries its plain label, whether it can be picked for a new product
 * (lamps only while the backend's lamps switch is on) and, per marketplace, the product type the
 * listing sends. While the read is pending or failed the pickers fall back to the built-in list
 * (./category-options.ts), so the form never blocks on it.
 *
 * W3C-41: `enabled` alone decides what can be picked. A category behind the backend's
 * NEW_CATEGORIES_ENABLED switch arrives with `enabled: false` for a tenant without it, so it is
 * never offered. `availability` and, per marketplace, `support_level` and `publishable` only
 * inform: they never hide or block a category (lamps read `not_available` and still list; Amazon
 * T-shirts and kurta read `publishable: false` and still publish while the backend's guard is off).
 *
 * `other_clothing` (./own-words.ts) is no ordinary category: it is picked only through the seller's own
 * words, and its marketplace types are placeholders, so nothing here lists it or words them.
 */
import { useQuery } from '@tanstack/react-query'
import { api, unwrap } from '@/api/client'
import type { Schema } from '@/api/types'
import { useKeys } from '@/lib/query-keys'
import { categoryGroup } from './categories'
import { brandCategoryChoices, type CategoryOption } from './category-options'
import { OTHER_CLOTHING } from './own-words'

export type CatalogCategory = Schema<'CategoryOut'>
export type CatalogMapping = Schema<'MarketplaceCategoryOut'>
export type CategoryCatalog = Schema<'CategoryCatalogOut'>
type Marketplace = CatalogMapping['marketplace']
export type Availability = CatalogCategory['availability']
export type SupportLevel = CatalogMapping['support_level']

const NAME: Record<Marketplace, string> = { amazon: 'Amazon', flipkart: 'Flipkart', myntra: 'Myntra', meesho: 'Meesho', nykaa: 'Nykaa Fashion' }
const ORDER: readonly Marketplace[] = ['amazon', 'flipkart']

export function useCatalogCategories() {
  const keys = useKeys()
  return useQuery({
    queryKey: [...keys.all(), 'catalog', 'categories'] as const,
    queryFn: () => unwrap(api.GET('/catalog/categories')),
    staleTime: 10 * 60_000,
    retry: 1,
  })
}

/**
 * The calm word a picker shows beside a category for its availability (W3C-41). `draft` (drafted
 * and scored from the standard template) is every offered category today, so it says nothing.
 * `not_available` says nothing either: `enabled` decides what is offered, and lamps read
 * `not_available` while they still list.
 */
export const AVAILABILITY_NOTE: Record<Availability, string | null> = {
  available: 'Detailed checks',
  draft: null,
  not_available: null,
}

/** The availability word for one category, or null (an older backend sends no `availability`). */
export function availabilityNote(item: Pick<CatalogCategory, 'availability'> | null | undefined): string | null {
  const a = item?.availability
  return a && a in AVAILABILITY_NOTE ? AVAILABILITY_NOTE[a] : null
}

/**
 * The slugs the catalog lists but a suggestion may not offer (pure): switched off or switch-gated for
 * this tenant, and the row for the seller's own words, which means nothing without them.
 */
export function hiddenCategories(items: readonly CatalogCategory[] | null | undefined): ReadonlySet<string> {
  return new Set((items ?? []).filter((c) => !c.enabled || c.category === OTHER_CLOTHING).map((c) => c.category))
}

export interface CategorySupport {
  availability: Availability
  supportLevel: SupportLevel
  /** The backend's word (true only at `live_tested`). Read, never computed; it stops no publish. */
  publishable: boolean
}

/**
 * What the backend says about listing `category` on `marketplace` (pure): null when the catalog
 * has no such category or mapping, or comes from an older backend without the W3C-16 fields, so a
 * screen shows nothing rather than a guess.
 */
export function supportFor(items: readonly CatalogCategory[] | null | undefined, category: string | null | undefined, marketplace: string): CategorySupport | null {
  const slug = (category ?? '').trim()
  if (!slug || slug === OTHER_CLOTHING || !items) return null
  const item = items.find((c) => c.category === slug)
  const m = item?.marketplaces?.find((x) => x.marketplace === marketplace)
  if (!item || !m || item.availability === undefined || m.support_level === undefined || typeof m.publishable !== 'boolean') return null
  return { availability: item.availability, supportLevel: m.support_level, publishable: m.publishable }
}

/**
 * The picker's choices from the catalog (pure): the categories that can be picked, plus the
 * current value when it is another one (an old draft or a switched-off category still shows).
 */
export function catalogChoices(items: readonly CatalogCategory[], current = ''): CategoryOption[] {
  const cur = current.trim()
  const out: CategoryOption[] = items
    .filter((c) => c.enabled && c.category !== OTHER_CLOTHING)
    .map((c) => {
      const note = availabilityNote(c)
      return { value: c.category, label: c.label, mapped: true, group: categoryGroup(c.category, c.group), ...(note ? { note } : {}) }
    })
  if (cur && cur !== OTHER_CLOTHING && !out.some((c) => c.value === cur)) {
    const known = items.find((c) => c.category === cur)
    out.push({ value: cur, label: known?.label ?? cur, mapped: !!known, group: categoryGroup(cur, known?.group) })
  }
  return out
}

/**
 * The choices for one picker (pure): the catalog's once read, else the built-in list. Lamps
 * count as offered in the built-in list only while their switch is on.
 */
export function pickerChoices(catalog: readonly CatalogCategory[] | null | undefined, lampsEnabled: boolean, current = ''): CategoryOption[] {
  return catalog ? catalogChoices(catalog, current) : brandCategoryChoices(lampsEnabled, current.trim() === OTHER_CLOTHING ? '' : current)
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** "Kurta (KURTA)" for an upper-case code, "Kurta" when the code is the name in other words. */
export function typeText(m: Pick<CatalogMapping, 'product_type' | 'product_type_name'>): string {
  const code = m.product_type
  const name = m.product_type_name || code
  const sameWords = squash(code) === squash(name) && code !== code.toUpperCase()
  return sameWords ? name : `${name} (${code})`
}

/**
 * "On Amazon: Kurta (KURTA) · On Flipkart: Kurta" for the marketplaces the product is listed on
 * (every one the category maps to when none is ticked yet); null when nothing maps (pure).
 */
export function mappingText(item: CatalogCategory | null | undefined, listOn: readonly Marketplace[] = []): string | null {
  if (!item || item.category === OTHER_CLOTHING) return null
  const wanted = listOn.length ? listOn : ORDER
  const parts = ORDER.filter((m) => wanted.includes(m))
    .map((m) => (item.marketplaces ?? []).find((x) => x.marketplace === m))
    .filter((x): x is CatalogMapping => !!x)
    .map((x) => `On ${NAME[x.marketplace]}: ${typeText(x)}`)
  return parts.length ? parts.join(' · ') : null
}

/** The marketplaces ticked for the product that have no template for the category (pure). */
export function unmappedOn(item: CatalogCategory | null | undefined, listOn: readonly Marketplace[]): Marketplace[] {
  if (!item || item.category === OTHER_CLOTHING) return []
  return ORDER.filter((m) => listOn.includes(m) && !(item.marketplaces ?? []).some((x) => x.marketplace === m))
}

/** "Flipkart can’t list this category yet." for the ticked marketplaces with no template; null when every one maps (pure). */
export function unmappedText(item: CatalogCategory | null | undefined, listOn: readonly Marketplace[]): string | null {
  const missing = unmappedOn(item, listOn)
  if (!missing.length) return null
  return `${missing.map((m) => NAME[m]).join(' and ')} can’t list this category yet.`
}

export const marketplaceName = (m: Marketplace) => NAME[m]
