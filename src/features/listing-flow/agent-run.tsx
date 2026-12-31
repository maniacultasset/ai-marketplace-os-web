/**
 * 12 Agent run (/runs/$runId). A "run" is one listing job: the backend has no product-run API, so
 * the run id is the job id (GET /jobs/{id}) and everything else hangs off its listing:
 *   - Progress: run-steps.ts from the job stage and the listing status (never a fake bar);
 *   - Marketplaces: the product's listings (GET /listings?product_id=), the job's progress_pct on
 *     its own lane; supported marketplaces with no listing offer "Write for <marketplace>";
 *   - History: GET /listings/{id}/history plus the job's own start and finish.
 * Pause has no API and is not shown.
 */
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { isApiError, isNotFound } from '@/api/errors'
import { useIntentKey } from '@/api/idempotency'
import type { JobEnvelope } from '@/api/types'
import { Page } from '@/components/app/page-header'
import {
  Banner,
  CardHead,
  LaCard,
  MarketplaceTile,
  ProgressBar,
  Segmented,
  StatusChip,
  SUPPORTED_MARKETPLACES,
} from '@/components/la'
import { ErrorState } from '@/components/states/error-state'
import { NotFound } from '@/components/states/not-found'
import { ReferenceId } from '@/components/states/reference-id'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  invalidateListingWork,
  useCancelJob,
  useListing,
  useListingHistory,
  useListingSubmissions,
  usePublishListings,
  useRegenerateListing,
  useRetryFields,
} from '@/features/listings/api'
import { rememberJob } from '@/features/listings/job-memory'
import { stoppedSend, type StoppedSend } from '@/features/listings/stopped-send'
import {
  historyLabel,
  historyReason,
  JOB_KIND_LABEL,
  listingActions,
  publishItems,
  sentence,
  STATUS_META,
  summarizeBatch,
  type AuditEvent,
  type BatchItemResult,
  type Listing,
  type ListingActions,
  type ListingDetail,
} from '@/features/listings/model'
import { formatDuration } from '@/features/imports/format'
import { useProduct } from '@/features/products/api'
import { useJobPolling } from '@/hooks/use-job-polling'
import { useMe } from '@/lib/auth'
import { listingChip, needsYourInfo, onlyWaitsForFormat, STATUS_WORD, waitingLine, waitsForFormat } from '@/lib/listing-chip'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useKeys } from '@/lib/query-keys'
import { GoToPhotos, useSayNotStarted } from '@/features/products/photo-clash-link'
import { toast, toastError } from '@/lib/toast'
import { useListingResolution, useProductListings } from './api'
import { clock, DRAFT_HINT, mpName } from './format'
import { ListOnButton } from './list-on'
import { liveProof } from './proof'
import { useChipContext, usePublishGate } from './publishing'
import { resolutionAction } from './resolution-model'
import { ResolutionActionLink } from './resolution-timeline'
import { runIsActive, runSteps } from './run-steps'
import { StoppedSendText } from './stopped-send-banner'
import { ActionButton, CardSkeleton, HeadSkeleton, ScreenHead, stepTone, Timeline, TimelineItem, type DotTone } from './ui'
import { STICKY_ASIDE } from '@/components/app/split-layout'

export function AgentRun({ runId }: { runId: string }) {
  const keys = useKeys()
  const qc = useQueryClient()
  const job = useJobPolling(runId, {
    onTerminal: (j) => {
      if (j.listing_id) invalidateListingWork(qc, keys, [j.listing_id])
    },
  })

  if (job.isPending)
    return (
      <Page>
        <RunSkeleton />
      </Page>
    )
  if (job.error && !job.data) {
    if (isNotFound(job.error) || job.error.status === 422)
      return (
        <Page>
          <NotFound title="Run not found" description="There is no run with this ID in this brand." backTo="/products" backLabel="Back to products" />
        </Page>
      )
    return (
      <Page>
        <LaCard>
          <ErrorState error={job.error} title="Couldn’t load this run" onRetry={() => void job.refetch()} />
        </LaCard>
      </Page>
    )
  }
  const envelope = job.data!
  if (!envelope.listing_id)
    return (
      <Page>
        <NotFound
          title="This job is not a listing run"
          description="Open it on the job page to see its status and result."
          backTo={`/jobs/${envelope.job_id}`}
          backLabel="Open the job"
        />
      </Page>
    )
  return (
    <RunBody
      job={envelope}
      listingId={envelope.listing_id}
      waiting={job.isWaitingForWorker}
      waitingForSlot={job.isWaitingForSlot}
      rateLimitedFor={job.rateLimitedFor}
    />
  )
}

function RunSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the run">
      <HeadSkeleton />
      <div className="grid gap-4 lg:grid-cols-[270px_minmax(0,1fr)]">
        <CardSkeleton lines={6} />
        <div className="flex flex-col gap-4">
          <CardSkeleton lines={3} />
          <CardSkeleton lines={3} />
        </div>
      </div>
    </div>
  )
}

function RunBody({
  job,
  listingId,
  waiting,
  waitingForSlot,
  rateLimitedFor,
}: {
  job: JobEnvelope
  listingId: string
  waiting: boolean
  waitingForSlot: boolean
  rateLimitedFor: number | null
}) {
  const can = useCan()
  const listingQ = useListing(listingId)
  const listing = listingQ.data?.data
  const product = useProduct(listing?.product_id)
  const siblings = useProductListings(listing?.product_id)
  const cancel = useCancelJob()
  const cancelKey = useIntentKey()
  const subs = useListingSubmissions(listingId, listing?.status === 'published')
  // Amazon publishing switched off: no Publish or retry, and an approved listing reads as paused.
  const { paused: publishingPaused } = usePublishGate(listing?.marketplace ?? '')
  const chipCtx = useChipContext()

  const validation = listing?.validation && listing.validation.listing_version_id === listing.current_version_id ? listing.validation : null
  // Same proof rule as the Live screen: the marketplace's word alone does not finish the run.
  const proof = listing && listing.marketplace_state === 'live' ? liveProof(listing, null, subs.rows) : null
  const runInput = {
    job,
    listing,
    validation: validation ? { blocking: validation.blocking_count, warnings: validation.warning_count } : null,
    liveConfirmed: proof?.state === 'live',
    updated: !!proof?.updated,
    publishingPaused,
  }
  const steps = runSteps(runInput)
  const active = runIsActive(runInput)
  const jobActive = job.status === 'queued' || job.status === 'running'
  // The listing waits for the seller: the same next step as Review and Live leads the header.
  const needsSeller = !!listing && !active && listing.marketplace === 'amazon' && needsYourInfo(listing)
  const resolution = useListingResolution(listingId, { enabled: needsSeller })

  if (listingQ.isPending)
    return (
      <Page>
        <RunSkeleton />
      </Page>
    )
  if (listingQ.error || !listing)
    return (
      <Page>
        <LaCard>
          <ErrorState error={listingQ.error} title="Couldn’t load the listing for this run" onRetry={() => void listingQ.refetch()} />
        </LaCard>
      </Page>
    )

  const p = product.data
  const chip = active ? { status: 'working' as const, label: runWord(listing, job) } : listingChip(listing, chipCtx)
  const jobFailed = job.status === 'failed' || job.status === 'dead_letter'
  const stopped = stoppedSend(job, listing.marketplace)
  const ready = !active && (listing.status === 'validated' || listing.status === 'needs_review' || onlyWaitsForFormat(listing))
  const next = needsSeller && resolution.data ? resolutionAction(resolution.data) : null
  const canEditProduct = can(OP_ACTION['PATCH /products/{product_id}'])
  // Only a step with a link of its own leads: an answer is an operator's, the barcode needs the product.
  const step = !next || next.kind === 'none' || (next.kind === 'answer' && !can('product:import')) || ((next.kind === 'edit_identifier' || next.kind === 'recategorize') && !canEditProduct) ? null : next
  const sub = [
    p?.sku,
    mpName(listing.marketplace),
    jobWord(job),
    `started ${clock(job.started_at ?? job.queued_at)}`,
    job.attempt > 1 ? `attempt ${job.attempt} of ${job.max_attempts}` : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <Page>
      <ScreenHead
        // null renders a title-shaped skeleton in place of the heading until the product arrives.
        title={p ? p.title : product.isPending ? null : 'Untitled product'}
        sub={sub}
        right={
          <>
            <StatusChip status={chip.status}>{chip.label}</StatusChip>
            {job.status === 'queued' && can('listing:generate') ? (
              <Button
                variant="ghost"
                disabled={cancel.isPending}
                onClick={() =>
                  cancel.mutate(
                    { jobId: job.job_id, key: cancelKey.get() },
                    {
                      onSuccess: () => cancelKey.reset(),
                      // A network failure keeps the key, so a retry replays the same request.
                      onError: (e) => {
                        if (isApiError(e) && !e.isNetwork) cancelKey.reset()
                      },
                    },
                  )
                }
              >
                {cancel.isPending ? 'Cancelling…' : 'Cancel'}
              </Button>
            ) : null}
            {step ? (
              <ResolutionActionLink action={step} listingId={listingId} marketplace={listing.marketplace} productId={canEditProduct ? listing.product_id : null} lead />
            ) : null}
            {needsSeller && resolution.isPending ? (
              <Skeleton className="h-9 w-40 rounded-control" />
            ) : ready ? (
              <Button asChild variant={step ? 'secondary' : 'primary'} data-testid="run-review">
                <Link to="/listings/$listingId/review" params={{ listingId }}>
                  {waitsForFormat(listing) ? 'Review the draft' : 'Review and approve'}
                </Link>
              </Button>
            ) : jobFailed ? (
              <FailedJobAction job={job} listing={listing} size="md" variant={step ? 'secondary' : 'primary'} />
            ) : null}
          </>
        }
      />

      <div className="mb-4 flex flex-col gap-3 empty:hidden">
        {waitingForSlot ? (
          <Banner tone="neutral" role="status" className="animate-page-in" title="Waiting for a free slot" data-testid="waiting-for-slot">
            Kuinn is already writing as many listings as your brand can have at once. It starts this one as a slot frees up. You can leave this page.
          </Banner>
        ) : null}
        {waiting ? (
          <Banner tone="neutral" role="status" className="animate-page-in" title="Waiting to start">
            It starts on its own. You can leave this page.
          </Banner>
        ) : null}
        {rateLimitedFor != null ? (
          <Banner tone="attention" role="status" className="animate-page-in">
            Too many requests. Checking again in {rateLimitedFor}&nbsp;s.
          </Banner>
        ) : null}
        {jobFailed ? (
          <Banner tone="danger" role="alert" className="animate-page-in" title={stopped ? `${stopped.title}.` : `${JOB_KIND_LABEL[job.kind] ?? 'The job'} failed.`}>
            {stopped ? <StoppedSendText stopped={stopped} /> : <span className="block">{job.error?.errors?.[0]?.message ?? 'Kuinn stopped before it finished.'}</span>}
            {job.error?.error_code === 'IMAGE_NON_COMPLIANT' && job.kind === 'listing_generate' && listing ? <GoToPhotos productId={listing.product_id} /> : null}
            <ReferenceId id={job.error?.request_id ?? job.request_id} className="mt-1" />
          </Banner>
        ) : null}
        {ready || (!active && waitsForFormat(listing)) ? (
          <Banner tone="info" icon="eye" role="status" className="animate-page-in">
            {waitsForFormat(listing) ? waitingLine(listing.marketplace) : 'Nothing is sent until a person approves it.'}
          </Banner>
        ) : null}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[270px_minmax(0,1fr)]">
        <div className={STICKY_ASIDE}>
          <LaCard data-testid="run-progress">
            <h3 className="text-h3 text-ink">Progress</h3>
            <Timeline className="mt-4" label="Progress">
              {steps.map((s) => (
                <TimelineItem
                  key={s.id}
                  tone={stepTone(s.state)}
                  meta={s.state === 'now' && jobActive ? <NowMeta sub={s.sub} since={job.started_at ?? job.queued_at} /> : s.sub}
                  className={s.state === 'todo' ? 'text-ink-3' : undefined}
                >
                  <span data-step={s.id} data-state={s.state} className={s.state === 'todo' ? '' : 'font-bold text-ink'}>
                    {s.label}
                  </span>
                </TimelineItem>
              ))}
            </Timeline>
          </LaCard>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <LaCard data-testid="run-marketplaces">
            <h3 className="text-h3 text-ink">Marketplaces</h3>
            {siblings.isPending ? (
              <ul className="@container m-0 mt-4 flex list-none flex-col p-0" aria-hidden>
                {[0, 1].map((i) => (
                  <li key={i} className={LANE_ROW}>
                    <Skeleton className="size-9 rounded-tile" />
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <Skeleton className="h-4 w-24" />
                      <Skeleton className="h-3 w-40" />
                    </div>
                    <Skeleton className="h-6 w-20 rounded-full" />
                  </li>
                ))}
              </ul>
            ) : siblings.error ? (
              <ErrorState error={siblings.error} compact title="Couldn’t load the marketplaces" onRetry={() => void siblings.refetch()} />
            ) : (
              <Lanes
                productId={listing.product_id}
                // The run's own listing is the fresher read (it re-reads while busy), so the lane
                // always agrees with the header.
                listings={(siblings.rows.length ? siblings.rows : [listing]).map((l) => (l.id === listing.id ? listing : l))}
                runListingId={listingId}
                headerReview={ready}
                job={job}
                active={active}
              />
            )}
          </LaCard>
          <AgentLog listingId={listingId} job={job} />
        </div>
      </div>
    </Page>
  )
}

