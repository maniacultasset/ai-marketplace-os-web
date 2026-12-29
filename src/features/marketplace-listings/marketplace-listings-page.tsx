/**
 * Listings on Amazon, /marketplace-listings (V2 Week 2). Draft pending the team's flow review.
 *
 * The latest read of each Amazon listing, including the ones Kuinn did not create, in the server's
 * order and paged with its cursor; filters for in Kuinn, problems and the seller account.
 * "Read my Amazon listings" starts (or rejoins) the catalog import and follows its job; the
 * one-day cooldown reads as a wait, never an error. Each row not yet in Kuinn offers "Bring into
 * Kuinn" (only while adopt is on), which says first what Kuinn will and will not send later; each
 * refusal is named in plain words and a success links to the new Kuinn listing.
 *
 * Every row shows its newest health check and offers "Check health", in Kuinn or not (./checks-api.ts;
 * D10: only a fix needs the listing in Kuinn), alone or for a selection of up to 200. The report of a
 * listing that is not in Kuinn is ./snapshot-report-page.tsx, read-only. A role that may not ask for
 * checks reads the scores and the reports.
 *
 * Behind GET /tenants/me `capabilities.catalog_import_enabled`; Bring into Kuinn also behind
 * `listing_health_adopt_enabled`. A 501 hides what it answers for.
 */
import { Link } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import type { RowSelectionState } from '@tanstack/react-table'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { describeError, isApiError, isNotImplemented } from '@/api/errors'
import { useIntentKey } from '@/api/idempotency'
import { Page, PageHeader } from '@/components/app/page-header'
import { columnHelper, DataTable, selectionColumn } from '@/components/data-table'
import { Banner, BulkBar, LaCard, ProgressBar, Segmented } from '@/components/la'
import { CHIP_TONE } from '@/components/la/status-chip'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { NotAvailableYet } from '@/components/states/not-available-yet'
import { NotFound } from '@/components/states/not-found'
import { ReferenceId } from '@/components/states/reference-id'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useBrandProfile } from '@/features/brand/api'
import { useScanSelectedShown } from '@/features/bulk-review/scan-api'
import { scanCapLine, type ScanItem } from '@/features/bulk-review/scan-model'
import { ScanResult, ScanStartError, ScanStarting, ScanUnavailable } from '@/features/bulk-review/scan-selected'
import { clock, mpName } from '@/features/listing-flow/format'
import { useCurrentMarketplaceAccounts, useMarketplaceAccounts, type MarketplaceAccount } from '@/features/marketplaces/api'
import { useJobPolling } from '@/hooks/use-job-polling'
import { LISTINGS_ON_AMAZON } from '@/lib/page-names'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { WAITING_TO_START } from '@/lib/waiting'
import { AdoptDialog, AdoptResults, useAdoptFlow } from './adopt'
import { useCatalogImportEnabled, useSnapshots, useStartCatalogImport } from './api'
import { useKuinnHealth, useRecentScans, useSnapshotChecks } from './checks-api'
import { checkView, scansBySnapshot, uncheckedView } from './checks-model'
import { HealthCell } from './health-cell'
import {
  importJobView,
  importOff,
  importRefusal,
  KUINN_FILTERS,
  liveState,
  ORIGIN_LABEL,
  rowName,
  snapshotFilters,
  type KuinnFilter,
  type ListingSnapshot,
  type MarketplaceListingsSearch,
} from './model'

/** The import job this browser started per account, so coming back to the page still follows it. */
const importJobs = new Map<string, string>()

function StateChip({ s }: { s: ListingSnapshot }) {
  const m = liveState(s)
  return (
    <span data-testid="live-state" className={cn('inline-flex h-[22px] shrink-0 items-center gap-[5px] rounded-full border px-[9px] text-caption font-semibold whitespace-nowrap', CHIP_TONE[m.tone])}>
      <span aria-hidden className="text-[10px] leading-none">
        {m.glyph}
      </span>
      {m.label}
    </span>
  )
}

/** While Amazon can't be read but the page still shows listings read earlier. */
const REFRESH_TITLE = 'Reconnect Amazon to refresh this list'

