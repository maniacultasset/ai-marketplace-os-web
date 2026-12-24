/**
 * Bulk "Scan selected" on /listings/bulk (W4-U-CARRY-3): the start, every listing's scan as it
 * runs, and its summary (band, score, coverage, confidence, hard gates) once it ends, as the
 * server sent it. The hooks are in ./scan-api.ts, the words in ./scan-model.ts.
 */
import { Link } from '@tanstack/react-router'
import type { ReactNode, RefObject } from 'react'
import { describeError, isApiError } from '@/api/errors'
import { Banner, LaCard, ScanScoreLine } from '@/components/la'
import { ReferenceId } from '@/components/states/reference-id'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { isScanDone } from '@/features/listing-health/model'
import { cn } from '@/lib/utils'
import { scanHeadline, scanItemView, scanStartRefusal, isScanPending, type ScanItem, type ScanKind } from './scan-model'

export function ScanStarting({ count, kind = 'listing' }: { count: number; kind?: ScanKind }) {
  return (
    <LaCard data-testid="scan-starting" role="status">
      <p className="flex items-center gap-2 font-semibold text-ink">
        <Spinner className="size-4" aria-hidden />
        Asking Kuinn to {kind === 'snapshot' ? 'check' : 'scan'} {count.toLocaleString('en-IN')} {count === 1 ? 'listing' : 'listings'}…
      </p>
    </LaCard>
  )
}

/** 501 on the scan request: off for this brand after all. Nothing was written. */
export function ScanUnavailable({ onClose, kind = 'listing' }: { onClose: () => void; kind?: ScanKind }) {
  return (
    <Banner
      tone="neutral"
      role="status"
      title={kind === 'snapshot' ? 'Health checks are not available yet' : 'Scans are not available yet'}
      data-testid="scan-unavailable"
      action={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      <p>{kind === 'snapshot' ? 'Nothing was checked.' : 'Nothing was scanned. You can still open each listing’s health page.'}</p>
    </Banner>
  )
}

export function ScanStartError({
  error,
  onClose,
  kind = 'listing',
  gone,
}: {
  error: unknown
  onClose: () => void
  kind?: ScanKind
  /** What to say when a listing was not found, on a page without the list its usual line speaks of. */
  gone?: ReactNode
}) {
  const calm = scanStartRefusal(error, kind)
  return (
    <Banner
      tone={calm ? 'attention' : 'danger'}
      role={calm ? 'status' : 'alert'}
      title={calm ? calm.title : kind === 'snapshot' ? 'The health check could not start' : 'The scan could not start'}
      data-testid={calm?.testId ?? 'scan-start-error'}
      action={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      <p>{calm?.reread && gone ? gone : calm ? calm.line : describeError(error)}</p>
      {calm?.wait ? <p className="mt-1 text-small">{calm.wait}</p> : null}
      {!calm && isApiError(error) ? <ReferenceId id={error.correlationId} /> : null}
    </Banner>
  )
}

const TONE = {
  success: 'text-ink',
  neutral: 'text-ink-2',
  attention: 'text-ink',
  working: 'text-ink-2',
} as const

export function ScanResult({
  items,
  names,
  onClose,
  focusRef,
  kind = 'listing',
  link,
}: {
  items: readonly ScanItem[]
  names: Map<string, string>
  onClose: () => void
  focusRef: RefObject<HTMLDivElement | null>
  kind?: ScanKind
  /** Where a target's name goes; without it, to the listing's health page. */
  link?: (item: ScanItem, name: string) => ReactNode
}) {
  const name = (id: string) => names.get(id) ?? `Listing ${id.slice(0, 8)}`
  const working = items.some(isScanPending)
  const trouble = items.some((i) => !i.scan || i.scan.status === 'failed')
  return (
    <div ref={focusRef} tabIndex={-1} className="outline-none">
      {/* Only the headline is a live region: the list below changes every pass and would be read out whole each time. */}
      <Banner
        tone={working ? 'info' : trouble ? 'attention' : 'success'}
        title={
          <span role="status" data-testid="scan-headline">
            {kind === 'snapshot' ? 'Health check' : 'Scan selected'}: {scanHeadline(items, kind)}
          </span>
        }
        data-testid="scan-result"
        action={
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        }
      >
        <p>{working ? `This updates by itself while the ${kind === 'snapshot' ? 'checks' : 'scans'} run. Nothing on the listings changes.` : 'Nothing on the listings changed. Open one to see its report.'}</p>
        <ul className="-mx-1 mt-1 flex max-h-96 flex-col gap-2 overflow-y-auto p-1 text-small" aria-label={kind === 'snapshot' ? 'Health checks' : 'Scans'} data-testid="scan-items">
          {items.map((it, i) => {
            const v = scanItemView(it, kind)
            const s = it.scan
            const gates = s?.status === 'succeeded' ? (s.hard_gates?.length ?? 0) : 0
            return (
              <li key={`${i}-${it.targetId}`} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1" data-testid="scan-item">
                <span className="min-w-0 flex-1 break-words">
                  {link ? (
                    link(it, name(it.targetId))
                  ) : (
                    <Link to="/listings/$listingId/health" params={{ listingId: it.targetId }} search={s && !isScanDone(s.status) ? { scan: s.id } : {}} className="font-semibold hover:underline">
                      {name(it.targetId)}
                    </Link>
                  )}
                  <span className={cn('block', TONE[v.tone])}>
                    {v.tone === 'working' ? <Spinner className="mr-1 inline size-3" aria-hidden /> : null}
                    {v.word}
                    {gates ? ` ${gates} serious ${gates === 1 ? 'problem' : 'problems'} found.` : ''}
                  </span>
                </span>
                {s?.status === 'succeeded' && s.band ? (
                  <ScanScoreLine summary={{ band: s.band, score: s.score, coverage: s.coverage, confidence: s.confidence }} />
                ) : null}
              </li>
            )
          })}
        </ul>
      </Banner>
    </div>
  )
}
