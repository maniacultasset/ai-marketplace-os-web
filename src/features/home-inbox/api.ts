/**
 * Home and Inbox reads. Every call is typed from the contract and checked against the backend
 * (`.backend/apps/api/app/api/v1/routers/*`):
 *
 *   GET /listings                          listings.py listings_list   (tenant:read; status, marketplace,
 *                                          product_id, limit 1..200, cursor; newest first; no total)
 *   GET /products?limit=1                  products.py products_list   (tenant:read)
 *   GET /tasks, GET /issues                tasks.py / issues.py        (via features/inbox/api)
 *   GET /marketplaces/accounts             marketplaces.py             (via features/marketplaces/api)
 *   GET /tenants/me                        tenants.py                  (via features/brand/api)
 *   GET /listings/{id}, /{id}/submissions  listings.py                 (via features/listings/api)
 *   GET /products/{id}                     products.py                 (via features/products/api)
 *   POST /issues/{id}/dismiss              issues.py issues_dismiss    (via features/inbox/api; Idempotency-Key)
 *
 *   GET /home/summary                      home.py home_summary        (tenant:read; exact counts,
 *                                          the caller's work, agent activity, marketplace next steps)
 *   GET /home/brands                       home.py home_brands         (tenant:read; each of the
 *                                          caller's brands, counted inside that brand)
 *
 * Home reads GET /home/summary. The API has no GET /issues/{id}; the issue reads here walk pages
 * with a hard cap.
 */
import { queryOptions, useQueries, useQuery } from '@tanstack/react-query'
import { useCallback } from 'react'
import { api, unwrap } from '@/api/client'
import type { Schema } from '@/api/types'
import { fetchIssuesPage, homeSummaryKey } from '@/features/inbox/api'
import { linkedIssues, type Issue } from '@/features/inbox/model'
import { waitingDrafts, type WaitingDrafts } from './summary-model'
import { autoFixedOn, versionRef } from '@/features/listing-flow/auto-fix-model'
import { listingDetailQuery } from '@/features/listings/api'
import { productQuery } from '@/features/products/api'
import { viewsById } from '@/features/products/image-views'
import { supportsCandidates } from '@/features/analytics-images/images/candidates-model'
import { useKeys, type QueryKeys } from '@/lib/query-keys'

type Listing = Schema<'ListingOut'>

/** Pages a listings walk reads at most. */
const LISTINGS_PAGES = 5
const HOME_REFRESH_MS = 60_000
/** One page of drafts: enough to say that some wait. */
const WAITING_LIMIT = 200

export async function walkListings(
  fetchPage: (cursor: string | undefined) => Promise<{ data: Listing[]; page: { has_more: boolean; next_cursor?: string | null } }>,
  maxPages = LISTINGS_PAGES,
): Promise<{ rows: Listing[]; complete: boolean }> {
  const rows: Listing[] = []
  let cursor: string | undefined
  for (let i = 0; i < maxPages; i++) {
    const page = await fetchPage(cursor)
    rows.push(...page.data)
    if (!page.page.has_more || !page.page.next_cursor) return { rows, complete: true }
    cursor = page.page.next_cursor
  }
  return { rows, complete: false }
}

/** While Kuinn is writing drafts (a write, photo check or import job pending), so new questions
 * and issues reach the badge and the Inbox counts within seconds of a bulk draft landing (B28). */
const HOME_BUSY_REFRESH_MS = 20_000
/** The fast rate stops after this long with no change in the summary (a job stuck pending). */
export const HOME_BUSY_CAP_MS = 15 * 60_000

type HomeSummaryData = Schema<'HomeSummaryOut'>
type Activity = HomeSummaryData['activity'][number]

/**
 * The jobs whose results land in the Inbox while they run: drafting, photo checks, imports. Not
 * `listings.in_progress`: it also counts listings sent and waiting on the marketplace, which can
 * take hours, and a stuck one never ends. Not a pending send either: nothing reaches the Inbox
 * until the marketplace answers.
 */
const WRITING_KINDS: ReadonlySet<Activity['kind']> = new Set(['write', 'photo_check', 'import'])

/** Whether the summary says Kuinn is writing drafts right now (a pending write-side job). */
export function isWriting(s: Pick<HomeSummaryData, 'activity'>): boolean {
  return s.activity.some((a) => a.state === 'pending' && WRITING_KINDS.has(a.kind))
}

