/**
 * Monitoring API (V2 Week 2). Draft pending the team's flow review. Every op is in OP_ACTION.
 * Behind GET /tenants/me `capabilities.monitoring_enabled` (backend MONITORING_ENABLED and
 * LISTING_HEALTH_ENABLED): while it is false nothing here is read, and the routes answer 501.
 *
 *   GET  /monitoring/alerts?listing_id&state=open|all&kind   newest first; `open` includes acknowledged. With
 *                                                       `kind` a page can be short or empty while more follow
 *   GET  /monitoring/alerts/{alert_id}                  one alert and its lifecycle
 *   POST /monitoring/alerts/{alert_id}/acknowledge      idempotent on the server (no key): a second
 *                                                       call answers the alert as it is
 *   GET  /monitoring/listings                           one plain answer per live listing, newest listing first
 *   GET  /monitoring/listings/{listing_id}/timeline     the listing's change events, newest first
 *   GET  /monitoring/listings/{listing_id}/sent         what was sent beside what the marketplace has, field by field
 *   POST /monitoring/listings/{listing_id}/sent/resend  a copy of the version sent last, for approval; nothing is sent (Idempotency-Key)
 *   POST /monitoring/listings/{listing_id}/sent/keep    the seller keeps what the marketplace has (Idempotency-Key)
 *   GET  /marketplaces/accounts                         is there an Amazon account to watch (shared cache)
 *
 * Every list is shown in the server's order, paged with its cursor.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, unwrap } from '@/api/client'
import { isNotFound, isNotImplemented } from '@/api/errors'
import { idempotencyHeader } from '@/api/idempotency'
import type { Page, Schema } from '@/api/types'
import { useBrandProfile } from '@/features/brand/api'
import { invalidateListingWork } from '@/features/listings/api'
import { useCurrentMarketplaceAccounts } from '@/features/marketplaces/api'
import { PAGE_SIZE, useCursorList } from '@/hooks/use-cursor-list'
import { useKeys, type MonitoringAlertsFilters } from '@/lib/query-keys'
import type { MonitoringAlert, MonitoringEvent, MonitoringListing } from './model'
import type { SentAnswer } from './sent'
import { isLost } from './sent-answer'

/** Monitoring is on for this brand (GET /tenants/me). False until the read lands. */
export function useMonitoringEnabled(): boolean {
  return useBrandProfile().data?.data.capabilities?.monitoring_enabled === true
}

export function useMonitoringAlerts(f: MonitoringAlertsFilters) {
  const keys = useKeys()
  const enabled = useMonitoringEnabled()
  return useCursorList<MonitoringAlert>({
    queryKey: keys.monitoring.alerts(f),
    enabled,
    fetchPage: (cursor) =>
      unwrap(
        api.GET('/monitoring/alerts', {
          params: { query: { state: f.state ?? 'open', listing_id: f.listingId, kind: f.kind, limit: PAGE_SIZE, cursor } },
        }),
      ),
  })
}

/** `absent`: the backend has no such route yet. */
type ListingsPage = Page<MonitoringListing> & { absent?: true }

/**
 * One plain answer per live listing. A backend without the route (404, or 501, on the first page) is
 * an answer, not an error: `absent` is then true, and it is not asked for again until the answer is
 * old. On a later page the same answer is a failed read: there are more listings, so it is no end.
 */
export function useMonitoringListings() {
  const keys = useKeys()
  const enabled = useMonitoringEnabled()
  const list = useCursorList<MonitoringListing>({
    queryKey: keys.monitoring.listings(),
    enabled,
    keepPrevious: false,
    fetchPage: async (cursor): Promise<ListingsPage> => {
      try {
        return await unwrap(api.GET('/monitoring/listings', { params: { query: { limit: PAGE_SIZE, cursor } } }))
      } catch (e) {
        if (cursor || (!isNotFound(e) && !isNotImplemented(e))) throw e
        return { data: [], page: { has_more: false, limit: PAGE_SIZE }, absent: true }
      }
    },
  })
  return { ...list, absent: (list.data?.pages[0] as ListingsPage | undefined)?.absent === true }
}
export type MonitoringListings = ReturnType<typeof useMonitoringListings>

export function useMonitoringAlert(alertId: string | null | undefined) {
  const keys = useKeys()
  const enabled = useMonitoringEnabled() && !!alertId
  return useQuery({
    queryKey: keys.monitoring.alert(alertId ?? 'none'),
    enabled,
    queryFn: (): Promise<MonitoringAlert> =>
      unwrap(api.GET('/monitoring/alerts/{alert_id}', { params: { path: { alert_id: alertId! } } })),
  })
}

/** Acknowledge one alert. The answer is the alert as it now is. */
export function useAcknowledgeAlert() {
  const keys = useKeys()
  const qc = useQueryClient()
  return useMutation({
    meta: { toast: false },
    mutationFn: (alertId: string): Promise<MonitoringAlert> =>
      unwrap(api.POST('/monitoring/alerts/{alert_id}/acknowledge', { params: { path: { alert_id: alertId } } })),
    onSuccess: (alert) => {
      qc.setQueryData(keys.monitoring.alert(alert.id), alert)
      void qc.invalidateQueries({ queryKey: [...keys.monitoring.all(), 'alerts'] })
    },
  })
}

