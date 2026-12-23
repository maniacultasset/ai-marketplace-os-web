/**
 * W3C-42: the backend's `publishable` (GET /catalog/categories, per category and marketplace) as a
 * calm label on the screens that offer a publish: bulk review, the listing's Review step and the
 * "Sell on" choices. It is read, never computed, and it only informs: nothing here hides, disables
 * or skips a publish. Who may publish stays V1's rule plus the deployment's switch (`publishGate`).
 *
 * Today Amazon T-shirts and kurta read `publishable: false` (api_validated) and still publish,
 * because the backend's publish guard is off. So where publishing is built the label shows only for
 * a category Amazon refuses today: one a seller can draft whose Amazon support is `unsupported`
 * (jeans, trousers, track pants, shorts and skirts, until Amazon's own definition of the type is
 * stored). For the rest it says nothing, so it never contradicts a working Publish button (owner
 * question Q11; the wording lives in one constant). Flipkart reads `unsupported` for every category
 * whatever publishes there, so it proves nothing and stays silent.
 *
 * A brand-wide Amazon pause is not a fact about the category: it stops every category alike, and
 * the pause line on those screens already says so. So a pause adds no category label either;
 * otherwise T-shirts would read "Draft and score only" while Jeans, just as stopped, read nothing.
 */
import { BUILT } from '@/api/capabilities'
import { supportFor, useCatalogCategories, type CatalogCategory, type CategorySupport } from '@/features/products/catalog-categories'
import { mpName } from './format'

/** Q11: the label's words, kept in one place until the owner confirms them. */
export const DRAFT_SCORE_ONLY = 'Draft and score only'

/**
 * The label for one category on one marketplace (pure), or null. Null when the backend sends no
 * answer (older backend, catalog not read), when it says publishable, or while publishing to the
 * marketplace is open and Amazon does not refuse the category (see the header).
 */
export function publishNote(support: CategorySupport | null, publishOpen: boolean, marketplace: string): string | null {
  if (!support || support.publishable) return null
  const refused = marketplace === 'amazon' && support.supportLevel === 'unsupported' && support.availability !== 'not_available'
  if (publishOpen && !refused) return null
  return `${DRAFT_SCORE_ONLY} on ${mpName(marketplace)} for now`
}

/** The labels for several marketplaces of one category (pure); only the ones that say something. */
export function publishNotes(
  catalog: readonly CatalogCategory[] | null | undefined,
  category: string | null | undefined,
  marketplaces: readonly string[],
  open: (marketplace: string) => boolean,
): Partial<Record<string, string>> {
  const out: Partial<Record<string, string>> = {}
  for (const m of marketplaces) {
    const note = publishNote(supportFor(catalog, category, m), open(m), m)
    if (note) out[m] = note
  }
  return out
}

/**
 * Whether publishing counts as open for the label (pure). Only publishing not built closes it. The
 * brand's Amazon pause never does (see the header), and nothing waits on a read, so the label
 * never flashes on a listing that publishes.
 */
export function labelPublishOpen(built: boolean): boolean {
  return built
}

/** labelPublishOpen for this deployment, per marketplace. */
export function usePublishOpen(): (marketplace: string) => boolean {
  return () => labelPublishOpen(BUILT['listings.publish'])
}

/** publishNotes for the signed-in brand, from the catalog read. Nothing while it is pending or failed. */
export function usePublishNotes(category: string | null | undefined, marketplaces: readonly string[]): Partial<Record<string, string>> {
  const catalog = useCatalogCategories()
  const open = usePublishOpen()
  return publishNotes(catalog.data?.items, category, marketplaces, open)
}
