/**
 * The server-side bulk draft run (V2 Week 1, FE-W1-03): live progress that resumes from the batch
 * id in the URL, then the partial-failure report ("180 drafted, 20 need attention"), each failed
 * row with its reason and next step, the CSV download and "Retry failed rows". A run stopped by the
 * day's AI allowance or an AI pause offers "Draft the remaining N" (nothing else continues it).
 */
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { describeError, isApiError } from '@/api/errors'
import { GoToPhotos } from '@/features/products/photo-clash-link'
import { useIntentKey } from '@/api/idempotency'
import { Banner, CardHead, Icon, LaCard, ProgressBar, StatusChip, UnavailableButton } from '@/components/la'
import { ErrorState } from '@/components/states/error-state'
import { ReferenceId } from '@/components/states/reference-id'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { AI_PAUSED_REASON, isAiPausedError } from '@/features/ai-credit/model'
import { useAiPaused } from '@/features/ai-credit/use-ai-paused'
import { useMe } from '@/lib/auth'
import { mpName } from '@/features/listing-flow/format'
import { toastError } from '@/lib/toast'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { cn } from '@/lib/utils'
import { downloadFailedCsv, useBatch, useFailedItems, useRetryFailed } from './api'
import { batchView, costText, type BatchView, type FailedItem } from './model'

const OUTCOME_CHIP: Record<BatchView['outcome'], { status: Parameters<typeof StatusChip>[0]['status']; label: string }> = {
  running: { status: 'working', label: 'Writing' },
  succeeded: { status: 'ready', label: 'Done' },
  partial: { status: 'needs-you', label: 'Partly done' },
  failed: { status: 'error', label: 'Not written' },
  stopped: { status: 'paused', label: 'Stopped' },
}

/** A run can end with no failed row and still leave rows undrafted because of their category: then it is not "Done". */
function outcomeChip(view: BatchView) {
  if (view.outcome !== 'succeeded' || !view.noCategory) return OUTCOME_CHIP[view.outcome]
  return view.drafted ? OUTCOME_CHIP.partial : { ...OUTCOME_CHIP.partial, label: 'Not written' }
}

function Count({ value, label, tone }: { value: number; label: string; tone?: 'success' | 'attention' }) {
  return (
    <div className="rounded-tile border border-line bg-surface px-3 py-2">
      <p className={cn('font-display text-h2 tabular-nums', tone === 'success' ? 'text-success' : tone === 'attention' ? 'text-attention' : 'text-ink')}>
        {value.toLocaleString('en-IN')}
      </p>
      <p className="text-small text-ink-2">{label}</p>
    </div>
  )
}

/** Sends the run's failed and waiting rows again (one idempotency key per intent). */
function useRetryRun(batchId: string, onRetried: (batchId: string) => void) {
  const retry = useRetryFailed(batchId)
  const intent = useIntentKey()
  const start = () =>
    retry.mutate(
      { key: intent.get() },
      {
        onSuccess: (out) => {
          intent.reset()
          onRetried(out.batch_id)
        },
        onError: (e) => {
          if (isApiError(e) && e.type === 'IDEMPOTENCY_KEY_REUSED') intent.reset()
        },
      },
    )
  return { retry, start }
}

/** Nothing for a role that can't start drafts; the honest unavailable state while AI is paused. */
function RetryButton({ label, testId, pending, onClick }: { label: string; testId: string; pending: boolean; onClick: () => void }) {
  const can = useCan()
  const aiPaused = useAiPaused()
  if (!can(OP_ACTION['POST /batches/{batch_id}/retry-failed'])) return null
  if (aiPaused) return <UnavailableButton reason={AI_PAUSED_REASON}>{label}</UnavailableButton>
  return (
    <Button size="sm" disabled={pending} data-testid={testId} onClick={onClick}>
      {pending ? <Spinner data-icon="inline-start" aria-hidden /> : <Icon name="refresh" size={16} />}
      {label}
    </Button>
  )
}

