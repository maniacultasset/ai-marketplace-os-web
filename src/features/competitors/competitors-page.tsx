/**
 * Competitors for one listing, /listings/$listingId/competitors (V2 Week 4).
 *
 * The newest comparable set Kuinn read from Amazon: where the own price sits among the others
 * (as the server worked it out), the own item, and up to 10 other sellers' products in the
 * server's order. "Refresh from Amazon" reads them again; nothing is changed on Amazon.
 * Without a working Amazon account a refresh can only fail, so the page asks for the connection instead.
 * Behind GET /tenants/me `capabilities.competitors_enabled`; a 501 or 404 read hides the screen.
 * No score or price maths here: every number is the server's.
 */
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { isApiError, isNotFound, isNotImplemented } from '@/api/errors'
import { useIntentKey } from '@/api/idempotency'
import type { Schema } from '@/api/types'
import { Page, PageHeader } from '@/components/app/page-header'
import { Banner, CardHead, LaCard } from '@/components/la'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { NotAvailableYet } from '@/components/states/not-available-yet'
import { NotFound } from '@/components/states/not-found'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useBrandProfile } from '@/features/brand/api'
import { clock, mpName } from '@/features/listing-flow/format'
import { useListing } from '@/features/listings/api'
import { ConnectAmazon } from '@/features/marketplaces/connect-amazon'
import { useAmazonWatch } from '@/features/monitoring/api'
import { useJobPolling } from '@/hooks/use-job-polling'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useCompetitorsEnabled, useInvalidateCompetitors, useListingCompetitors, useOwnSide, useRefreshCompetitors } from './api'
import { NextSteps, NextStepsSkeleton, ResearchMore, ShownByMost } from './insights-parts'
import { TAP } from './taps'
import { competitorsView, connectWords, gapReasons, refreshJobView } from './model'
import { CompetitorsSkeleton, Gaps, ItemRow, PositionCard, RefreshError } from './parts'

