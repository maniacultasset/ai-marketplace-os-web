/**
 * Competitors API (V2 Week 4). Both ops are in OP_ACTION; the refresh is in IDEMPOTENT_OPS.
 * Behind GET /tenants/me `capabilities.competitors_enabled` (backend COMPETITORS_ENABLED, which
 * the server already ANDs with Listing Health): while it is false nothing here is read, and the
 * routes answer 501 anyway.
 *
 *   GET  /competitors/listings/{listing_id}          the newest comparable set (or null) and the price position
 *   POST /competitors/listings/{listing_id}/refresh  202 JobAccepted (Idempotency-Key, no body); poll GET /jobs/{id}
 *
 * The read lives under listings.detail(id), so a listing's invalidation reaches it.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { api, unwrap } from '@/api/client'
import { idempotencyHeader } from '@/api/idempotency'
import type { Schema } from '@/api/types'
import { useBrandProfile } from '@/features/brand/api'
import { useKeys } from '@/lib/query-keys'
import type { CompetitorsRead } from './model'

/** Competitors are on for this brand (GET /tenants/me). False until the read lands. */
export function useCompetitorsEnabled(): boolean {
  return useBrandProfile().data?.data.capabilities?.competitors_enabled === true
}

/** The listing's newest comparable set and where the own price sits among them. */
export function useListingCompetitors(listingId: string) {
  const keys = useKeys()
  const enabled = useCompetitorsEnabled()
  return useQuery({
    queryKey: keys.listings.competitors(listingId),
    enabled,
    queryFn: (): Promise<CompetitorsRead> =>
      unwrap(api.GET('/competitors/listings/{listing_id}', { params: { path: { listing_id: listingId } } })),
  })
}

/** POST /competitors/listings/{listing_id}/refresh: one refresh job, or the one already live. */
export function useRefreshCompetitors(listingId: string) {
  return useMutation({
    meta: { toast: false },
    mutationFn: ({ key }: { key: string }): Promise<Schema<'JobAccepted'>> =>
      unwrap(
        api.POST('/competitors/listings/{listing_id}/refresh', {
          params: { path: { listing_id: listingId }, header: idempotencyHeader(key) },
        }),
      ),
  })
}

/** Read the comparable set again (after a refresh job ends). */
export function useInvalidateCompetitors(listingId: string) {
  const keys = useKeys()
  const qc = useQueryClient()
  return useCallback(() => qc.invalidateQueries({ queryKey: keys.listings.competitors(listingId) }), [qc, keys, listingId])
}
