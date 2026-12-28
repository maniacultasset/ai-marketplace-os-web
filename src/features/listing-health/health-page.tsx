/**
 * Listing health page, /listings/$listingId/health (V2 Week 1, FE-W1-05; flows in
 * docs/V2-W1-FLOWS.md). Critical banner, one sentence with the Health score (its coverage
 * and confidence), Fix with Kuinn, the marketplace status and rules apart, the four parts (closed), the
 * fixes in the server's order and the history (closed). Behind GET /tenants/me `capabilities.listing_health_enabled`.
 *
 * Week 2 adds a link to the listing's keywords (capabilities.keywords_enabled) and the change
 * timeline (capabilities.monitoring_enabled), each hidden while its switch is off.
 *
 * Scan now: POST /listing-health/scans, then GET /listing-health/scans/{id} polled with the job
 * backoff until it is succeeded, unavailable or failed. The page never computes a score or an order.
 * The scan in flight sits in the URL (?scan=), because the scans list has only finished ones: a reload
 * or a link from Scan selected keeps following it. It leaves the URL once the scan ends.
 *
 * A finished scan in the history opens its own report, marked as a past one and without Fix with Kuinn.
 */
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { describeError, isApiError, isNotFound, isNotImplemented } from '@/api/errors'
import { useIntentKey } from '@/api/idempotency'
import { Page, PageHeader } from '@/components/app/page-header'
import { Banner, CardHead, CompliancePanel, DimensionBars, FoldCard, Icon, IssueCard, LaCard, ScanScoreLine, ScoreSummary } from '@/components/la'
import { OTHER_CLOTHING } from '@/features/products/own-words'
import { complianceUnmeasured, CRITICAL_REASON, healthCheckName, isCritical, kuinnAsks, kuinnCanFix, noChangeNeeded, NOT_SCORED_YET, notMeasuredText, partsLabel, recommendationText, sellerPlace, showsCriticalChip, ungradedReason } from '@/components/la/health-model'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { NotAvailableYet } from '@/components/states/not-available-yet'
import { NotFound } from '@/components/states/not-found'
import { ReferenceId } from '@/components/states/reference-id'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { AI_PAUSED_NEXT, isAiPausedError } from '@/features/ai-credit/model'
import { useBrandProfile } from '@/features/brand/api'
import { clock, mpName } from '@/features/listing-flow/format'
import { CompetitorsLink } from '@/features/competitors/competitors-link'
import { KeywordsLink } from '@/features/keywords/keywords-link'
import { useListing } from '@/features/listings/api'
import { TimelineCard } from '@/features/monitoring/timeline-card'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { cn } from '@/lib/utils'
import { useHealthScan, useHealthScanHistory, useInvalidateHealth, useLatestFix, useListingFixHistory, useListingHealthEnabled, useStartScan } from './api'
import { FixPanel } from './fix-panel'
import { dataAsOf, healthSentence, historyRows, isScanDone, noChangeView, scanFailure, scanForListing, scannedText, scanReason, scoreChangeText, type HealthScan, type HealthScanSummary } from './model'

export function HealthSkeleton() {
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

/**
 * The scan in flight (or just finished but not usable): queued, running, unavailable or failed.
 * An unusable scan carries the page's one scan action (`action`); `hasReport` says whether an
 * earlier finished report is still shown below.
 */
function ScanState({ scan, action, hasReport }: { scan: HealthScan; action: ReactNode; hasReport: boolean }) {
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
        action={action}
      >
        Nothing is wrong with the listing. The marketplace data was not available for this scan.
        {hasReport ? ' The last finished report stays below.' : ''}
      </Banner>
    )
  if (scan.status === 'failed') {
    const why = scanFailure(scan.error_code)
    return (
      <Banner
        tone="attention"
        role="status"
        title="The scan did not finish"
        data-testid="scan-failed"
        action={action}
      >
        {why ? <p>{why}</p> : null}
        <p>
          Nothing changed on the listing.{' '}
          {hasReport ? 'The last finished report stays below.' : why ? 'There is no report yet.' : 'There is no report yet; scan again to get one.'}
        </p>
        {/* A code with no words here stays visible, so support can name it. */}
        {scan.error_code && !why ? <p className="mt-1 font-mono text-caption text-ink-3">Code: {scan.error_code}</p> : null}
      </Banner>
    )
  }
  return null
}

