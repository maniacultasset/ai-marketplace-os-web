/**
 * Keywords API (V2 Week 2). Draft pending the team's flow review. Both ops are in OP_ACTION; the
 * apply is in IDEMPOTENT_OPS. Behind GET /tenants/me `capabilities.keywords_enabled` (backend
 * KEYWORDS_ENABLED and LISTING_HEALTH_ENABLED): while it is false nothing here is read, and the
 * routes answer 501 anyway.
 *
 *   GET  /keywords/listings/{listing_id}        the latest keyword set (or null) and its coverage map; whether a
 *                                               scan found none; the room left in the search terms
 *   POST /keywords/listings/{listing_id}/apply  200 {added, skipped, version_id} (Idempotency-Key)
 *
 * The keys live under listings.detail(id), so an apply that writes a new version refreshes the
 * listing, its review and this read in one invalidation.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, unwrap } from '@/api/client'
import { idempotencyHeader } from '@/api/idempotency'
import { useBrandProfile } from '@/features/brand/api'
import { useKeys } from '@/lib/query-keys'
import type { KeywordApplyOut, KeywordsRead } from './model'

/** Keywords are on for this brand (GET /tenants/me). False until the read lands. */
export function useKeywordsEnabled(): boolean {
  return useBrandProfile().data?.data.capabilities?.keywords_enabled === true
}

/**
 * The listing's latest keyword set, its coverage map and how full the search terms are. Read again
 * each time the page opens: a seller sent to Review to remove terms comes back to the new count.
 */
export function useListingKeywords(listingId: string) {
  const keys = useKeys()
  const enabled = useKeywordsEnabled()
  return useQuery({
    queryKey: keys.listings.keywords(listingId),
    enabled,
    staleTime: 0,
    queryFn: (): Promise<KeywordsRead> =>
      unwrap(api.GET('/keywords/listings/{listing_id}', { params: { path: { listing_id: listingId } } })),
  })
}

export interface ApplyVars {
  key: string
  keywordSetId: string
  basedOnVersionId: string
  terms: string[]
}

/** POST /keywords/listings/{listing_id}/apply: the chosen terms, as one seller edit. */
export function useApplyKeywords(listingId: string) {
  const keys = useKeys()
  const qc = useQueryClient()
  return useMutation({
    meta: { toast: false },
    mutationFn: ({ key, keywordSetId, basedOnVersionId, terms }: ApplyVars): Promise<KeywordApplyOut> =>
      unwrap(
        api.POST('/keywords/listings/{listing_id}/apply', {
          params: { path: { listing_id: listingId }, header: idempotencyHeader(key) },
          body: { keyword_set_id: keywordSetId, based_on_version_id: basedOnVersionId, terms },
        }),
      ),
    onSuccess: (out) => {
      if (!out.added?.length) return
      // A new version: the listing, its review, its health and this read all change.
      void qc.invalidateQueries({ queryKey: keys.listings.detail(listingId) })
      // As any seller edit (useEditListing): the rules run again and can move the status and issues.
      void qc.invalidateQueries({ queryKey: keys.listings.lists() })
      void qc.invalidateQueries({ queryKey: keys.issues.all() })
      void qc.invalidateQueries({ queryKey: keys.tasks.all() })
      void qc.invalidateQueries({ queryKey: keys.analytics.all() })
    },
  })
}
