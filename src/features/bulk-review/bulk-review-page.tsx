/**
 * Bulk review, approve and publish, /listings/bulk (V2 Week 1, FE-W1-02; flows in
 * docs/V2-W1-FLOWS.md). Filter, select (pages of 200), Approve or Publish in calls of at most 200,
 * then an honest per-item result: done, refused by the server with why, skipped before sending.
 *
 * Approve appears only for a role with `listing:approve`, Publish only for `listing:publish` and
 * only for marketplaces whose publishing is open (`publishGate`). Who is eligible is V1's own rule;
 * the server still refuses an item its maker approves (maker-checker) and the result says so.
 * Behind GET /tenants/me `capabilities.listing_health_enabled`.
 *
 * V2 Week 2 adds "Fix selected" (./fix-selected.tsx, draft pending the team's flow review): only
 * while fixes are on for the brand and the role may fix, with each item's answer shown.
 *
 * W4-U-CARRY-3 adds "Scan selected" (./scan-selected.tsx): one scan request for up to 200 selected
 * listings, then each scan's summary as it ends. Shown only to a role that may ask for scans.
 */
import { Link } from '@tanstack/react-router'
import type { RowSelectionState } from '@tanstack/react-table'
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { BUILT } from '@/api/capabilities'
import { describeError } from '@/api/errors'
import { newIdempotencyKey } from '@/api/idempotency'
import { startWork } from '@/api/work'
import { Page, PageHeader } from '@/components/app/page-header'
import { columnHelper, DataTable, selectionColumn } from '@/components/data-table'
import { BandChip, Banner, BulkBar, LaCard, ProgressBar, ProvisionalTag, Segmented, StatusChip } from '@/components/la'
import { isProvisional, NOT_SCORED_YET, scoreText, type Band } from '@/components/la/health-model'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { NotFound } from '@/components/states/not-found'
import { ReferenceId } from '@/components/states/reference-id'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useAmazonPublishing, useBrandProfile } from '@/features/brand/api'
import { clock, mpName } from '@/features/listing-flow/format'
import { PublishNote } from '@/features/listing-flow/publish-note-line'
import { publishGate, useChipContext } from '@/features/listing-flow/publishing'
import { WaitingLine } from '@/features/listing-flow/waiting-line'
import { useListingHealthEnabled } from '@/features/listing-health/api'
import { fetchListingsPage, usePublishListings, useReviewListings } from '@/features/listings/api'
import { rememberJob } from '@/features/listings/job-memory'
import { approveItems, publishItems, type Listing } from '@/features/listings/model'
import { OTHER_CLOTHING } from '@/features/products/own-words'
import { useAllProducts } from '@/features/products-add/catalog'
import { ApprovalRule } from '@/features/team-account/approver-notice'
import { healthBasis, isGradedHealth, type Product } from '@/features/products-add/catalog-model'
import { useCursorList } from '@/hooks/use-cursor-list'
import { listingChip, onlyWaitsForFormat, stockToAdd, waitsForFormat } from '@/lib/listing-chip'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useKeys } from '@/lib/query-keys'
import { useFixSelected, useFixSelectedShown } from './fix-api'
import { FixResult, FixRunning, FixUnavailable } from './fix-selected'
import { useScanSelected, useScanSelectedShown } from './scan-api'
import { scanCapLine, scanStartRefusal } from './scan-model'
import { ScanResult, ScanStartError, ScanStarting, ScanUnavailable } from './scan-selected'
import { BATCH_MAX, bulkApproveEligibility, chunks, foldResult, publishable, resultHeadline, REVIEW_FILTERS, summarizeBatch, type ActionResult, type ReviewFilter } from './model'

export type BulkMarketplace = 'amazon' | 'flipkart'

interface ReviewRow extends Listing {
  product: Product | undefined
}

const rowName = (r: Pick<ReviewRow, 'product'>) => r.product?.title || r.product?.sku || 'Untitled product'
/** A listing's name when its row is no longer loaded: the short id, never "A listing". */
const shortId = (id: string) => `Listing ${id.slice(0, 8)}`