/** "Read my Amazon listings" with the job's progress, the cooldown and every refusal in words. */
function ImportCard({ account, hasRows }: { account: MarketplaceAccount | null | undefined; /** The page already shows listings read earlier. */ hasRows: boolean }) {
  const keys = useKeys()
  const qc = useQueryClient()
  const start = useStartCatalogImport()
  const intent = useIntentKey()
  const accountId = account?.id ?? null
  const [jobId, setJobId] = useState<string | null>(() => (accountId ? (importJobs.get(accountId) ?? null) : null))
  const job = useJobPolling(jobId, {
    onTerminal: () => void qc.invalidateQueries({ queryKey: keys.listingHealth.snapshots() }),
  })
  const view = importJobView(job.job)
  const err = start.error
  const refusal = importRefusal(err)

  // A 501 here: the import is off for this brand after all. Hide the action, keep the list.
  if (importOff(err)) return null

  if (!account)
    return (
      <LaCard data-testid="import-card">
        <p className="font-semibold text-ink">{hasRows ? REFRESH_TITLE : 'Connect Amazon so Kuinn can read your listings'}</p>
        <p className="mt-1 text-small text-ink-2">
          {hasRows
            ? 'No Amazon account is connected now. The listings below are as Kuinn last read them.'
            : 'Kuinn reads the listings on your Amazon seller account, including the ones Kuinn did not create.'}
        </p>
        <Button variant="outline" size="sm" className="mt-3" asChild>
          <Link to="/marketplaces">Go to marketplaces</Link>
        </Button>
      </LaCard>
    )

  const go = () =>
    start.mutate(
      { accountId: account.id, key: intent.get() },
      {
        onSuccess: (out) => {
          intent.reset()
          importJobs.set(account.id, out.job_id)
          setJobId(out.job_id)
        },
        onError: (e) => {
          if (isApiError(e) && e.type === 'IDEMPOTENCY_KEY_REUSED') intent.reset()
        },
      },
    )

  const reconnect = account.status === 'needs_reconnect'
  const pct = job.job?.progress_pct ?? 0
  return (
    <LaCard data-testid="import-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-ink">Read my Amazon listings</p>
          <p className="mt-1 text-small text-ink-2">Kuinn reads your existing Amazon listings and shows them on this page. Nothing is changed on Amazon.</p>
        </div>
        {reconnect ? null : (
          <Button size="sm" onClick={go} disabled={start.isPending || !!view?.working} data-testid="import-start">
            {start.isPending ? <Spinner data-icon="inline-start" aria-hidden /> : null}
            {view?.working ? 'Reading your listings' : 'Read my Amazon listings'}
          </Button>
        )}
      </div>
      {reconnect ? (
        <Banner tone="attention" title={hasRows ? REFRESH_TITLE : 'Reconnect Amazon first'} className="mt-3" data-testid="import-reconnect">
          <p>Amazon needs you to sign in again before Kuinn can read your listings.</p>
          <Link to="/marketplaces" className="font-semibold hover:underline">
            Go to marketplaces
          </Link>
        </Banner>
      ) : null}
      {view ? (
        <div className="mt-3" role="status" aria-live="polite" data-testid="import-job">
          <p className="flex items-center gap-2 font-semibold text-ink">
            {view.working ? <Spinner className="size-4" aria-hidden /> : null}
            {view.title}
          </p>
          <p className="mt-1 text-small text-ink-2">{view.line}</p>
          {/* Only the server's own progress_pct (0 while Amazon prepares the report, then the share of SKUs read); no bar at 0. */}
          {view.working && pct > 0 ? <ProgressBar value={pct / 100} label="Reading progress" className="mt-2" /> : null}
          {job.isWaitingForWorker ? <p className="mt-1 text-caption text-ink-3">{WAITING_TO_START}</p> : null}
          {job.rateLimitedFor !== null ? <p className="mt-1 text-caption text-ink-3">Checking again in {job.rateLimitedFor} s.</p> : null}
        </div>
      ) : null}
      {refusal ? (
        <Banner tone="attention" role="status" title={refusal.title} className="mt-3" data-testid={refusal.testId}>
          <p>{refusal.line}</p>
          {refusal.link ? (
            <Link to={refusal.link.to} className="font-semibold hover:underline">
              {refusal.link.label}
            </Link>
          ) : null}
        </Banner>
      ) : err ? (
        <Banner tone="danger" role="alert" title="Kuinn couldn’t start the import" className="mt-3">
          <p>{describeError(err)}</p>
          {isApiError(err) ? <ReferenceId id={err.correlationId} /> : null}
        </Banner>
      ) : null}
    </LaCard>
  )
}