/** The scans in the history, and how to read more of them or open one. */
export interface ScanHistory {
  rows: readonly HealthScanSummary[]
  open: (scanId: string) => void
  /** Null when every scan is shown. */
  older: { load: () => void; loading: boolean; failed: boolean } | null
}

/** `listingId` null: the listing is not in Kuinn, so it has scans and no fixes. */
function HistoryCard({ listingId, scans, shownId }: { listingId: string | null; scans: ScanHistory; shownId: string | null }) {
  const fixes = useListingFixHistory(listingId ?? 'none', { enabled: listingId !== null })
  const events = fixes.data?.events ?? []
  return (
    <FoldCard title="History" sub="Every scan is kept. Open one to see its report." data-testid="health-history">
      <h4 className="text-small font-bold text-ink">Scans</h4>
      {scans.rows.length ? (
        <ol className="mt-2 flex flex-col" aria-label="Scans, newest first">
          {scans.rows.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 last:border-b-0" aria-current={s.id === shownId ? 'true' : undefined}>
              {s.status === 'succeeded' && s.id !== shownId ? (
                <button type="button" className="group min-w-0 text-left" onClick={() => scans.open(s.id)} data-testid="open-report">
                  <span className="block text-small text-ink">{scanReason(s.reason)}</span>
                  <span className="block text-caption text-ink-3">
                    {clock(s.finished_at ?? s.created_at)} · <span className="font-semibold text-brand group-hover:underline">Open report</span>
                  </span>
                </button>
              ) : (
                <span className="min-w-0">
                  <span className="block text-small text-ink">{scanReason(s.reason)}</span>
                  <span className="block text-caption text-ink-3">
                    {clock(s.finished_at ?? s.created_at)}
                    {s.id === shownId ? ' · shown above' : ''}
                  </span>
                </span>
              )}
              {s.status === 'succeeded' && s.band ? (
                <ScanScoreLine summary={{ band: s.band, score: s.score, coverage: s.coverage, confidence: s.confidence }} />
              ) : (
                <span className="text-caption text-ink-2">{s.status === 'unavailable' ? 'Could not read' : s.status === 'failed' ? 'Did not finish' : 'Running'}</span>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-small text-ink-2">No scans yet.</p>
      )}
      {scans.older?.failed ? (
        <p role="alert" className="mt-2 text-small text-ink-2">
          Couldn’t load older scans. Try again.
        </p>
      ) : null}
      {scans.older ? (
        <Button variant="ghost" size="sm" className="mt-2" onClick={scans.older.load} disabled={scans.older.loading} data-testid="older-scans">
          {scans.older.loading ? 'Loading…' : 'Show older scans'}
        </Button>
      ) : null}
      {listingId ? <h4 className="mt-5 text-small font-bold text-ink">Fixes</h4> : null}
      {!listingId ? null : fixes.isPending ? (
        <Skeleton className="mt-2 h-10 w-full" />
      ) : fixes.error ? (
        <p className="mt-2 text-small text-ink-2">{isNotImplemented(fixes.error) ? 'Fix history is not available yet.' : 'Couldn’t load the fix history.'}</p>
      ) : events.length ? (
        <ol className="mt-2 flex flex-col gap-1.5" aria-label="Fix events, oldest first">
          {/* Truncated keeps the newest events, so the gap is before the first one shown. */}
          {fixes.data?.truncated ? <li className="text-caption text-ink-3">Older events are not shown.</li> : null}
          {historyRows(events).map((e) => (
            <li key={e.id} className="flex justify-between gap-3 text-small">
              <span className="min-w-0 text-ink">{e.text}</span>
              <span className="shrink-0 text-caption text-ink-3">{clock(e.at)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-small text-ink-2">No fixes yet.</p>
      )}
    </FoldCard>
  )
}

/** The way to where the seller acts (`sellerPlace`). Until the listing is read, a product link is Review. */
function PlaceLink({
  place,
  listingId,
  productId,
  className,
  button,
}: {
  place: ReturnType<typeof sellerPlace>
  listingId: string
  productId: string | undefined
  className?: string
  /** Drawn as the small primary button, with this test id; else a text link. */
  button?: string
}) {
  const cls = button ? undefined : cn('focus-ring rounded-sm font-semibold', className)
  const link =
    place === 'inbox' ? (
      <Link to="/inbox" className={cls}>
        Open the Inbox
      </Link>
    ) : place === 'product' && productId ? (
      <Link to="/products/$productId" params={{ productId }} className={cls}>
        Open the product
      </Link>
    ) : (
      <Link to="/listings/$listingId/review" params={{ listingId }} className={cls}>
        Open Review
      </Link>
    )
  return button ? (
    <Button asChild size="sm" data-testid={button}>
      {link}
    </Button>
  ) : (
    link
  )
}

export function HealthReportView({
  listingId,
  scan,
  listing,
  scans,
  past,
  marketplace,
}: {
  /** Null: the listing is not in Kuinn. The report is then read-only: no Fix, no link to a product or an Inbox it does not have. */
  listingId: string | null
  scan: HealthScan
  listing?: ReturnType<typeof useListing>['data']
  scans: ScanHistory
  /** An earlier report opened from the history: nothing here is about the listing as it is now. */
  past: boolean
  /** The marketplace's name: the status and rules card's title, and where a listing not in Kuinn is changed. */
  marketplace?: string
}) {
  const report = scan.report!
  const critical = isCritical(report)
  const issues = report.issues ?? []
  const checks = (report.dimensions ?? []).flatMap((d) => d.checks ?? [])
  const noChange = noChangeNeeded(issues)
  // Ungraded (too little checked, or only compliance unmeasured) or unmeasured compliance: an empty
  // fix list is not a clean bill of health, and the words say which.
  const reason = ungradedReason(report)
  const unmeasured = complianceUnmeasured(report.compliance_status.state)
  const quiet = noChangeView(reason, unmeasured)
  const fixHead = !noChange
    ? { title: 'Fixes, most important first', sub: 'Grouped by cause and ordered by Kuinn. Critical issues always come first.' }
    : quiet
      ? { title: quiet.title, sub: quiet.head }
      : issues.length
        ? { title: 'Ideas to improve', sub: listingId ? 'Optional. None of these stops approval.' : 'Optional.' }
        : { title: 'No change needed', sub: 'Kuinn found nothing important to fix.' }
  const changeThere = `Change it on ${marketplace ?? 'the marketplace'}.`
  const invalidate = useInvalidateHealth(listingId ?? 'none')
  const asOf = dataAsOf(report)
  // The change is of the latest score only, and never beside a score this page does not show.
  const change = past || reason ? null : scoreChangeText(scans.rows.find((s) => s.id === scan.id)?.score_change ?? scan.score_change)
  const firstCritical = issues.find((i) => i.severity === 'critical')
  // When the seller acts on it first (the same rule as its fix card), the banner's button leads there.
  const firstPlace = !past && listingId && firstCritical ? sellerPlace(firstCritical, scan.reason) : null
  const newestFix = useLatestFix(listingId ?? 'none', { enabled: !!listingId && !past })
  const sentence = healthSentence({ past, critical, issues, quiet, complianceState: report.compliance_status.state, fixWaiting: newestFix.data?.state === 'validated' })
  return (
    <div className="flex flex-col gap-4">
      {critical ? (
        <Banner
          tone="danger"
          role="status"
          title={past ? 'Critical: Kuinn found a serious problem in this scan' : 'Critical: Kuinn found a serious problem'}
          action={firstPlace && listingId ? <PlaceLink place={firstPlace} listingId={listingId} productId={listing?.data.product_id} button="critical-needs-you" /> : undefined}
          data-testid="critical-banner"
        >
          {showsCriticalChip(report) ? <p>{CRITICAL_REASON}</p> : null}
          <p>{firstCritical ? recommendationText(firstCritical.recommendation) : 'Fix the first issue below before anything else.'}</p>
          {/* Not in Kuinn: there is no page to open, so the place is said in words. */}
          {!past && firstCritical && !listingId ? (
            <p className="mt-1" data-testid="critical-needs-you">
              This one needs you. {changeThere}
            </p>
          ) : null}
          {/* The score stops no approval, so a failed gate is where the problem was found, never a block. */}
          {report.hard_gates?.length ? <p className="mt-1 text-small">{report.hard_gates.length === 1 ? 'Found by this check' : 'Found by these checks'}: {report.hard_gates.map(healthCheckName).join(', ')}</p> : null}
        </Banner>
      ) : null}
      {asOf ? <p className="text-small text-ink-2">Data as of {clock(asOf)}.</p> : null}
      <div className="grid items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
        <div className="flex min-w-0 flex-col gap-4">
          <LaCard>
            {sentence ? (
              <p className="mb-4 text-h3 text-ink" data-testid="health-sentence">
                {sentence.text}
                {sentence.link ? (
                  <>
                    {' '}
                    <a href="#health-fixes" className="focus-ring rounded-sm font-semibold text-brand hover:underline">
                      {sentence.link}
                    </a>
                  </>
                ) : null}
              </p>
            ) : null}
            <ScoreSummary quality={report.content_quality} overall={report.overall} compliance={report.compliance_status.state} />
            <p className="mt-3 text-caption text-ink-3" data-testid="scanned-at">
              {[scannedText(scan), change].filter(Boolean).join(' · ')}
            </p>
          </LaCard>
          {/* A fix is for the listing as it is now, never for a past report. */}
          {past || !listingId ? null : (
            <FixPanel listingId={listingId} scanId={scan.id} listing={listing?.data} issues={issues} noChange={noChange} kuinnHasWork={issues.some((i) => i.severity !== 'low' && kuinnCanFix(i))} kuinnCanAsk={issues.some((i) => i.severity !== 'low' && kuinnAsks(i))} sellerFirst={!!firstPlace && critical} ungraded={reason} complianceUnmeasured={unmeasured} onFixMoved={() => void invalidate()} />
          )}
          <LaCard>
            <CardHead title="What the score is made of" sub="Title, description, attributes and search relevance." />
            {/* Closed: the one score above is the headline, and the parts say what is behind it. */}
            <details className="mt-2 text-small" data-testid="score-parts">
              <summary className="focus-ring w-fit cursor-pointer rounded-sm py-1 font-semibold text-ink-2 hover:text-ink">{partsLabel(report.dimensions)}</summary>
              <DimensionBars dimensions={report.dimensions ?? []} confidence={report.content_quality.confidence} ungraded={reason} className="mt-3" />
            </details>
          </LaCard>
          <LaCard id="health-fixes" className="scroll-mt-20 md:scroll-mt-4" data-testid="fix-list">
            <CardHead title={fixHead.title} sub={fixHead.sub} />
            {issues.length ? (
              <ol className="mt-4 flex flex-col gap-3" aria-label="Fixes in order">
                {issues.map((issue, i) => (
                  <li key={issue.issue_key}>
                    <IssueCard
                      // Without a Kuinn listing there is no change of Kuinn's to announce, and every fix is the seller's.
                      issue={listingId ? issue : { ...issue, fix: null }}
                      who={listingId || issue.effort > 2 ? undefined : `You, on ${marketplace ?? 'the marketplace'}`}
                      position={i + 1}
                      checks={checks}
                      where={
                        !past && listingId && sellerPlace(issue, scan.reason) ? (
                          <PlaceLink place={sellerPlace(issue, scan.reason)} listingId={listingId} productId={listing?.data.product_id} className="text-brand hover:underline" />
                        ) : null
                      }
                    />
                  </li>
                ))}
              </ol>
            ) : null}
          </LaCard>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <CompliancePanel
            compliance={report.compliance_status}
            hardGates={report.hard_gates}
            critical={critical}
            marketplace={marketplace}
            results={report.dimensions?.find((d) => d.dimension === 'C')?.checks ?? []}
          />
          {report.not_measured?.length ? (
            <FoldCard title="Not measured" sub="Left out of the score. Photos are not scored yet." data-testid="not-measured">
              <ul className="flex flex-col gap-1 text-small text-ink-2" aria-label="Not measured">
                {report.not_measured.map((m) => (
                  <li key={m}>{notMeasuredText(m)}</li>
                ))}
              </ul>
            </FoldCard>
          ) : (
            // Nothing to open: the title and its line stay.
            <LaCard data-testid="not-measured">
              <CardHead title="Not measured" sub="Left out of the score. Photos are not scored yet." />
            </LaCard>
          )}
          <HistoryCard listingId={listingId} scans={scans} shownId={scan.id} />
        </div>
      </div>
    </div>
  )
}

/**
 * "The scan could not start" in plain words. Today's allowance (429 BUDGET_EXCEEDED, the server's
 * own words: it resets at 5:30 am IST) and AI paused are states, not faults, so they read calm.
 */
function StartError({ error }: { error: unknown }) {
  const budget = isApiError(error) && error.type === 'BUDGET_EXCEEDED'
  if (budget || isAiPausedError(error))
    return (
      <Banner tone="attention" role="status" title={budget ? 'No more scans today' : 'AI is paused'} data-testid="scan-start-calm">
        <p>{budget ? error.message || 'Today’s scan allowance for this brand is used. It resets at 5:30 am IST.' : AI_PAUSED_NEXT}</p>
        {budget && error.retryAfter ? <p className="mt-1 text-small">{waitText(error.retryAfter)}</p> : null}
      </Banner>
    )
  return (
    <Banner tone="danger" role="alert" title="The scan could not start">
      <p>{describeError(error)}</p>
      {isApiError(error) ? <ReferenceId id={error.correlationId} /> : null}
    </Banner>
  )
}

/** "You can scan again in about 3 hours." from a Retry-After in seconds. */
function waitText(seconds: number): string {
  if (seconds < 90 * 60) return `You can scan again in about ${Math.max(1, Math.round(seconds / 60))} minutes.`
  return `You can scan again in about ${Math.round(seconds / 3600)} hours.`
}

export function HealthPage({
  listingId,
  scanId = null,
  onScanId,
}: {
  listingId: string
  /** The scan in flight, from the URL (read once, on open). */
  scanId?: string | null
  /** Puts the scan in flight in the URL; null once it has ended. */
  onScanId?: (id: string | null) => void
}) {
  const profile = useBrandProfile()
  const enabled = useListingHealthEnabled()
  const can = useCan()
  const listing = useListing(listingId, { enabled })
  const scans = useHealthScanHistory(listingId)
  const start = useStartScan(listingId)
  const intent = useIntentKey()
  const invalidate = useInvalidateHealth(listingId)
  const [activeId, setActiveId] = useState<string | null>(scanId)
  // The scan asked for on this page, as opposed to an id that came in with the URL.
  const [startedHere, setStartedHere] = useState<string | null>(null)
  // A past report opened from the history; null shows the listing's own report.
  const [openId, setOpenId] = useState<string | null>(null)
  const reportRef = useRef<HTMLDivElement>(null)
  const active = useHealthScan(listingId, activeId)
  const canScan = can(OP_ACTION['POST /listing-health/scans'])

  const list = scans.rows
  // The scan to show waits for the listing, so it is picked once (the scan of the listing as it is now).
  const latest = listing.isPending ? null : scanForListing(list, listing.data?.data)
  // The id can come from the URL: a scan of another listing is not this page's, and one that ended
  // before a newer scan did says nothing about the listing now.
  const read = active.data
  const otherListing = !!read?.listing_id && read.listing_id !== listingId
  // A scan of the live listing carries no listing id, so an id from the URL proves nothing by itself:
  // once it has ended it must be in this listing's own history, or its report and Fix are not shown.
  const unknownHere = !!read && !read.listing_id && isScanDone(read.status) && read.id !== startedHere && !list.some((s) => s.id === read.id)
  const foreign = otherListing || unknownHere
  const outdated = isScanDone(read?.status) && list.some((s) => s.status === 'succeeded' && s.id !== read!.id && Date.parse(s.created_at) > Date.parse(read!.created_at))
  const activeScan = foreign || outdated ? undefined : read
  const activeDone = isScanDone(activeScan?.status)
  // The finished scan just asked for wins; until then the newest finished one.
  const currentId = activeScan?.status === 'succeeded' ? activeScan.id : (latest?.id ?? null)
  const past = openId !== null && openId !== currentId
  const shownId = past ? openId : currentId
  const shown = useHealthScan(listingId, shownId)

  const scan = () =>
    start.mutate(
      { key: intent.get() },
      {
        onSuccess: (s) => {
          intent.reset()
          setOpenId(null)
          if (s) {
            setStartedHere(s.id)
            setActiveId(s.id)
            onScanId?.(s.id)
          }
        },
        onError: (e) => {
          if (isApiError(e) && e.type === 'IDEMPOTENCY_KEY_REUSED') intent.reset()
        },
      },
    )

  // Once the scan in flight finishes, the list and the history read again (once per scan).
  // Read from the scan itself, not from what is shown: a live scan from the URL is only shown once the history has it.
  const doneId = read && isScanDone(read.status) && !otherListing ? read.id : null
  useEffect(() => {
    if (doneId) void invalidate()
  }, [doneId, invalidate])

  // Nothing left to follow (it ended, is gone, or is not this listing's): the URL lets go of it.
  const gone = isApiError(active.error) && (active.error.status === 404 || active.error.status === 403)
  const unfollow = !!activeId && (isScanDone(read?.status) || foreign || gone)
  useEffect(() => {
    if (unfollow) onScanId?.(null)
  }, [unfollow, activeId, onScanId])

  /**
   * Another report in place: move to its start, since the history sits below it. The current one is
   * never pinned by its id, or a newer scan would turn it into a past report.
   */
  const show = (id: string | null) => {
    setOpenId(id === currentId ? null : id)
    reportRef.current?.focus({ preventScroll: true })
    reportRef.current?.scrollIntoView?.({ block: 'start' })
  }

  if (profile.isPending) return <Page><HealthSkeleton /></Page>
  // A failed brand read is not "off": say so and offer a retry (a background refetch keeps the data).
  if (profile.isError && !profile.data)
    return (
      <Page>
        <LaCard pad="none">
          <ErrorState error={profile.error} title="Couldn’t load your brand" onRetry={() => void profile.refetch()} />
        </LaCard>
      </Page>
    )
  if (!enabled)
    return (
      <Page>
        <NotFound title="Listing health is not on for this brand" description="Your listings are still checked before approval, as before." backTo={`/listings/${listingId}/review`} backLabel="Back to the listing" />
      </Page>
    )
  if (isNotFound(listing.error)) return <Page><NotFound title="Listing not found" backTo="/products" backLabel="Go to products" /></Page>

  const detail = listing.data?.data
  // Kuinn does not score a product in the seller's own words, so no scan is offered on its empty page.
  const unscored = detail?.category === OTHER_CLOTHING
  const title = detail?.content?.content?.title
  const scanning = !!activeScan && !activeDone
  // Until the scan in the URL is read, "Not scanned yet" could be wrong.
  const loading = scans.isPending || listing.isPending || (!!activeId && active.isPending)
  // Its banner speaks of the listing's own report, so it waits while a past one is open.
  const unusable = !past && !!activeScan && (activeScan.status === 'unavailable' || activeScan.status === 'failed')
  // A failed "Show older scans" or background read keeps the page.
  const loadError = scans.data ? null : scans.error
  const empty = !loading && !loadError && !shownId && !scanning
  // One scan action per state: on the unusable-scan banner, else in the empty state, else the header.
  const slot: 'banner' | 'empty' | 'header' = unusable ? 'banner' : empty ? 'empty' : 'header'
  const scanButton = canScan ? (
    <Button variant="secondary" size="sm" onClick={scan} disabled={start.isPending || scanning} data-testid="scan-now">
      {start.isPending || scanning ? <Spinner data-icon="inline-start" aria-hidden /> : <Icon name="refresh" size={16} />}
      {scanning ? 'Scanning…' : list.length || unusable ? 'Scan again' : 'Scan now'}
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
            <KeywordsLink listingId={listingId} />
            <CompetitorsLink listingId={listingId} />
            {slot === 'header' ? scanButton : null}
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {start.error ? <StartError error={start.error} /> : null}
        {activeScan && (scanning || unusable) ? (
          <ScanState scan={activeScan} action={slot === 'banner' ? scanButton : null} hasReport={!!currentId} />
        ) : null}

        <div ref={reportRef} tabIndex={-1} role="group" aria-label="Health report" className="flex scroll-mt-20 flex-col gap-4 outline-none md:scroll-mt-4">
          {past ? (
            <Banner
              tone="neutral"
              role="status"
              title="You are looking at a past report"
              data-testid="past-report"
              action={
                <Button variant="secondary" size="sm" onClick={() => show(null)} data-testid="back-to-latest">
                  Back to the latest
                </Button>
              }
            >
              The listing may have changed since this scan.
            </Banner>
          ) : null}
          {loading ? (
            <HealthSkeleton />
          ) : loadError ? (
            isNotImplemented(loadError) ? (
              <LaCard pad="none">
                <NotAvailableYet title="Listing health is not available yet" description="Your listings are still checked before approval, as before." />
              </LaCard>
            ) : (
              <LaCard pad="none">
                <ErrorState error={loadError} title="Couldn’t load the health report" onRetry={() => void scans.refetch()} />
              </LaCard>
            )
          ) : !shownId ? (
            scanning || unusable ? null : (
              <LaCard pad="none" data-testid="not-scanned">
                <EmptyState
                  icon="activity"
                  title={unscored ? NOT_SCORED_YET : 'Not scanned yet'}
                  description={unscored ? 'Kuinn does not score this type yet.' : 'A scan gives a health score, checks the marketplace status and rules, and lists what to fix first.'}
                  actions={slot === 'empty' && !unscored ? scanButton : undefined}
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
            <HealthReportView
              listingId={listingId}
              scan={shown.data}
              listing={listing.data}
              marketplace={detail ? mpName(detail.marketplace) : undefined}
              past={past}
              scans={{
                rows: list,
                open: show,
                older: scans.hasNextPage ? { load: () => void scans.fetchNextPage(), loading: scans.isFetchingNextPage, failed: scans.isFetchNextPageError } : null,
              }}
            />
          ) : (
            <LaCard pad="none">
              <EmptyState icon="clock" title="This report is not ready" description="Scan again to get a fresh report." />
            </LaCard>
          )}
        </div>
        {/* V2 Week 2: the change timeline, only while monitoring is on (draft pending the team's flow review). */}
        <TimelineCard listingId={listingId} notSent={listing.data?.data.marketplace_state === 'not_submitted'} />
      </div>
    </Page>
  )
}