function FailedRows({ batchId, view, onRetried, filename }: { batchId: string; view: BatchView; onRetried: (batchId: string) => void; filename: string }) {
  const rows = useFailedItems(batchId, view.done && view.failed > 0)
  const { retry, start } = useRetryRun(batchId, onRetried)
  const [downloading, setDownloading] = useState(false)
  const list = rows.data?.rows ?? []

  const download = async () => {
    setDownloading(true)
    try {
      await downloadFailedCsv(batchId, filename)
    } catch (e) {
      toastError(e, 'Couldn’t download the failed rows')
    } finally {
      setDownloading(false)
    }
  }

  return (
    <LaCard pad="none" className="overflow-hidden" data-testid="failed-rows">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <CardHead title="Rows with no listing written" sub="Why, and what to do next." />
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => void download()} disabled={downloading} data-testid="failed-csv">
            {downloading ? <Spinner data-icon="inline-start" aria-hidden /> : <Icon name="download" size={16} />}
            Download CSV
          </Button>
          {/* A stopped run has one button for all of it ("Draft the remaining N", which sends these rows too). */}
          {view.outcome === 'stopped' ? null : (
            <RetryButton label="Retry failed rows" testId="retry-failed" pending={retry.isPending} onClick={start} />
          )}
        </div>
      </div>
      {retry.error ? (
        <div className="px-4 pb-4">
          <RunRefusal error={retry.error} title="The failed rows were not sent again" nothingLeft="There is nothing to retry: every failed row is already queued or fixed." />
        </div>
      ) : null}
      {rows.isPending ? (
        <div className="flex flex-col gap-2 border-t border-line p-4">
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-3/4" />
        </div>
      ) : rows.error ? (
        <ErrorState error={rows.error} compact onRetry={() => void rows.refetch()} />
      ) : (
        <div className="overflow-x-auto border-t border-line">
          {/* Below lg five columns leave no room for the reasons: the same rows, stacked. */}
          <ul className="lg:hidden" aria-label="Rows with no listing written">
            {list.map((r) => (
              <li key={r.item_id} className="border-t border-line px-4 py-3 text-small first:border-t-0" data-testid="failed-row-stacked">
                <p className="font-semibold [overflow-wrap:anywhere] text-ink">
                  {/* The item number tells two rows without a SKU apart. */}
                  Item {r.position + 1} · {r.sku ?? 'No SKU'} · {mpName(r.marketplace)}
                </p>
                <p className="mt-0.5 [overflow-wrap:anywhere] text-ink">{r.reason}</p>
                <p className="mt-0.5 [overflow-wrap:anywhere] text-ink-2">
                  Next step: {r.next_step} {photoWay(r)}
                </p>
                {r.retryable ? <p className="mt-0.5 text-caption text-ink-3">Temporary: tried {r.attempts} times.</p> : null}
              </li>
            ))}
          </ul>
          <table className="hidden w-full text-small lg:table" aria-label="Rows with no listing written">
            <thead>
              <tr className="h-[38px] bg-sunken text-left text-caption font-bold text-ink-2">
                {/* `position` is the item's place in this drafting run (one item per product and
                    marketplace), not the file's row number: "Row 2" pointed at the wrong line. */}
                <th className="w-14 px-4">
                  Item<span className="sr-only"> in this run</span>
                </th>
                <th className="px-2">SKU</th>
                <th className="px-2">Marketplace</th>
                <th className="px-4">Why</th>
                <th className="px-4">Next step</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.item_id} className="border-t border-line align-top" data-testid="failed-row">
                  <td className="px-4 py-3 tabular-nums">{r.position + 1}</td>
                  <td className="px-2 py-3">{r.sku ?? <span className="text-ink-3">No SKU</span>}</td>
                  <td className="px-2 py-3">{mpName(r.marketplace)}</td>
                  <td className="px-4 py-3 text-ink">
                    {r.reason}
                    {r.retryable ? <span className="block text-caption text-ink-3">Temporary: tried {r.attempts} times.</span> : null}
                  </td>
                  <td className="px-4 py-3 text-ink-2">
                    {r.next_step} {photoWay(r)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.data?.truncated ? <p className="border-t border-line px-4 py-3 text-small text-ink-2">More rows are in the CSV.</p> : null}
        </div>
      )}
    </LaCard>
  )
}

/** The front photo and the details of this row do not agree: the way to its question. */
const photoWay = (r: Pick<FailedItem, 'error_code' | 'product_id'>) => (r.error_code === 'IMAGE_NON_COMPLIANT' ? <GoToPhotos productId={r.product_id} /> : null)

/**
 * A bulk run that did not start. Expected states (nothing left, another run going, today's
 * allowance used, AI paused) read calm; anything else is a real fault.
 */
export function RunRefusal({ error, title, nothingLeft }: { error: unknown; title: string; nothingLeft: string }) {
  const calm = !isApiError(error)
    ? null
    : error.type === 'INVALID_STATUS_TRANSITION'
      ? nothingLeft
      : error.type === 'RATE_LIMITED'
        ? 'Another bulk run is going for this brand. It carries on by itself; start this one when it ends.'
        : error.type === 'BUDGET_EXCEEDED'
          ? error.message || 'Today’s AI allowance for this brand is used. It resets at 5:30 am IST.'
          : isAiPausedError(error)
            ? AI_PAUSED_REASON
            : null
  if (calm)
    return (
      <Banner tone="attention" role="status" title={title} data-testid="run-refusal-calm">
        <p>{calm}</p>
      </Banner>
    )
  return (
    <Banner tone="danger" role="alert" title={title}>
      <p>{describeError(error)}</p>
      {isApiError(error) ? <ReferenceId id={error.correlationId} /> : null}
    </Banner>
  )
}