const col = columnHelper<ReviewRow>()
const columns = col.columns([
  selectionColumn<ReviewRow>((r) => `Select ${rowName(r)}`),
  col.display({
    id: 'product',
    header: 'Product',
    cell: ({ row }) => (
      <div className="min-w-0">
        <p className="truncate font-semibold text-ink">{rowName(row.original)}</p>
        {row.original.product?.sku ? <p className="truncate font-mono text-caption text-ink-3">{row.original.product.sku}</p> : null}
      </div>
    ),
    meta: { className: 'max-w-80' },
  }),
  col.accessor('marketplace', {
    header: 'Marketplace',
    // W3C-42: the backend's publishable as a calm label; it never changes who is sent.
    cell: (c) => (
      <>
        {mpName(c.getValue())}
        {waitsForFormat(c.row.original) ? null : <PublishNote category={c.row.original.category} marketplace={c.getValue()} />}
      </>
    ),
  }),
  col.display({ id: 'status', header: 'Status', cell: ({ row }) => (
      <>
        <RowChip row={row.original} />
        <WaitingLine listings={[row.original]} className="mt-1 max-w-56" />
      </>
    ),
  }),
  col.display({ id: 'health', header: 'Health score', cell: ({ row }) => <RowHealth row={row.original} />, meta: { className: 'w-56' } }),
  col.accessor('updated_at', { header: 'Updated', cell: (c) => <span className="text-ink-2 tabular-nums">{clock(c.getValue())}</span> }),
  col.display({
    id: 'open',
    header: () => <span className="sr-only">Open</span>,
    cell: ({ row }) => (
      <div className="flex justify-end gap-1">
        <Button variant="ghost" size="sm" asChild>
          <Link to="/listings/$listingId/review" params={{ listingId: row.original.id }}>
            Review<span className="sr-only"> {rowName(row.original)}</span>
          </Link>
        </Button>
        <Button variant="ghost" size="sm" asChild>
          <Link to="/listings/$listingId/health" params={{ listingId: row.original.id }}>
            Health<span className="sr-only"> of {rowName(row.original)}</span>
          </Link>
        </Button>
      </div>
    ),
    meta: { className: 'w-40 text-right' },
  }),
])

/** The same table without the selection column, for a role that can neither approve nor publish. */
const browseColumns = columns.slice(1)

function RowChip({ row }: { row: ReviewRow }) {
  const ctx = useChipContext()
  const chip = listingChip(row, ctx)
  return <StatusChip status={chip.status}>{chip.label}</StatusChip>
}

/**
 * The listing's newest health scan, as the Products list shows it: the score beside its band,
 * Rough score on low confidence, what the score rests on in one small line, no number under an
 * ungraded band, "Not scanned" without a scan ("Not scored yet" for a type Kuinn does not score).
 */
function RowHealth({ row }: { row: Pick<ReviewRow, 'latest_health' | 'category'> }) {
  const h = row.latest_health
  if (!h) return <span className="text-caption text-ink-3">{row.category === OTHER_CLOTHING ? NOT_SCORED_YET : 'Not scanned'}</span>
  const basis = healthBasis(h)
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1" data-testid="health-cell">
      {isGradedHealth(h) ? <b className="text-small font-semibold text-ink tabular-nums">{scoreText(h.score)}</b> : null}
      <BandChip band={(h.band ?? 'unknown') as Band} />
      {isProvisional(h.confidence) ? <ProvisionalTag /> : null}
      {basis ? <small className="min-w-32 basis-full text-caption whitespace-normal text-ink-2">{basis}</small> : null}
    </span>
  )
}

function RowCard({ row, selected, toggle, canSelect }: { row: ReviewRow; selected: boolean; toggle: (v: boolean) => void; canSelect: boolean }) {
  return (
    <LaCard pad="sm" emphasis={selected ? 'selected' : 'default'} className="flex items-start gap-3">
      {canSelect ? <Checkbox checked={selected} onCheckedChange={(v) => toggle(v === true)} aria-label={`Select ${rowName(row)}`} className="mt-1" /> : null}
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-ink">{rowName(row)}</p>
        <p className="text-small text-ink-2">
          {mpName(row.marketplace)} · {clock(row.updated_at)}
        </p>
        {waitsForFormat(row) ? null : <PublishNote category={row.category} marketplace={row.marketplace} />}
        <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-caption text-ink-2" data-testid="card-health">
          <span className="shrink-0">Health score</span>
          <RowHealth row={row} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <RowChip row={row} />
          <Link to="/listings/$listingId/review" params={{ listingId: row.id }} className="text-small font-semibold text-brand hover:underline">
            Review<span className="sr-only"> {rowName(row)}</span>
          </Link>
          <Link to="/listings/$listingId/health" params={{ listingId: row.id }} className="text-small font-semibold text-brand hover:underline">
            Health<span className="sr-only"> of {rowName(row)}</span>
          </Link>
        </div>
        <WaitingLine listings={[row]} className="mt-2" />
      </div>
    </LaCard>
  )
}