/** A name in the result of a selection: a link once its check has a report. */
function BatchName({ item, name, snapshot }: { item: ScanItem; name: string; snapshot: ListingSnapshot | undefined }) {
  if (item.scan?.status !== 'succeeded' || !snapshot) return <span className="font-semibold">{name}</span>
  return (
    <>
      <span className="font-semibold">{name}</span> <ReportLink s={snapshot} />
    </>
  )
}

/**
 * The full report: a Kuinn listing's own health page, else the read-only one. A listing just brought
 * into Kuinn has its report on the read-only page still: the server keeps the checks of a read under
 * that read, so the new listing's own page has none until it is checked there.
 */
function ReportLink({ s, text = 'See report' }: { s: ListingSnapshot; text?: string }) {
  const cls = 'focus-ring rounded-sm text-small font-semibold text-brand hover:underline'
  const label = (
    <>
      {text}
      <span className="sr-only">: {rowName(s)}</span>
    </>
  )
  return s.in_kuinn && s.listing_id ? (
    <Link to="/listings/$listingId/health" params={{ listingId: s.listing_id }} className={cls} data-testid="see-report">
      {label}
    </Link>
  ) : (
    <Link to="/marketplace-listings/$snapshotId" params={{ snapshotId: s.id }} className={cls} data-testid="see-report">
      {label}
    </Link>
  )
}

function RowAction({
  s,
  adoptedListingId,
  adoptable,
  pending,
  busy,
  onAdopt,
}: {
  s: ListingSnapshot
  /** The listing a Bring into Kuinn on this page made: the read itself says so only after Kuinn reads it again. */
  adoptedListingId: string | undefined
  adoptable: boolean
  pending: boolean
  /** Another Bring into Kuinn is running: one at a time, so every answer is shown. */
  busy: boolean
  onAdopt: (s: ListingSnapshot) => void
}) {
  const listingId = s.in_kuinn && s.listing_id ? s.listing_id : adoptedListingId
  if (listingId)
    return (
      <Button variant="ghost" size="sm" asChild>
        <Link to="/listings/$listingId/review" params={{ listingId }} data-testid="open-in-kuinn">
          Open in Kuinn<span className="sr-only"> {rowName(s)}</span>
        </Link>
      </Button>
    )
  if (s.in_kuinn || !adoptable) return null
  return (
    <Button variant="outline" size="sm" onClick={() => onAdopt(s)} disabled={busy} data-testid="adopt">
      {pending ? <Spinner data-icon="inline-start" aria-hidden /> : null}
      Bring into Kuinn<span className="sr-only"> {rowName(s)}</span>
    </Button>
  )
}

/**
 * What a row shows that depends on the page (its check, its Bring into Kuinn). Through a context, so
 * the columns below never change: a new cell function each render would mount every cell again, and a
 * press would lose the focus and the "Checking…" its screen reader waits for.
 */
interface RowParts {
  health: (s: ListingSnapshot) => ReactNode
  inKuinn: (s: ListingSnapshot) => boolean
  action: (s: ListingSnapshot) => ReactNode
}
const RowCtx = createContext<RowParts>({ health: () => null, inKuinn: () => false, action: () => null })

function RowPart({ part, s }: { part: keyof RowParts; s: ListingSnapshot }) {
  const parts = useContext(RowCtx)
  if (part === 'inKuinn') return <span className="text-ink-2">{parts.inKuinn(s) ? 'Yes' : 'No'}</span>
  return parts[part](s)
}

/** When Kuinn last read the listing; how it was read (an import, a status check…) is one hover or focus away. */
function CheckedAt({ s }: { s: ListingSnapshot }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="focus-ring rounded-sm text-left text-ink-2 tabular-nums" data-testid="checked-at">
          {clock(s.fetched_at)}
        </button>
      </TooltipTrigger>
      <TooltipContent>Read by: {ORIGIN_LABEL[s.origin]}</TooltipContent>
    </Tooltip>
  )
}

const col = columnHelper<ListingSnapshot>()
/**
 * Below 1536px the cells sit closer and the name gives way, so Bring into Kuinn, the last column, stays
 * in view at 1280px instead of past the edge.
 */
