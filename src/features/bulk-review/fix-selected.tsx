/**
 * Bulk "Fix selected" on /listings/bulk (V2 Week 2). Draft pending the team's flow review.
 *
 * Shown only while fixes are on. GET /tenants/me has no switch for fixes: they are off whenever the
 * single fix is off (501 with Listing Health off, 409 NOT_IMPLEMENTED while the installed pipeline
 * has no fix step), and a refused fix writes nothing. So the action waits for proof that fixes run
 * for this brand (GET /listing-health/fixes?limit=1 has a fix) and hides for the session on any
 * NOT_IMPLEMENTED; it never probes with a write. Today no fix has run, so it stays hidden.
 *
 * Kuinn reads each selected listing's latest finished health check, skips the listings with none,
 * then sends calls of at most 200 (Idempotency-Key per call) and shows every item's answer.
 */
import { Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type RefObject } from 'react'
import { api, unwrap } from '@/api/client'
import { describeError } from '@/api/errors'
import { idempotencyHeader, newIdempotencyKey } from '@/api/idempotency'
import { Banner, LaCard, ProgressBar } from '@/components/la'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useListingHealthEnabled } from '@/features/listing-health/api'
import { calmRefusal, fixUnavailable } from '@/features/listing-health/model'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useKeys } from '@/lib/query-keys'
import { BATCH_MAX, chunks } from './model'
import { fixHeadline, foldFixes, scanSkipReason, type FixCall, type FixRunResult } from './fix-model'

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

interface Running {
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

export function FixRunning({ running }: { running: Running }) {
  return (
    <LaCard data-testid="fix-running" role="status">
      <p className="flex items-center gap-2 font-semibold text-ink">
        <Spinner className="size-4" aria-hidden />
        {running.phase === 'reading' ? 'Reading health checks' : 'Asking Kuinn to fix'} {running.done.toLocaleString('en-IN')} of {running.total.toLocaleString('en-IN')}…
      </p>
      <ProgressBar value={running.total ? running.done / running.total : 0} label="Fix selected progress" className="mt-3" />
    </LaCard>
  )
}

export function FixUnavailable({ onClose }: { onClose: () => void }) {
  return (
    <Banner
      tone="neutral"
      role="status"
      title="Fixes are not available yet"
      data-testid="fix-unavailable"
      action={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      <p>Nothing was changed. You can still review and change each listing yourself.</p>
    </Banner>
  )
}

export function FixResult<T extends Row>({
  result,
  names,
  onClose,
  focusRef,
}: {
  result: FixRunResult<T>
  names: Map<string, string>
  onClose: () => void
  focusRef: RefObject<HTMLDivElement | null>
}) {
  const name = (id: string) => names.get(id) ?? `Listing ${id.slice(0, 8)}`
  const problems = [...result.refused.map((r) => ({ listingId: r.listingId, line: r.line })), ...result.notSent.map((r) => ({ listingId: r.listingId, line: r.message }))]
  const healthLink = (id: string) => (
    <Link to="/listings/$listingId/health" params={{ listingId: id }} className="font-semibold hover:underline">
      {name(id)}
    </Link>
  )
  return (
    <div ref={focusRef} tabIndex={-1} className="outline-none">
      <Banner
        tone={problems.length ? 'attention' : 'success'}
        role="status"
        title={fixHeadline(result)}
        data-testid="fix-result"
        action={
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        }
      >
        {result.fixing.length ? <p>Kuinn checks each fix, then a person approves it before anything is published.</p> : null}
        {result.fixing.length ? (
          <ul className="mt-2 flex flex-col gap-1 text-small" aria-label="Being fixed" data-testid="fix-fixing">
            {result.fixing.map((f) => (
              <li key={f.listingId}>{healthLink(f.listingId)}: being fixed</li>
            ))}
          </ul>
        ) : null}
        {result.questions.length ? (
          <ul className="mt-2 flex flex-col gap-1 text-small" aria-label="Questions for you" data-testid="fix-questions">
            {result.questions.map((id) => (
              <li key={id}>{healthLink(id)}: Kuinn needs answers from you first; nothing was rewritten.</li>
            ))}
          </ul>
        ) : null}
        {problems.length ? (
          <ul className="mt-2 flex flex-col gap-1 text-small" aria-label="Not fixed" data-testid="fix-refused">
            {problems.map((p) => (
              <li key={p.listingId}>
                {healthLink(p.listingId)}: {p.line}
              </li>
            ))}
          </ul>
        ) : null}
        {result.skipped.length ? (
          <ul className="mt-2 flex flex-col gap-1 text-small" aria-label="Skipped before sending" data-testid="fix-skipped">
            {result.skipped.map((s) => (
              <li key={s.listing.id}>
                {healthLink(s.listing.id)}: {s.reason}
              </li>
            ))}
          </ul>
        ) : null}
      </Banner>
    </div>
  )
}
