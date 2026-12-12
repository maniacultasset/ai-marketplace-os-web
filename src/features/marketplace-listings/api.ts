/**
 * Marketplace listings API (V2 Week 2). Draft pending the team's flow review. Every op is in
 * OP_ACTION; both writes are in IDEMPOTENT_OPS.
 *
 *   GET  /listing-health/snapshots?marketplace_account_id&in_kuinn&suppressed   latest read per
 *        (account, SKU), in the server's order (account, then SKU), cursor paged
 *   POST /listing-health/catalog-imports {marketplace_account_id}   202 JobAccepted (Idempotency-Key);
 *        an import already queued or running for the account is returned; poll GET /jobs/{job_id}
 *   POST /listing-health/snapshots/{snapshot_id}/adopt   201 created, 200 already in Kuinn
 *        (Idempotency-Key)
 *
 * The list and the import sit behind GET /tenants/me `capabilities.catalog_import_enabled`
 * (backend CATALOG_IMPORT_ENABLED and LISTING_HEALTH_ENABLED); Bring into Kuinn also behind
 * `listing_health_adopt_enabled`. While a switch is false nothing behind it is read or offered,
 * and the routes answer 501 anyway.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, unwrap } from '@/api/client'
import { idempotencyHeader } from '@/api/idempotency'
import type { Schema } from '@/api/types'
import { useBrandProfile } from '@/features/brand/api'
import { PAGE_SIZE, useCursorList } from '@/hooks/use-cursor-list'
import { useKeys, type SnapshotFilters } from '@/lib/query-keys'
import { adoptListStale, type AdoptOut, type ListingSnapshot } from './model'

/** The catalog import (and so this screen) is on for this brand. False until the read lands. */
export function useCatalogImportEnabled(): boolean {
  return useBrandProfile().data?.data.capabilities?.catalog_import_enabled === true
}

/** Bring into Kuinn is on for this brand. False until the read lands. */
export function useAdoptEnabled(): boolean {
  return useBrandProfile().data?.data.capabilities?.listing_health_adopt_enabled === true
}

export function useSnapshots(f: SnapshotFilters) {
  const keys = useKeys()
  const enabled = useCatalogImportEnabled()
  return useCursorList<ListingSnapshot>({
    queryKey: keys.listingHealth.snapshotList(f),
    enabled,
    fetchPage: (cursor) =>
      unwrap(
        api.GET('/listing-health/snapshots', {
          params: {
            query: { marketplace_account_id: f.accountId, in_kuinn: f.inKuinn, suppressed: f.suppressed, limit: PAGE_SIZE, cursor },
          },
        }),
      ),
  })
}

/** Start (or rejoin) the account's catalog import. */
export function useStartCatalogImport() {
  return useMutation({
    meta: { toast: false },
    mutationFn: ({ accountId, key }: { accountId: string; key: string }): Promise<Schema<'JobAccepted'>> =>
      unwrap(
        api.POST('/listing-health/catalog-imports', {
          params: { header: idempotencyHeader(key) },
          body: { marketplace_account_id: accountId },
        }),
      ),
  })
}

/**
 * Bring one read into Kuinn. On success the snapshot lists and the products are read again; the
 * read's own `in_kuinn` stays false until Kuinn's next listing read records the link, so the page
 * keeps the answer's listing id for that row meanwhile.
 */
export function useAdoptSnapshot() {
  const keys = useKeys()
  const qc = useQueryClient()
  return useMutation({
    meta: { toast: false },
    mutationFn: ({ snapshotId, key }: { snapshotId: string; key: string }): Promise<AdoptOut> =>
      unwrap(
        api.POST('/listing-health/snapshots/{snapshot_id}/adopt', {
          params: { path: { snapshot_id: snapshotId }, header: idempotencyHeader(key) },
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.listingHealth.snapshots() })
      void qc.invalidateQueries({ queryKey: keys.products.all() })
      void qc.invalidateQueries({ queryKey: keys.listings.lists() })
    },
    // A newer read exists, or this one is gone: read the list again so it shows what is current.
    onError: (err) => {
      if (adoptListStale(err)) void qc.invalidateQueries({ queryKey: keys.listingHealth.snapshots() })
    },
  })
}
