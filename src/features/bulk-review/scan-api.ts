/**
 * Bulk "Scan selected" hooks (W4-U-CARRY-3). The screen part is ./scan-selected.tsx, the words
 * are in ./scan-model.ts. `followScans` is also the reader behind "Check health" on Marketplace
 * listings (features/marketplace-listings/checks-api.ts).
 *
 * Shown only while GET /tenants/me `capabilities.listing_health_enabled` is true (the bulk page
 * needs it too) and the role may ask for scans (`product:import`, as the health page). The run is
 * one POST with a fresh Idempotency-Key, then the unfinished scans are read again.
 *
 * Reading is paced: the API allows a brand 120 requests a minute (backend api/rate_limit.py), and
 * every other screen shares them. So each pass reads at most 4 scans, the least recently read
 * first, and passes are at least 2 s per read apart (never more than 30 reads a minute), with the
 * job backoff (1 s, 2 s, then 5 s) as the floor. A 429 waits Retry-After. Reading stops when every
 * scan ended, after 15 minutes, on Close, or when the page closes.
 */
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { api, unwrap } from '@/api/client'
import { isApiError } from '@/api/errors'
import { idempotencyHeader, newIdempotencyKey } from '@/api/idempotency'
import { useListingHealthEnabled } from '@/features/listing-health/api'
import { isScanDone } from '@/features/listing-health/model'
import { jobPollInterval } from '@/hooks/use-job-polling'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useKeys } from '@/lib/query-keys'
import { isScanPending, matchScans, scanOff, scanSummary, SCAN_MAX, type ScanItem, type ScanRead } from './scan-model'

/** Reading stops after this long; what is left is no longer followed here. */
export const SCAN_FOLLOW_MS = 15 * 60_000
/** Scans read in one pass, and the gap per read between passes (30 reads a minute at most). */
export const PASS_READS = 4
export const MS_PER_READ = 2_000
/** A scan whose read fails this many times in a row is no longer read here. */
const MAX_READ_FAILS = 3

export function useScanSelectedShown(): boolean {
  const can = useCan()
  return useListingHealthEnabled() && can(OP_ACTION['POST /listing-health/scans'])
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export interface FollowOptions {
  /** False once a newer run, Close or leaving the page takes over: reading stops and nothing is shown. */
  alive: () => boolean
  /** The whole list after each pass. */
  show: (items: ScanItem[]) => void
  /** The scans that ended in this pass. */
  onEnded: (ended: ScanItem[]) => void
}

/** Reads the unfinished scans until each one ends, is lost, or the time runs out (module docstring). */
export async function followScans(first: readonly ScanItem[], { alive, show, onEnded }: FollowOptions): Promise<void> {
  const list = [...first]
  const fails = new Map<number, number>()
  const lastRead = new Map<number, number>()
  const started = Date.now()
  let pass = 0
  let reads = 0
  while (alive()) {
    const pending = list.map((it, i) => (isScanPending(it) ? i : -1)).filter((i) => i >= 0)
    if (!pending.length) return
    const left = SCAN_FOLLOW_MS - (Date.now() - started)
    if (left <= 0) {
      show(list.map((it) => (isScanPending(it) ? { ...it, lost: true } : it)))
      return
    }
    await sleep(Math.min(left, Math.max(jobPollInterval(Date.now() - started), reads * MS_PER_READ)))
    if (!alive()) return
    pass++
    // The least recently read first, so every scan gets its turn.
    const batch = pending.sort((a, b) => (lastRead.get(a) ?? 0) - (lastRead.get(b) ?? 0)).slice(0, PASS_READS)
    reads = 0
    let waitFor = 0
    const ended: ScanItem[] = []
    for (const i of batch) {
      const it = list[i]!
      reads++
      lastRead.set(i, pass)
      try {
        const scan = await unwrap(api.GET('/listing-health/scans/{scan_id}', { params: { path: { scan_id: it.scan!.id } } }))
        if (!alive()) return
        fails.delete(i)
        list[i] = { ...it, scan: scanSummary(scan) }
        if (isScanDone(scan.status)) ended.push(list[i]!)
      } catch (err) {
        if (!alive()) return
        if (isApiError(err) && err.status === 429) {
          waitFor = (err.retryAfter ?? 60) * 1000
          break
        }
        // 404, 403 or 501 will not change: stop reading this one. Other failures get a few tries.
        const final = isApiError(err) && (err.status === 404 || err.status === 403 || err.status === 501)
        const n = (fails.get(i) ?? 0) + 1
        fails.set(i, n)
        if (final || n >= MAX_READ_FAILS) list[i] = { ...it, lost: true }
      }
    }
    show([...list])
    if (ended.length) onEnded(ended)
    if (waitFor) await sleep(Math.min(waitFor, Math.max(0, SCAN_FOLLOW_MS - (Date.now() - started))))
  }
}

export function useScanSelected() {
  const keys = useKeys()
  const qc = useQueryClient()
  const [items, setItems] = useState<ScanItem[] | null>(null)
  const [starting, setStarting] = useState<number | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [hidden, setHidden] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  // One run at a time: a newer run, Close, or leaving the page stops the older run's reads.
  const runId = useRef(0)
  useEffect(() => () => void runId.current++, [])

  const follow = (id: number, first: ScanItem[]) =>
    followScans(first, {
      alive: () => runId.current === id,
      show: setItems,
      onEnded: (ended) => {
        for (const it of ended) void qc.invalidateQueries({ queryKey: keys.listings.health(it.targetId) })
        // A finished scan may open Inbox items (Critical issues are mirrored there).
        void qc.invalidateQueries({ queryKey: keys.tasks.all() })
      },
    })

  const run = async (listingIds: readonly string[]) => {
    const id = ++runId.current
    setItems(null)
    setError(null)
    setUnavailable(false)
    if (!listingIds.length || listingIds.length > SCAN_MAX) return
    setStarting(listingIds.length)
    try {
      // A fresh key per run: a new selection is a new intent, never a replay.
      const out = await unwrap(
        api.POST('/listing-health/scans', {
          params: { header: idempotencyHeader(newIdempotencyKey()) },
          body: { targets: listingIds.map((listing_id) => ({ listing_id })) },
        }),
      )
      if (runId.current !== id) return
      const first = matchScans(listingIds, (out.data as ScanRead[]).map(scanSummary))
      setItems(first)
      setStarting(null)
      void follow(id, first)
    } catch (err) {
      if (runId.current !== id) return
      setStarting(null)
      if (scanOff(err)) {
        setHidden(true)
        setUnavailable(true)
        return
      }
      setError(err)
    }
  }

  const clear = () => {
    runId.current++
    setItems(null)
    setError(null)
    setUnavailable(false)
  }

  return { run, items, starting, error, hidden, unavailable, clear }
}