/* ---------------------------------------------------------------------------------------------- */

/**
 * The step sub plus the job's real elapsed time ("Writing the title… · 42s"). It ticks once a
 * second only while it is mounted, which is only while the job is queued or running.
 */
function NowMeta({ sub, since }: { sub?: string; since: string | null | undefined }) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [])
  const elapsed = formatDuration(since)
  return (
    <span className="tabular-nums">
      {[sub, elapsed].filter(Boolean).join(' · ')}
    </span>
  )
}

/* ---------------------------------------------------------------------------------------------- */

/**
 * The way out of a failed job depends on what failed. A failed generation is generated again. A
 * failed publish keeps the approved content: retry the fields the marketplace refused, or publish
 * again (both POST with Idempotency-Key and open the new run). With nothing sent there is no refused
 * field, so it is sent again, unless the version has nothing new: that would stop again. A failed status check changes
 * nothing on the listing, so it points to the status page, where "Check status now" lives.
 */
export function failedJobRemedy(
  kind: string,
  actions: Pick<ListingActions, 'retryFields' | 'publish' | 'regenerate'>,
  stopped: Pick<StoppedSend, 'nothingNew'> | null = null,
): 'regenerate' | 'retry-fields' | 'publish' | 'status' | null {
  if (kind === 'listing_generate') return actions.regenerate.show ? 'regenerate' : null
  if (kind === 'listing_publish') {
    if (stopped?.nothingNew) return 'status'
    if (actions.retryFields.show && !(stopped && actions.publish.show)) return 'retry-fields'
    if (actions.publish.show) return 'publish'
    return 'status'
  }
  if (kind === 'listing_status_sync') return 'status'
  return null
}

