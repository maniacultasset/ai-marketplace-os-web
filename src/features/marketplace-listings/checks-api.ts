/**
 * "Check health" on Marketplace listings (V2 G2, decision D10): a health check of a listing as the
 * marketplace shows it, whether or not it is in Kuinn. The target is the row's snapshot id.
 *
 *   POST /listing-health/scans {targets: [{snapshot_id}]}   202, one scan per target (Idempotency-Key)
 *   GET  /listing-health/scans/{scan_id}                    read until it ends (bulk-review followScans)
 *   GET  /listing-health/scans                              the brand's newest finished scans
 *
 * A check costs money, so one press starts one check: a listing whose request is on its way, or whose
 * check still runs, is left out of the next request, and a request that got no answer is sent again
 * with its own Idempotency-Key. Running checks are remembered in the query cache (cleared with the
 * session), so a seller who opens a report and comes back sees "Checking…" and not a fresh button.
 *
 * The scores on the rows come from one read of the brand's newest scans, not from one read per row:
 * a page has 50 rows and the brand may make 120 requests a minute (backend api/rate_limit.py).
 */
import { useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { api, unwrap } from '@/api/client'
import { isApiError } from '@/api/errors'
import { idempotencyHeader, newIdempotencyKey } from '@/api/idempotency'
import type { Page, Schema } from '@/api/types'
import { followScans } from '@/features/bulk-review/scan-api'
import { isScanPending, matchScans, scanOff, scanSummary, SCAN_MAX, type ScanItem, type ScanRead } from '@/features/bulk-review/scan-model'
import { useListingHealthEnabled } from '@/features/listing-health/api'
import type { HealthScanSummary } from '@/features/listing-health/model'
import { WALK_PAGE_SIZE, walkPages } from '@/features/products-add/catalog'
import { useCursorList } from '@/hooks/use-cursor-list'
import { useKeys } from '@/lib/query-keys'
import { useCatalogImportEnabled } from './api'
import type { ListingSnapshot } from './model'

/** At most this many pages of 200 scans are read for the rows. */
const RECENT_PAGES = 5

/** The brand's newest finished scans, newest first (the server's order). */
export function useRecentScans() {
  const keys = useKeys()
  const listOn = useCatalogImportEnabled()
  const healthOn = useListingHealthEnabled()
  return useQuery({
    queryKey: keys.listingHealth.recentScans(),
    enabled: listOn && healthOn,
    queryFn: () =>
      walkPages<HealthScanSummary>((cursor) => unwrap(api.GET('/listing-health/scans', { params: { query: { limit: 200, cursor } } })), RECENT_PAGES),
  })
}

/**
 * The newest check of each Kuinn listing, whichever read of it was checked (GET /listings
 * `latest_health`): for the Kuinn rows whose own snapshot has none, so off until there is one.
 */
export function useKuinnHealth(enabled: boolean) {
  const keys = useKeys()
  return useQuery({
    queryKey: [...keys.listings.lists(), 'latest-health'] as const,
    enabled,
    queryFn: async () => {
      const { rows, truncated } = await walkPages<Schema<'ListingOut'>>((cursor) => unwrap(api.GET('/listings', { params: { query: { limit: WALK_PAGE_SIZE, cursor } } })))
      return { byId: new Map(rows.map((l) => [l.id, l.latest_health ?? null])), truncated }
    },
  })
}

/** One marketplace listing's finished checks, newest first, 20 at a time. */
export function useSnapshotScans(snapshotId: string) {
  const keys = useKeys()
  return useCursorList<HealthScanSummary>({
    queryKey: keys.listingHealth.snapshotScans(snapshotId),
    enabled: useListingHealthEnabled(),
    keepPrevious: false,
    fetchPage: (cursor) => unwrap(api.GET('/listing-health/scans', { params: { query: { snapshot_id: snapshotId, limit: 20, cursor } } })),
  })
}

/** A finished check with its report. It never changes again. */
export function useSnapshotScan(snapshotId: string, scanId: string | null) {
  const keys = useKeys()
  const on = useListingHealthEnabled()
  return useQuery({
    queryKey: keys.listingHealth.snapshotScan(snapshotId, scanId ?? 'none'),
    enabled: on && !!scanId,
    staleTime: Infinity,
    queryFn: () => unwrap(api.GET('/listing-health/scans/{scan_id}', { params: { path: { scan_id: scanId! } } })),
  })
}

/**
 * The listing behind a snapshot id. There is no route for one, so the list is walked until it is found;
 * the row the seller came from shows meanwhile, and stays when the walk stops early without it.
 * `replaced`: the whole list was read without it, so a newer read of the listing took its place (the
 * list has only the latest of each). No row and not replaced: Kuinn cannot tell which listing it is.
 */
export function useSnapshot(snapshotId: string) {
  const keys = useKeys()
  const qc = useQueryClient()
  const on = useListingHealthEnabled()
  const key = keys.listingHealth.snapshot(snapshotId)
  /** The row as this browser read it last: here before, or on the list. */
  const seen = (): ListingSnapshot | null => {
    const own = qc.getQueryData<{ row: ListingSnapshot | null }>(key)?.row
    if (own) return own
    for (const [, data] of qc.getQueriesData<InfiniteData<Page<ListingSnapshot>>>({ queryKey: keys.listingHealth.snapshots() })) {
      const row = data?.pages?.flatMap((p) => p.data).find((r) => r.id === snapshotId)
      if (row) return row
    }
    return null
  }
  return useQuery({
    queryKey: key,
    enabled: on,
    queryFn: async () => {
      const { rows, truncated } = await walkPages<ListingSnapshot>(
        (cursor) => unwrap(api.GET('/listing-health/snapshots', { params: { query: { limit: 200, cursor } } })),
        RECENT_PAGES,
        (page) => page.some((r) => r.id === snapshotId),
      )
      const row = rows.find((r) => r.id === snapshotId) ?? null
      return { row: row ?? (truncated ? seen() : null), replaced: !row && !truncated }
    },
    placeholderData: () => {
      const row = seen()
      return row ? { row, replaced: false } : undefined
    },
  })
}

export function useSnapshotChecks() {
  const keys = useKeys()
  const qc = useQueryClient()
  const runningKey = keys.listingHealth.runningChecks()
  // Every check started here, one per snapshot (the newest).
  const [items, setItems] = useState<ScanItem[]>(() => qc.getQueryData<ScanItem[]>(runningKey) ?? [])
  const [starting, setStarting] = useState<ReadonlySet<string>>(() => new Set())
  const [error, setError] = useState<unknown>(null)
  const [hidden, setHidden] = useState(false)
  // Refs as well as state: a second press can come before the first one's render.
  const itemsRef = useRef(items)
  const startingRef = useRef(new Set<string>())
  const unanswered = useRef(new Map<string, string>())
  const runId = useRef(0)
  const mounted = useRef(false)

  const show = (list: ScanItem[]) => {
    itemsRef.current = list
    setItems(list)
    qc.setQueryData(runningKey, list.filter(isScanPending))
  }

  // One reader for all of them, so many presses share one pace.
  const follow = async (list: ScanItem[]) => {
    const id = ++runId.current
    const alive = () => runId.current === id
    await followScans(list, { alive, show, onEnded: () => undefined })
    if (!alive()) return
    void qc.invalidateQueries({ queryKey: keys.listingHealth.scans() })
    // A check of a Kuinn listing reads the marketplace first: a newer read, a new score, maybe Inbox items.
    void qc.invalidateQueries({ queryKey: keys.listingHealth.snapshots() })
    void qc.invalidateQueries({ queryKey: keys.listings.all() })
    void qc.invalidateQueries({ queryKey: keys.tasks.all() })
  }

  useEffect(() => {
    mounted.current = true
    if (itemsRef.current.some(isScanPending)) void follow(itemsRef.current)
    return () => {
      mounted.current = false
      runId.current++
    }
    // Once, on open: the checks still running from an earlier visit are followed again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Starts one check per snapshot that has none running. False: refused, and `error` says why. */
  const start = async (snapshotIds: readonly string[]): Promise<boolean> => {
    const running = new Set(itemsRef.current.filter(isScanPending).map((i) => i.targetId))
    const ids = [...new Set(snapshotIds)].filter((id) => !running.has(id) && !startingRef.current.has(id))
    if (ids.length > SCAN_MAX) return false
    if (!ids.length) return true
    for (const id of ids) startingRef.current.add(id)
    setStarting(new Set(startingRef.current))
    setError(null)
    const signature = ids.join()
    const key = unanswered.current.get(signature) ?? newIdempotencyKey()
    unanswered.current.set(signature, key)
    try {
      const out = await unwrap(
        api.POST('/listing-health/scans', {
          params: { header: idempotencyHeader(key) },
          body: { targets: ids.map((snapshot_id) => ({ snapshot_id })) },
        }),
      )
      unanswered.current.delete(signature)
      const asked = new Set(ids)
      const list = [...itemsRef.current.filter((i) => !asked.has(i.targetId)), ...matchScans(ids, (out.data as ScanRead[]).map(scanSummary))]
      show(list)
      if (mounted.current) void follow(list)
      return true
    } catch (err) {
      // A 4xx is an answer: nothing started. Without one, the same key goes again, so a check that did start is not started twice.
      if (isApiError(err) && err.status >= 400 && err.status < 500) unanswered.current.delete(signature)
      if (scanOff(err)) setHidden(true)
      if (isApiError(err) && err.status === 404) void qc.invalidateQueries({ queryKey: keys.listingHealth.snapshots() })
      setError(err)
      return false
    } finally {
      for (const id of ids) startingRef.current.delete(id)
      setStarting(new Set(startingRef.current))
    }
  }

  return { items, starting, start, error, hidden, clearError: () => setError(null) }
}
