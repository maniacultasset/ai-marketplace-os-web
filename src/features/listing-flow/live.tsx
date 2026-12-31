/**
 * 14 Live confirmation (/listings/$listingId/live). "Live" is rendered only with proof (proof.ts):
 * marketplace state live, the marketplace's ID (via the live link the backend builds from it) and
 * the confirmation time of the live submission. Otherwise the same frame says honestly where the
 * listing is and what is missing. Reads:
 *   GET /listings/{id}, GET /listings/{id}/status (polled while the marketplace decides; when it
 *   moves, the listing and its submissions are read again),
 *   GET /listings/{id}/submissions, GET /listings/{id}/history, GET /listings?product_id=,
 *   GET /products/{id}. Action: "Check status now" is POST /listings/{id}/refresh-status
 *   (Idempotency-Key; 429 inside 5 minutes).
 *   GET /issues?listing_id= and the status `answer` (contract 3.1.0, absent before): an open problem on
 *   the marketplace, an old read or issues that could not be read never leave a plain "is live"
 *   (live-problem.ts).
 *   SI11 "What Kuinn did": GET /listings/{id}/resolution (Amazon only), the tries and each step.
 *   Feedback item 20 "Issues and fixes": GET /listings/{id}/issue-history, each marketplace issue
 *   by who handles it and each fix Kuinn made (before, after, reason, outcome).
 *   V2 Week 2: GET /monitoring/listings/{id}/sent, what was sent beside what the marketplace has. It is
 *   the last card, so nothing on the page moves on a backend without the route.
 */
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { BUILT } from '@/api/capabilities'
import { isApiError, isNotFound, isRateLimited } from '@/api/errors'
import { useIntentKey } from '@/api/idempotency'
import { Page } from '@/components/app/page-header'
import { Icon, IconTile, LaCard, SUPPORTED_MARKETPLACES } from '@/components/la'
import { ErrorState } from '@/components/states/error-state'
import { NotFound } from '@/components/states/not-found'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useListingIssues } from '@/features/home-inbox/api'
import { HealthLink } from '@/features/listing-health/health-link'
import { useListingSent, useMonitoringEnabled } from '@/features/monitoring/api'
import { aboutSent, ALERT_KIND } from '@/features/monitoring/model'
import { SentCard } from '@/features/monitoring/sent-card'
import { goToSent } from '@/features/monitoring/sent-place'
import { ProfitLink } from '@/features/profit/profit-link'
import { useListing, useListingHistory, useListingSubmissions, useListingVersions, useRefreshStatus } from '@/features/listings/api'
import { recallJob } from '@/features/listings/job-memory'
import { useStoppedSend } from '@/features/listings/stopped-send'
import { broughtIn, contentAuthor, listingActions, MARKETPLACE_STATE_META, type ListingDetail } from '@/features/listings/model'
import { versionAuthor } from '@/features/listings/versions'
import { useProduct } from '@/features/products/api'
import { priceWasSent } from '@/features/products-add/price-on-amazon'
import { useOwnerMayApproveOwn } from '@/features/team-account/approver'
import { isStoppedByProblem, needsYourInfo, notBuyableNext, STATUS_WORD } from '@/lib/listing-chip'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { toast, toastError } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { useListingResolution, useListingStatus, useProductListings } from './api'
import { clock, mpName, openListingLabel } from './format'
import { plural } from './gates'
import { ListOnButton } from './list-on'
import { barcodeNotSent, liveView, moreLine, type LiveProblem, type LiveView } from './live-problem'
import { changedThere, liveProof, maskId, type Proof } from './proof'
import { notSentHero, usePublishGate } from './publishing'
import { hasResolution, resolutionView } from './resolution-model'
import { ListingIssuesAndFixes } from './issues-and-fixes'
import { ResolutionActionLink, ResolutionCard, ResolutionSkeleton } from './resolution-timeline'
import { StoppedSendBanner } from './stopped-send-banner'
import { CardSkeleton, KeyValues, Timeline, TimelineItem, type DotTone } from './ui'