function FailedJobAction({
  job,
  listing,
  size = 'sm',
  variant = 'secondary',
}: {
  job: JobEnvelope
  listing: ListingDetail
  size?: 'sm' | 'md'
  variant?: 'primary' | 'secondary'
}) {
  const can = useCan()
  const navigate = useNavigate()
  const regenerate = useRegenerateListing(listing.id)
  const regenKey = useIntentKey()
  const sayNotStarted = useSayNotStarted()
  const retry = useRetryFields(listing.id)
  const retryKey = useIntentKey()
  const publish = usePublishListings()
  const publishKey = useIntentKey()
  const { publishBuilt } = usePublishGate(listing.marketplace)
  const actions = listingActions({ listing, validation: listing.validation, can, publishBuilt })
  const remedy = failedJobRemedy(job.kind, actions, stoppedSend(job, listing.marketplace))
  const mp = mpName(listing.marketplace)

  const open = (jobId: string) => {
    rememberJob(listing.id, jobId)
    void navigate({ to: '/runs/$runId', params: { runId: jobId } })
  }
  // A network failure keeps the key, so a retry replays the same request.
  const keepOnNetwork = (key: { reset: () => void }) => (e: unknown) => {
    if (isApiError(e) && !e.isNetwork) key.reset()
  }

  switch (remedy) {
    case 'regenerate':
      return (
        <ActionButton
          state={actions.regenerate}
          size={size}
          variant={variant}
          disabled={regenerate.isPending}
          onClick={() =>
            regenerate.mutate(
              { instructions: null, key: regenKey.get() },
              {
                onSuccess: (a) => {
                  regenKey.reset()
                  open(a.job_id)
                },
                onError: (e) => {
                  keepOnNetwork(regenKey)(e)
                  sayNotStarted(e, 'Kuinn couldn’t start writing', listing.product_id)
                },
              },
            )
          }
        >
          {regenerate.isPending ? 'Starting…' : 'Write again'}
        </ActionButton>
      )
    case 'retry-fields':
      return (
        <ActionButton
          state={actions.retryFields}
          size={size}
          variant={variant}
          disabled={retry.isPending}
          onClick={() =>
            retry.mutate(retryKey.get(), {
              onSuccess: (a) => {
                retryKey.reset()
                open(a.job_id)
              },
              onError: keepOnNetwork(retryKey),
            })
          }
        >
          {retry.isPending ? 'Retrying…' : 'Retry the refused fields'}
        </ActionButton>
      )
    case 'publish':
      return (
        <ActionButton
          state={actions.publish}
          className="max-sm:min-h-11!"
          size={size}
          variant={variant}
          disabled={publish.isPending}
          onClick={() =>
            publish.mutate(
              { items: publishItems([listing]), key: publishKey.get() },
              {
                onSuccess: (res) => {
                  publishKey.reset()
                  const out = summarizeBatch(res)
                  const ok: BatchItemResult | undefined = out.ok[0]
                  if (ok?.job_id) open(ok.job_id)
                  else if (out.failed[0]) {
                    const f = out.failed[0]
                    toast.error(`Couldn’t send to ${mp}`, { description: `${f.message}${f.requestId ? ` Reference: ${f.requestId}` : ''}` })
                  }
                },
                onError: (e) => {
                  keepOnNetwork(publishKey)(e)
                  toastError(e, 'Couldn’t send it')
                },
              },
            )
          }
        >
          {publish.isPending ? 'Sending…' : actions.publish.label}
        </ActionButton>
      )
    case 'status':
      return (
        <Button size={size} variant="secondary" asChild>
          <Link to="/listings/$listingId/live" params={{ listingId: listing.id }}>
            Open the status
          </Link>
        </Button>
      )
    default:
      return null
  }
}