/** The listing's change events, newest first. */
export function useListingTimeline(listingId: string) {
  const keys = useKeys()
  const enabled = useMonitoringEnabled()
  return useCursorList<MonitoringEvent>({
    queryKey: keys.listings.monitoringTimeline(listingId),
    enabled,
    keepPrevious: false,
    fetchPage: (cursor) =>
      unwrap(
        api.GET('/monitoring/listings/{listing_id}/timeline', {
          params: { path: { listing_id: listingId }, query: { limit: PAGE_SIZE, cursor } },
        }),
      ),
  })
}

/** The marketplaces whose listings the server compares with what was sent. */
const COMPARED: readonly string[] = ['amazon']
/** The comparison is read this often while it waits for the marketplace. */
const WAITING_POLL_MS = 45_000

/**
 * What was sent beside what the marketplace has. `absent`: there is no comparison to show, because
 * Kuinn compares none of this marketplace, monitoring is off, or the backend has no such route (404, or
 * 501). These two are an answer, not an error: it is not asked for again until the answer is old.
 */
export function useListingSent(listingId: string, marketplace: string, opts: { enabled?: boolean } = {}) {
  const keys = useKeys()
  const enabled = useMonitoringEnabled() && COMPARED.includes(marketplace) && (opts.enabled ?? true)
  const q = useQuery({
    queryKey: keys.listings.monitoringSent(listingId),
    enabled,
    queryFn: async () => {
      try {
        return await unwrap(api.GET('/monitoring/listings/{listing_id}/sent', { params: { path: { listing_id: listingId } } }))
      } catch (e) {
        if (isNotFound(e) || isNotImplemented(e)) return null
        throw e
      }
    },
    refetchInterval: (query) => (query.state.data?.state === 'waiting' || query.state.data?.resend?.state === 'sending' ? WAITING_POLL_MS : false),
    refetchIntervalInBackground: false,
  })
  return { ...q, absent: !enabled || q.data === null }
}

/** What each answer to a difference changes: the comparison at once (`apply`), then all that is read from it. */
function useSentAnswered<V, T>(listingId: string, apply: (was: SentAnswer, out: T, vars: V) => SentAnswer) {
  const keys = useKeys()
  const qc = useQueryClient()
  const key = keys.listings.monitoringSent(listingId)
  return {
    onSuccess: (out: T, vars: V) => {
      qc.setQueryData<SentAnswer | null>(key, (was) => (was ? apply(was, out, vars) : was))
      invalidateListingWork(qc, keys, [listingId])
      void qc.invalidateQueries({ queryKey: keys.monitoring.all() })
    },
    onError: (e: unknown) => {
      // It may have been done all the same: the comparison says so.
      if (isLost(e)) void qc.invalidateQueries({ queryKey: key })
    },
  }
}

/** Ask for the version that was sent last to go out again for these differences. It writes a copy for approval; nothing is sent. */
export function useAskResend(listingId: string) {
  const after = useSentAnswered<{ versionId: string }, Schema<'MonitoringSentResentOut'>>(listingId, (was, out) => ({
    ...was,
    resend: { state: out.status === 'approved' ? 'approved' : 'waiting_for_approval', listing_version_id: out.listing_version_id },
  }))
  return useMutation({
    meta: { toast: false },
    mutationFn: ({ versionId, ids, key }: { versionId: string; ids: string[]; key: string }) =>
      unwrap(
        api.POST('/monitoring/listings/{listing_id}/sent/resend', {
          params: { path: { listing_id: listingId }, header: idempotencyHeader(key) },
          body: { listing_version_id: versionId, difference_ids: ids },
        }),
      ),
    ...after,
  })
}

/** Keep what the marketplace has for these differences. Nothing is sent, and the seller's own text stays. */
export function useKeepTheirs(listingId: string) {
  const after = useSentAnswered<{ ids: string[] }, Schema<'MonitoringSentKeptOut'>>(listingId, (was, _out, { ids }) => ({
    ...was,
    items: was.items?.map((i) => ({ ...i, fields: i.fields?.map((f) => (f.difference_id && ids.includes(f.difference_id) ? { ...f, kept_at: f.kept_at ?? new Date().toISOString() } : f)) })),
  }))
  return useMutation({
    meta: { toast: false },
    mutationFn: ({ ids, key }: { ids: string[]; key: string }) =>
      unwrap(
        api.POST('/monitoring/listings/{listing_id}/sent/keep', {
          params: { path: { listing_id: listingId }, header: idempotencyHeader(key) },
          body: { difference_ids: ids },
        }),
      ),
    ...after,
  })
}

/**
 * The brand's Amazon account, as far as watching goes (the server watches active Amazon accounts
 * only). `reading` until the accounts read lands; `unknown` when it failed: nothing is claimed then.
 */
export function useAmazonWatch(): { state: 'reading' | 'unknown' | 'none' | 'reconnect' | 'active'; since: string | null; retry: () => void } {
  const accounts = useCurrentMarketplaceAccounts()
  const amazon = accounts.data?.live.amazon
  const state = !accounts.data ? (accounts.isPending ? 'reading' : 'unknown') : !amazon ? 'none' : amazon.status === 'needs_reconnect' ? 'reconnect' : 'active'
  return { state, since: amazon?.needs_reconnect_since ?? null, retry: () => void accounts.refetch() }
}