export function LiveScreen({ listingId }: { listingId: string }) {
  const listingQ = useListing(listingId)
  if (listingQ.isPending)
    return (
      <Page>
        <div aria-busy="true" aria-label="Loading the listing status">
          <Skeleton className="h-[100px] w-full rounded-card" />
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <CardSkeleton lines={7} />
            <CardSkeleton lines={4} />
          </div>
        </div>
      </Page>
    )
  if (listingQ.error || !listingQ.data) {
    if (isNotFound(listingQ.error) || (isApiError(listingQ.error) && listingQ.error.status === 422))
      return (
        <Page>
          <NotFound title="Listing not found" description="There is no listing with this ID in this brand." backTo="/products" backLabel="Back to products" />
        </Page>
      )
    return (
      <Page>
        <LaCard>
          <ErrorState error={listingQ.error} title="Couldn’t load this listing" onRetry={() => void listingQ.refetch()} />
        </LaCard>
      </Page>
    )
  }
  return <LiveBody listing={listingQ.data.data} />
}

/**
 * `gone`: the marketplace no longer shows it, or one item of it. `hidden`, `changed`: reported live, with
 * an open problem. `unknown`: reported live, and Kuinn cannot say how it is.
 * `back`: Kuinn has it as removed, not on sale or not seen yet, and the last answered read showed it on sale.
 */
type LiveState = Proof['state'] | 'gone' | 'hidden' | 'changed' | 'unknown' | 'back'
type Shown = Omit<Proof, 'state'> & { state: LiveState }

const STATE_OF: Record<LiveProblem['kind'], LiveState> = { gone: 'gone', 'no-sale': 'not-buyable', hidden: 'hidden', other: 'changed' }

const HERO: Record<LiveState, { tone: 'success' | 'danger' | 'neutral' }> = {
  live: { tone: 'success' },
  updating: { tone: 'success' },
  earlier: { tone: 'neutral' },
  gone: { tone: 'neutral' },
  back: { tone: 'neutral' },
  hidden: { tone: 'neutral' },
  changed: { tone: 'neutral' },
  unknown: { tone: 'neutral' },
  unconfirmed: { tone: 'neutral' },
  partial: { tone: 'neutral' },
  'not-buyable': { tone: 'neutral' },
  waiting: { tone: 'neutral' },
  problem: { tone: 'danger' },
  'not-sent': { tone: 'neutral' },
}

/** `pause`: Amazon publishing is switched off (usePublishGate); see notSentHero. */
function heroCopy(p: Shown, view: LiveView, title: string, marketplace: string, pause?: { paused: boolean; approved: boolean; stopped: boolean }, unsent?: { again: boolean } | null, after?: { failed: boolean; whole: boolean; goneAt: string | null }): { title: string; line: string } {
  const mp = mpName(marketplace)
  switch (p.state) {
    case 'gone':
      // True for the whole listing and for one item of it: the reason says which.
      return { title: `${title} needs a check on ${mp}`, line: after?.goneAt && view.problem?.kind !== 'gone' ? `${mp} did not show it when Kuinn looked at ${clock(after.goneAt)}.` : problemLine(view) }
    case 'back':
      return { title: `${title} could be bought on ${mp} at the last read`, line: `Last read ${clock(view.goodAt)}.${pause?.stopped ? ' In Kuinn this listing is still stopped.' : ''}` }
    case 'hidden':
      return { title: `${title} is hidden from search on ${mp}`, line: problemLine(view) }
    case 'changed':
      return { title: `${title}: live on ${mp}, with an open problem`, line: problemLine(view) }
    case 'unknown':
      return view.unread
        ? { title: `${title} was live on ${mp} at the last read`, line: view.unread }
        : { title: `${mp} reports ${title} live`, line: 'Kuinn couldn’t load the open problems of this listing, so it can’t say if there is one.' }
    case 'updating':
      // After a newer try that stopped, "your update" would be read as that one. What was removed goes only
      // from a listing that Kuinn sent whole: one brought in never had those values in a send.
      return {
        title: `${title} is live on ${mp}`,
        line: [`Your ${after?.failed ? 'earlier ' : ''}update was sent. ${mp} can take some time to show it.`, after?.whole ? 'What you removed in Kuinn must be removed in Seller Central too.' : ''].filter(Boolean).join(' '),
      }
    case 'live':
      if (p.updated) {
        const at = clock(p.sentAt ?? p.latest?.created_at)
        return { title: `${title} is live on ${mp}`, line: after?.failed ? `Your newest version was not sent. The update before it was sent at ${at}.` : `Your last update was sent at ${at}.` }
      }
      return {
        title: `${title} is live on ${mp}`,
        line: `${mp} confirmed ${confirmedWhat(p.variants)} at ${clock(p.confirmedAt)}.`,
      }
    case 'unconfirmed':
      return { title: `${mp} reports ${title} live`, line: `Kuinn can’t confirm it yet: ${p.missing.join(', ')}.` }
    case 'partial':
      return {
        title: `${title} is only partly live on ${mp}`,
        line: `${mp} reports ${p.variants ? `${p.variants.live} of ${p.variants.total} variants live` : 'some variants live and others not'}. Open the checks to see which ones need attention.`,
      }
    case 'not-buyable':
      // The reason can be that the marketplace has no such product: the title does not say it is there.
      if (view.problem?.told) return { title: `${title} cannot be bought on ${mp}`, line: problemLine(view) }
      return {
        title: `${title} is on ${mp} but cannot be bought yet`,
        // A reason that no alert tells yet is more exact than the usual steps.
        line: view.problem && !view.problem.issue ? problemLine(view) : `${notBuyableNext(marketplace)} Then check status here.`,
      }
    case 'earlier':
      return { title: `${mp} took an earlier version of ${title}`, line: `Your newest version was not sent. The one before it was sent at ${clock(p.sentAt ?? p.latest?.created_at)}. Kuinn does not know if that one is live.` }
    case 'waiting':
      return { title: `Waiting for ${mp} to confirm`, line: `Sent${p.sentAt ? ` at ${clock(p.sentAt)}` : ''}. ${mp} reports: ${MARKETPLACE_STATE_META[p.marketplaceState].label.toLowerCase()}.` }
    case 'problem':
      // Nothing of it is on the marketplace, so there is no marketplace status to quote.
      if (p.refused) return { title: `${title} is not live on ${mp}`, line: `${p.refused === 'rejected' ? `${mp} refused it` : `Sending it to ${mp} did not work`}. Open the checks to see why.` }
      if (unsent) return { title: `${title} is not live on ${mp}`, line: `Sending did not go through, and ${mp} has not received it.${unsent.again ? ' To see why, open the listing and send it again.' : ''}` }
      return { title: `${title} is not live on ${mp}`, line: `${mp} reports: ${MARKETPLACE_STATE_META[p.marketplaceState].label.toLowerCase()}. Open the checks to see why.` }
    case 'not-sent':
      return notSentHero(title, mp, pause)
  }
}