/* ---------------------------------------------------------------------------------------------- */

/** What a run at work is doing, in the status words every other screen uses. */
export const runWord = (l: Pick<Listing, 'status'>, job: Pick<JobEnvelope, 'kind'>): string =>
  l.status === 'publishing' || (job.kind === 'listing_publish' && l.status !== 'generating')
    ? STATUS_WORD.sending
    : l.status === 'generating' || job.kind === 'listing_generate'
      ? STATUS_WORD.writing
      : 'Working'

/** The run by name: what it does while it works, what it did once it ended. */
export function jobWord(job: Pick<JobEnvelope, 'kind' | 'status'>): string {
  const name = JOB_KIND_LABEL[job.kind] ?? sentence(job.kind)
  if (job.kind !== 'listing_generate' && job.kind !== 'listing_publish') return name
  if (job.status === 'succeeded') return job.kind === 'listing_publish' ? 'Sent' : 'Written'
  if (job.status === 'failed' || job.status === 'dead_letter') return `${name} failed`
  if (job.status === 'cancelled') return `${name} cancelled`
  return job.status === 'partial' ? `${name} finished with problems` : name
}

function laneSub(l: Listing, run: boolean, job: JobEnvelope): string {
  const at = clock(l.status_changed_at)
  if (run && job.status === 'queued' && job.waiting_for_slot) return 'Waiting for a free slot'
  if (run && (job.status === 'queued' || job.status === 'running')) return `${JOB_KIND_LABEL[job.kind] ?? 'Working'} · attempt ${job.attempt}`
  if (l.status === 'published') return `Sent · ${at}`
  // The chip beside it says how much there is to fix.
  if (needsYourInfo(l) || onlyWaitsForFormat(l)) return at
  return `${STATUS_META[l.status].label} · ${at}`
}

/** `quiet`: the header already shows "Review and approve" for this listing, so one primary only. */
function LaneAction({ l, quiet = false }: { l: Listing; quiet?: boolean }) {
  const params = { listingId: l.id }
  if (l.status === 'validated' || l.status === 'needs_review')
    return (
      <Button size="sm" variant={quiet ? 'secondary' : 'primary'} asChild>
        <Link to="/listings/$listingId/review" params={params}>
          Review
        </Link>
      </Button>
    )
  if (l.status === 'published' || l.status === 'approved' || l.status === 'publishing')
    return (
      <Button size="sm" variant="secondary" asChild>
        <Link to="/listings/$listingId/live" params={params}>
          {l.marketplace_state === 'live' ? 'See proof' : 'Status'}
        </Link>
      </Button>
    )
  if (l.status === 'blocked' || l.status === 'failed')
    return (
      <Button size="sm" variant="warn" asChild>
        <Link to="/listings/$listingId/mapping" params={params}>
          See the checks
        </Link>
      </Button>
    )
  return null
}

