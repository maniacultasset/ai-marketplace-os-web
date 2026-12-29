/**
 * Tenant-scoped query keys (every key starts with ['t', tenantId], so a
 * tenant switch / logout can clear everything). Declared for ALL features up front; features
 * use these, never ad-hoc arrays, so invalidations from one screen reach every other screen.
 *
 *   const keys = useKeys()
 *   useQuery({ queryKey: keys.products.list(), ... })
 *   queryClient.invalidateQueries({ queryKey: keys.products.list() })
 */
import { useMemo } from 'react'
import type { Schema, V1Paths } from '@/api/types'
import { useSession } from '@/lib/auth'

/** The query params of `GET <path>` from the contract (so filters can never drift from it). */
type QueryOf<P extends keyof V1Paths> = V1Paths[P] extends { get: { parameters: { query?: infer Q } } }
  ? NonNullable<Q>
  : never

export type ImportRowsStatus = QueryOf<'/imports/{import_id}/rows'>['status']
export type Marketplace = Schema<'Marketplace'>
export interface RulesFilters {
  marketplace?: Marketplace
  category?: string
}

export type ListingStatus = Schema<'ListingStatus'>
export interface ListingsFilters {
  status?: ListingStatus
  marketplace?: Marketplace
  productId?: string
}
export type IssueStatus = NonNullable<QueryOf<'/issues'>['status']>
export interface IssuesFilters {
  /** Backend default: 'open'. */
  status?: IssueStatus
  listingId?: string
  source?: Schema<'ErrorSource'>
  errorCode?: Schema<'ErrorCode'>
  marketplace?: Marketplace
}
/** Backend default: 'open'. */
export type TaskStatus = NonNullable<QueryOf<'/tasks'>['status']>
/** ISO dates (YYYY-MM-DD); null means the backend default window. */
export interface AnalyticsRange {
  from?: string | null
  to?: string | null
}
/** GET /admin/signup-requests `status`; the backend default (absent) lists every status. */
export type SignupStatus = NonNullable<QueryOf<'/admin/signup-requests'>['status']>
/** GET /invites `status`; absent lists every status. */
export type InviteStatus = NonNullable<QueryOf<'/invites'>['status']>
/** GET /admin/tenants `status`; absent lists every tenant. */
export type TenantStatus = NonNullable<QueryOf<'/admin/tenants'>['status']>

/** GET /monitoring/alerts `state`; the backend default is 'open' (open and acknowledged). */
export type MonitoringAlertState = NonNullable<QueryOf<'/monitoring/alerts'>['state']>
export interface MonitoringAlertsFilters {
  state?: MonitoringAlertState
  listingId?: string
  kind?: string
}
/** GET /listing-health/snapshots filters (V2 Week 2 marketplace listings); absent: every one. */
export interface SnapshotFilters {
  accountId?: string
  inKuinn?: boolean
  suppressed?: boolean
}