/** The problem in the server's words, when it was found, and how many more are open. A barcode has its own line. */
function problemLine({ problem, more, unread }: LiveView): string {
  if (!problem) return unread ?? ''
  if (barcodeNotSent(problem.issue)) return ''
  const at = clock(problem.at)
  return [problem.text, at && `Last ${problem.issue ? 'found' : 'read'} ${at}.`, moreLine(more)].filter(Boolean).join(' ')
}

/** A barcode that was not sent stands beside every state, once. */
function barcodeLine({ barcode }: LiveView): string {
  if (!barcode) return ''
  const at = clock(barcode.issue.last_seen_at)
  return [barcode.issue.message, at && `Last found ${at}.`, moreLine(barcode.more)].filter(Boolean).join(' ')
}

/**
 * What the hero's line adds to a state that keeps its own words. Partly live or not confirmed yet: the
 * open problem, or the old read. Not live: only a reason that no alert tells yet.
 */
function heroNote(state: Proof['state'], view: LiveView): string {
  if (state === 'unconfirmed' || state === 'partial') return view.problem ? problemLine(view) : (view.unread ?? '')
  return (state === 'problem' || state === 'earlier') && view.problem && !view.problem.issue ? problemLine(view) : ''
}

function confirmedWhat(v: Proof['variants']): string {
  if (!v || v.total <= 1) return 'it'
  return v.live === v.total ? `all ${v.total} variants` : `${v.live} of ${v.total} variants`
}

