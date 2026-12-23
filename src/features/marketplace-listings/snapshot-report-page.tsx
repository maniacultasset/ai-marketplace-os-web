/**
 * The health report of a marketplace listing that is not in Kuinn, /marketplace-listings/$snapshotId
 * (V2 G2, decision D10). The same report as a Kuinn listing's health page, read-only: Kuinn can check
 * the listing but not change it, so there is no Fix; "Bring into Kuinn" is offered where it is
 * allowed. A size or colour family Kuinn cannot bring in has its health here.
 *
 * Behind GET /tenants/me `capabilities.listing_health_enabled`.
 */
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { isNotImplemented } from '@/api/errors'
import { Page, PageHeader } from '@/components/app/page-header'
import { Banner, Icon, LaCard } from '@/components/la'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { NotAvailableYet } from '@/components/states/not-available-yet'
import { NotFound } from '@/components/states/not-found'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useBrandProfile } from '@/features/brand/api'
import { useScanSelectedShown } from '@/features/bulk-review/scan-api'
import { ScanStartError, ScanUnavailable } from '@/features/bulk-review/scan-selected'
import { HealthReportView, HealthSkeleton } from '@/features/listing-health/health-page'
import { useListingHealthEnabled } from '@/features/listing-health/api'
import { mpName } from '@/features/listing-flow/format'
import { LISTINGS_ON_AMAZON } from '@/lib/page-names'
import { AdoptDialog, AdoptResults, useAdoptFlow } from './adopt'
import { useSnapshot, useSnapshotChecks, useSnapshotScan, useSnapshotScans } from './checks-api'
import { checkView } from './checks-model'
import { adoptRefusal, rowName } from './model'

