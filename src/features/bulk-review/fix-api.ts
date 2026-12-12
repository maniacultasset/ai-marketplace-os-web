/**
 * Bulk "Fix selected" hooks (V2 Week 2, POST /listing-health/fixes). Draft pending the team's flow
 * review. The screen parts are in ./fix-selected.tsx.
 *
 * GET /tenants/me has no switch for fixes: they are off whenever the single fix is off (501 with
 * Listing Health off, 409 NOT_IMPLEMENTED while the installed pipeline has no fix step), and a
 * refused fix writes nothing. So the action waits for proof that fixes run for this brand
 * (GET /listing-health/fixes?limit=1 has a fix) and never probes with a write. A NOT_IMPLEMENTED
 * answer hides it until that read is next refreshed (five minutes). Today no fix has run, so it
 * stays hidden.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api, unwrap } from '@/api/client'
import { describeError } from '@/api/errors'
import { idempotencyHeader, newIdempotencyKey } from '@/api/idempotency'
import { useListingHealthEnabled } from '@/features/listing-health/api'
import { calmRefusal, fixUnavailable } from '@/features/listing-health/model'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useKeys } from '@/lib/query-keys'
import { BATCH_MAX, chunks } from './model'
import { foldFixes, scanSkipReason, type FixCall, type FixRunResult } from './fix-model'

/** Whether "Fix selected" is offered: Listing Health on, the role may fix, and a fix has run here. */
export function useFixSelectedShown(): boolean {
  const keys = useKeys()
  const can = useCan()
  const health = useListingHealthEnabled()
  const may = can(OP_ACTION['POST /listing-health/fixes'])
  const q = useQuery({
    queryKey: keys.listingHealth.anyFix(),
    enabled: health && may,
    retry: false,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const page = await unwrap(api.GET('/listing-health/fixes', { params: { query: { limit: 1 } } }))
      return page.data.length > 0
    },
  })
  return health && may && q.data === true
}

export interface Running {
  phase: 'reading' | 'sending'
  done: number
  total: number
}

type Row = { id: string }

/** Reads the latest finished scan of each row (six at a time). `undefined`: the read failed. */
async function latestScans<T extends Row>(rows: readonly T[], read: (id: string) => Promise<{ id: string; status: string } | null>, onDone: () => void) {
  const out = new Map<string, { id: string; status: string } | null | undefined>()
  let next = 0
  const worker = async () => {
    while (next < rows.length) {
      const r = rows[next++]!
      out.set(r.id, await read(r.id).catch(() => undefined))
      onDone()
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, rows.length) }, worker))
  return out
}

/** The run: scan reads, the calls, and the honest result. `unavailable`: fixes turned out off. */
export function useFixSelected<T extends Row>() {
  const keys = useKeys()
  const qc = useQueryClient()
  const [running, setRunning] = useState<Running | null>(null)
  const [result, setResult] = useState<FixRunResult<T> | null>(null)
  const [unavailable, setUnavailable] = useState(false)

  const hide = () => {
    qc.setQueryData(keys.listingHealth.anyFix(), false)
    setUnavailable(true)
  }

  const run = async (rows: readonly T[]) => {
    setResult(null)
    setUnavailable(false)
    let read = 0
    setRunning({ phase: 'reading', done: 0, total: rows.length })
    const scans = await latestScans(
      rows,
      async (id) => {
        const page = await qc.fetchQuery({
          queryKey: [...keys.listings.healthScans(id), { limit: 1 }] as const,
          staleTime: 0,
          queryFn: () => unwrap(api.GET('/listing-health/scans', { params: { query: { listing_id: id, limit: 1 } } })),
        })
        return page.data[0] ?? null
      },
      () => setRunning({ phase: 'reading', done: ++read, total: rows.length }),
    )
    const skipped: { listing: T; reason: string }[] = []
    const items: { listing: T; scanId: string }[] = []
    for (const r of rows) {
      const scan = scans.get(r.id)
      const reason = scan === undefined ? 'Its health check could not be read' : scanSkipReason(scan)
      if (reason || !scan) skipped.push({ listing: r, reason: reason ?? 'No health check yet' })
      else items.push({ listing: r, scanId: scan.id })
    }
    const calls: FixCall[] = []
    let sent = 0
    setRunning({ phase: 'sending', done: 0, total: items.length })
    for (const part of chunks(items, BATCH_MAX)) {
      const scanToListing = new Map(part.map((p) => [p.scanId, p.listing.id]))
      try {
        // One key per call: a retry of this call is the same intent.
        const out = await unwrap(
          api.POST('/listing-health/fixes', {
            params: { header: idempotencyHeader(newIdempotencyKey()) },
            body: { items: part.map((p) => ({ scan_id: p.scanId })) },
          }),
        )
        calls.push({ ok: true, scanToListing, data: out.data })
      } catch (err) {
        if (fixUnavailable(err)) {
          // Off for one item is off for every item: nothing was written. Stop and hide the action.
          setRunning(null)
          hide()
          return
        }
        const calm = calmRefusal(err)
        calls.push({ ok: false, ids: part.map((p) => p.listing.id), message: calm ? `${calm.title}. ${calm.line}` : describeError(err) })
      }
      sent += part.length
      setRunning({ phase: 'sending', done: sent, total: items.length })
    }
    const folded = foldFixes(skipped, calls)
    for (const id of [...folded.fixing.map((f) => f.listingId), ...folded.questions]) void qc.invalidateQueries({ queryKey: keys.listings.health(id) })
    if (folded.fixing.length || folded.questions.length) {
      void qc.invalidateQueries({ queryKey: keys.listingHealth.anyFix() })
      void qc.invalidateQueries({ queryKey: keys.tasks.all() })
      void qc.invalidateQueries({ queryKey: keys.listings.lists() })
    }
    setRunning(null)
    setResult(folded)
  }

  return { run, running, result, unavailable, clear: () => (setResult(null), setUnavailable(false)) }
}
