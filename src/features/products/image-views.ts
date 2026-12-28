/**
 * Saved photo views. The product read signs each checked photo for about 10 minutes
 * (`image_details[].view_url`, and `thumbnail_url` for the main photo, also on lists). The links
 * are bearer links: they live only in the query cache, never in storage or logs.
 *
 * Refresh: a product (or list) read is re-run a minute before its earliest link expires, and an
 * `<img>` that fails to load asks for one fresh read (at most every 30 s per product), as the
 * candidate previews do.
 *
 * Every read signs a new address for the same photo, and the browser downloads a photo again for
 * each new address. So a re-read keeps the address its own cache entry already holds, with that
 * address's expiry, while the photo is the same and time is left (`keepProductViews`).
 */
import { replaceEqualDeep, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import type { Schema } from '@/api/types'
import { useKeys } from '@/lib/query-keys'

type ImageDetail = Schema<'ProductImageOut'>

interface WithViews {
  image_details?: readonly ImageDetail[] | null
  thumbnail_url?: string | null
  thumbnail_expires_at?: string | null
}

/** Read again this long before a link expires (the server already states the expiry 30 s early). */
export const VIEW_REFRESH_LEAD_MS = 60_000
/** Never poll faster than this, even when a link is about to expire or already has. */
export const VIEW_REFRESH_MIN_MS = 5_000
/** An image error asks for a fresh read at most this often per product (or list). */
export const VIEW_ERROR_RETRY_MS = 30_000

/** With this much life or less left on one address, the next read renews them all. Longer than the lead above, so the timed re-read always does. */
export const VIEW_KEEP_MIN_MS = 120_000

/**
 * The addresses that failed to load, noted on the cached read that holds them. The next read
 * replaces them, otherwise the photo would stay failed.
 */
const failedIn = new WeakMap<object, Set<string>>()

/**
 * `next` in the shape of `old` where nothing changed, with the failed addresses still noted: a
 * screen that patches the cached read (a deleted row, a size chart) makes a new object that holds
 * the same addresses.
 */
function share(old: object, next: unknown): unknown {
  const shared = replaceEqualDeep(old, next)
  const failed = failedIn.get(old)
  if (failed && shared) failedIn.set(shared as object, failed)
  return shared
}

/** The photo an address opens: the address without its signature. */
const file = (url: string) => url.split('?', 1)[0]

/** Whether the address `old`, with a known end, still serves for the photo `next` opens. */
function serves(old: string | null | undefined, endsAt: string | null | undefined, next: string | null | undefined, failed: ReadonlySet<string> | undefined): boolean {
  return !!old && !!next && Date.parse(endsAt ?? '') > 0 && file(old) === file(next) && !failed?.has(old)
}

function withKeptViews<T extends WithViews>(old: WithViews | undefined, next: T, failed: ReadonlySet<string> | undefined): T {
  if (!old) return next
  const before = new Map((old.image_details ?? []).map((d) => [d.image_id, d]))
  const kept = { ...next }
  if (serves(old.thumbnail_url, old.thumbnail_expires_at, next.thumbnail_url, failed)) {
    kept.thumbnail_url = old.thumbnail_url
    kept.thumbnail_expires_at = old.thumbnail_expires_at
  }
  if (next.image_details)
    kept.image_details = next.image_details.map((d) => {
      const was = before.get(d.image_id)
      return was && serves(was.view_url, was.view_expires_at, d.view_url, failed) ? { ...d, view_url: was.view_url, view_expires_at: was.view_expires_at } : d
    })
  return kept
}

/**
 * Whether these products' addresses all have time left. All or none: renewed one by one, photos
 * first seen at different times would each ask for their own timed re-read.
 */
const allFresh = (products: readonly WithViews[]) => products.flatMap(expiries).every((t) => t - Date.now() > VIEW_KEEP_MIN_MS)

/** `structuralSharing` of a product read: the default, after keeping the photo addresses. */
export function keepProductViews(old: unknown, next: unknown): unknown {
  if (!old) return next
  const was = old as WithViews
  return share(old, allFresh([was]) ? withKeptViews(was, next as WithViews, failedIn.get(old)) : next)
}

/** The same for a list read walked page by page (`{ rows }`). */
export function keepListViews(old: unknown, next: unknown): unknown {
  if (!old) return next
  type Rows = { rows: (WithViews & { id: string })[] }
  const was = old as Rows
  if (!allFresh(was.rows)) return share(old, next)
  const before = new Map(was.rows.map((p) => [p.id, p]))
  const failed = failedIn.get(old)
  return share(old, { ...(next as Rows), rows: (next as Rows).rows.map((p) => withKeptViews(before.get(p.id), p, failed)) })
}

/** Notes a failed address on every product read of the brand (only the ones that hold it care). */
function noteFailed(qc: QueryClient, products: readonly unknown[], address: string) {
  for (const [, data] of qc.getQueriesData<object>({ queryKey: products })) {
    if (!data) continue
    const failed = failedIn.get(data) ?? new Set<string>()
    failedIn.set(data, failed.add(address))
  }
}

function expiries(p: WithViews | null | undefined): number[] {
  if (!p) return []
  const out: number[] = []
  if (p.thumbnail_url && p.thumbnail_expires_at) out.push(Date.parse(p.thumbnail_expires_at))
  for (const d of p.image_details ?? []) if (d.view_url && d.view_expires_at) out.push(Date.parse(d.view_expires_at))
  return out.filter((t) => Number.isFinite(t))
}

/**
 * How long until these reads should run again so no shown link expires; false when none holds a
 * link (nothing to refresh).
 */
export function viewRefreshDelay(products: readonly (WithViews | null | undefined)[], now = Date.now()): number | false {
  const all = products.flatMap(expiries)
  if (!all.length) return false
  return Math.max(VIEW_REFRESH_MIN_MS, Math.min(...all) - VIEW_REFRESH_LEAD_MS - now)
}

/** Each image's signed view, by image id. */
export function viewsById(p: WithViews | null | undefined): Map<string, string> {
  const out = new Map<string, string>()
  for (const d of p?.image_details ?? []) if (d.view_url) out.set(d.image_id, d.view_url)
  return out
}

/** The product's main photo view: `thumbnail_url`, else the first main image's view. */
export function mainView(p: WithViews | null | undefined): string | undefined {
  if (p?.thumbnail_url) return p.thumbnail_url
  return (p?.image_details ?? []).find((d) => d.slot === 'main' && d.view_url)?.view_url ?? undefined
}

const lastAsked = new Map<string, number>()

/** Calls `run` unless the same `key` ran within `VIEW_ERROR_RETRY_MS`. Exported for tests. */
export function throttled(key: string, run: () => void, now = Date.now()): boolean {
  const last = lastAsked.get(key)
  if (last !== undefined && now - last < VIEW_ERROR_RETRY_MS) return false
  lastAsked.set(key, now)
  run()
  return true
}

/** For an `<img onError>` of a product's photo: note the address, and read the product again (throttled). */
export function useRefreshProductViews(productId: string | null | undefined) {
  const keys = useKeys()
  const qc = useQueryClient()
  return useCallback((address: string) => {
    if (!productId) return
    noteFailed(qc, keys.products.all(), address)
    throttled(`product:${productId}`, () => void qc.invalidateQueries({ queryKey: keys.products.detail(productId) }))
  }, [keys, qc, productId])
}

/** For an `<img onError>` of a list thumbnail: note the address, and read the product lists again (throttled). */
export function useRefreshListViews() {
  const keys = useKeys()
  const qc = useQueryClient()
  return useCallback((address: string) => {
    noteFailed(qc, keys.products.all(), address)
    throttled('products:list', () => void qc.invalidateQueries({ queryKey: keys.products.list() }))
  }, [keys, qc])
}