/**
 * How often the summary re-reads: every 20 s while drafts are being written, for at most
 * `HOME_BUSY_CAP_MS` of no change (`unchangedForMs`), else once a minute.
 */
export function summaryRefreshMs(s: Pick<HomeSummaryData, 'activity'> | undefined, unchangedForMs = 0): number {
  if (!s || !isWriting(s)) return HOME_REFRESH_MS
  return unchangedForMs >= HOME_BUSY_CAP_MS ? HOME_REFRESH_MS : HOME_BUSY_REFRESH_MS
}

/** What a re-read can change that matters here (not `as_of`, which every read moves). */
function summaryPrint(s: HomeSummaryData): string {
  return JSON.stringify([s.inbox, s.listings, s.needs_you, s.activity.map((a) => [a.kind, a.state, a.at, a.listing_id ?? null, a.import_id ?? null])])
}

/**
 * How long the summary has read the same (`summaryPrint`), per cache entry. Every observer's
 * interval asks with the same entry, so they share one clock; a changed read restarts it.
 */
export function summaryChangeClock() {
  const seen = new WeakMap<object, { print: string; since: number }>()
  return (entry: object, s: HomeSummaryData | undefined, now = Date.now()): number => {
    if (!s) return 0
    const print = summaryPrint(s)
    const last = seen.get(entry)
    if (!last || last.print !== print) {
      seen.set(entry, { print, since: now })
      return 0
    }
    return now - last.since
  }
}

const unchangedFor = summaryChangeClock()

export const homeSummaryQuery = (keys: QueryKeys) =>
  queryOptions({
    queryKey: homeSummaryKey(keys),
    queryFn: ({ signal }) => unwrap(api.GET('/home/summary', { signal })),
  })

/**
 * Home's one read (client feedback 11 Nov, item 6): exact counts, what needs the caller, the
 * agent's recent work and each marketplace's next step. Under `listings.lists()`, so every
 * listing mutation that invalidates lists refreshes Home; an issue or task invalidation refreshes
 * it too (`createQueryClient`). Its `inbox` counts are the one source of the sidebar badge and the
 * Inbox header (B28), so the sidebar reads it on every page. The read takes the query's abort
 * signal, so an invalidation that cancels an in-flight read really stops it.
 */
export function useHomeSummary() {
  const keys = useKeys()
  return useQuery({
    ...homeSummaryQuery(keys),
    refetchInterval: (q) => summaryRefreshMs(q.state.data, unchangedFor(q, q.state.data)),
    refetchIntervalInBackground: false,
  })
}

/**
 * Drafts that only wait for a marketplace's format, per marketplace, for the line on Home's
 * marketplace cards. The summary counts drafts but not why they wait, so the draft bucket itself is
 * read, and only while it holds something. Null until read, or when the read failed: no line then.
 */
export function useWaitingDrafts(drafts: number): WaitingDrafts | null {
  const keys = useKeys()
  const q = useQuery({
    queryKey: [...keys.listings.lists(), 'home-waiting-drafts'] as const,
    queryFn: ({ signal }) => unwrap(api.GET('/listings', { params: { query: { bucket: 'draft', limit: WAITING_LIMIT } }, signal })),
    enabled: drafts > 0,
    refetchInterval: HOME_REFRESH_MS,
    refetchIntervalInBackground: false,
  })
  return drafts > 0 && q.data ? waitingDrafts(q.data.data) : null
}

/**
 * Every brand of the caller side by side (client feedback item 18): GET /home/brands, each brand
 * counted by the backend inside that brand. Read only while the all-brands view is open.
 */
export function useHomeBrands(enabled: boolean) {
  const keys = useKeys()
  return useQuery({
    queryKey: [...keys.listings.lists(), 'home-brands'] as const,
    queryFn: () => unwrap(api.GET('/home/brands')),
    enabled,
    refetchInterval: HOME_REFRESH_MS,
    refetchIntervalInBackground: false,
  })
}

/**
 * What the brand has saved, for first run: nothing, one product (with its id), or several.
 * `needsCategory`: that one product was saved without a category, and no draft can start before it has one.
 */
export type SavedProducts = { kind: 'none' } | { kind: 'one'; productId: string; needsCategory: boolean } | { kind: 'many' }

/**
 * One product with its sizes and colours is several rows but one product to open: its own page, never
 * a size's page, because only the product's page can start a draft.
 */