/** One row shape for every lane, listed or not, so the edges and the first row's top line up. */
const LANE_ROW = 'flex min-h-[72px] flex-wrap items-center gap-3 border-b border-line py-3.5 @min-[30rem]:flex-nowrap first:pt-0 last:border-b-0 last:pb-0'
/**
 * Chip and action in a fixed grid: chips end on the same line across lanes and an empty action
 * cell keeps its width. The action column fits the longest label, "Write for Flipkart".
 */
const LANE_TRAIL = 'ml-auto grid shrink-0 grid-cols-[auto_9rem] items-center justify-items-end gap-3'

function Lanes({
  productId,
  listings,
  runListingId,
  job,
  active,
  headerReview,
}: {
  productId: string
  listings: readonly Listing[]
  runListingId: string
  job: JobEnvelope
  active: boolean
  /** The page header shows "Review and approve" for the run's listing. */
  headerReview: boolean
}) {
  const missing = SUPPORTED_MARKETPLACES.filter((m) => !listings.some((l) => l.marketplace === m.id))
  const chipCtx = useChipContext()
  return (
    <ul className="@container m-0 mt-4 flex list-none flex-col p-0">
      {listings.map((l) => {
        const run = l.id === runListingId
        const chip = run && active ? { status: 'working' as const, label: runWord(l, job) } : listingChip(l, chipCtx)
        return (
          <li key={l.id} data-lane={l.marketplace} className={LANE_ROW}>
            <MarketplaceTile id={l.marketplace} />
            <div className="min-w-0 flex-1 basis-[calc(100%-60px)] @min-[30rem]:basis-0">
              <b className="font-semibold text-ink">{mpName(l.marketplace)}</b>
              <div className="text-caption text-ink-3">{laneSub(l, run, job)}</div>
              {run && active && job.kind === 'listing_generate' ? (
                <ProgressBar className="mt-2" value={job.progress_pct / 100} label={`${mpName(l.marketplace)} progress`} />
              ) : null}
            </div>
            <div className={LANE_TRAIL}>
              <StatusChip status={chip.status}>{chip.label}</StatusChip>
              <LaneAction l={l} quiet={run && headerReview} />
            </div>
          </li>
        )
      })}
      {missing.map((m) => (
        <li key={m.id} data-lane={m.id} className={LANE_ROW}>
          <MarketplaceTile id={m.id} />
          <div className="min-w-0 flex-1 basis-[calc(100%-60px)] @min-[30rem]:basis-0">
            <b className="font-semibold text-ink">{m.name}</b>
            <div className="text-caption text-ink-3">Not listed yet. Uses the same product record. {DRAFT_HINT}</div>
          </div>
          <div className={LANE_TRAIL}>
            <StatusChip status="not-listed" />
            <ListOnButton productId={productId} marketplace={m.id as 'amazon' | 'flipkart'} size="sm" variant="secondary" />
          </div>
        </li>
      ))}
    </ul>
  )
}

/* ---------------------------------------------------------------------------------------------- */

type LogFilter = 'all' | 'changes' | 'reviews'

const CHANGE_ACTIONS = new Set(['listing.edited', 'listing.regenerate_requested', 'listing.revalidated'])
const REVIEW_ACTIONS = new Set(['listing.approved', 'listing.self_approved', 'listing.approve_denied', 'listing.rejected', 'listing.publish_requested'])

interface LogEntry {
  id: string
  at: string
  tone: DotTone
  text: string
  kind: 'change' | 'review' | 'job'
}

export function eventTone(action: string): DotTone {
  if (action === 'listing.approve_denied' || action === 'listing.rejected') return 'need'
  return 'ok'
}

function actorPhrase(e: AuditEvent, meId: string | undefined): string {
  if (e.actor_type === 'system') return 'by Kuinn'
  if (e.actor_type === 'staff') return 'by support'
  if (e.actor_user_id && e.actor_user_id === meId) return 'by you'
  // Item 17: the API names a member of this brand; older backends do not.
  return e.actor_name?.trim() ? `by ${e.actor_name.trim()}` : 'by a teammate'
}