const CLOSE = 'max-2xl:px-2.5'
const allColumns = col.columns([
  selectionColumn<ListingSnapshot>((s) => `Select ${rowName(s)}`),
  col.display({
    id: 'listing',
    header: 'Listing',
    cell: ({ row }) => (
      <div className="min-w-0">
        <p className="line-clamp-1 font-semibold whitespace-normal [overflow-wrap:anywhere] text-ink" title={row.original.title || undefined}>
          {row.original.title || 'No title in this read'}
        </p>
        <p className="font-mono text-caption whitespace-normal [overflow-wrap:anywhere] text-ink-3">
          <span className="line-clamp-2">SKU {row.original.seller_sku}</span>
          {row.original.asin ? <span className="block">ASIN {row.original.asin}</span> : null}
        </p>
      </div>
    ),
    meta: { className: cn(CLOSE, 'max-w-72 min-w-[180px]') },
  }),
  col.display({ id: 'state', header: 'On Amazon', cell: ({ row }) => <StateChip s={row.original} />, meta: { className: CLOSE } }),
  col.display({ id: 'health', header: 'Health score', cell: ({ row }) => <RowPart part="health" s={row.original} />, meta: { className: CLOSE, cellClassName: 'py-2' } }),
  col.display({ id: 'kuinn', header: 'In Kuinn', cell: ({ row }) => <RowPart part="inKuinn" s={row.original} />, meta: { className: CLOSE } }),
  col.display({
    id: 'read',
    header: 'Last checked',
    cell: ({ row }) => <CheckedAt s={row.original} />,
    meta: { className: CLOSE },
  }),
  col.display({
    id: 'action',
    header: () => <span className="sr-only">Action</span>,
    cell: ({ row }) => (
      <div className="flex justify-end">
        <RowPart part="action" s={row.original} />
      </div>
    ),
    meta: { className: cn(CLOSE, 'w-44 text-right') },
  }),
])

const browseColumns = allColumns.filter((c) => c.id !== '__select')

export type OnMarketplaceListingsSearch = (patch: Partial<MarketplaceListingsSearch>) => void

