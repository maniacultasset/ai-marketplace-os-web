/**
 * Listing Health API (V2 Week 1, contract 3.0.0). Every op is in OP_ACTION; the writes are in
 * IDEMPOTENT_OPS. All of it sits behind GET /tenants/me `capabilities.listing_health_enabled`
 * (backend LISTING_HEALTH_ENABLED): while that is false nothing here is read, and the routes
 * answer 501 anyway.
 *
 *   GET  /listing-health/scans?listing_id          finished scans, newest first
 *   POST /listing-health/scans                     202, one queued scan per target (Idempotency-Key)
 *   GET  /listing-health/scans/{scan_id}           queued | running | succeeded | unavailable | failed
 *   POST /listing-health/scans/{scan_id}/fix       202 {fix | null, asks, skipped} (Idempotency-Key); 501 while fixes are off
 *   POST /listing-health/fixes/{fix_id}/rollback   202 {fix}: a new fix that puts back the text a sent fix replaced (Idempotency-Key)
 *   GET  /listing-health/fixes?listing_id          newest first
 *   GET  /listing-health/fixes/{fix_id}            its state, the before / after / verify scores and the changed text (`changes`)
 *   GET  /listing-health/fixes/{fix_id}/history    its events, oldest first (the four checks per round)
 *   GET  /listing-health/listings/{id}/fix-history every fix event of the listing
 *
 * Query keys live under listings.detail(id) (`listings.health(id)` is their prefix). Scans are
 * polled with the job backoff (1 s, 2 s, then 5 s; paused in a hidden tab; 429 waits Retry-After).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef } from 'react'
import { api, unwrap } from '@/api/client'
import { isApiError } from '@/api/errors'
import { idempotencyHeader } from '@/api/idempotency'
import { useBrandProfile } from '@/features/brand/api'
import { invalidateListingWork } from '@/features/listings/api'
import { useCursorList } from '@/hooks/use-cursor-list'
import { jobPollInterval } from '@/hooks/use-job-polling'
import { useKeys } from '@/lib/query-keys'
import { fixIsWorking, isScanDone, type HealthFix, type HealthFixAccepted, type HealthFixDetail, type HealthScan } from './model'

/** Listing Health is on for this brand (GET /tenants/me). False until the read lands. */
export function useListingHealthEnabled(): boolean {
  return useBrandProfile().data?.data.capabilities?.listing_health_enabled === true
}

/** The refetch delay for a polled read: the job backoff, Retry-After on 429, none on 404/403/501. */
export function pollDelay(error: unknown, startedAt: number, now = Date.now()): number | false {
  if (isApiError(error)) {
    if (error.status === 429) return (error.retryAfter ?? 60) * 1000
    if (error.status === 404 || error.status === 403 || error.status === 501) return false
  }
  return jobPollInterval(now - startedAt)
}

function useStartedAt(id: string | null | undefined) {
  const at = useRef(0)
  useEffect(() => {
    at.current = Date.now()
  }, [id])
  return at
}

/** The listing's newest finished scans, newest first (one page). */
export function useHealthScans(listingId: string, opts: { enabled?: boolean; limit?: number } = {}) {
  const keys = useKeys()
  const enabled = useListingHealthEnabled() && (opts.enabled ?? true)
  return useQuery({
    queryKey: [...keys.listings.healthScans(listingId), { limit: opts.limit ?? 20 }] as const,
    enabled,
    queryFn: () =>
      unwrap(api.GET('/listing-health/scans', { params: { query: { listing_id: listingId, limit: opts.limit ?? 20 } } })),
  })
}

/** The listing's finished scans, newest first, 20 at a time ("Show older scans" reads the next page). */
export function useHealthScanHistory(listingId: string) {
  const keys = useKeys()
  return useCursorList({
    queryKey: [...keys.listings.healthScans(listingId), 'history'] as const,
    enabled: useListingHealthEnabled(),
    keepPrevious: false,
    fetchPage: (cursor) => unwrap(api.GET('/listing-health/scans', { params: { query: { listing_id: listingId, limit: 20, cursor } } })),
  })
}