export function logEntries(events: readonly AuditEvent[], job: Pick<JobEnvelope, 'job_id' | 'kind' | 'status' | 'started_at' | 'finished_at' | 'error'>, meId?: string): LogEntry[] {
  const out: LogEntry[] = events.map((e) => {
    const reason = historyReason(e)
    return {
    id: e.id,
    at: e.occurred_at,
    tone: eventTone(e.action),
    text: `${historyLabel(e.action, e.review)} ${actorPhrase(e, meId)}.${reason ? ` ${e.action === 'listing.rejected' ? 'Reason: ' : ''}${/[.!?”]$/.test(reason) ? reason : `${reason}.`}` : ''}`,
    kind: CHANGE_ACTIONS.has(e.action) ? 'change' : REVIEW_ACTIONS.has(e.action) ? 'review' : 'change',
    }
  })
  const name = JOB_KIND_LABEL[job.kind] ?? sentence(job.kind)
  if (job.started_at) out.push({ id: `${job.job_id}:start`, at: job.started_at, tone: 'ok', text: `${name} started.`, kind: 'job' })
  if (job.finished_at) {
    const ok = job.status === 'succeeded'
    out.push({
      id: `${job.job_id}:end`,
      at: job.finished_at,
      tone: ok ? 'ok' : job.status === 'partial' ? 'need' : 'bad',
      text: ok
        ? `${name} finished.`
        : `${name} ${job.status === 'cancelled' ? 'was cancelled' : job.status === 'partial' ? 'finished with problems' : 'failed'}.${job.error?.errors?.[0] ? ` ${job.error.errors[0].message}` : ''}`,
      kind: 'job',
    })
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
}

const LOG_SHOWN = 5

function AgentLog({ listingId, job }: { listingId: string; job: JobEnvelope }) {
  const me = useMe()
  const history = useListingHistory(listingId)
  const [filter, setFilter] = useState<LogFilter>('all')
  const entries = useMemo(() => logEntries(history.rows, job, me.data?.user_id), [history.rows, job, me.data?.user_id])
  const [showAll, setShowAll] = useState(false)
  const filtered = entries.filter((e) => filter === 'all' || (filter === 'changes' ? e.kind === 'change' || e.kind === 'job' : e.kind === 'review'))
  // Newest first: the latest few stay in view, the rest are one click away (sliced here, no new read).
  const shown = showAll ? filtered : filtered.slice(0, LOG_SHOWN)
  return (
    <LaCard data-testid="agent-log">
      <CardHead
        title="History"
        action={
          <Segmented<LogFilter>
            label="Show"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'All' },
              { value: 'changes', label: 'Changes' },
              { value: 'reviews', label: 'Reviews' },
            ]}
          />
        }
      />
      {history.isPending ? (
        <div className="mt-4 flex flex-col gap-3" aria-hidden>
          <Skeleton className="h-9" />
          <Skeleton className="h-9" />
        </div>
      ) : history.error ? (
        <ErrorState error={history.error} compact title="Couldn’t load the history" onRetry={() => void history.refetch()} />
      ) : shown.length === 0 ? (
        <p className="mt-4 text-small text-ink-2">Nothing here yet. Edits, approvals and rejections show up as they happen.</p>
      ) : (
        <Timeline className="mt-4" label="History">
          {shown.map((e) => (
            <TimelineItem key={e.id} tone={e.tone}>
              <span className="block text-caption text-ink-3">{clock(e.at)}</span>
              <span className="text-ink">{e.text}</span>
            </TimelineItem>
          ))}
        </Timeline>
      )}
      {filtered.length > LOG_SHOWN && !history.isPending && !history.error ? (
        <Button variant="ghost" size="sm" className="mt-2 mr-2" aria-expanded={showAll} onClick={() => setShowAll((o) => !o)}>
          {showAll ? 'Show the latest 5' : `Show all ${filtered.length}`}
        </Button>
      ) : null}
      {history.hasNextPage && (showAll || filtered.length <= LOG_SHOWN) ? (
        <Button variant="ghost" size="sm" className="mt-2" disabled={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>
          {history.isFetchingNextPage ? 'Loading…' : 'Load older entries'}
        </Button>
      ) : null}
    </LaCard>
  )
}