/** The reasons rows are skipped, counted ("2 With warnings: approve it on its own"). */
function skippedSummary(skipped: readonly { reason: string }[]): string {
  const by = new Map<string, number>()
  for (const s of skipped) by.set(s.reason, (by.get(s.reason) ?? 0) + 1)
  return [...by.entries()].map(([reason, k]) => `${k} ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`).join('; ')
}

function ResultCard({
  result,
  names,
  onClose,
  focusRef,
}: {
  result: ActionResult<ReviewRow>
  names: Map<string, string>
  onClose: () => void
  focusRef: RefObject<HTMLDivElement | null>
}) {
  const problems = [...result.refused.map((r) => ({ ...r, kind: 'refused' as const })), ...result.notSent.map((r) => ({ ...r, requestId: null, kind: 'not-sent' as const }))]
  const tone = problems.length ? 'attention' : 'success'
  const skipped = result.skipped.map((s) => ({ id: s.listing.id, name: rowName(s.listing), reason: s.reason }))
  const skippedList = (
    <ul className="mt-1 flex flex-col gap-1 text-small" aria-label="Skipped before sending" data-testid="bulk-skipped">
      {skipped.map((s) => (
        <li key={s.id}>
          <Link to="/listings/$listingId/review" params={{ listingId: s.id }} className="font-semibold hover:underline">
            {s.name}
          </Link>
          : {s.reason}
        </li>
      ))}
    </ul>
  )
  return (
    // Focus lands here after a run (the bulk bar that held the trigger is gone).
    <div ref={focusRef} tabIndex={-1} className="outline-none">
      <Banner
        tone={tone}
        role="status"
        title={resultHeadline(result)}
        data-testid="bulk-result"
        action={
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        }
      >
        {result.action === 'approve' && result.done.length ? <p>Each approved listing can now be sent to its marketplace.</p> : null}
        {problems.length ? (
          <ul className="mt-2 flex flex-col gap-1 text-small" aria-label="Not done" data-testid="bulk-refused">
            {problems.map((p) => (
              <li key={p.listingId}>
                <Link to="/listings/$listingId/review" params={{ listingId: p.listingId }} className="font-semibold hover:underline">
                  {names.get(p.listingId) ?? shortId(p.listingId)}
                </Link>
                : {p.message} {p.requestId ? <ReferenceId id={p.requestId} className="inline" /> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {skipped.length === 0 ? null : skipped.length <= 5 ? (
          <div className="mt-2">
            <p className="text-small">Skipped before sending:</p>
            {skippedList}
          </div>
        ) : (
          <details className="mt-2">
            <summary className="cursor-pointer text-small font-semibold">Skipped before sending: {skippedSummary(result.skipped)}</summary>
            {skippedList}
          </details>
        )}
      </Banner>
    </div>
  )
}

export function BulkReviewPage({
  filter,
  marketplace,
  onFilter,
}: {
  filter: ReviewFilter
  marketplace: BulkMarketplace | null
  onFilter: (next: { filter: ReviewFilter; marketplace: BulkMarketplace | null }) => void
}) {
  const profile = useBrandProfile()
  const enabled = useListingHealthEnabled()
  const can = useCan()
  const keys = useKeys()
  const status = filter === 'all' ? undefined : filter
  const filters = { status, marketplace: marketplace ?? undefined }
  const list = useCursorList<Listing>({
    queryKey: [...keys.listings.list(filters), 'bulk', BATCH_MAX] as const,
    enabled,
    fetchPage: (cursor) => fetchListingsPage(filters, cursor, BATCH_MAX),
  })
  const products = useAllProducts()
  const amazon = useAmazonPublishing()
  const review = useReviewListings()
  const publish = usePublishListings()
  const [selection, setSelection] = useState<RowSelectionState>({})
  const [running, setRunning] = useState<{ action: 'approve' | 'publish'; done: number; total: number } | null>(null)
  const [result, setResult] = useState<ActionResult<ReviewRow> | null>(null)
  const [confirmPublish, setConfirmPublish] = useState(false)
  const fixShown = useFixSelectedShown()
  const fix = useFixSelected<ReviewRow>()
  const scanShownBase = useScanSelectedShown()
  const scan = useScanSelected()
  const scanShown = scanShownBase && !scan.hidden
  const resultRef = useRef<HTMLDivElement | null>(null)
  const publishRef = useRef<HTMLButtonElement>(null)
  // After a run the bulk bar (and its button) unmounts: move focus to the result.
  useEffect(() => {
    if (result || fix.result || fix.unavailable || scan.error || scan.unavailable) resultRef.current?.focus()
  }, [result, fix.result, fix.unavailable, scan.error, scan.unavailable])
  // The scan result's first render (not every update while it runs) takes the focus.
  const scanShownResult = !!scan.items
  useEffect(() => {
    if (scanShownResult) resultRef.current?.focus()
  }, [scanShownResult])
  // A 404 on the scan request: a selected listing is gone, so read the list again.
  const reread = !!scanStartRefusal(scan.error)?.reread
  const refetchList = list.refetch
  useEffect(() => {
    if (reread) void refetchList()
  }, [reread, refetchList])

  const byId = useMemo(() => new Map((products.data?.rows ?? []).map((p) => [p.id, p])), [products.data])
  // A draft that only waits for a marketplace's format reads "Draft": it is no "Has warnings" or
  // "Blocked" row, whatever status the server filtered by. All still lists it.
  const listed = useMemo(() => (filter === 'all' ? list.rows : list.rows.filter((l) => !onlyWaitsForFormat(l))), [list.rows, filter])
  const waitingLeftOut = list.rows.length > listed.length
  const rows: ReviewRow[] = useMemo(() => listed.map((l) => ({ ...l, product: byId.get(l.product_id) })), [listed, byId])
  const names = useMemo(() => new Map(rows.map((r) => [r.id, rowName(r)])), [rows])
  const selected = rows.filter((r) => selection[r.id])

  const mayApprove = can(OP_ACTION['POST /listings/approve'])
  const mayPublish = can(OP_ACTION['POST /listings/publish']) && BUILT['listings.publish']
  const open = (m: string) => {
    const g = publishGate(m, amazon, BUILT['listings.publish'])
    return g.publishBuilt
      ? { ok: true, reason: '' }
      : { ok: false, reason: g.paused ? `Sending to ${mpName(m)} is paused` : 'Sending is not available here yet' }
  }
  const approveE = bulkApproveEligibility(selected)
  const publishE = publishable(selected, open)
  // As on V1's Review screen, Publish is not offered at all where the marketplace can't be sent to now.
  const publishOpen = selected.some((r) => open(r.marketplace).ok)

  const run = async (action: 'approve' | 'publish') => {
    const e = action === 'approve' ? approveE : publishE
    const calls: Parameters<typeof foldResult<ReviewRow>>[2] = []
    let done = 0
    const work = startWork()
    setResult(null)
    fix.clear()
    scan.clear()
    setRunning({ action, done, total: e.eligible.length })
    for (const part of chunks(e.eligible)) {
      try {
        // One key per call: a retry of this call is the same intent.
        const out =
          action === 'approve'
            ? await work.send(() => review.mutateAsync({ items: approveItems(part), key: newIdempotencyKey() }))
            : await work.send(() => publish.mutateAsync({ items: publishItems(part), key: newIdempotencyKey() }))
        const outcome = summarizeBatch(out)
        // As on Review: the listing's own pages can then tell how its send ended.
        if (action === 'publish') for (const i of outcome.ok) if (i.job_id) rememberJob(i.listing_id, i.job_id)
        calls.push({ ok: true, outcome })
      } catch (err) {
        if (work.isOver()) return setRunning(null)
        calls.push({ ok: false, ids: part.map((p) => p.id), message: describeError(err) })
      }
      done += part.length
      setRunning({ action, done, total: e.eligible.length })
    }
    setRunning(null)
    setResult(foldResult(action, e.skipped, calls))
    setSelection({})
  }

  if (profile.isPending)
    return (
      <Page>
        <Skeleton className="h-64 rounded-card" />
      </Page>
    )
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
        <NotFound title="Bulk review is not on for this brand" description="Review and approve each listing from its own page, as before." backTo="/products" backLabel="Go to products" />
      </Page>
    )

  const busy = !!running || !!fix.running || scan.starting !== null
  // A role that can neither approve nor publish (nor fix, nor scan) only browses: no selection, no empty bulk bar.
  const mayAct = mayApprove || mayPublish || fixShown || scanShown
  const scanCap = scanCapLine(selected.length)
  const runScan = () => {
    if (scanCap) return
    setResult(null)
    fix.clear()
    const ids = selected.map((r) => r.id)
    setSelection({})
    void scan.run(ids)
  }
  const runFix = () => {
    setResult(null)
    scan.clear()
    const rows = selected
    setSelection({})
    void fix.run(rows)
  }
  const publishMarkets = [...new Set(publishE.eligible.map((r) => mpName(r.marketplace)))].join(' and ')
  const stockLine = stockToAdd(publishE.eligible)
  const approvePrimary = filter !== 'approved'
  const toolbar = (
    <div className="flex flex-wrap items-center gap-3">
      <Segmented
        label="Status"
        value={filter}
        onChange={(v) => {
          setSelection({})
          onFilter({ filter: v as ReviewFilter, marketplace })
        }}
        options={REVIEW_FILTERS.map((f) => ({ value: f.value, label: f.label }))}
      />
      <Select
        value={marketplace ?? 'any'}
        onValueChange={(v) => {
          setSelection({})
          onFilter({ filter, marketplace: v === 'any' ? null : (v as BulkMarketplace) })
        }}
      >
        <SelectTrigger size="sm" aria-label="Marketplace" className="h-[34px] w-auto min-w-[140px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="any">Any marketplace</SelectItem>
          <SelectItem value="amazon">Amazon</SelectItem>
          <SelectItem value="flipkart">Flipkart</SelectItem>
        </SelectContent>
      </Select>
      {list.hasNextPage ? (
        <p className="text-small text-ink-2">
          {BATCH_MAX} shown at a time. Load more for the next {BATCH_MAX}.
        </p>
      ) : null}
    </div>
  )

  return (
    <Page className="max-w-[1180px]">
      <PageHeader title="Review in bulk" description="Approve or send many listings at once. A person still approves every one, and each result is shown." />
      <div className="flex flex-col gap-4">
        {running ? (
          <LaCard data-testid="bulk-running" role="status">
            <p className="flex items-center gap-2 font-semibold text-ink">
              <Spinner className="size-4" aria-hidden />
              {running.action === 'approve' ? 'Approving' : 'Sending'} {running.done.toLocaleString('en-IN')} of {running.total.toLocaleString('en-IN')}…
            </p>
            <ProgressBar value={running.total ? running.done / running.total : 0} label="Bulk action progress" className="mt-3" />
          </LaCard>
        ) : null}
        {fix.running ? <FixRunning running={fix.running} /> : null}
        {scan.starting !== null ? <ScanStarting count={scan.starting} /> : null}
        {scan.items ? <ScanResult items={scan.items} names={names} focusRef={resultRef} onClose={scan.clear} /> : null}
        {scan.error ? (
          <div ref={resultRef} tabIndex={-1} className="outline-none">
            <ScanStartError error={scan.error} onClose={scan.clear} />
          </div>
        ) : null}
        {scan.unavailable ? (
          <div ref={resultRef} tabIndex={-1} className="outline-none">
            <ScanUnavailable onClose={scan.clear} />
          </div>
        ) : null}
        {result ? <ResultCard result={result} names={names} focusRef={resultRef} onClose={() => setResult(null)} /> : null}
        {fix.result ? <FixResult result={fix.result} names={names} focusRef={resultRef} onClose={fix.clear} /> : null}
        {fix.unavailable ? (
          <div ref={resultRef} tabIndex={-1} className="outline-none">
            <FixUnavailable onClose={fix.clear} />
          </div>
        ) : null}
        {mayApprove ? <ApprovalRule /> : null}
        {amazon.paused && mayPublish ? (
          <Banner tone="neutral" role="status">
            Sending to Amazon is paused for now. Approving keeps listings ready.
          </Banner>
        ) : null}
        <DataTable<ReviewRow>
          label="Listings to review"
          data={rows}
          isLoading={list.isPending}
          error={list.error}
          onRetry={() => void list.refetch()}
          hasMore={list.hasNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          isLoadingMore={list.isFetchingNextPage}
          columns={mayAct ? columns : browseColumns}
          getRowId={(r) => r.id}
          enableRowSelection={mayAct && !busy}
          rowSelection={selection}
          onRowSelectionChange={setSelection}
          renderCard={(row, s) => <RowCard row={row} {...s} />}
          cardBreakpoint="xl"
          toolbar={toolbar}
          empty={<EmptyState icon="check" title="Nothing here" description={waitingLeftOut ? 'Drafts that wait for a marketplace to open are under All.' : 'No listing matches this filter. Try another status or marketplace.'} />}
          bulkBar={(sel, clear) => (
            <BulkBar count={sel.length} onClear={clear}>
              {mayApprove ? (
                <Button
                  size="sm"
                  variant={approvePrimary ? 'primary' : 'secondary'}
                  disabled={busy || approveE.eligible.length === 0}
                  onClick={() => void run('approve')}
                  data-testid="bulk-approve"
                >
                  Approve {approveE.eligible.length}
                </Button>
              ) : null}
              {mayPublish && publishOpen ? (
                <Button
                  size="sm"
                  variant={approvePrimary ? 'secondary' : 'primary'}
                  disabled={busy || publishE.eligible.length === 0}
                  ref={publishRef}
                  onClick={() => setConfirmPublish(true)}
                  data-testid="bulk-publish"
                >
                  Send {publishE.eligible.length}
                </Button>
              ) : null}
              {scanShown ? (
                <Button size="sm" variant="secondary" disabled={busy || !!scanCap} onClick={runScan} data-testid="bulk-scan">
                  Scan {sel.length.toLocaleString('en-IN')}
                </Button>
              ) : null}
              {fixShown ? (
                <Button size="sm" variant="secondary" disabled={busy} onClick={runFix} data-testid="bulk-fix">
                  Fix {sel.length.toLocaleString('en-IN')}
                </Button>
              ) : null}
              <p className="w-full text-caption text-ink-2" data-testid="bulk-skips">
                {mayApprove && approveE.skipped.length ? `Approve skips ${skippedSummary(approveE.skipped)}. ` : ''}
                {mayPublish && publishOpen && publishE.skipped.length ? `Send skips ${skippedSummary(publishE.skipped)}. ` : ''}
                {fixShown ? 'Fix selected uses each listing’s latest health check; listings without one are skipped. ' : ''}
                {scanShown && scanCap ? <span data-testid="bulk-scan-cap">{scanCap}</span> : null}
              </p>
            </BulkBar>
          )}
        />
      </div>
      {/* Publishing many listings at once is a big step: name the count and the marketplaces first. */}
      <AlertDialog open={confirmPublish} onOpenChange={setConfirmPublish}>
        <AlertDialogContent
          // The dialog has no trigger: on Cancel focus goes back to Send (after a run the bar is
          // gone and focus moves to the result instead).
          onCloseAutoFocus={(e) => {
            if (!publishRef.current?.isConnected) return
            e.preventDefault()
            publishRef.current.focus()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              Send {publishE.eligible.length.toLocaleString('en-IN')} {publishE.eligible.length === 1 ? 'listing' : 'listings'} to {publishMarkets}?
            </AlertDialogTitle>
            <AlertDialogDescription>A person approved each one. Kuinn sends them to the marketplace now, and each result is shown here.{stockLine ? ` ${stockLine}` : ''}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmPublish(false)
                void run('publish')
              }}
              data-testid="bulk-publish-confirm"
            >
              Send
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  )
}