/** One scan; polled until it is succeeded, unavailable or failed. */
export function useHealthScan(listingId: string, scanId: string | null | undefined) {
  const keys = useKeys()
  const enabled = useListingHealthEnabled() && !!scanId
  const startedAt = useStartedAt(scanId)
  return useQuery({
    queryKey: keys.listings.healthScan(listingId, scanId ?? 'none'),
    enabled,
    queryFn: (): Promise<HealthScan> =>
      unwrap(api.GET('/listing-health/scans/{scan_id}', { params: { path: { scan_id: scanId! } } })),
    // A finished scan never changes again.
    staleTime: (q) => (isScanDone(q.state.data?.status) ? Infinity : 0),
    refetchIntervalInBackground: false,
    refetchInterval: (q) => (isScanDone(q.state.data?.status) ? false : pollDelay(q.state.error, startedAt.current)),
  })
}

/** POST /listing-health/scans for one listing: 202 with its queued (or already running) scan. */
export function useStartScan(listingId: string) {
  const keys = useKeys()
  const qc = useQueryClient()
  return useMutation({
    meta: { toast: false },
    mutationFn: async ({ key }: { key: string }) => {
      const out = await unwrap(
        api.POST('/listing-health/scans', { params: { header: idempotencyHeader(key) }, body: { targets: [{ listing_id: listingId }] } }),
      )
      return out.data[0] ?? null
    },
    onSuccess: (scan) => {
      if (scan) qc.setQueryData(keys.listings.healthScan(listingId, scan.id), scan)
    },
  })
}

/** Invalidate everything health-related for a listing (scans, fixes, history). */
export function useInvalidateHealth(listingId: string) {
  const keys = useKeys()
  const qc = useQueryClient()
  return useCallback(() => qc.invalidateQueries({ queryKey: keys.listings.health(listingId) }), [qc, keys, listingId])
}

/**
 * What a fix that moved on changes: its new text is the listing's current version once it passed its
 * checks, so Review, its lists and its tasks are read again, not only the health reads.
 */
export function useInvalidateFixed(listingId: string) {
  const keys = useKeys()
  const qc = useQueryClient()
  return useCallback(() => invalidateListingWork(qc, keys, [listingId]), [qc, keys, listingId])
}

/** What a 202 with a new fix changes: the fix itself, the fix lists, the listing and its tasks. */
function useFixAsked(listingId: string) {
  const keys = useKeys()
  const qc = useQueryClient()
  return (out: HealthFixAccepted) => {
    if (out.fix) qc.setQueryData(keys.listings.healthFix(listingId, out.fix.id), out.fix)
    void qc.invalidateQueries({ queryKey: keys.listings.healthFixes(listingId) })
    void qc.invalidateQueries({ queryKey: keys.listings.healthFixHistory(listingId) })
    // A fix writes a new listing version: the listing, its review and its issues change.
    void qc.invalidateQueries({ queryKey: keys.listings.detail(listingId), exact: true })
    void qc.invalidateQueries({ queryKey: keys.tasks.all() })
  }
}

/** POST /listing-health/scans/{scan_id}/fix: no body fixes the default selection (critical, high, medium). */
export function useRequestFix(listingId: string) {
  const onSuccess = useFixAsked(listingId)
  return useMutation({
    meta: { toast: false },
    mutationFn: ({ scanId, key, issueKeys }: { scanId: string; key: string; issueKeys?: string[] }): Promise<HealthFixAccepted> =>
      unwrap(
        api.POST('/listing-health/scans/{scan_id}/fix', {
          params: { path: { scan_id: scanId }, header: idempotencyHeader(key) },
          body: issueKeys?.length ? { issue_keys: issueKeys } : null,
        }),
      ),
    onSuccess,
  })
}

/**
 * POST /listing-health/fixes/{fix_id}/rollback: a new fix that puts back the text `fixId` replaced.
 * It is followed like any other fix (the four checks, then a person's approval); nothing is sent by it.
 */
export function useRollbackFix(listingId: string) {
  const onSuccess = useFixAsked(listingId)
  return useMutation({
    meta: { toast: false },
    mutationFn: ({ fixId, key }: { fixId: string; key: string }): Promise<HealthFixAccepted> =>
      unwrap(api.POST('/listing-health/fixes/{fix_id}/rollback', { params: { path: { fix_id: fixId }, header: idempotencyHeader(key) } })),
    onSuccess,
  })
}

