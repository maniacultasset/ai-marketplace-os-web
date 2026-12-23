/**
 * Bulk "Scan selected" on /listings/bulk (W4-U-CARRY-3): the start, every listing's scan as it
 * runs, and its summary (band, score, coverage, confidence, hard gates) once it ends, as the
 * server sent it. The hooks are in ./scan-api.ts, the words in ./scan-model.ts.
 */
import { Link } from '@tanstack/react-router'
import type { RefObject } from 'react'
import { describeError, isApiError } from '@/api/errors'
import { Banner, LaCard, ScanScoreLine } from '@/components/la'
import { ReferenceId } from '@/components/states/reference-id'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { isScanDone } from '@/features/listing-health/model'
import { cn } from '@/lib/utils'
import { scanHeadline, scanItemView, scanStartRefusal, isScanPending, type ScanItem } from './scan-model'

export function ScanStarting({ count }: { count: number }) {
  return (
    <LaCard data-testid="scan-starting" role="status">
      <p className="flex items-center gap-2 font-semibold text-ink">
        <Spinner className="size-4" aria-hidden />
        Asking Kuinn to scan {count.toLocaleString('en-IN')} {count === 1 ? 'listing' : 'listings'}…
      </p>
    </LaCard>
  )
}

/** 501 on the scan request: off for this brand after all. Nothing was written. */
export function ScanUnavailable({ onClose }: { onClose: () => void }) {
  return (
    <Banner
      tone="neutral"
      role="status"
      title="Scans are not available yet"
      data-testid="scan-unavailable"
      action={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      <p>Nothing was scanned. You can still open each listing’s health page.</p>
    </Banner>
  )
}

export function ScanStartError({ error, onClose }: { error: unknown; onClose: () => void }) {
  const calm = scanStartRefusal(error)
  return (
    <Banner
      tone={calm ? 'attention' : 'danger'}
      role={calm ? 'status' : 'alert'}
      title={calm ? calm.title : 'The scan could not start'}
      data-testid={calm?.testId ?? 'scan-start-error'}
      action={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      <p>{calm ? calm.line : describeError(error)}</p>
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
}: {
  items: readonly ScanItem[]
  names: Map<string, string>
  onClose: () => void
  focusRef: RefObject<HTMLDivElement | null>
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
            Scan selected: {scanHeadline(items)}
          </span>
        }
        data-testid="scan-result"
        action={
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        }
      >
        <p>{working ? 'This updates by itself while the scans run. Nothing on the listings changes.' : 'Nothing on the listings changed. Open one to see its report.'}</p>
        <ul className="mt-2 flex max-h-96 flex-col gap-2 overflow-y-auto text-small" aria-label="Scans" data-testid="scan-items">
          {items.map((it, i) => {
            const v = scanItemView(it)
            const s = it.scan
            const gates = s?.status === 'succeeded' ? (s.hard_gates?.length ?? 0) : 0
            return (
              <li key={`${i}-${it.listingId}`} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1" data-testid="scan-item">
                <span className="min-w-0 flex-1 break-words">
                  <Link to="/listings/$listingId/health" params={{ listingId: it.listingId }} search={s && !isScanDone(s.status) ? { scan: s.id } : {}} className="font-semibold hover:underline">
                    {name(it.listingId)}
                  </Link>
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