export function savedProducts(rows: readonly Pick<Schema<'ProductOut'>, 'id' | 'parent_product_id' | 'category'>[], hasMore: boolean): SavedProducts {
  if (!rows.length) return { kind: 'none' }
  const products = new Set(rows.map((p) => p.parent_product_id ?? p.id))
  const [only] = products
  const own = rows.find((p) => p.id === only)
  return !hasMore && products.size === 1 && own ? { kind: 'one', productId: own.id, needsCategory: own.category === null } : { kind: 'many' }
}

/** The brand's products for the first-run screen (one page is enough). */
export function useSavedProducts() {
  const keys = useKeys()
  return useQuery({
    queryKey: [...keys.products.list(), 'first-run'] as const,
    queryFn: async () => {
      const page = await unwrap(api.GET('/products', { params: { query: { limit: 50 } } }))
      return savedProducts(page.data, page.page.has_more)
    },
  })
}

/**
 * Products for task rows (SKU and title), deduplicated, sharing the product page's cache entry.
 * `pending` is true while any of them is still on its first read, so a row can paint once with its
 * title and meta together. A failed read is not pending, also not while it is tried again, and is not
 * in the map: the row falls back to the kind-only meta.
 */
export function useProductsById(ids: readonly (string | null | undefined)[]): ProductsById {
  const keys = useKeys()
  const unique = [...new Set(ids.filter((x): x is string => !!x))].slice(0, 25)
  const results = useQueries({ queries: unique.map((id) => ({ ...productQuery(keys, id), meta: { toast: false }, retry: false })) })
  const map = new Map<string, ProductSummary>()
  unique.forEach((id, i) => {
    const d = results[i]?.data
    if (d) map.set(id, { sku: d.sku, title: d.title, photoFixes: supportsCandidates(d.image_details), views: viewsById(d) })
  })
  return { map, pending: results.some((r) => r.isPending && !r.isFetchedAfterMount) }
}

/**
 * The product behind each issue's listing (IssueOut carries listing_id only). One listing detail
 * read per distinct listing, shared with the review and product pages' cache, capped like
 * useProductsById. A failed read leaves that issue without a product name.
 */
export function useListingProductIds(listingIds: readonly (string | null | undefined)[]): { map: Map<string, string>; pending: boolean } {
  const keys = useKeys()
  const unique = [...new Set(listingIds.filter((x): x is string => !!x))].slice(0, 25)
  const results = useQueries({ queries: unique.map((id) => ({ ...listingDetailQuery(keys, id), meta: { toast: false }, retry: false })) })
  const map = new Map<string, string>()
  unique.forEach((id, i) => {
    const d = results[i]?.data
    if (d) map.set(id, d.data.product_id)
  })
  return { map, pending: results.some((r) => r.isPending && !r.isFetchedAfterMount) }
}

/**
 * `photoFixes`: the backend offers photo fixes on this product (SI7 image candidates). `views`: each
 * saved photo's signed link by image id, refreshed with the product read.
 */
export type ProductSummary = { sku: string; title: string; photoFixes?: boolean; views?: ReadonlyMap<string, string> }
export type ProductsById = { map: Map<string, ProductSummary>; pending: boolean }

const ISSUE_STATUSES = ['open', 'auto_fixed', 'resolved', 'dismissed'] as const

/**
 * Every issue on one listing, all statuses (4 small requests; a listing has few issues). Used by
 * Issue detail to find the issue by id, since the API has no GET /issues/{id}.
 */
export function useListingIssues(listingId: string | undefined) {
  const keys = useKeys()
  return useQuery({
    queryKey: [...keys.issues.all(), 'by-listing', listingId ?? null] as const,
    enabled: !!listingId,
    queryFn: async (): Promise<Issue[]> => {
      const pages = await Promise.all(
        ISSUE_STATUSES.map((status) => walkIssues((cursor) => fetchIssuesPage({ status, listingId }, cursor), 2)),
      )
      return pages.flat()
    },
  })
}

async function walkIssues(fetchPage: (cursor: string | undefined) => Promise<{ data: Issue[]; page: { has_more: boolean; next_cursor?: string | null } }>, maxPages: number) {
  const rows: Issue[] = []
  let cursor: string | undefined
  for (let i = 0; i < maxPages; i++) {
    const page = await fetchPage(cursor)
    rows.push(...page.data)
    if (!page.page.has_more || !page.page.next_cursor) break
    cursor = page.page.next_cursor
  }
  return rows
}

/**
 * A deep link without `?listing=`: look for the issue among the newest issues of each status
 * (up to 4 pages of 50 each). Returns its listing id, or null when it is not there.
 */