function LiveBody({ listing }: { listing: ListingDetail }) {
  const can = useCan()
  const mp = mpName(listing.marketplace)
  const product = useProduct(listing.product_id)
  const status = useListingStatus(listing.id, { poll: true, shown: listing })
  const subs = useListingSubmissions(listing.id)
  const siblings = useProductListings(listing.product_id)
  const refresh = useRefreshStatus(listing.id)
  const refreshKey = useIntentKey()
  const [copied, setCopied] = useState(false)

  const reported = liveProof(listing, status.data, subs.rows)
  // The marketplace can report a listing live that nobody can buy or find. The open issues say so.
  const issues = useListingIssues(listing.id)
  const view = liveView({ listing, issues: issues.data, issuesFailed: issues.isError, answer: status.data?.answer, answerOld: status.isError })
  const plain = reported.state === 'live' || reported.state === 'updating'
  // An update stopped because the marketplace did not show the listing. A newer read that found it settles that.
  const stoppedNow = useStoppedSend(listing)
  const goneAt = stoppedNow?.gone && !(view.goodAt && Date.parse(view.goodAt) > Date.parse(stoppedNow.at)) ? stoppedNow.at : null
  // A reason the server names is true of any listing that is said to be there; partly live says itself
  // that some are not on sale, so there only a missing listing takes the title.
  const said = plain || reported.state === 'unconfirmed' || reported.state === 'not-buyable'
  // Kuinn keeps "removed" and "inactive" from its last sync, while the daily look only stores what it
  // finds: the alert and the answer are newer, so they decide what the title says.
  const stored = reported.state === 'problem' && !reported.refused && (reported.marketplaceState === 'removed' || reported.marketplaceState === 'inactive')
  const unsure = stored && !view.problem && !!view.unread
  const mayBeThere = said || reported.state === 'partial' || reported.state === 'earlier'
  const missingNow = !!goneAt && mayBeThere
  const gone = unsure || missingNow || (view.problem?.kind === 'gone' && (mayBeThere || stored))
  const noSale = view.problem?.kind === 'no-sale' && (plain || ((said || stored) && view.problem.told))
  const back = !!view.goodAt && (stored || reported.state === 'not-buyable' || reported.state === 'earlier')
  const hiddenNow = stored && view.problem?.kind === 'hidden'
  const told = gone || hiddenNow || back || (noSale && !!view.problem?.told)
  const proof: Shown = gone
    ? { ...reported, state: 'gone' }
    : back
      ? { ...reported, state: 'back' }
      : hiddenNow
        ? { ...reported, state: 'hidden' }
        : noSale
          ? { ...reported, state: 'not-buyable', marketplaceState: 'inactive' }
          : !plain
            ? reported
            : { ...reported, state: view.problem ? STATE_OF[view.problem.kind] : view.doubt ? 'unknown' : reported.state }
  const isLive = proof.state === 'live' || proof.state === 'updating'
  // Not found at the last look, the whole listing or one item: the comparison would be of an older read.
  // "Removed" is Kuinn's stored word, so it does not count when a newer read found the listing.
  const notFound = missingNow || view.problem?.kind === 'gone' || (reported.marketplaceState === 'removed' && (unsure || proof.state === 'problem'))
  const problemIssue = (plain || told || reported.state === 'unconfirmed' || reported.state === 'partial' ? view.problem?.issue : null) ?? view.barcode?.issue
  const title = product.data?.title ?? 'This product'
  // Amazon publishing switched off: nothing here says the listing goes out or offers to send it.
  const { paused } = usePublishGate(listing.marketplace)
  const approvedPaused = paused && listing.status === 'approved'
  // Every send is on record before it goes out: with none on record, the marketplace has nothing of it.
  const neverSent = proof.state === 'problem' && listing.status_reason === 'publish_failed' && proof.marketplaceState === 'not_submitted' && subs.isSuccess && !proof.latest
  const hero = heroCopy(proof, view, title, listing.marketplace, { paused, approved: listing.status === 'approved', stopped: (status.data?.status ?? listing.status) === 'blocked' }, neverSent ? { again: !stoppedNow && !paused && can(OP_ACTION['POST /listings/publish']) } : null, { failed: listing.status === 'failed', whole: priceWasSent(subs.rows), goneAt })
  const line = [hero.line, told ? '' : noSale ? moreLine(view.more) : heroNote(reported.state, view), barcodeLine(view)].filter(Boolean).join(' ')
  // Only "Check status now" is read here: it asks the marketplace, it sends nothing.
  const actions = listingActions({ listing, validation: listing.validation, can, publishBuilt: BUILT['listings.publish'] })

  // Until every read lands, the proof state is a guess: show a neutral shape, never "has not been sent".
  const reading = subs.isPending || status.isPending || ((plain || reported.state === 'unconfirmed' || reported.state === 'partial' || reported.state === 'not-buyable' || reported.state === 'earlier' || stored) && issues.isPending)

  // The design's toast: once, when this page watches the listing turn live with proof. It waits for the
  // issues read that goes with the move, and a listing that was live all along does not turn live.
  const was = useRef<LiveState | null>(null)
  const settled = !reading && !issues.isFetching
  useEffect(() => {
    if (!settled) return
    if (was.current && !['live', 'updating', 'changed', 'unknown'].includes(was.current) && proof.state === 'live')
      toast.success(`${title} is live`, { description: `${mp}${proof.externalId ? ` · ID ${maskId(proof.externalId)}` : ''}` })
    was.current = proof.state
  }, [proof.state, proof.externalId, settled, title, mp])

  const others = SUPPORTED_MARKETPLACES.filter((m) => m.id !== listing.marketplace)
  const runJob = recallJob(listing.id)

  return (
    <Page>
      <h1 className="sr-only">{reading ? 'Listing status' : hero.title}</h1>
      <LaCard
        emphasis={isLive && !reading ? 'success' : 'default'}
        className={cn('flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center', HERO[proof.state].tone === 'danger' && 'border-danger-line bg-danger-bg')}
        data-testid="live-hero"
        data-state={reading ? 'reading' : proof.state}
        aria-busy={reading || undefined}
      >
        {reading ? (
          <Skeleton className="size-11 shrink-0 rounded-xl" />
        ) : (
          <IconTile
            icon={isLive ? 'check' : proof.state === 'problem' ? 'x' : gone || proof.state === 'hidden' || proof.state === 'changed' ? 'alert' : 'clock'}
            tone={isLive ? 'ok' : proof.state === 'problem' ? 'fail' : gone || proof.state === 'hidden' || proof.state === 'changed' ? 'warn' : 'brand'}
            size="lg"
            className="animate-page-in"
          />
        )}
        <div className="min-w-0 flex-1 sm:basis-64">
          {/* A Skeleton is a div: it replaces the heading while loading, never sits inside it. */}
          {reading || product.isPending ? (
            <Skeleton className="my-0.5 h-[22px] w-72 max-w-full" />
          ) : (
            <h2 className="font-display text-h2 text-ink">{hero.title}</h2>
          )}
          <p className={cn('mt-0.5 break-words', proof.updated || missingNow || reported.state === 'earlier' ? 'text-[15px] leading-[22px]' : 'text-small', isLive && !reading ? 'text-success-ink' : 'text-ink-2')}>
            {reading ? 'Reading the marketplace status…' : line}
          </p>
        </div>
        <div className={cn('flex min-w-0 flex-wrap gap-2', reading && 'hidden')}>
          {problemIssue ? <ProblemLink listingId={listing.id} marketplace={listing.marketplace} issueId={problemIssue.id} notAsSent={aboutSent(problemIssue)} ownPage={(view.problem?.kind === 'no-sale' && !view.problem.told) || barcodeNotSent(problemIssue)} /> : null}
          {proof.state === 'unknown' && issues.isError ? (
            <Button variant="secondary" onClick={() => void issues.refetch()} disabled={issues.isFetching}>
              Try again
            </Button>
          ) : null}
          {(plain || told || proof.state === 'not-buyable' || (proof.state === 'problem' && isStoppedByProblem(listing))) && proof.liveUrl ? (
            <Button variant="secondary" asChild>
              <a href={proof.liveUrl} target="_blank" rel="noreferrer noopener" data-testid="view-live">
                {isLive || proof.state === 'changed' ? 'View live listing' : `Open on ${mp}`}
                <Icon name="arrow" size={14} />
              </a>
            </Button>
          ) : null}
          {neverSent || proof.state === 'earlier' ? (
            <Button variant="secondary" className="max-sm:min-h-11!" asChild>
              <Link to="/listings/$listingId/review" params={{ listingId: listing.id }}>
                {openListingLabel(mp)}
              </Link>
            </Button>
          ) : proof.state === 'problem' || proof.state === 'partial' ? (
            <Button variant="warn" asChild>
              <Link to="/listings/$listingId/mapping" params={{ listingId: listing.id }}>
                See the checks
              </Link>
            </Button>
          ) : null}
          {proof.state === 'not-sent' ? (
            <Button variant="secondary" asChild>
              <Link to="/listings/$listingId/review" params={{ listingId: listing.id }} data-testid="live-open-review">
                {approvedPaused ? openListingLabel(mp) : 'Review and approve'}
              </Link>
            </Button>
          ) : null}
          <HealthLink listingId={listing.id} />
          <ProfitLink listingId={listing.id} />
          {actions.refreshStatus.show && proof.state !== 'not-sent' ? (
            <Button
              variant="ghost"
              disabled={refresh.isPending}
              data-testid="refresh-status"
              onClick={() =>
                refresh.mutate(refreshKey.get(), {
                  onSuccess: () => {
                    refreshKey.reset()
                    toast.success(`Asked ${mp} for the latest status`, { description: 'This page updates when it answers.' })
                  },
                  onError: (e) => {
                    // A network failure keeps the key, so a retry replays the same request.
                    if (isApiError(e) && !e.isNetwork) refreshKey.reset()
                    if (isRateLimited(e)) toast.info('Checked recently', { description: 'You can check again a few minutes after the last check.' })
                    else toastError(e, 'Couldn’t check the marketplace status')
                  },
                })
              }
            >
              <Icon name="refresh" size={14} />
              {refresh.isPending ? 'Checking…' : 'Check status now'}
            </Button>
          ) : null}
        </div>
      </LaCard>
      {stoppedNow && !reading ? <StoppedSendBanner stopped={stoppedNow} className="mt-4" /> : null}

      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <LaCard data-testid="proof">
          <h3 className="text-h3 text-ink">{isLive && !reading ? 'Proof it is live' : 'Proof so far'}</h3>
          {reading || product.isPending ? (
            // One row per proof line (7), term and value, so the list lands without a jump.
            <div className="mt-4 grid grid-cols-[130px_minmax(0,1fr)] gap-x-3 gap-y-2" aria-hidden>
              {Array.from({ length: 7 }, (_, i) => (
                <div key={i} className="contents">
                  <Skeleton className="my-0.5 h-4 w-24" />
                  <Skeleton className="my-0.5 h-4" style={{ width: `${70 - (i % 3) * 15}%` }} />
                </div>
              ))}
            </div>
          ) : subs.error ? (
            <ErrorState error={subs.error} compact title="Couldn’t load the submissions" onRetry={() => void subs.refetch()} />
          ) : (
            <KeyValues
              className="mt-4"
              rows={[
                { term: 'Marketplace status', value: gone ? STATUS_WORD.needsCheck : back ? 'Could be bought at the last read' : proof.state === 'not-buyable' ? (told ? ALERT_KIND.not_for_sale : STATUS_WORD.liveNotBuyable) : proof.state === 'hidden' ? 'Hidden from search' : proof.state === 'unknown' && view.unread ? 'Live at the last read' : MARKETPLACE_STATE_META[proof.marketplaceState].label, testId: 'proof-state' },
                {
                  term: 'Listing ID',
                  value: proof.externalId ? <span title={proof.externalId}>{maskId(proof.externalId)}</span> : <span className="text-ink-2">Not received yet</span>,
                },
                {
                  term: 'Seller SKU mapped',
                  value: proof.skus.length ? (
                    <span title={proof.skus.join(', ')}>
                      {proof.skus.length > 1 ? `${product.data?.sku ?? proof.skus[0]} · ${proof.skus.length} SKUs` : proof.skus[0]}
                      {isLive ? ' ✓' : ''}
                    </span>
                  ) : (
                    <span className="text-ink-2">{product.data?.sku ?? '—'}</span>
                  ),
                },
                // The item states can be older than the reason: "1 of 1" would say that all is on sale.
                { term: 'Variants live', value: back || (told && (stored || proof.variants?.live === proof.variants?.total)) ? <span className="text-ink-2">Not known now</span> : proof.variants ? `${proof.variants.live} of ${proof.variants.total}` : <span className="text-ink-2">Not reported</span> },
                {
                  term: 'Live link',
                  value: proof.liveUrl ? (
                    <a href={proof.liveUrl} target="_blank" rel="noreferrer noopener" className="break-all text-brand hover:underline">
                      {proof.liveUrl.replace(/^https?:\/\/(www\.)?/, '')}
                    </a>
                  ) : (
                    <span className="text-ink-2">{listing.marketplace === 'flipkart' ? 'Flipkart does not return a link' : 'Not received yet'}</span>
                  ),
                },
                {
                  term: 'Sent',
                  value: proof.latest ? `${proof.sentAt ? clock(proof.sentAt) : 'Queued'} · attempt ${proof.attempt}` : <span className="text-ink-2">Not yet</span>,
                },
                // The time is of a send that was live. Of an update it says only when Kuinn saw the listing live.
                { term: proof.updated ? 'Seen live' : 'Confirmed', value: proof.confirmedAt ? clock(proof.confirmedAt) : <span className="text-ink-2">Not yet</span> },
              ]}
            />
          )}
          {!isLive && runJob && (listing.status === 'publishing' || (listing.status === 'approved' && !paused)) ? (
            <Button variant="link" size="sm" className="mt-3" asChild>
              <Link to="/runs/$runId" params={{ runId: runJob }}>
                Watch it being sent
              </Link>
            </Button>
          ) : null}
        </LaCard>

        <div className="flex min-w-0 flex-col gap-4">
          <WhatKuinnDid listing={listing} marketplaceState={proof.marketplaceState} inDoubt={plain && !isLive} told={told} />
          <ListingIssuesAndFixes
            listingId={listing.id}
            marketplace={listing.marketplace}
            poll={proof.state === 'waiting' || proof.state === 'unconfirmed'}
            skeleton
            productId={can(OP_ACTION['PATCH /products/{product_id}']) ? listing.product_id : null}
          />
          <AgentDid listing={listing} />
          <LaCard data-testid="next">
            <h3 className="text-h3 text-ink">Next</h3>
            <div className="mt-3 flex flex-wrap gap-2">
              {others.map((m) => {
                // Until the product's listings are read, hold each button's place so the row lands whole.
                if (siblings.isPending) return <Skeleton key={m.id} className="h-9 w-32 rounded-control" />
                const existing = siblings.rows.find((l) => l.marketplace === m.id)
                if (existing)
                  return (
                    <Button key={m.id} variant="secondary" asChild>
                      <Link to="/listings/$listingId/review" params={{ listingId: existing.id }}>
                        {openListingLabel(m.name)}
                      </Link>
                    </Button>
                  )
                return <ListOnButton key={m.id} productId={listing.product_id} marketplace={m.id as 'amazon' | 'flipkart'} />
              })}
              {can('product:import') ? (
                <Button variant="secondary" asChild>
                  <Link to="/add">Add next product</Link>
                </Button>
              ) : null}
              {proof.liveUrl ? (
                <Button
                  variant="ghost"
                  onClick={() =>
                    void navigator.clipboard
                      ?.writeText(proof.liveUrl!)
                      .then(() => {
                        setCopied(true)
                        setTimeout(() => setCopied(false), 1500)
                      })
                      .catch(() => undefined)
                  }
                >
                  {copied ? 'Copied' : 'Copy link'}
                </Button>
              ) : null}
            </div>
            {!siblings.isPending && others.some((m) => !siblings.rows.some((l) => l.marketplace === m.id)) && can('listing:generate') ? (
              <p className="mt-3 text-small text-ink-2">The other marketplace is prepared from the same product record.</p>
            ) : null}
          </LaCard>
        </div>
      </div>
      {!reading && proof.state !== 'not-sent' ? <SentCard key={listing.id} listingId={listing.id} marketplace={listing.marketplace} gone={notFound} updated={changedThere(subs.rows)} /> : null}
      {status.error ? (
        <p className="mt-3 text-caption text-ink-3">
          Couldn’t refresh the status{isApiError(status.error) && status.error.correlationId ? ` (reference ${status.error.correlationId})` : ''}. Showing the last known state.
        </p>
      ) : null}
      <span className="sr-only" aria-live="polite">
        {isLive && !reading ? `${title} is live on ${mp}` : ''}
      </span>
    </Page>
  )
}

