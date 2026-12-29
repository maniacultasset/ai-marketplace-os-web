/**
 * Competitors API (V2 Week 4). Both ops are in OP_ACTION; the refresh is in IDEMPOTENT_OPS.
 * Behind GET /tenants/me `capabilities.competitors_enabled` (backend COMPETITORS_ENABLED, which
 * the server already ANDs with Listing Health): while it is false nothing here is read, and the
 * routes answer 501 anyway.
 *
 *   GET  /competitors/listings/{listing_id}          the newest comparable set (or null) and the price position
 *   POST /competitors/listings/{listing_id}/refresh  202 JobAccepted (Idempotency-Key, no body); poll GET /jobs/{id}
 *
 *   GET  /competitors/products/{product_id}          the same for a product with no listing (V2 research)
 *   POST /competitors/products/{product_id}/refresh  202 JobAccepted (Idempotency-Key, no body)
 *
 * A listing's read lives under listings.detail(id), so a listing's invalidation reaches it; a product's
 * under products.detail(id). A product's read carries its own running job (`last_refresh`): it is
 * read again until that ends, and no job is polled.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { api, unwrap } from '@/api/client'
import { isApiError } from '@/api/errors'
import { idempotencyHeader } from '@/api/idempotency'
import type { Schema } from '@/api/types'
import { useBrandProfile } from '@/features/brand/api'
import { useProduct } from '@/features/products/api'
import { useAllListings, useAllProducts } from '@/features/products-add/catalog'
import { useKeys } from '@/lib/query-keys'
import { asksPrice, sizesHavePrices, type Insights } from './insights'
import type { CompetitorsRead } from './model'
import { FOLLOW_MS, lastRead, type ResearchRead } from './research'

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
    // Read again on opening: the advice is worked out from the product, its text and its photos as they are now.
    staleTime: 0,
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

/**
 * The product's similar products. `follow`: for the page that shows them. It reads again on opening, because
 * the place of the price is worked out from the price as it is now, and goes on while a read runs.
 */
export function useSimilarProducts(productId: string, { follow = false }: { follow?: boolean } = {}) {
  const keys = useKeys()
  const enabled = useCompetitorsEnabled()
  return useQuery({
    queryKey: keys.products.similar(productId),
    enabled,
    queryFn: (): Promise<ResearchRead> =>
      unwrap(api.GET('/competitors/products/{product_id}', { params: { path: { product_id: productId } } })),
    ...(follow
      ? {
          staleTime: 0,
          refetchInterval: (q: { state: { data?: ResearchRead; error: unknown } }) => {
            if (lastRead(q.state.data?.last_refresh) !== 'running') return false
            const e = isApiError(q.state.error) ? q.state.error : null
            if (e && [403, 404, 501].includes(e.status)) return false
            return e?.status === 429 ? (e.retryAfter ?? 60) * 1_000 : FOLLOW_MS
          },
        }
      : {}),
  })
}

/** POST /competitors/products/{product_id}/refresh: one read, or the one already running. The page then follows it. */
export function useReadSimilarProducts(productId: string) {
  const keys = useKeys()
  const qc = useQueryClient()
  const key = keys.products.similar(productId)
  return useMutation({
    meta: { toast: false },
    mutationFn: ({ key: intent }: { key: string }): Promise<Schema<'JobAccepted'>> =>
      unwrap(
        api.POST('/competitors/products/{product_id}/refresh', {
          params: { path: { product_id: productId }, header: idempotencyHeader(intent) },
        }),
      ),
    onSuccess: async (job) => {
      // An answer from before the press must not hide that it runs.
      await qc.cancelQueries({ queryKey: key })
      qc.setQueryData<ResearchRead>(key, (old) => old && { ...old, last_refresh: { job_id: job.job_id, status: job.status, stopped: null, finished_at: null } })
    },
    onError: (e) => {
      // A refusal is about the product or the account as they are now: read both again.
      if (!isApiError(e) || (e.status !== 409 && e.status !== 422)) return
      void qc.invalidateQueries({ queryKey: key })
      void qc.invalidateQueries({ queryKey: keys.marketplaceAccounts.all() })
    },
  })
}

/** The product's own Amazon listing, whose text the server compares. The list leaves archived ones out. Asked for only when something opens it. */
export function useListingToEdit(insights: Insights | null | undefined, productId: string): string | null {
  const wanted = !!insights && (!!insights.advice?.some((a) => a.action === 'listing_text') || !!insights.gaps?.some((g) => g.result === 'not_in_text'))
  const { data } = useAllListings({ productId, enabled: wanted })
  return (wanted && data?.rows.find((l) => l.marketplace === 'amazon')?.id) || null
}

const NONE: readonly string[] = []

/**
 * What only the product tells of a research: which details wait for a Confirm, and whether its sizes have prices.
 * Each is asked for only when something on the page needs it. `ready` is false until they answered or failed: a
 * line or a button must not come and go again. After a failed read the server's own words stay.
 *
 * `productId`: undefined while it is not known yet. `noPrice`: the page itself says that there is no single price.
 */
export function useOwnSide(insights: Insights | null | undefined, productId: string | null | undefined, { noPrice = false }: { noPrice?: boolean } = {}) {
  const unsure = !!insights?.gaps?.some((g) => g.result === 'not_told')
  const priceless = noPrice || !!insights?.advice?.some(asksPrice)
  const product = useProduct(unsure ? productId : null)
  const products = useAllProducts({ enabled: priceless && !!productId })
  const sizesPriced = priceless && !!productId && !!products.data && sizesHavePrices(productId, products.data.rows)
  return {
    ready: productId === undefined ? !unsure && !priceless : productId === null || ((!unsure || !product.isPending) && (!priceless || !products.isPending)),
    unconfirmed: product.data?.photo_facts?.filter((f) => !f.confirmed).map((f) => f.key) ?? NONE,
    sizesPriced,
    /** Without the line that says Kuinn knows no price, when it knows one for each size. */
    insights: insights && sizesPriced ? { ...insights, advice: insights.advice?.filter((a) => !asksPrice(a)) } : insights,
  }
}