export function useFindIssueListing(issueId: string, enabled: boolean) {
  const keys = useKeys()
  return useQuery({
    queryKey: [...keys.issues.all(), 'find', issueId] as const,
    enabled,
    queryFn: async (): Promise<string | null> => {
      for (const status of ISSUE_STATUSES) {
        const rows = await walkIssues((cursor) => fetchIssuesPage({ status }, cursor), 4)
        const hit = rows.find((i) => i.id === issueId)
        if (hit) return hit.listing_id
      }
      return null
    },
  })
}

/**
 * One listing's fix trail: its `auto_fixed` rows (code fixes) and its `resolved` rows closed by an
 * AI rewrite (`ai_correction`; the API has no resolution filter, so they are picked here). Up to
 * 4 pages of each. Under `issues.all()`, so a regenerate, edit or re-check refreshes it.
 */
export function fixTrailQuery(keys: QueryKeys, listingId: string) {
  return queryOptions({
    queryKey: [...keys.issues.all(), 'fix-trail', listingId] as const,
    staleTime: 20_000,
    queryFn: async (): Promise<Issue[]> => {
      const [fixed, resolved] = await Promise.all(
        (['auto_fixed', 'resolved'] as const).map((status) => walkIssues((cursor) => fetchIssuesPage({ status, listingId }, cursor), 4)),
      )
      return [...fixed!, ...resolved!.filter((i) => i.resolution === 'ai_correction')]
    },
  })
}

/**
 * One listing's open issues (up to 4 pages). The Review gates fold in its blocking ones, so they
 * count what the server's `needs_you_count` counts (prod demo 9 Nov: the header said "Needs your
 * info · 3" for three failed photo checks while Review said "0 need you"). Under `issues.all()`.
 */
export function useOpenListingIssues(listingId: string | undefined) {
  const keys = useKeys()
  return useQuery({
    queryKey: [...keys.issues.all(), 'open-by-listing', listingId ?? null] as const,
    enabled: !!listingId,
    staleTime: 20_000,
    queryFn: (): Promise<Issue[]> => walkIssues((cursor) => fetchIssuesPage({ status: 'open', listingId }, cursor), 4),
  })
}

export function useFixTrail(listingId: string) {
  const keys = useKeys()
  return useQuery(fixTrailQuery(keys, listingId))
}

type FixRef = { id: string; current_version_id?: string | null }

/**
 * How many fixes each listing's current version carries (for chips and "Approve all"). Reads the
 * trail and the listing detail (for when the version was written; shared with the review's cache).
 * A failed trail read counts none; a failed detail read falls back to the version id alone.
 */
export function useFixCounts(listings: readonly FixRef[]): { pending: boolean; counts: Map<string, number> } {
  const keys = useKeys()
  const combine = useCallback(
    (rs: { isPending: boolean; data?: unknown }[]) => {
      const n = listings.length
      const counts = new Map<string, number>()
      listings.forEach((l, i) => {
        const trail = rs[i]?.data as Issue[] | undefined
        const detail = rs[n + i]?.data as { data: Parameters<typeof versionRef>[0] } | undefined
        counts.set(l.id, autoFixedOn(trail ?? [], detail ? versionRef(detail.data) : { id: l.current_version_id }).length)
      })
      return { pending: rs.some((r) => r.isPending), counts }
    },
    [listings],
  )
  return useQueries({
    queries: [
      ...listings.map((l) => ({ ...fixTrailQuery(keys, l.id), meta: { toast: false }, retry: false })),
      ...listings.map((l) => ({ ...listingDetailQuery(keys, l.id), meta: { toast: false } })),
    ],
    combine,
  })
}

/** Pages of open issues walked to find a task's linked issues (the API has no task filter). */
const TASK_ISSUE_PAGES = 4

/**
 * The open issues linked to an account task (`human_task_id`), from GET /issues?status=open
 * walked up to a cap. Under `issues.all()`, so a dismiss, regenerate or re-check refreshes it.
 */
export function useTaskIssues(taskId: string, enabled = true) {
  const keys = useKeys()
  return useQuery({
    queryKey: [...keys.issues.all(), 'by-task', taskId] as const,
    enabled,
    queryFn: async (): Promise<Issue[]> => {
      const rows = await walkIssues((cursor) => fetchIssuesPage({ status: 'open' }, cursor), TASK_ISSUE_PAGES)
      return linkedIssues(taskId, rows)
    },
  })
}