/**
 * The way to the open problem. Its alert on Monitoring has the reason, the dates and the listing's other
 * open alerts. `ownPage`: "cannot be bought" with no reason named keeps its issue page, which has the stock
 * steps, and a barcode that was not sent has no alert there; so has a brand without monitoring. `notAsSent`: both sides are further down this very page.
 */
function ProblemLink({ listingId, marketplace, issueId, notAsSent, ownPage }: { listingId: string; marketplace: string; issueId: string; notAsSent: boolean; ownPage: boolean }) {
  const monitoring = useMonitoringEnabled()
  const { absent } = useListingSent(listingId, marketplace)
  if (notAsSent && !absent)
    return (
      <Button variant="warn" className="max-sm:min-h-11!" onClick={goToSent}>
        See both side by side
      </Button>
    )
  return (
    <Button variant="warn" className="max-sm:min-h-11!" asChild>
      {monitoring && !ownPage ? (
        <Link to="/monitoring" search={{ listing: listingId, alert: issueId }} data-testid="live-see-issue">
          See the problem
        </Link>
      ) : (
        <Link to="/issues/$issueId" params={{ issueId }} search={{ listing: listingId }} data-testid="live-see-issue">
          See the issue
        </Link>
      )}
    </Button>
  )
}

/**
 * SI11: the resolution read, Amazon only. Nothing when the backend has no route or nothing to say.
 * `inDoubt`: the hero does not say a plain "live", so this card does not either. `told`: nor that it is
 * on the marketplace.
 */
