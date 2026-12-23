/**
 * Server-side bulk drafting and the XLSX read (V2 Week 1, plan 2.9; FE-W1-03). Behind the same
 * switch as Listing Health (GET /tenants/me `capabilities.listing_health_enabled`): the backend
 * answers 501 on all of these while it is off.
 *
 *   POST /imports/sheet-read                     multipart {file, sheet?} → {sheets, sheet, csv}; nothing stored
 *   POST /listings/generate/batch                202 BatchDraftAccepted (Idempotency-Key) for selected products; 429 one run per brand
 *   POST /imports/{import_id}/draft              202 BatchDraftAccepted (Idempotency-Key); 429 one run per brand
 *   GET  /batches/{batch_id}                     per-row counts and `items.outcome`; poll >= 3 s
 *   GET  /batches/{batch_id}/failed-items        failed rows with reason and next step
 *   GET  /batches/{batch_id}/failed-items.csv    the same as a CSV download
 *   POST /batches/{batch_id}/retry-failed        202 BatchDraftAccepted (Idempotency-Key); also continues a stopped run
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { api, unwrap } from '@/api/client'
import { idempotencyHeader } from '@/api/idempotency'
import { walkPages } from '@/features/products-add/catalog'
import { invalidateListingWork } from '@/features/listings/api'
import { pollDelay, useListingHealthEnabled } from '@/features/listing-health/api'
import { useKeys } from '@/lib/query-keys'
import type { Marketplace } from '@/lib/query-keys'
import { batchPollDelay, batchView, type Batch, type BatchAccepted, type FailedItem, type SheetRead } from './model'

/** POST /imports/sheet-read: one sheet of an XLSX as CSV text, to match its columns before the upload. */
export function useSheetRead() {
  return useMutation({
    meta: { toast: false },
    mutationFn: ({ file, sheet }: { file: File; sheet?: string | null }): Promise<SheetRead> => {
      const fd = new FormData()
      fd.append('file', file, file.name)
      if (sheet) fd.append('sheet', sheet)
      return unwrap(api.POST('/imports/sheet-read', { body: fd as never }))
    },
  })
}

/** POST /imports/{import_id}/draft: draft every imported product on the server. */
export function useImportDraft(importId: string) {
  return useMutation({
    meta: { toast: false },
    mutationFn: ({ marketplaces, key }: { marketplaces: Marketplace[]; key: string }): Promise<BatchAccepted> =>
      unwrap(
        api.POST('/imports/{import_id}/draft', {
          params: { path: { import_id: importId }, header: idempotencyHeader(key) },
          body: { marketplaces },
        }),
      ),
  })
}

/** POST /listings/generate/batch: draft the selected products (at most 200) on the server. */
export function useSelectionDraft() {
  return useMutation({
    meta: { toast: false },
    mutationFn: ({ productIds, marketplaces, key }: { productIds: string[]; marketplaces: Marketplace[]; key: string }): Promise<BatchAccepted> =>
      unwrap(
        api.POST('/listings/generate/batch', {
          params: { header: idempotencyHeader(key) },
          body: { product_ids: productIds, marketplaces },
        }),
      ),
  })
}

/** GET /batches/{batch_id}, re-read every 3 s or more until the run ends (paused in a hidden tab). */
/**
 * `observe`: read the same run without polling it or reacting to its end (a second reader on the
 * page, such as the footer), so the 3 s floor and the end invalidation stay with one reader.
 */
export function useBatch(batchId: string | null | undefined, opts: { observe?: boolean } = {}) {
  const keys = useKeys()
  const qc = useQueryClient()
  const startedAt = useRef(0)
  useEffect(() => {
    startedAt.current = Date.now()
  }, [batchId])
  // Behind the same switch as the rest of V2: while it is off, no /batches read.
  const on = useListingHealthEnabled()
  const q = useQuery({
    queryKey: keys.batches.detail(batchId ?? 'none'),
    enabled: on && !!batchId,
    queryFn: (): Promise<Batch> => unwrap(api.GET('/batches/{batch_id}', { params: { path: { batch_id: batchId! } } })),
    refetchIntervalInBackground: false,
    refetchInterval: (query) => {
      if (opts.observe) return false
      const base = pollDelay(query.state.error, startedAt.current)
      return base === false ? false : batchPollDelay(query.state.data, base)
    },
  })
  // When the run ends, the products, listings and failed rows read again (once per batch).
  const ended = q.data && batchView(q.data).done ? q.data.batch_id : null
  const seen = useRef<string | null>(null)
  const running = !!q.data && !ended
  const observe = !!opts.observe
  useEffect(() => {
    if (observe) return
    // A retry of the same batch runs again: its end then invalidates again.
    if (running) seen.current = null
    if (!ended || seen.current === ended) return
    seen.current = ended
    void qc.invalidateQueries({ queryKey: keys.batches.failedItems(ended) })
    void qc.invalidateQueries({ queryKey: keys.products.list() })
    invalidateListingWork(qc, keys, [])
  }, [ended, running, observe, qc, keys])
  return q
}

/** Every failed row of a run, in row order (walked with the page cap). */
export function useFailedItems(batchId: string | null | undefined, enabled: boolean) {
  const keys = useKeys()
  const on = useListingHealthEnabled()
  return useQuery({
    queryKey: keys.batches.failedItems(batchId ?? 'none'),
    enabled: on && !!batchId && enabled,
    queryFn: () =>
      walkPages<FailedItem>((cursor) =>
        unwrap(api.GET('/batches/{batch_id}/failed-items', { params: { path: { batch_id: batchId! }, query: { limit: 200, cursor } } })),
      ),
  })
}

/** GET /batches/{batch_id}/failed-items.csv through the client (it carries the bearer token), saved as a file. */
export async function downloadFailedCsv(batchId: string, filename: string) {
  const text = await unwrap(api.GET('/batches/{batch_id}/failed-items.csv', { params: { path: { batch_id: batchId } }, parseAs: 'text' }))
  const blob = new Blob([text as string], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** POST /batches/{batch_id}/retry-failed: the failed rows go again, and the rows a stopped run left waiting. */
export function useRetryFailed(batchId: string) {
  const keys = useKeys()
  const qc = useQueryClient()
  return useMutation({
    meta: { toast: false },
    mutationFn: ({ key }: { key: string }): Promise<BatchAccepted> =>
      unwrap(api.POST('/batches/{batch_id}/retry-failed', { params: { path: { batch_id: batchId }, header: idempotencyHeader(key) } })),
    onSuccess: (out) => {
      void qc.invalidateQueries({ queryKey: keys.batches.detail(batchId) })
      if (out.batch_id !== batchId) void qc.invalidateQueries({ queryKey: keys.batches.detail(out.batch_id) })
    },
  })
}
