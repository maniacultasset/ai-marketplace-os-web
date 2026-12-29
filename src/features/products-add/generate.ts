/**
 * "Add marketplace" / "Write listings": start AI generation for products on marketplaces.
 * One POST /listings/generate per product x marketplace (the API takes one item per request), each
 * with its own Idempotency-Key, kept for retries of that same item.
 *
 * Backend services/generation.py `_generate_one` decides what is refused, and planGenerate mirrors
 * the parts the client can know up front so the dialog never sends a request it knows will fail:
 *   - a variant (parent_product_id set)           → 422 product_id: generate the style instead;
 *   - a listing already past `created`             → 409 INVALID_STATUS_TRANSITION (without force).
 *     The server's own run for a selection (POST /listings/generate/batch, `onServer`) also writes a
 *     listing that `failed` again (services/bulk_draft/items.py `classify`).
 * Everything else (no template for the category: 422 category; rate limit or daily budget: 429) is
 * reported per item.
 *
 * B19: past the brand's live-generation cap the API still answers 202, with `waiting_for_slot: true`
 * and status `queued`. That draft is accepted and starts on its own as a slot frees up, so it is a
 * success here, never a failure or a retry.
 */
import { api, unwrap } from '@/api/client'
import { describeError, isApiError, isPhotoClash, isSessionChanged, PHOTO_CLASH_TEXT } from '@/api/errors'
import { idempotencyHeader, newIdempotencyKey } from '@/api/idempotency'
import { startWork } from '@/api/work'
import type { Schema } from '@/api/types'
import type { Listing, Marketplace, Product } from './catalog-model'
import { AI_PAUSED_TEXT, isAiPausedError, markAiPaused } from '@/features/ai-credit/model'
import { WRITING_BUDGET_TEXT } from '@/features/listing-flow/format'

export type JobAccepted = Schema<'JobAccepted'>

export interface GenerateItem {
  product: Pick<Product, 'id' | 'sku' | 'title'>
  marketplace: Marketplace
  key: string
}

export type SkipReason = 'variant' | 'already-listed'

export interface GeneratePlan {
  send: GenerateItem[]
  skipped: { product: Pick<Product, 'id' | 'sku' | 'title'>; marketplace: Marketplace; reason: SkipReason }[]
}

/** One server run takes at most this many products (BatchDraftRequest). */
export const DRAFT_RUN_MAX = 200

export const SKIP_COPY: Record<SkipReason, string> = {
  variant: 'Variants are listed through their style.',
  'already-listed': 'Already has a listing there.',
}

export function planGenerate(
  products: readonly Pick<Product, 'id' | 'sku' | 'title' | 'parent_product_id'>[],
  marketplaces: readonly Marketplace[],
  listingsOf: (productId: string) => Partial<Record<Marketplace, Pick<Listing, 'status'>>>,
  /** The key of one product on one marketplace. A caller that kept the key of an unanswered try gives it back here. */
  newKey: (productId: string, marketplace: Marketplace) => string = newIdempotencyKey,
  onServer = false,
): GeneratePlan {
  const plan: GeneratePlan = { send: [], skipped: [] }
  for (const p of products) {
    const product = { id: p.id, sku: p.sku, title: p.title }
    for (const m of marketplaces) {
      if (p.parent_product_id) {
        plan.skipped.push({ product, marketplace: m, reason: 'variant' })
        continue
      }
      const existing = listingsOf(p.id)[m]
      if (existing && existing.status !== 'created' && !(onServer && existing.status === 'failed')) {
        plan.skipped.push({ product, marketplace: m, reason: 'already-listed' })
        continue
      }
      plan.send.push({ product, marketplace: m, key: newKey(p.id, m) })
    }
  }
  return plan
}

export type ItemOutcome =
  | { kind: 'accepted'; item: GenerateItem; accepted: JobAccepted }
  | { kind: 'failed'; item: GenerateItem; error: unknown; message: string }

/** Accepted, but waiting for a free slot: the brand already has the most drafts running or queued. */
export const isWaitingForSlot = (job: Pick<JobAccepted, 'status' | 'waiting_for_slot'> | null | undefined) =>
  !!job?.waiting_for_slot && job.status === 'queued'

export const WAITING_FOR_SLOT = 'Waiting for a free slot'

/**
 * The line under "N listings queued" when some of them wait for a free slot
 * ("10 being written, 24 waiting for a free slot. …"), else null so the caller keeps its own text.
 */
export function acceptedSummary(outcomes: readonly ItemOutcome[]): string | null {
  const accepted = outcomes.flatMap((o) => (o.kind === 'accepted' ? [o.accepted] : []))
  const waiting = accepted.filter(isWaitingForSlot).length
  if (!waiting) return null
  const drafting = accepted.length - waiting
  return `${drafting ? `${drafting} being written, ` : ''}${waiting} waiting for a free slot. Kuinn starts each one as a slot frees up.`
}

/** A sentence for a refused generate request. */
export function generateErrorMessage(err: unknown): string {
  if (!isApiError(err)) return describeError(err)
  if (isAiPausedError(err)) return AI_PAUSED_TEXT
  if (isPhotoClash(err)) return PHOTO_CLASH_TEXT
  const field = err.details[0]?.loc?.at(-1)
  if (err.status === 422 && field === 'category') return 'No marketplace template for this category yet.'
  if (err.status === 422 && field === 'product_id') return 'Variants are listed through their style.'
  if (err.type === 'INVALID_STATUS_TRANSITION') return 'Already has a listing there.'
  if (err.status === 404) return 'This product no longer exists.'
  if (err.status === 403) return 'Your role can’t ask for a listing. An owner or operator can.'
  // A 429 is the request rate limit or the daily AI budget; the per-brand cap queues instead (B19).
  if (err.type === 'BUDGET_EXCEEDED') return WRITING_BUDGET_TEXT
  if (err.status === 429)
    return err.retryAfter ? `The request limit was reached. Try again in ${err.retryAfter} s.` : 'The request limit was reached. Try again in a minute.'
  return describeError(err)
}

export function generateOne(item: GenerateItem): Promise<JobAccepted> {
  return unwrap(
    api.POST('/listings/generate', {
      params: { header: idempotencyHeader(item.key) },
      body: { product_id: item.product.id, marketplace: item.marketplace, force_regenerate: false },
    }),
  )
}

/**
 * Send items with a small concurrency limit; one failure never stops the rest. A 429 (rate limit or
 * daily budget) stops sending the remaining items: they are reported as failed with the same reason,
 * ready to retry, and so does a brand or person that changed. A 202 waiting for a free slot is accepted like any other.
 */
export async function generateMany(
  items: readonly GenerateItem[],
  onProgress?: (done: number) => void,
  send: (item: GenerateItem) => Promise<JobAccepted> = generateOne,
  concurrency = 3,
): Promise<ItemOutcome[]> {
  const out: ItemOutcome[] = new Array(items.length)
  let next = 0
  let done = 0
  let stop: unknown = null
  const work = startWork()
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      const item = items[i]!
      if (stop) {
        out[i] = { kind: 'failed', item, error: stop, message: generateErrorMessage(stop) }
      } else {
        try {
          out[i] = { kind: 'accepted', item, accepted: await work.send(() => send(item)) }
        } catch (error) {
          if (isApiError(error) && (error.status === 429 || isSessionChanged(error))) stop = error
          // AI drafting is paused for everyone: the rest would be refused the same way.
          if (isAiPausedError(error)) {
            stop = error
            markAiPaused()
          }
          out[i] = { kind: 'failed', item, error, message: generateErrorMessage(error) }
        }
      }
      onProgress?.(++done)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker))
  return out
}