function WhatKuinnDid({ listing, marketplaceState, inDoubt, told }: { listing: ListingDetail; marketplaceState: ListingDetail['marketplace_state']; inDoubt: boolean; told: boolean }) {
  const amazon = listing.marketplace === 'amazon'
  const q = useListingResolution(listing.id, { enabled: amazon })
  const { paused } = usePublishGate(listing.marketplace)
  const can = useCan()
  const ownApproval = useOwnerMayApproveOwn()
  if (!amazon) return null
  if (q.isPending) return <ResolutionSkeleton />
  if (!q.data || !hasResolution(q.data)) return null
  // The same (fresher) state the hero uses, so the two cards never disagree after a status check.
  const view = resolutionView(q.data, { marketplace: listing.marketplace, marketplaceState, inDoubt, told, needsYou: needsYourInfo(listing), canAnswer: can('product:import'), canEdit: can('listing:edit'), publishingPaused: paused, ownApproval })
  return (
    <ResolutionCard
      view={view}
      marketplace={listing.marketplace}
      action={
        view.action.kind === 'none' ? null : (
          <ResolutionActionLink
            action={view.action}
            listingId={listing.id}
            marketplace={listing.marketplace}
            productId={can(OP_ACTION['PATCH /products/{product_id}']) ? listing.product_id : null}
          />
        )
      }
    />
  )
}