export function SnapshotReportPage({ snapshotId }: { snapshotId: string }) {
  const profile = useBrandProfile()
  const enabled = useListingHealthEnabled()
  const snapshot = useSnapshot(snapshotId)
  const scans = useSnapshotScans(snapshotId)
  const checks = useSnapshotChecks()
  const adopt = useAdoptFlow()
  const mayCheck = useScanSelectedShown() && !checks.hidden
  // A past report opened from the history; null shows the newest one.
  const [openId, setOpenId] = useState<string | null>(null)
  const reportRef = useRef<HTMLDivElement>(null)
  const refusedRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (checks.error) refusedRef.current?.focus()
  }, [checks.error])

  const item = checks.items.find((i) => i.targetId === snapshotId)
  // The list of checks says that one failed, not why: the newest one is read for its reason.
  const newest = scans.rows[0]
  const why = useSnapshotScan(snapshotId, newest?.status === 'failed' ? newest.id : null)
  const view = checkView(item, why.data ? scans.rows.map((s) => (s.id === why.data.id ? why.data : s)) : scans.rows)
  const checking = view.checking || checks.starting.has(snapshotId)
  const endedHere = item?.scan?.status === 'succeeded' && !scans.rows.some((s) => s.id === item.scan!.id) ? item.scan.id : null
  const currentId = endedHere ?? scans.rows.find((s) => s.status === 'succeeded')?.id ?? null
  const past = openId !== null && openId !== currentId
  const shownId = past ? openId : currentId
  const shown = useSnapshotScan(snapshotId, shownId)

  if (profile.isPending)
    return (
      <Page>
        <HealthSkeleton />
      </Page>
    )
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
        <NotFound title="Listing health is not on for this brand" description="Your Kuinn listings are still on the Products page." backTo="/products" backLabel="Go to products" />
      </Page>
    )

  const row = snapshot.data?.row ?? null
  const replaced = snapshot.data?.replaced === true
  const market = row ? mpName(row.marketplace) : shown.data?.report ? mpName(shown.data.report.listing_ref.marketplace) : 'the marketplace'
  const kuinnListing = row?.in_kuinn && row.listing_id ? row.listing_id : adopt.adopted.get(snapshotId)
  // Refused for good on this page: the same press would only get the same answer.
  const canAdopt = adopt.allowed && !adoptRefusal(adopt.refused.get(snapshotId), 'report')?.lasting
  // An older version is never checked: the check would say nothing about the listing as it is now.
  const canCheck = mayCheck && !replaced
  const loadError = scans.data ? null : scans.error
  const empty = !scans.isPending && !loadError && !shownId

  const show = (id: string | null) => {
    setOpenId(id === currentId ? null : id)
    reportRef.current?.focus({ preventScroll: true })
    reportRef.current?.scrollIntoView?.({ block: 'start' })
  }
  const checkButton = canCheck ? (
    <Button
      variant="secondary"
      size="sm"
      aria-disabled={checking || undefined}
      onClick={
        checking
          ? undefined
          : () => {
              setOpenId(null)
              void checks.start([snapshotId])
            }
      }
      data-testid={checking ? 'checking' : 'check-health'}
    >
      {checking ? <Spinner data-icon="inline-start" aria-hidden /> : <Icon name="refresh" size={16} />}
      {checking ? 'Checking…' : currentId || view.note ? 'Check again' : 'Check health'}
    </Button>
  ) : null

  return (
    <Page className="max-w-[1180px]">
      <PageHeader
        title="Listing health"
        description={
          row ? (
            <span className="break-words">
              {rowName(row)} · {market}
              {row.title ? ` · SKU ${row.seller_sku}` : ''}
            </span>
          ) : snapshot.isPending ? (
            <Skeleton className="inline-block h-4 w-56 max-w-full align-middle" />
          ) : (
            'A listing on the marketplace'
          )
        }
        breadcrumbs={[{ label: LISTINGS_ON_AMAZON, to: '/marketplace-listings' }, { label: 'Health' }]}
        actions={
          <>
            <Button variant="ghost" size="sm" asChild>
              <Link to="/marketplace-listings">Back to {LISTINGS_ON_AMAZON}</Link>
            </Button>
            {checkButton}
          </>
        }
      />
      <div className="flex flex-col gap-4">
        <AdoptResults on="report" results={adopt.results} onClose={adopt.clearResults} focusRef={adopt.resultsRef} />
        {kuinnListing ? (
          <Banner
            tone="info"
            title="This listing is in Kuinn"
            data-testid="in-kuinn"
            action={
              <Button variant="secondary" size="sm" asChild>
                <Link to="/listings/$listingId/health" params={{ listingId: kuinnListing }}>
                  Open its health page
                </Link>
              </Button>
            }
          >
            Fix problems and check it again on its own health page.
          </Banner>
        ) : replaced ? (
          <Banner tone="neutral" title="This is an older version of the listing" data-testid="replaced">
            Kuinn has read the listing again since. Find it in {LISTINGS_ON_AMAZON} to check it as it is now.
          </Banner>
        ) : row ? (
          <Banner
            tone="neutral"
            title="You can read this report, but Kuinn can’t change the listing"
            data-testid="read-only"
            action={
              canAdopt ? (
                <Button size="sm" onClick={() => adopt.ask(row)} disabled={adopt.busy} data-testid="adopt">
                  {adopt.busy ? <Spinner data-icon="inline-start" aria-hidden /> : null}
                  Bring into Kuinn
                </Button>
              ) : null
            }
          >
            It is not in Kuinn. {canAdopt ? `Bring it into Kuinn to fix it here, or change it on ${market}.` : `Change it on ${market}.`}
          </Banner>
        ) : snapshot.isPending ? null : (
          // The listing was not found, and that is not known to mean anything: claim nothing about it.
          <Banner
            tone="neutral"
            title="You can only read this report here"
            data-testid="read-only"
            action={
              <Button variant="secondary" size="sm" asChild>
                <Link to="/marketplace-listings">Open {LISTINGS_ON_AMAZON}</Link>
              </Button>
            }
          >
            To change the listing, find it in {LISTINGS_ON_AMAZON}.
          </Banner>
        )}
        {checks.error ? (
          <div ref={refusedRef} tabIndex={-1} className="outline-none">
            {checks.hidden ? (
              <ScanUnavailable kind="snapshot" onClose={checks.clearError} />
            ) : (
              <ScanStartError
                kind="snapshot"
                error={checks.error}
                onClose={checks.clearError}
                gone={
                  <>
                    Kuinn no longer has this version of the listing, so nothing was checked.{' '}
                    <Link to="/marketplace-listings" className="font-semibold hover:underline">
                      Find it in {LISTINGS_ON_AMAZON}
                    </Link>
                  </>
                }
              />
            )}
          </div>
        ) : null}
        <div role="status">
          {checking ? (
            <Banner tone="info" icon={null} title="Checking this listing…" data-testid="check-running">
              This page updates by itself. Nothing on the listing changes.
            </Banner>
          ) : view.note && !why.isLoading ? (
            <Banner tone="attention" title="The last check gave no result" data-testid="check-note">
              {view.note}
              {currentId ? ' The report before it stays below.' : ''}
            </Banner>
          ) : null}
        </div>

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
              A newer check of this listing is there.
            </Banner>
          ) : null}
          {scans.isPending ? (
            <HealthSkeleton />
          ) : loadError ? (
            <LaCard pad="none">
              {isNotImplemented(loadError) ? (
                <NotAvailableYet title="Listing health is not available yet" description="Your listings on the marketplace are not changed." />
              ) : (
                <ErrorState error={loadError} title="Couldn’t load the health report" onRetry={() => void scans.refetch()} />
              )}
            </LaCard>
          ) : empty ? (
            checking || view.note ? null : (
              <LaCard pad="none" data-testid="not-checked">
                <EmptyState
                  icon="activity"
                  title="No report yet"
                  description={canCheck ? 'Check health scores this listing and shows what to fix first.' : 'Nobody has checked this version of the listing.'}
                />
              </LaCard>
            )
          ) : shown.isPending ? (
            <HealthSkeleton />
          ) : shown.error ? (
            <LaCard pad="none">
              <ErrorState error={shown.error} title="Couldn’t load this report" onRetry={() => void shown.refetch()} />
            </LaCard>
          ) : shown.data?.report ? (
            <HealthReportView
              listingId={null}
              scan={shown.data}
              past={past}
              marketplace={market}
              scans={{
                rows: scans.rows,
                open: show,
                older: scans.hasNextPage ? { load: () => void scans.fetchNextPage(), loading: scans.isFetchingNextPage, failed: scans.isFetchNextPageError } : null,
              }}
            />
          ) : (
            <LaCard pad="none">
              <EmptyState icon="clock" title="This report is not ready" description="Check the listing again to get a fresh report." />
            </LaCard>
          )}
        </div>
      </div>
      <AdoptDialog snapshot={adopt.confirm} onClose={() => adopt.ask(null)} onConfirm={adopt.run} />
    </Page>
  )
}