export function MarketplaceListingsPage({ search, onSearch }: { search: MarketplaceListingsSearch; onSearch: OnMarketplaceListingsSearch }) {
  const profile = useBrandProfile()
  const enabled = useCatalogImportEnabled()
  const can = useCan()
  const list = useSnapshots(snapshotFilters(search))
  const current = useCurrentMarketplaceAccounts()
  const accounts = useMarketplaceAccounts()
  const adopt = useAdoptFlow()
  const checks = useSnapshotChecks()
  const recent = useRecentScans()
  const known = useMemo(() => scansBySnapshot(recent.data?.rows ?? []), [recent.data])
  // The Kuinn rows with nothing to show for their own read show the listing's newest check instead.
  const nothingOwn = (s: ListingSnapshot) => {
    const own = checkView(undefined, known.get(s.id))
    return !own.score && !own.note
  }
  const kuinnHealth = useKuinnHealth(!recent.isPending && list.rows.some((s) => s.in_kuinn && nothingOwn(s)))
  const canCheck = useScanSelectedShown() && !checks.hidden
  const [selection, setSelection] = useState<RowSelectionState>({})
  /** The selection being asked for (its size), then the rows as they were asked for: a check can replace the read it was asked of. */
  const [asking, setAsking] = useState<number | null>(null)
  const [batch, setBatch] = useState<ReadonlyMap<string, ListingSnapshot> | null>(null)
  // Kept once seen, so a filter that matches nothing does not reword the import card.
  const [hasRows, setHasRows] = useState(false)
  if (!hasRows && list.rows.length) setHasRows(true)
  const batchRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (batch) batchRef.current?.focus()
  }, [batch])
  // A refused check is said above the list, which can be far from the button: focus goes there.
  const refusedRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (checks.error) refusedRef.current?.focus()
  }, [checks.error])

  if (profile.isPending)
    return (
      <Page>
        <Skeleton className="h-64 rounded-card" />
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
        <NotFound title={`${LISTINGS_ON_AMAZON} is not on for this brand`} description="Your Kuinn listings are still on the Products page." backTo="/products" backLabel="Go to products" />
      </Page>
    )

  const off = isNotImplemented(list.error)
  const mayImport = can(OP_ACTION['POST /listing-health/catalog-imports'])
  const amazon = current.data?.live.amazon ?? null
  const amazonAccounts = accounts.rows.filter((a) => a.marketplace === 'amazon')
  const kuinn: KuinnFilter = search.kuinn ?? 'all'
  // A health check needs no Kuinn listing; only a fix does (D10).
  const next = [canCheck ? 'Check any listing to get its health score.' : null, adopt.allowed ? 'Bring a listing into Kuinn to fix it.' : null].filter(Boolean).join(' ')

  const inKuinn = (s: ListingSnapshot) => s.in_kuinn || adopt.adopted.has(s.id)

  const batchItems = batch ? checks.items.filter((i) => batch.has(i.targetId)) : []
  const checkSelected = async (rows: ListingSnapshot[]) => {
    if (asking !== null || scanCapLine(rows.length, 'snapshot')) return
    setBatch(null)
    setAsking(rows.length)
    const started = await checks.start(rows.map((r) => r.id))
    setAsking(null)
    // Refused: the selection stays, so nobody has to choose again.
    if (!started) return
    setSelection({})
    setBatch(new Map(rows.map((r) => [r.id, r])))
  }
  // Another list of rows: a selection made on the old one is dropped, never checked unseen.
  const filter: OnMarketplaceListingsSearch = (patch) => {
    setSelection({})
    onSearch(patch)
  }

  const itemOf = new Map(checks.items.map((i) => [i.targetId, i]))
  const scansRead = { data: recent.data?.rows ?? null, failed: recent.isError, truncated: !!recent.data?.truncated }
  const kuinnRead = { data: kuinnHealth.data?.byId ?? null, failed: kuinnHealth.isError, truncated: !!kuinnHealth.data?.truncated }
  const healthCell = (s: ListingSnapshot) => (
    <HealthCell
      view={checkView(itemOf.get(s.id), known.get(s.id))}
      unchecked={uncheckedView(s, scansRead, kuinnRead)}
      name={rowName(s)}
      canCheck={canCheck}
      starting={checks.starting.has(s.id)}
      onCheck={() => void checks.start([s.id])}
      report={<ReportLink s={s} />}
      // A Kuinn listing's own health page lists the failed check without its reason.
      why={s.in_kuinn ? null : <ReportLink s={s} text="See why" />}
    />
  )

  const rowParts: RowParts = {
    health: healthCell,
    inKuinn,
    action: (s) => (
      <RowAction s={s} adoptedListingId={adopt.adopted.get(s.id)} adoptable={adopt.allowed} pending={adopt.pendingId === s.id} busy={adopt.busy} onAdopt={adopt.ask} />
    ),
  }

  const toolbar = (
    <div className="flex flex-wrap items-center gap-3">
      <Segmented<KuinnFilter>
        label="In Kuinn"
        value={kuinn}
        options={KUINN_FILTERS.map((f) => ({ value: f.value, label: f.label }))}
        onChange={(v) => filter({ kuinn: v === 'all' ? undefined : v })}
      />
      <Segmented<'any' | 'yes'>
        label="Problems on Amazon"
        value={search.suppressed ?? 'any'}
        options={[
          { value: 'any', label: 'Any state' },
          { value: 'yes', label: 'Problems only' },
        ]}
        onChange={(v) => filter({ suppressed: v === 'yes' ? 'yes' : undefined })}
      />
      {amazonAccounts.length > 1 ? (
        <Select value={search.account ?? 'any'} onValueChange={(v) => filter({ account: v === 'any' ? undefined : v })}>
          <SelectTrigger size="sm" aria-label="Seller account" className="h-[34px] w-auto min-w-[160px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Every account</SelectItem>
            {amazonAccounts.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {mpName(a.marketplace)} · {a.seller_id}
                {a.status === 'active' ? '' : a.status === 'revoked' ? ' (disconnected)' : ' (reconnect)'}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
    </div>
  )

  return (
    <Page className="max-w-[1180px]">
      <PageHeader
        title={LISTINGS_ON_AMAZON}
        description={
          <>
            Your Amazon listings as Kuinn last read them, including the ones Kuinn did not create.
            {next ? <span className="block">{next}</span> : null}
          </>
        }
      />
      {off ? (
        <LaCard pad="none">
          <NotAvailableYet title={`${LISTINGS_ON_AMAZON} is not available yet`} description="Your Kuinn listings are still on the Products page." />
        </LaCard>
      ) : (
        <div className="flex flex-col gap-4">
          {/* Only once the accounts read lands: a failed read must not claim there is no Amazon account. */}
          {mayImport && current.data ? <ImportCard key={amazon?.id ?? 'none'} account={amazon} hasRows={hasRows} /> : null}
          <AdoptResults results={adopt.results} onClose={adopt.clearResults} focusRef={adopt.resultsRef} />
          {asking !== null ? <ScanStarting kind="snapshot" count={asking} /> : null}
          {batch && batchItems.length ? (
            <ScanResult
              kind="snapshot"
              items={batchItems}
              names={new Map([...batch].map(([id, r]) => [id, rowName(r)]))}
              focusRef={batchRef}
              onClose={() => setBatch(null)}
              link={(it, name) => <BatchName item={it} name={name} snapshot={batch.get(it.targetId)} />}
            />
          ) : null}
          {checks.error ? (
            <div ref={refusedRef} tabIndex={-1} className="outline-none">
              {checks.hidden ? (
                <ScanUnavailable kind="snapshot" onClose={checks.clearError} />
              ) : (
                <ScanStartError kind="snapshot" error={checks.error} onClose={checks.clearError} />
              )}
            </div>
          ) : null}
          {adopt.allowed && list.rows.length ? (
            <p className="text-small text-ink-2" data-testid="adopt-single-only">
              Kuinn can bring in single listings only. If a listing outside Kuinn belongs to a group of sizes or colours, change it in Seller Central.
            </p>
          ) : null}
          <RowCtx.Provider value={rowParts}>
            <DataTable<ListingSnapshot>
              label={LISTINGS_ON_AMAZON}
              data={list.rows}
              isLoading={list.isPending}
              error={list.error}
              onRetry={() => void list.refetch()}
              hasMore={list.hasNextPage}
              onLoadMore={() => void list.fetchNextPage()}
              isLoadingMore={list.isFetchingNextPage}
              columns={canCheck ? allColumns : browseColumns}
              getRowId={(s) => s.id}
              // The health column needs the room: between 1024 and 1280 px the rows stay cards.
              cardBreakpoint="xl"
              enableRowSelection={canCheck && asking === null}
              rowSelection={selection}
              onRowSelectionChange={setSelection}
              bulkBar={(selected, clear) => {
                const cap = scanCapLine(selected.length, 'snapshot')
                return (
                  <BulkBar count={selected.length} onClear={clear}>
                    <Button size="sm" disabled={asking !== null || !!cap} onClick={() => void checkSelected(selected)} data-testid="check-selected">
                      Check health of {selected.length.toLocaleString('en-IN')}
                    </Button>
                    {cap ? (
                      <p className="w-full text-caption text-ink-2" data-testid="check-cap">
                        {cap}
                      </p>
                    ) : null}
                  </BulkBar>
                )
              }}
              toolbar={toolbar}
              renderCard={(s, row) => (
                <LaCard pad="sm" className="flex flex-col gap-2">
                  <div className="flex min-w-0 items-start gap-3">
                    {canCheck ? (
                      <Checkbox className="mt-0.5" checked={row.selected} disabled={!row.canSelect} onCheckedChange={(v) => row.toggle(!!v)} aria-label={`Select ${rowName(s)}`} />
                    ) : null}
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ink">{s.title || 'No title in this read'}</p>
                      <p className="truncate font-mono text-caption text-ink-3">SKU {s.seller_sku}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StateChip s={s} />
                    <span className="text-small text-ink-2">{inKuinn(s) ? 'In Kuinn' : 'Not in Kuinn'} · checked {clock(s.fetched_at)}</span>
                  </div>
                  {rowParts.health(s)}
                  <div className="self-start empty:hidden">{rowParts.action(s)}</div>
                </LaCard>
              )}
              empty={
                <EmptyState
                  icon="download"
                  title={kuinn === 'all' && !search.suppressed ? 'No listings read yet' : 'Nothing matches'}
                  description={
                    kuinn === 'all' && !search.suppressed ? 'Read your Amazon listings and they show here.' : 'No listing matches these filters. Try another one.'
                  }
                />
              }
            />
          </RowCtx.Provider>
        </div>
      )}
      <AdoptDialog snapshot={adopt.confirm} onClose={() => adopt.ask(null)} onConfirm={adopt.run} />
    </Page>
  )
}