/** "How this listing was written": only what the version and history prove. */
function AgentDid({ listing }: { listing: ListingDetail }) {
  const history = useListingHistory(listing.id)
  const versions = useListingVersions(listing.id)
  const current = versions.rows.find((x) => x.id === listing.current_version_id)
  const c = listing.content
  const v = listing.validation
  const approved = history.rows.find((e) => e.action === 'listing.approved')
  const edits = history.rows.filter((e) => e.action === 'listing.edited').length
  const regen = history.rows.filter((e) => e.action === 'listing.regenerate_requested' || (e.action === 'listing.rejected' && e.after?.['status'] === 'generating')).length
  // An unread or half-read history proves no writer, so the line then names none.
  const author = versionAuthor(current) ?? (history.error ? 'unknown' : contentAuthor(history.rows, !history.hasNextPage))
  const adopted = broughtIn(history.rows)
  const firstText = adopted ? `The first text came from your ${mpName(listing.marketplace)} listing` : !history.error && !history.hasNextPage ? 'Kuinn wrote the first draft' : null
  const last = (who: string) => [firstText, `${who} made the last change to this text`].filter(Boolean).join('. ')
  const items: { text: string; tone: DotTone }[] = []
  let writer = firstText
  if (author === 'team') writer = last('Your team')
  // A fix by Kuinn after an edit: part of the text is still the team's.
  else if (current?.written_by === 'kuinn' && current.version > 1 && (edits || !firstText || adopted)) writer = last('Kuinn')
  else if (author === 'agent' && c && firstText && !adopted) writer = `Kuinn wrote the title, ${plural(c.content.bullets.length, 'key feature')} and the description`
  if (c && writer) items.push({ tone: 'ok', text: writer })
  if (c?.keywords?.search_terms?.length) items.push({ tone: 'ok', text: `${adopted ? 'Has' : 'Chose'} ${plural(c.keywords.search_terms.length, 'search term')}` })
  if (v && v.listing_version_id === listing.current_version_id)
    items.push(
      v.passed
        ? { tone: 'ok', text: 'Passed Kuinn’s own checks on this version' }
        : { tone: 'need', text: `Found ${plural(v.blocking_count, 'blocking issue')} on this version` },
    )
  if (regen) items.push({ tone: 'ok', text: `Rewrote it ${regen === 1 ? 'once' : `${regen} times`} after feedback` })
  if (edits) items.push({ tone: 'ok', text: `Kept ${plural(edits, 'edit')} made by your team` })
  const removed = c?.claims?.filter((cl) => cl.status === 'removed').length ?? 0
  if (removed) items.push({ tone: 'ok', text: `Left out ${plural(removed, 'claim')} it could not back up` })
  if (approved) items.push({ tone: 'ok', text: `Waited for approval (approved ${clock(approved.occurred_at)})` })
  return (
    <LaCard data-testid="agent-did">
      <h3 className="text-h3 text-ink">How this listing was written</h3>
      {history.isPending || versions.isPending ? (
        <div className="mt-4 flex flex-col gap-2" aria-hidden>
          <Skeleton className="h-4" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      ) : items.length ? (
        <Timeline className="mt-4" label="How this listing was written">
          {items.map((t) => (
            <TimelineItem key={t.text} tone={t.tone}>
              <span className="text-ink">{t.text}</span>
            </TimelineItem>
          ))}
        </Timeline>
      ) : (
        <p className="mt-3 text-small text-ink-2">Nothing recorded yet.</p>
      )}
    </LaCard>
  )
}