/** The listing's newest fix (GET /listing-health/fixes?listing_id&limit=1), or null. */
export function useLatestFix(listingId: string, opts: { enabled?: boolean } = {}) {
  const keys = useKeys()
  const enabled = useListingHealthEnabled() && (opts.enabled ?? true)
  return useQuery({
    queryKey: [...keys.listings.healthFixes(listingId), 'latest'] as const,
    enabled,
    queryFn: async () => {
      const page = await unwrap(api.GET('/listing-health/fixes', { params: { query: { listing_id: listingId, limit: 1 } } }))
      return page.data[0] ?? null
    },
  })
}

/** The listing's newest 100 fixes, newest first: read only to find an earlier one that was sent (`lastSentFix`). */
export function useRecentFixes(listingId: string, opts: { enabled: boolean }) {
  const keys = useKeys()
  const enabled = useListingHealthEnabled() && opts.enabled
  return useQuery({
    queryKey: [...keys.listings.healthFixes(listingId), 'recent'] as const,
    enabled,
    queryFn: async () => (await unwrap(api.GET('/listing-health/fixes', { params: { query: { listing_id: listingId, limit: 100 } } }))).data,
  })
}

/** A published fix is re-read this often until the live check settles it. */
export const PUBLISHED_FIX_POLL_MS = 45_000

/**
 * One fix; polled while Kuinn is still checking it (`proposed`), and slowly while `published`.
 * Fires `onMoved` once when it moves on from either.
 */
export function useHealthFix(
  listingId: string,
  fixId: string | null | undefined,
  onMoved?: (fix: HealthFix) => void,
  opts: { stop?: boolean } = {},
) {
  const keys = useKeys()
  const enabled = useListingHealthEnabled() && !!fixId
  const startedAt = useStartedAt(fixId)
  const q = useQuery({
    queryKey: keys.listings.healthFix(listingId, fixId ?? 'none'),
    enabled,
    queryFn: (): Promise<HealthFixDetail> => unwrap(api.GET('/listing-health/fixes/{fix_id}', { params: { path: { fix_id: fixId! } } })),
    refetchIntervalInBackground: false,
    // `stop`: the fix's job has ended, so a fix still `proposed` will not move by itself. A
    // `published` fix waits for the automated live check: read it slowly (visible tab only).
    refetchInterval: (query) => {
      const state = query.state.data?.state
      if (state === 'published') return pollDelay(query.state.error, 0) === false ? false : PUBLISHED_FIX_POLL_MS
      return !opts.stop && fixIsWorking(state) ? pollDelay(query.state.error, startedAt.current) : false
    },
  })
  // The last state seen per fix: `onMoved` fires once when a fix Kuinn was checking moves on.
  const last = useRef<{ id: string; state: HealthFix['state'] } | null>(null)
  const cb = useRef(onMoved)
  useEffect(() => {
    cb.current = onMoved
  })
  const fix = q.data
  useEffect(() => {
    if (!fix) return
    const prev = last.current
    last.current = { id: fix.id, state: fix.state }
    // Also when a published fix settles (live, or not seen live), so the history reads again.
    const settled = prev?.state === 'published' && fix.state !== 'published'
    if (prev?.id === fix.id && ((fixIsWorking(prev.state) && !fixIsWorking(fix.state)) || settled)) cb.current?.(fix)
  }, [fix])
  return q
}

/** One fix's events, oldest first (the four checks of each round). Re-read when the fix moves. */
export function useFixEvents(listingId: string, fix: Pick<HealthFix, 'id' | 'state'> | null | undefined) {
  const keys = useKeys()
  const enabled = useListingHealthEnabled() && !!fix
  return useQuery({
    queryKey: [...keys.listings.healthFixEvents(listingId, fix?.id ?? 'none'), fix?.state ?? null] as const,
    enabled,
    queryFn: () => unwrap(api.GET('/listing-health/fixes/{fix_id}/history', { params: { path: { fix_id: fix!.id } } })),
  })
}

/** Every fix event of the listing, oldest first (the history section). */
export function useListingFixHistory(listingId: string, opts: { enabled?: boolean } = {}) {
  const keys = useKeys()
  const enabled = useListingHealthEnabled() && (opts.enabled ?? true)
  return useQuery({
    queryKey: keys.listings.healthFixHistory(listingId),
    enabled,
    queryFn: () =>
      unwrap(api.GET('/listing-health/listings/{listing_id}/fix-history', { params: { path: { listing_id: listingId } } })),
  })
}