export function CompetitorsPage({ listingId }: { listingId: string }) {
  const profile = useBrandProfile()
  const enabled = useCompetitorsEnabled()
  const can = useCan()
  const canRefresh = can(OP_ACTION['POST /competitors/listings/{listing_id}/refresh'])
  const listing = useListing(listingId, { enabled })
  const read = useListingCompetitors(listingId)
  const watch = useAmazonWatch()
  const refresh = useRefreshCompetitors(listingId)
  const invalidate = useInvalidateCompetitors(listingId)
  const intent = useIntentKey()
  // The 202's job, polled until it ends; its first status is the 202's own.
  const [accepted, setAccepted] = useState<Schema<'JobAccepted'> | null>(null)
  // The job whose follow-up read has landed (or failed). Until then a finished job is not judged:
  // onTerminal runs after the render that first shows the job ended, while the read is still old.
  const [settledFor, setSettledFor] = useState<string | null>(null)
  // The set on the screen when the refresh was asked for.
  const [before, setBefore] = useState<string | null>(null)
  const view = read.data ? competitorsView(read.data) : null
  // Null on a server that does not work it out yet: the page is then as it was.
  const side = useOwnSide(view?.kind === 'set' ? view.set.insights : null, listing.data?.data.product_id ?? (listing.isPending ? undefined : null))
  const insights = side.insights
  const poll = useJobPolling(accepted?.job_id, {
    enabled,
    onTerminal: (job) => void invalidate().then(() => setSettledFor(job.job_id)),
  })

  const start = () => {
    const shown = read.data?.comparables?.id ?? null
    refresh.mutate(
      { key: intent.get() },
      {
        onSuccess: (out) => {
          intent.reset()
          setBefore(shown)
          setAccepted(out)
        },
        onError: (e) => {
          // A conflict or a refusal: the next press is a new request.
          if (isApiError(e) && e.status !== 0) intent.reset()
        },
      },
    )
  }

  if (profile.isPending) return <Page><CompetitorsSkeleton /></Page>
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
        <NotFound title="Competitors are not on for this brand" description="Your listings are not changed." backTo={`/listings/${listingId}/health`} backLabel="Back to listing health" />
      </Page>
    )
  if (isNotFound(listing.error) || isNotFound(read.error))
    return <Page><NotFound title="Listing not found" backTo="/products" backLabel="Go to products" /></Page>
  if (isNotImplemented(read.error))
    return (
      <Page>
        <LaCard pad="none">
          <NotAvailableYet title="Competitors are not available yet" description="Your listings are not changed." />
        </LaCard>
      </Page>
    )

  const detail = listing.data?.data
  const title = detail?.content?.content?.title
  const settled = !!accepted && settledFor === accepted.job_id
  const outcome = !settled ? 'loading' : read.isError ? 'error' : view
  const jobView = accepted ? refreshJobView(poll.job ?? { status: accepted.status ?? 'queued' }, outcome, before) : null
  const working = refresh.isPending || !!jobView?.working
  // Nothing is claimed while the accounts are read, or when they could not be.
  const connect = watch.state === 'none' || watch.state === 'reconnect' ? connectWords(watch.state, can('marketplace:connect'), view?.kind === 'set') : null
  const places = { productId: detail?.product_id ?? null, listingId, unconfirmed: side.unconfirmed }
  const showRefresh = canRefresh && !!view && view.kind !== 'unsupported' && !connect

  return (
    <Page className={`max-w-[1180px] ${TAP}`}>
      <PageHeader
        title="Competitors"
        description={detail ? `${title ?? 'Untitled listing'} · ${mpName(detail.marketplace)}` : <span aria-hidden className="inline-block h-4 w-56 max-w-full rounded-md bg-muted align-middle" />}
        breadcrumbs={[{ label: 'Products', to: '/products' }, { label: 'Health', to: `/listings/${listingId}/health` }, { label: 'Competitors' }]}
        actions={
          <>
            <Button variant="ghost" size="sm" asChild>
              <Link to="/listings/$listingId/health" params={{ listingId }}>
                Back to health
              </Link>
            </Button>
            {showRefresh ? (
              <Button size="sm" onClick={start} disabled={working} data-testid="refresh-competitors">
                {working ? <Spinner data-icon="inline-start" aria-hidden /> : null}
                {working ? 'Reading…' : 'Refresh from Amazon'}
              </Button>
            ) : null}
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {refresh.error ? <RefreshError error={refresh.error} /> : null}
        {jobView ? (
          <Banner tone={jobView.tone} role="status" title={jobView.title} data-testid="refresh-job">
            {jobView.working ? 'Nothing is changed on Amazon. You can leave this page.' : null}
          </Banner>
        ) : null}
        {/* Only for a role that would have the refresh button here. */}
        {connect && canRefresh && view?.kind === 'set' ? (
          <Banner
            tone="attention"
            role="status"
            title={connect.title}
            action={connect.button ? <ConnectAmazon label={connect.button} /> : undefined}
            data-testid="competitors-connection"
          >
            {connect.line} These products are from the last read.
          </Banner>
        ) : null}
        {read.isPending ? (
          <CompetitorsSkeleton />
        ) : read.error || !view ? (
          <LaCard pad="none">
            <ErrorState error={read.error} title="Couldn’t load the competitors" onRetry={() => void read.refetch()} />
          </LaCard>
        ) : view.kind === 'unsupported' ? (
          <LaCard pad="none" data-testid="competitors-unsupported">
            <EmptyState icon="store" title="Amazon listings only" description="Kuinn reads competitors for Amazon listings. This listing is on another marketplace." />
          </LaCard>
        ) : view.kind === 'none' ? (
          <LaCard pad="none" data-testid="competitors-empty">
            {connect ? (
              <EmptyState icon="link" title={connect.title} description={connect.line} actions={connect.button ? <ConnectAmazon label={connect.button} /> : undefined} />
            ) : (
              <EmptyState
                icon="users"
                title="No competitors read yet"
                description={canRefresh ? 'Refresh from Amazon to see similar products and where your price sits.' : 'An owner or operator can read them from Amazon.'}
              />
            )}
          </LaCard>
        ) : (
          <>
            {!insights ? null : side.ready ? <NextSteps insights={insights} readAt={view.set.fetched_at} places={places} /> : <NextStepsSkeleton />}
            <div className="grid items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
              <LaCard className="min-w-0" data-testid="comparables">
                <CardHead title="Similar products" sub={view.set.query?.length ? `Searched for ${view.set.query.join(', ')}` : undefined} />
                <Gaps reasons={gapReasons(read.data?.cannot_measure, view.set.cannot_measure)} testId="set-gaps" />
                {view.set.items?.length ? (
                  <ul className="mt-2 flex flex-col" aria-label="Similar products">
                    {view.set.items.map((item, i) => (
                      <ItemRow key={`${i}:${item.asin}`} item={item} onAmazon={!!insights} />
                    ))}
                  </ul>
                ) : (
                  <p className="mt-3 text-small text-ink-2" data-testid="no-comparables">
                    No similar products found this time.
                  </p>
                )}
              </LaCard>
              <div className="flex min-w-0 flex-col gap-4">
                <PositionCard set={view.set} />
                {insights ? <ShownByMost insights={insights} /> : null}
                <LaCard data-testid="own-item">
                  <CardHead title="Your listing on Amazon" />
                  {view.set.own ? (
                    <ul className="mt-2 flex flex-col">
                      <ItemRow item={view.set.own} />
                    </ul>
                  ) : (
                    <p className="mt-3 text-small text-ink-2">Amazon did not return your own item this time.</p>
                  )}
                </LaCard>
                <p className="text-caption text-ink-3">
                  Read {clock(view.set.fetched_at)}. {insights ? 'Amazon does not give ratings.' : 'Reviews and ratings are never read.'}
                </p>
              </div>
            </div>
            {insights && side.ready ? <ResearchMore insights={insights} places={places} /> : null}
          </>
        )}
      </div>
    </Page>
  )
}
