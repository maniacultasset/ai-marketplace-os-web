/**
 * Listing health page, /listings/$listingId/health (V2 Week 1, FE-W1-05; flows in
 * docs/V2-W1-FLOWS.md). Critical banner, the Content Quality score with coverage and confidence,
 * Compliance & Status apart, the dimensions, the fixes in the server's order, Fix with Kuinn and
 * the history. Behind GET /tenants/me `capabilities.listing_health_enabled`.
 *
 * Scan now: POST /listing-health/scans, then GET /listing-health/scans/{id} polled with the job
 * backoff until it is succeeded, unavailable or failed. The page never computes a score or an order.
 */
import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { describeError, isApiError, isNotFound, isNotImplemented } from '@/api/errors'
import { useIntentKey } from '@/api/idempotency'
import { Page, PageHeader } from '@/components/app/page-header'
import { BandChip, Banner, CardHead, CompliancePanel, DimensionBars, Icon, IssueCard, LaCard, ScoreSummary } from '@/components/la'
import { CONFIDENCE_WORD, isCritical, noChangeNeeded, percentText, scoreText, SEVERITY_META } from '@/components/la/health-model'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { NotAvailableYet } from '@/components/states/not-available-yet'
import { NotFound } from '@/components/states/not-found'
import { ReferenceId } from '@/components/states/reference-id'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useBrandProfile } from '@/features/brand/api'
import { clock, mpName } from '@/features/listing-flow/format'
import { useListing } from '@/features/listings/api'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useHealthScan, useHealthScans, useInvalidateHealth, useListingFixHistory, useListingHealthEnabled, useStartScan } from './api'
import { FixPanel } from './fix-panel'
import { eventText, isScanDone, SCAN_REASON, scanForVersion, type HealthScan, type HealthScanSummary } from './model'

function HealthSkeleton() {
  return (
    <div aria-busy="true" className="grid items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
      <div className="flex flex-col gap-4">
        <Skeleton className="h-36 rounded-card" />
        <Skeleton className="h-56 rounded-card" />
      </div>
      <Skeleton className="h-48 rounded-card" />
    </div>
  )
}

/** The scan in flight (or just finished but not usable): queued, running, unavailable or failed. */
function ScanState({ scan, onRetry, canScan }: { scan: HealthScan; onRetry: () => void; canScan: boolean }) {
  if (scan.status === 'queued' || scan.status === 'running')
    return (
      <Banner tone="info" role="status" icon={null} title="Scanning this listing…" data-testid="scan-running">
        <p className="flex items-center gap-2">
          <Spinner className="size-3.5" aria-hidden />
          {scan.status === 'queued' ? 'Queued: the scan starts soon.' : 'Kuinn is reading the listing and running the checks.'} This page updates by itself.
        </p>
      </Banner>
    )
  if (scan.status === 'unavailable')
    return (
      <Banner
        tone="neutral"
        role="status"
        title="Kuinn could not read this listing now"
        data-testid="scan-unavailable"
        action={canScan ? <Button size="sm" variant="secondary" onClick={onRetry}>Scan again</Button> : undefined}
      >
        Nothing is wrong with the listing. The marketplace data was not available for this scan.
      </Banner>
    )
  if (scan.status === 'failed')
    return (
      <Banner
        tone="attention"
        role="status"
        title="The scan did not finish"
        data-testid="scan-failed"
        action={canScan ? <Button size="sm" variant="secondary" onClick={onRetry}>Scan again</Button> : undefined}
      >
        {scan.error_code ? <code className="font-mono text-caption">{scan.error_code}</code> : null} The last finished report stays below.
      </Banner>
    )
  return null
}