/** Shown only when the run's outcome changes, so a screen reader is not told every 3 s poll. */
function announcement(view: BatchView): string {
  return view.outcome === 'running' ? 'Kuinn is writing on the server.' : view.headline
}

export function BatchProgress({ batchId, onRetried, filename = 'failed-rows.csv' }: { batchId: string; onRetried: (batchId: string) => void; filename?: string }) {
  const q = useBatch(batchId)
  const { retry, start } = useRetryRun(batchId, onRetried)
  const mayRetry = useCan()(OP_ACTION['POST /batches/{batch_id}/retry-failed'])
  const isOwner = useMe().data?.role === 'owner'
  if (q.isPending)
    return (
      <LaCard aria-busy="true" className="mt-4">
        <Skeleton className="h-6 w-56" />
        <Skeleton className="mt-3 h-1.5 w-full" />
      </LaCard>
    )
  if (q.error)
    return (
      <LaCard pad="none" className="mt-4">
        <ErrorState error={q.error} title="Couldn’t read this run" onRetry={() => void q.refetch()} />
      </LaCard>
    )
  const b = q.data
  const view = batchView(b)
  const chip = outcomeChip(view)
  const stopped = view.outcome === 'stopped' && view.waiting > 0
  // The AI cost is for the owner only until it is a product decision for sellers (plan 2.9).
  const cost = isOwner ? costText(b.items?.cost_usd) : null
  return (
    <div className="mt-4 flex flex-col gap-4" data-testid="batch-progress" data-outcome={view.outcome}>
      <LaCard>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-h3 text-ink">{view.headline}</h3>
            <p className="sr-only" role="status">
              {announcement(view)}
            </p>
            <p className="mt-0.5 text-small text-ink-2">{view.line}</p>
          </div>
          <StatusChip status={chip.status}>{chip.label}</StatusChip>
        </div>
        <ProgressBar value={view.progress} tone={view.outcome === 'succeeded' && !view.noCategory ? 'success' : 'brand'} label="Writing progress" className="mt-4" />
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {/* The four counts add up to the run's rows: a blocked draft counts once, under attention. */}
          <Count value={view.ready} label={view.blocked ? 'ready for review' : 'written'} tone="success" />
          <Count value={view.waiting} label={stopped ? 'waiting' : 'queued or being written'} />
          <Count value={view.needsAttention} label={view.needsAttention === 1 ? 'needs attention' : 'need attention'} tone={view.needsAttention ? 'attention' : undefined} />
          <Count value={view.skipped} label="needed no new listing" />
        </div>
        {cost ? <p className="mt-3 text-caption text-ink-3">AI cost so far: {cost}</p> : null}
        {view.done && (stopped || view.drafted > 0) ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {stopped ? (
              <RetryButton label={`Write the remaining ${view.waiting.toLocaleString('en-IN')}`} testId="draft-remaining" pending={retry.isPending} onClick={start} />
            ) : null}
            {view.drafted > 0 ? (
              <Button variant="secondary" size="sm" asChild>
                {/* All: a finished draft can also be "Has warnings" or blocked, so the default filter could open empty. */}
                <Link to="/listings/bulk" search={{ status: 'all' }} data-testid="batch-review-drafts">
                  <Icon name="eye" size={16} />
                  Review the listings
                </Link>
              </Button>
            ) : null}
            {view.blocked > 0 ? (
              <Button variant="ghost" size="sm" asChild>
                <Link to="/listings/bulk" search={{ status: 'blocked' }} data-testid="batch-blocked-drafts">
                  See blocked listings
                </Link>
              </Button>
            ) : null}
          </div>
        ) : null}
        {stopped && mayRetry && view.failed > 0 ? (
          <p className="mt-2 text-small text-ink-2">
            {/* The server queues the failed rows before it knows if the run can send them, so their reasons go even when nothing is drafted. */}
            This also moves the {view.failed.toLocaleString('en-IN')} failed {view.failed === 1 ? 'row' : 'rows'} below back to waiting, so {view.failed === 1 ? 'it leaves' : 'they leave'} this list. Fix{' '}
            {view.failed === 1 ? 'it' : 'them'} first if you can, and download the CSV to keep the reasons.
          </p>
        ) : null}
        {stopped && retry.error ? (
          <div className="mt-4">
            <RunRefusal error={retry.error} title="The remaining rows were not started" nothingLeft="There is nothing left to write in this run." />
          </div>
        ) : null}
      </LaCard>
      {view.done && view.failed > 0 ? <FailedRows batchId={batchId} view={view} onRetried={onRetried} filename={filename} /> : null}
    </div>
  )
}