export function keysFor(tid: string) {
  const T = ['t', tid] as const
  return {
    /** Prefix of every key for this tenant. */
    all: () => T,
    me: () => [...T, 'me'] as const,
    /** GET /auth/security (per user; the tenant prefix keeps it inside the tenant clear). */
    security: () => [...T, 'security'] as const,
    /** GET /auth/devices: this user's trusted browsers (per user, inside the tenant clear too). */
    devices: () => [...T, 'devices'] as const,
    capabilities: () => [...T, 'capabilities'] as const,
    products: {
      all: () => [...T, 'products'] as const,
      list: () => [...T, 'products', 'list'] as const,
      detail: (productId: string) => [...T, 'products', 'detail', productId] as const,
      /** V2 research: GET /competitors/products/{product_id}. Under the product, so an edit of its price or type reads it again. */
      similar: (productId: string) => [...T, 'products', 'detail', productId, 'similar'] as const,
    },
    imports: {
      all: () => [...T, 'imports'] as const,
      /** GET /imports/{id} (ImportReport). Also the prefix of that import's rows. */
      detail: (importId: string) => [...T, 'imports', importId] as const,
    },
    importRows: {
      /** Prefix for every status filter of one import's rows. */
      all: (importId: string) => [...T, 'imports', importId, 'rows'] as const,
      list: (importId: string, status?: ImportRowsStatus) =>
        [...T, 'imports', importId, 'rows', { status: status ?? null }] as const,
    },
    jobs: {
      all: () => [...T, 'jobs'] as const,
      detail: (jobId: string) => [...T, 'jobs', jobId] as const,
    },
    marketplaceAccounts: {
      all: () => [...T, 'marketplaces'] as const,
      list: () => [...T, 'marketplaces', 'accounts'] as const,
    },
    rules: {
      all: () => [...T, 'rules'] as const,
      list: (filters: RulesFilters = {}) =>
        [...T, 'rules', { marketplace: filters.marketplace ?? null, category: filters.category ?? null }] as const,
    },
    /** GET /invites (team:manage). */
    invites: {
      all: () => [...T, 'invites'] as const,
      list: (status: InviteStatus | null) => [...T, 'invites', { status }] as const,
    },
    members: {
      all: () => [...T, 'members'] as const,
      list: () => [...T, 'members'] as const,
    },
    /**
     * Listings. `detail(id)` is also the prefix of that listing's history/preview/status/submissions,
     * so invalidating `detail(id)` after an edit/regenerate/publish refreshes all of them.
     * After a mutation also invalidate `listings.lists()` (every filtered list), `issues.all()`,
     * `tasks.all()` and `analytics.all()` when the action changes counts.
     */
    listings: {
      all: () => [...T, 'listings'] as const,
      lists: () => [...T, 'listings', 'list'] as const,
      list: (f: ListingsFilters = {}) =>
        [
          ...T,
          'listings',
          'list',
          { status: f.status ?? null, marketplace: f.marketplace ?? null, productId: f.productId ?? null },
        ] as const,
      /** GET /listings/{id} (value: Versioned<ListingDetail> — body + ETag, see src/api/etag.ts). */
      detail: (listingId: string) => [...T, 'listings', 'detail', listingId] as const,
      history: (listingId: string) => [...T, 'listings', 'detail', listingId, 'history'] as const,
      /** GET /listings/{id}/versions (item 17: who made, edited and approved each version). */
      versions: (listingId: string) => [...T, 'listings', 'detail', listingId, 'versions'] as const,
      preview: (listingId: string) => [...T, 'listings', 'detail', listingId, 'preview'] as const,
      status: (listingId: string) => [...T, 'listings', 'detail', listingId, 'status'] as const,
      submissions: (listingId: string) => [...T, 'listings', 'detail', listingId, 'submissions'] as const,
      /** GET /listings/{id}/resolution (SI11 "What Kuinn did"). */
      resolution: (listingId: string) => [...T, 'listings', 'detail', listingId, 'resolution'] as const,
      /** GET /listings/{id}/issue-history (feedback item 20 "Issues and fixes"). */
      issueHistory: (listingId: string) => [...T, 'listings', 'detail', listingId, 'issue-history'] as const,
      /** GET /listings/{id}/requirements (feedback item 16: each field's marketplace limits and rules). */
      requirements: (listingId: string) => [...T, 'listings', 'detail', listingId, 'requirements'] as const,
      /**
       * V2 Listing Health, all under detail(id) so a listing's invalidation reaches them.
       * `health(id)` is their prefix: after a scan or a fix invalidate it.
       */
      health: (listingId: string) => [...T, 'listings', 'detail', listingId, 'health'] as const,
      /** GET /listing-health/scans?listing_id (finished scans, newest first). */
      healthScans: (listingId: string) => [...T, 'listings', 'detail', listingId, 'health', 'scans'] as const,
      /** GET /listing-health/scans/{scan_id} (one scan, its report once succeeded). */
      healthScan: (listingId: string, scanId: string) => [...T, 'listings', 'detail', listingId, 'health', 'scan', scanId] as const,
      /** GET /listing-health/fixes?listing_id (newest first). */
      healthFixes: (listingId: string) => [...T, 'listings', 'detail', listingId, 'health', 'fixes'] as const,
      /** GET /listing-health/fixes/{fix_id}. */
      healthFix: (listingId: string, fixId: string) => [...T, 'listings', 'detail', listingId, 'health', 'fix', fixId] as const,
      /** GET /listing-health/fixes/{fix_id}/history (one fix's events, oldest first). */
      healthFixEvents: (listingId: string, fixId: string) =>
        [...T, 'listings', 'detail', listingId, 'health', 'fix', fixId, 'history'] as const,
      /** GET /listing-health/listings/{listing_id}/fix-history (every fix event of the listing). */
      healthFixHistory: (listingId: string) => [...T, 'listings', 'detail', listingId, 'health', 'fix-history'] as const,
      /** V2 Week 2: GET /keywords/listings/{listing_id} (the latest keyword set and its coverage). */
      keywords: (listingId: string) => [...T, 'listings', 'detail', listingId, 'keywords'] as const,
      /** V2 Week 2: GET /monitoring/listings/{listing_id}/timeline (change events, newest first). */
      monitoringTimeline: (listingId: string) => [...T, 'listings', 'detail', listingId, 'monitoring-timeline'] as const,
      /** V2 Week 2: GET /monitoring/listings/{listing_id}/sent (what was sent beside what the marketplace has). */
      monitoringSent: (listingId: string) => [...T, 'listings', 'detail', listingId, 'monitoring-sent'] as const,
      /** V2 Week 4: GET /competitors/listings/{listing_id} (the newest comparable set and the price position). */
      competitors: (listingId: string) => [...T, 'listings', 'detail', listingId, 'competitors'] as const,
    },
    /** V2 Week 4 profit: GET /profit/fee-tables (the brand's fee tables, every pair). */
    profit: {
      all: () => [...T, 'profit'] as const,
      feeTables: () => [...T, 'profit', 'fee-tables'] as const,
    },
    /**
     * V2 Week 2 monitoring alerts. `all()` prefixes every list and every alert: after an
     * acknowledge invalidate it.
     */
    monitoring: {
      all: () => [...T, 'monitoring'] as const,
      alerts: (f: MonitoringAlertsFilters = {}) =>
        [...T, 'monitoring', 'alerts', { state: f.state ?? 'open', listingId: f.listingId ?? null, kind: f.kind ?? null }] as const,
      /** GET /monitoring/listings: one plain answer per live listing. An acknowledge does not change it. */
      listings: () => [...T, 'monitoring', 'listings'] as const,
      alert: (alertId: string) => [...T, 'monitoring', 'alert', alertId] as const,
    },
    /**
     * V2 Week 2 Listing Health reads that are not one listing's: the marketplace listings (latest
     * reads) and whether any fix has run for the brand. `all()` prefixes both: after a catalog
     * import or a Bring into Kuinn invalidate `snapshots()` (every filter). `scans()` prefixes the
     * finished health checks read for those rows: after a check ends invalidate it.
     */
    listingHealth: {
      all: () => [...T, 'listing-health'] as const,
      snapshots: () => [...T, 'listing-health', 'snapshots'] as const,
      snapshotList: (f: SnapshotFilters = {}) =>
        [
          ...T,
          'listing-health',
          'snapshots',
          { accountId: f.accountId ?? null, inKuinn: f.inKuinn ?? null, suppressed: f.suppressed ?? null },
        ] as const,
      scans: () => [...T, 'listing-health', 'scans'] as const,
      /** GET /listing-health/scans (the brand's newest finished checks, for the row scores). */
      recentScans: () => [...T, 'listing-health', 'scans', 'recent'] as const,
      /** GET /listing-health/scans?snapshot_id (one marketplace listing's finished checks). */
      snapshotScans: (snapshotId: string) => [...T, 'listing-health', 'scans', 'of', snapshotId] as const,
      /** GET /listing-health/scans/{scan_id} of a marketplace listing (a finished one, with its report). */
      snapshotScan: (snapshotId: string, scanId: string) => [...T, 'listing-health', 'scan', snapshotId, scanId] as const,
      /** One row of the snapshot list, found by its id (there is no route for one). */
      snapshot: (snapshotId: string) => [...T, 'listing-health', 'snapshots', 'one', snapshotId] as const,
      /** Not a read: the checks this browser started that still run, so coming back follows them. */
      runningChecks: () => [...T, 'listing-health', 'running-checks'] as const,
      /** Not a read: snapshot id -> the Kuinn listing a Bring into Kuinn made or found this session. */
      adopted: () => [...T, 'listing-health', 'adopted'] as const,
    },
    /** V2 bulk draft runs: GET /batches/{batch_id} and its failed rows under the same prefix. */
    batches: {
      all: () => [...T, 'batches'] as const,
      detail: (batchId: string) => [...T, 'batches', batchId] as const,
      failedItems: (batchId: string) => [...T, 'batches', batchId, 'failed-items'] as const,
    },
    issues: {
      all: () => [...T, 'issues'] as const,
      list: (f: IssuesFilters = {}) =>
        [
          ...T,
          'issues',
          'list',
          {
            status: f.status ?? 'open',
            listingId: f.listingId ?? null,
            source: f.source ?? null,
            errorCode: f.errorCode ?? null,
            marketplace: f.marketplace ?? null,
          },
        ] as const,
    },
    tasks: {
      all: () => [...T, 'tasks'] as const,
      list: (status: TaskStatus = 'open') => [...T, 'tasks', 'list', { status }] as const,
    },
    analytics: {
      all: () => [...T, 'analytics'] as const,
      summary: (range: AnalyticsRange = {}) =>
        [...T, 'analytics', 'summary', { from: range.from ?? null, to: range.to ?? null }] as const,
      /** V2 Week 3: GET /analytics/ai-spend (the brand's own AI spend; null range = backend default). */
      aiSpend: (range: AnalyticsRange = {}) =>
        [...T, 'analytics', 'ai-spend', { from: range.from ?? null, to: range.to ?? null }] as const,
    },
    brand: {
      all: () => [...T, 'brand'] as const,
      /** GET /tenants/me (value: Versioned<TenantOut> — body + ETag). */
      profile: () => [...T, 'brand', 'profile'] as const,
      documents: () => [...T, 'brand', 'documents'] as const,
    },
    images: {
      all: () => [...T, 'images'] as const,
      report: (imageId: string) => [...T, 'images', imageId, 'report'] as const,
      /** GET /products/{id}/image-candidates (SI7). */
      candidates: (productId: string) => [...T, 'images', 'candidates', productId] as const,
    },
    /** Platform-wide (not tenant data), kept under T so logout/tenant switch still clears it. */
    signups: {
      all: () => [...T, 'admin', 'signups'] as const,
      /** `list('pending')` is the review queue; `list(null)` every request (the backend default). */
      list: (status: SignupStatus | null) => [...T, 'admin', 'signups', { status }] as const,
    },
    /** GET /admin/tenants (platform admins): every brand, its status and trial end. */
    adminTenants: {
      all: () => [...T, 'admin', 'tenants'] as const,
      list: (status: TenantStatus | null) => [...T, 'admin', 'tenants', { status }] as const,
    },
    /** GET /admin/ai-credit (platform admins): the shared AI credit and its pause. */
    aiCredit: () => [...T, 'admin', 'ai-credit'] as const,
  }
}

export type QueryKeys = ReturnType<typeof keysFor>

/** Keys bound to the active tenant. Only call inside the authenticated app layout. */
export function useKeys(): QueryKeys {
  const { tenantId } = useSession()
  return useMemo(() => keysFor(tenantId ?? 'anonymous'), [tenantId])
}

/**
 * `placeholderData` that keeps the last filter's or tab's data on screen while the next one loads, but
 * only within one brand. TanStack's own `keepPreviousData` also keeps it over a brand switch: a mounted
 * screen would show the last brand's rows until the new brand answers. `queryKey` starts ['t', tenantId].
 */
export function keepPreviousOfBrand(queryKey: readonly unknown[]) {
  return <T>(previous: T | undefined, query: { queryKey: readonly unknown[] } | undefined): T | undefined =>
    query?.queryKey[1] === queryKey[1] ? previous : undefined
}