function HistoryCard({ listingId, scans, shownId }: { listingId: string; scans: readonly HealthScanSummary[]; shownId: string | null }) {
  const fixes = useListingFixHistory(listingId)
  const events = fixes.data?.events ?? []
  return (
    <LaCard data-testid="health-history">
      <CardHead title="History" sub="Every scan and fix is kept; nothing is overwritten." />
      <h4 className="mt-4 text-small font-bold text-ink">Scans</h4>
      {scans.length ? (
        <ol className="mt-2 flex flex-col" aria-label="Scans, newest first">
          {scans.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 last:border-b-0" aria-current={s.id === shownId ? 'true' : undefined}>
              <span className="min-w-0">
                <span className="block text-small text-ink">{SCAN_REASON[s.reason]}</span>
                <span className="block text-caption text-ink-3">
                  {clock(s.finished_at ?? s.created_at)}
                  {s.id === shownId ? ' · shown above' : ''}
                </span>
              </span>
              {s.status === 'succeeded' && s.band ? (
                <span className="flex flex-col items-end gap-0.5">
                  <span className="flex items-center gap-2">
                    {scoreText(s.score) ? <span className="text-small font-semibold text-ink tabular-nums">Score {scoreText(s.score)}</span> : null}
                    <span className="text-caption text-ink-3">Overall</span>
                    <BandChip band={s.band} />
                  </span>
                  <span className="text-caption text-ink-3">
                    {percentText(s.coverage) ?? '–'} of checks · {s.confidence ? `${CONFIDENCE_WORD[s.confidence]} confidence` : 'confidence not known'}
                  </span>
                </span>
              ) : (
                <span className="text-caption text-ink-2">{s.status === 'unavailable' ? 'Could not read' : s.status === 'failed' ? 'Did not finish' : 'Running'}</span>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-small text-ink-2">No scans yet.</p>
      )}
      <h4 className="mt-5 text-small font-bold text-ink">Fixes</h4>
      {fixes.isPending ? (
        <Skeleton className="mt-2 h-10 w-full" />
      ) : fixes.error ? (
        <p className="mt-2 text-small text-ink-2">{isNotImplemented(fixes.error) ? 'Fix history is not available yet.' : 'Couldn’t load the fix history.'}</p>
      ) : events.length ? (
        <ol className="mt-2 flex flex-col gap-1.5" aria-label="Fix events, oldest first">
          {events.map((e) => (
            <li key={e.id} className="flex justify-between gap-3 text-small">
              <span className="text-ink">{eventText(e)}</span>
              <span className="shrink-0 text-caption text-ink-3">{clock(e.created_at)}</span>
            </li>
          ))}
          {fixes.data?.truncated ? <li className="text-caption text-ink-3">Older events are not shown.</li> : null}
        </ol>
      ) : (
        <p className="mt-2 text-small text-ink-2">No fixes yet.</p>
      )}
    </LaCard>
  )
}

function HealthReportView({
  listingId,
  scan,
  listing,
  scans,
}: {
  listingId: string
  scan: HealthScan
  listing: ReturnType<typeof useListing>['data']
  scans: readonly HealthScanSummary[]
}) {
  const report = scan.report!
  const critical = isCritical(report)
  const issues = report.issues ?? []
  const noChange = noChangeNeeded(issues)
  const invalidate = useInvalidateHealth(listingId)
  const firstCritical = issues.find((i) => i.severity === 'critical')
  return (
    <div className="flex flex-col gap-4">
      {critical ? (
        <Banner tone="danger" role="status" title="Critical: a verified problem blocks this listing" data-testid="critical-banner">
          <p>{firstCritical?.recommendation ?? 'Fix the first issue below before anything else.'}</p>
          {report.hard_gates?.length ? <p className="mt-1 text-small">Blocking checks: {report.hard_gates.join(', ')}</p> : null}
        </Banner>
      ) : null}
      {report.data_as_of ? <p className="text-small text-ink-2">Data as of {clock(report.data_as_of)}.</p> : null}
      <div className="grid items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
        <div className="flex min-w-0 flex-col gap-4">
          <LaCard>
            <ScoreSummary quality={report.content_quality} />
          </LaCard>
          <LaCard>
            <CardHead title="What the score is made of" sub="Title, description, attributes and search relevance, each with how much of it could be checked." />
            <DimensionBars dimensions={report.dimensions ?? []} className="mt-4" />
          </LaCard>
          <LaCard data-testid="fix-list">
            <CardHead
              title={noChange ? 'No change needed' : 'Fixes, most important first'}
              sub={noChange ? 'No issue reaches Medium. Kuinn proposes nothing for a listing that is already good.' : 'Grouped by cause and ordered by Kuinn. Critical issues always come first.'}
            />
            {issues.length ? (
              <ol className="mt-4 flex flex-col gap-3" aria-label="Fixes in order">
                {issues.map((issue, i) => (
                  <li key={issue.issue_key}>
                    <IssueCard issue={issue} position={i + 1} />
                  </li>
                ))}
              </ol>
            ) : null}
            {issues.some((i) => i.severity === 'low') && noChange ? (
              <p className="mt-3 text-caption text-ink-3">{SEVERITY_META.low.label} issues stay here as ideas; they never go to the Inbox.</p>
            ) : null}
          </LaCard>
          <FixPanel listingId={listingId} scanId={scan.id} listing={listing?.data} noChange={noChange} onFixMoved={() => void invalidate()} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <CompliancePanel compliance={report.compliance_status} hardGates={report.hard_gates} />
          <LaCard>
            <CardHead title="Not measured" sub="Left out of the score, so it never reads as a zero. Images are not scored in V2." />
            {report.not_measured?.length ? (
              <ul className="mt-3 flex flex-col gap-1 text-small text-ink-2" aria-label="Not measured">
                {report.not_measured.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            ) : null}
          </LaCard>
          <HistoryCard listingId={listingId} scans={scans} shownId={scan.id} />
        </div>
      </div>
    </div>
  )
}

export function HealthPage({ listingId }: { listingId: string }) {
  const profile = useBrandProfile()
  const enabled = useListingHealthEnabled()
  const can = useCan()
  const listing = useListing(listingId, { enabled })
  const scans = useHealthScans(listingId)
  const start = useStartScan(listingId)
  const intent = useIntentKey()
  const invalidate = useInvalidateHealth(listingId)
  const [activeId, setActiveId] = useState<string | null>(null)
  const active = useHealthScan(listingId, activeId)
  const canScan = can(OP_ACTION['POST /listing-health/scans'])

  const list = scans.data?.data ?? []
  const latest = scanForVersion(list, listing.data?.data.current_version_id)
  const activeScan = active.data
  const activeDone = isScanDone(activeScan?.status)
  // The finished scan just asked for wins; until then the newest finished one.
  const shownId = activeScan?.status === 'succeeded' ? activeScan.id : (latest?.id ?? null)
  const shown = useHealthScan(listingId, shownId)

  const scan = () =>
    start.mutate(
      { key: intent.get() },
      {
        onSuccess: (s) => {
          intent.reset()
          if (s) setActiveId(s.id)
        },
        onError: (e) => {
          if (isApiError(e) && e.type === 'IDEMPOTENCY_KEY_REUSED') intent.reset()
        },
      },
    )

  // Once the scan in flight finishes, the list and the history read again (once per scan).
  const doneId = activeScan && activeDone ? activeScan.id : null
  useEffect(() => {
    if (doneId) void invalidate()
  }, [doneId, invalidate])

  if (profile.isPending) return <Page><HealthSkeleton /></Page>
  if (!enabled)
    return (
      <Page>
        <NotFound title="Listing health is not on for this brand" description="Your listings are still checked before approval, as before." backTo={`/listings/${listingId}/review`} backLabel="Back to the listing" />
      </Page>
    )
  if (isNotFound(listing.error)) return <Page><NotFound title="Listing not found" backTo="/products" backLabel="Go to products" /></Page>

  const detail = listing.data?.data
  const title = detail?.content?.content?.title
  const scanning = !!activeScan && !activeDone
  const scanButton = canScan ? (
    <Button variant="secondary" size="sm" onClick={scan} disabled={start.isPending || scanning} data-testid="scan-now">
      {start.isPending || scanning ? <Spinner data-icon="inline-start" aria-hidden /> : <Icon name="refresh" size={16} />}
      {scanning ? 'Scanning…' : list.length ? 'Scan again' : 'Scan now'}
    </Button>
  ) : null

  return (
    <Page className="max-w-[1180px]">
      <PageHeader
        title="Listing health"
        description={detail ? `${title ?? 'Untitled listing'} · ${mpName(detail.marketplace)}` : <span aria-hidden className="inline-block h-4 w-56 max-w-full rounded-md bg-muted align-middle" />}
        breadcrumbs={[{ label: 'Products', to: '/products' }, { label: 'Review', to: `/listings/${listingId}/review` }, { label: 'Health' }]}
        actions={
          <>
            <Button variant="ghost" size="sm" asChild>
              <Link to="/listings/$listingId/review" params={{ listingId }}>
                Back to review
              </Link>
            </Button>
            {scanButton}
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {start.error ? (
          <Banner tone="danger" role="alert" title="The scan could not start">
            <p>{isApiError(start.error) && start.error.type === 'BUDGET_EXCEEDED' ? 'Today’s scan allowance for this brand is used. Try again tomorrow.' : describeError(start.error)}</p>
            {isApiError(start.error) ? <ReferenceId id={start.error.correlationId} /> : null}
          </Banner>
        ) : null}
        {activeScan && activeScan.status !== 'succeeded' ? <ScanState scan={activeScan} onRetry={scan} canScan={canScan} /> : null}

        {scans.isPending ? (
          <HealthSkeleton />
        ) : scans.error ? (
          isNotImplemented(scans.error) ? (
            <LaCard pad="none">
              <NotAvailableYet title="Listing health is not available yet" description="Your listings are still checked before approval, as before." />
            </LaCard>
          ) : (
            <LaCard pad="none">
              <ErrorState error={scans.error} title="Couldn’t load the health report" onRetry={() => void scans.refetch()} />
            </LaCard>
          )
        ) : !shownId ? (
          scanning ? null : (
            <LaCard pad="none" data-testid="not-scanned">
              <EmptyState
                icon="activity"
                title="Not scanned yet"
                description="A scan scores the content, checks compliance and status, and lists what to fix first."
                actions={scanButton}
              />
            </LaCard>
          )
        ) : shown.isPending ? (
          <HealthSkeleton />
        ) : shown.error ? (
          <LaCard pad="none">
            <ErrorState error={shown.error} title="Couldn’t load this scan" onRetry={() => void shown.refetch()} />
          </LaCard>
        ) : shown.data?.report ? (
          <HealthReportView listingId={listingId} scan={shown.data} listing={listing.data} scans={list} />
        ) : (
          <LaCard pad="none">
            <EmptyState icon="clock" title="This report is not ready" description="Scan again to get a fresh report." actions={scanButton} />
          </LaCard>
        )}
      </div>
    </Page>
  )
}
