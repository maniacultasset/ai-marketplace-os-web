/**
 * Marketplace listings, /marketplace-listings (V2 Week 2). Draft pending the team's flow review.
 *
 * The latest read of each Amazon listing, including the ones Kuinn did not create, in the server's
 * order and paged with its cursor; filters for in Kuinn, suppressed and the seller account.
 * "Import listings from Amazon" starts (or rejoins) the catalog import and follows its job; the
 * one-day cooldown reads as a wait, never an error. Each row not yet in Kuinn offers "Bring into
 * Kuinn" (only while adopt is on), which says first what Kuinn will and will not send later; each
 * refusal is named in plain words and a success links to the new Kuinn listing.
 *
 * Every row shows its newest health check and offers "Check health", in Kuinn or not (./checks-api.ts;
 * D10: only a fix needs the listing in Kuinn). A role that may not ask for checks reads the scores.
 *
 * Behind GET /tenants/me `capabilities.catalog_import_enabled`; Bring into Kuinn also behind
 * `listing_health_adopt_enabled`. A 501 hides what it answers for.
 */
import { Link } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { describeError, isApiError, isNotImplemented } from '@/api/errors'
import { newIdempotencyKey, useIntentKey } from '@/api/idempotency'
import { Page, PageHeader } from '@/components/app/page-header'
import { columnHelper, DataTable } from '@/components/data-table'
import { Banner, LaCard, ProgressBar, Segmented } from '@/components/la'
import { CHIP_TONE } from '@/components/la/status-chip'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { NotAvailableYet } from '@/components/states/not-available-yet'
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useBrandProfile } from '@/features/brand/api'
import { useScanSelectedShown } from '@/features/bulk-review/scan-api'
import { ScanStartError, ScanUnavailable } from '@/features/bulk-review/scan-selected'
import { clock, mpName } from '@/features/listing-flow/format'
import { useCurrentMarketplaceAccounts, useMarketplaceAccounts, type MarketplaceAccount } from '@/features/marketplaces/api'
import { useJobPolling } from '@/hooks/use-job-polling'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { useAdoptEnabled, useAdoptSnapshot, useCatalogImportEnabled, useSnapshots, useStartCatalogImport } from './api'
import { useRecentScans, useSnapshotChecks } from './checks-api'
import { checkView, scansBySnapshot } from './checks-model'
import { HealthCell } from './health-cell'
import {
  adoptOff,
  adoptRefusal,
  importJobView,
  importOff,
  importRefusal,
  KUINN_FILTERS,
  liveState,
  ORIGIN_LABEL,
  snapshotFilters,
  type AdoptOut,
  type KuinnFilter,
  type ListingSnapshot,
  type MarketplaceListingsSearch,
} from './model'

/** The import job this browser started per account, so coming back to the page still follows it. */
const importJobs = new Map<string, string>()

const rowName = (s: Pick<ListingSnapshot, 'title' | 'seller_sku'>) => s.title || `SKU ${s.seller_sku}`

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

/** "Import listings from Amazon" with the job's progress, the cooldown and every refusal in words. */
function ImportCard({ account }: { account: MarketplaceAccount | null | undefined }) {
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
        <p className="font-semibold text-ink">Connect Amazon to import your listings</p>
        <p className="mt-1 text-small text-ink-2">Kuinn reads the listings on your Amazon seller account, including the ones Kuinn did not create.</p>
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
          <p className="font-semibold text-ink">Import listings from Amazon</p>
          <p className="mt-1 text-small text-ink-2">Kuinn reads your existing Amazon listings and shows them on this page. Nothing is changed on Amazon.</p>
        </div>
        {reconnect ? null : (
          <Button size="sm" onClick={go} disabled={start.isPending || !!view?.working} data-testid="import-start">
            {start.isPending ? <Spinner data-icon="inline-start" aria-hidden /> : null}
            {view?.working ? 'Import running' : 'Import listings from Amazon'}
          </Button>
        )}
      </div>
      {reconnect ? (
        <Banner tone="attention" title="Reconnect Amazon first" className="mt-3" data-testid="import-reconnect">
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
          {view.working && pct > 0 ? <ProgressBar value={pct / 100} label="Import progress" className="mt-2" /> : null}
          {job.isWaitingForWorker ? <p className="mt-1 text-caption text-ink-3">Waiting for a worker…</p> : null}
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

type AdoptResult = { snapshotId: string; name: string; sku: string } & ({ ok: true; out: AdoptOut } | { ok: false; error: unknown })

function AdoptResults({ results, onClose, focusRef }: { results: AdoptResult[]; onClose: () => void; focusRef: RefObject<HTMLDivElement | null> }) {
  if (!results.length) return null
  // After a run the row's button may be gone (it becomes Open in Kuinn): focus moves here.
  return (
    <div ref={focusRef} tabIndex={-1} className="outline-none">
      <Banner
        tone={results.every((r) => r.ok) ? 'success' : 'attention'}
        role="status"
        title="Bring into Kuinn"
        data-testid="adopt-results"
        action={
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        }
      >
        <ul className="mt-1 flex flex-col gap-2 text-small" aria-label="Bring into Kuinn results, newest first">
          {results.map((r) => {
            if (r.ok)
              return (
                <li key={r.snapshotId} data-testid="adopt-done">
                  <span className="font-semibold">{r.name}</span>: {r.out.created ? 'now a Kuinn listing.' : 'already a Kuinn listing.'}{' '}
                  <Link to="/listings/$listingId/review" params={{ listingId: r.out.listing_id }} className="font-semibold hover:underline">
                    Open the Kuinn listing
                  </Link>
                </li>
              )
            const refusal = adoptRefusal(r.error)
            return (
              <li key={r.snapshotId} data-testid={refusal?.testId ?? 'adopt-error'}>
                <span className="font-semibold">{r.name}</span>: {refusal ? `${refusal.title}. ${refusal.line}` : `Kuinn couldn’t bring it in. ${describeError(r.error)}`}{' '}
                {refusal?.link ? (
                  <Link to={refusal.link.to} className="font-semibold hover:underline">
                    {refusal.link.label}
                  </Link>
                ) : null}
                {!refusal && isApiError(r.error) ? <ReferenceId id={r.error.correlationId} className="inline" /> : null}
              </li>
            )
          })}
        </ul>
      </Banner>
    </div>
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

const col = columnHelper<ListingSnapshot>()
const columns = col.columns([
  col.display({
    id: 'listing',
    header: 'Listing',
    cell: ({ row }) => (
      <div className="min-w-0">
        <p className="truncate font-semibold text-ink">{row.original.title || 'No title in this read'}</p>
        <p className="truncate font-mono text-caption text-ink-3">
          SKU {row.original.seller_sku}
          {row.original.asin ? ` · ASIN ${row.original.asin}` : ''}
        </p>
      </div>
    ),
    meta: { className: 'max-w-72' },
  }),
  col.display({ id: 'state', header: 'On Amazon', cell: ({ row }) => <StateChip s={row.original} /> }),
  col.display({ id: 'health', header: 'Health', cell: ({ row }) => <RowPart part="health" s={row.original} />, meta: { cellClassName: 'py-2' } }),
  col.display({ id: 'kuinn', header: 'In Kuinn', cell: ({ row }) => <RowPart part="inKuinn" s={row.original} /> }),
  col.display({
    id: 'read',
    header: 'Last read',
    cell: ({ row }) => (
      <span className="text-ink-2 tabular-nums">
        {clock(row.original.fetched_at)}
        <span className="block text-caption text-ink-3">{ORIGIN_LABEL[row.original.origin]}</span>
      </span>
    ),
  }),
  col.display({
    id: 'action',
    header: () => <span className="sr-only">Action</span>,
    cell: ({ row }) => (
      <div className="flex justify-end">
        <RowPart part="action" s={row.original} />
      </div>
    ),
    meta: { className: 'w-44 text-right' },
  }),
])

export type OnMarketplaceListingsSearch = (patch: Partial<MarketplaceListingsSearch>) => void

export function MarketplaceListingsPage({ search, onSearch }: { search: MarketplaceListingsSearch; onSearch: OnMarketplaceListingsSearch }) {
  const profile = useBrandProfile()
  const enabled = useCatalogImportEnabled()
  const adoptOn = useAdoptEnabled()
  const can = useCan()
  const list = useSnapshots(snapshotFilters(search))
  const current = useCurrentMarketplaceAccounts()
  const accounts = useMarketplaceAccounts()
  const adopt = useAdoptSnapshot()
  const [confirm, setConfirm] = useState<ListingSnapshot | null>(null)
  const [results, setResults] = useState<AdoptResult[]>([])
  const [adoptHidden, setAdoptHidden] = useState(false)
  // snapshot id -> the Kuinn listing its Bring into Kuinn made or found. The read is not rewritten by
  // the adopt (only the next listing read records the link), so the row trusts this answer meanwhile.
  const [adopted, setAdopted] = useState<ReadonlyMap<string, string>>(() => new Map())
  const [answered, setAnswered] = useState(0)
  const resultsRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (answered) resultsRef.current?.focus()
  }, [answered])
  const checks = useSnapshotChecks()
  const recent = useRecentScans()
  const known = useMemo(() => scansBySnapshot(recent.data?.rows ?? []), [recent.data])
  const canCheck = useScanSelectedShown() && !checks.hidden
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
        <NotFound title="Marketplace listings are not on for this brand" description="Your Kuinn listings are still on the Products page." backTo="/products" backLabel="Go to products" />
      </Page>
    )

  const off = isNotImplemented(list.error)
  const mayImport = can(OP_ACTION['POST /listing-health/catalog-imports'])
  const adoptable = adoptOn && !adoptHidden && can(OP_ACTION['POST /listing-health/snapshots/{snapshot_id}/adopt'])
  const amazon = current.data?.live.amazon ?? null
  const amazonAccounts = accounts.rows.filter((a) => a.marketplace === 'amazon')
  const kuinn: KuinnFilter = search.kuinn ?? 'all'

  const runAdopt = (s: ListingSnapshot) => {
    setConfirm(null)
    const base = { snapshotId: s.id, name: rowName(s), sku: s.seller_sku }
    // One key per Bring into Kuinn: the server answers a repeat of the SKU with the same listing.
    adopt.mutate(
      { snapshotId: s.id, key: newIdempotencyKey() },
      {
        onSuccess: (out) => {
          setAdopted((m) => new Map(m).set(s.id, out.listing_id))
          setResults((r) => [{ ...base, ok: true as const, out }, ...r.filter((x) => x.snapshotId !== s.id)])
          setAnswered((n) => n + 1)
        },
        onError: (error) => {
          if (adoptOff(error)) {
            setAdoptHidden(true)
            return
          }
          setResults((r) => [{ ...base, ok: false as const, error }, ...r.filter((x) => x.snapshotId !== s.id)])
          setAnswered((n) => n + 1)
        },
      },
    )
  }
  const pendingId = adopt.isPending ? adopt.variables?.snapshotId : undefined
  const inKuinn = (s: ListingSnapshot) => s.in_kuinn || adopted.has(s.id)

  const itemOf = new Map(checks.items.map((i) => [i.targetId, i]))
  const healthCell = (s: ListingSnapshot) => (
    <HealthCell
      view={checkView(itemOf.get(s.id), known.get(s.id))}
      checks={recent.data ? 'ready' : recent.isError ? 'error' : 'loading'}
      name={rowName(s)}
      canCheck={canCheck}
      starting={checks.starting.has(s.id)}
      onCheck={() => void checks.start([s.id])}
    />
  )

  const rowParts: RowParts = {
    health: healthCell,
    inKuinn,
    action: (s) => (
      <RowAction s={s} adoptedListingId={adopted.get(s.id)} adoptable={adoptable} pending={pendingId === s.id} busy={adopt.isPending} onAdopt={setConfirm} />
    ),
  }

  const toolbar = (
    <div className="flex flex-wrap items-center gap-3">
      <Segmented<KuinnFilter>
        label="In Kuinn"
        value={kuinn}
        options={KUINN_FILTERS.map((f) => ({ value: f.value, label: f.label }))}
        onChange={(v) => onSearch({ kuinn: v === 'all' ? undefined : v })}
      />
      <Segmented<'any' | 'yes'>
        label="Suppressed"
        value={search.suppressed ?? 'any'}
        options={[
          { value: 'any', label: 'Any state' },
          { value: 'yes', label: 'Suppressed only' },
        ]}
        onChange={(v) => onSearch({ suppressed: v === 'yes' ? 'yes' : undefined })}
      />
      {amazonAccounts.length > 1 ? (
        <Select value={search.account ?? 'any'} onValueChange={(v) => onSearch({ account: v === 'any' ? undefined : v })}>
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
      <PageHeader title="Marketplace listings" description="Your Amazon listings as Kuinn last read them, including the ones Kuinn did not create." />
      {off ? (
        <LaCard pad="none">
          <NotAvailableYet title="Marketplace listings are not available yet" description="Your Kuinn listings are still on the Products page." />
        </LaCard>
      ) : (
        <div className="flex flex-col gap-4">
          {/* Only once the accounts read lands: a failed read must not claim there is no Amazon account. */}
          {mayImport && current.data ? <ImportCard key={amazon?.id ?? 'none'} account={amazon} /> : null}
          <AdoptResults results={results} onClose={() => setResults([])} focusRef={resultsRef} />
          {checks.error ? (
            <div ref={refusedRef} tabIndex={-1} className="outline-none">
              {checks.hidden ? (
                <ScanUnavailable kind="snapshot" onClose={checks.clearError} />
              ) : (
                <ScanStartError kind="snapshot" error={checks.error} onClose={checks.clearError} />
              )}
            </div>
          ) : null}
          <RowCtx.Provider value={rowParts}>
          <DataTable<ListingSnapshot>
            label="Marketplace listings"
            data={list.rows}
            isLoading={list.isPending}
            error={list.error}
            onRetry={() => void list.refetch()}
            hasMore={list.hasNextPage}
            onLoadMore={() => void list.fetchNextPage()}
            isLoadingMore={list.isFetchingNextPage}
            columns={columns}
            getRowId={(s) => s.id}
            // The health column needs the room: between 1024 and 1280 px the rows stay cards.
            cardBreakpoint="xl"
            toolbar={toolbar}
            renderCard={(s) => (
              <LaCard pad="sm" className="flex flex-col gap-2">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-ink">{s.title || 'No title in this read'}</p>
                  <p className="truncate font-mono text-caption text-ink-3">SKU {s.seller_sku}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StateChip s={s} />
                  <span className="text-small text-ink-2">{inKuinn(s) ? 'In Kuinn' : 'Not in Kuinn'} · read {clock(s.fetched_at)}</span>
                </div>
                {rowParts.health(s)}
                {rowParts.action(s)}
              </LaCard>
            )}
            empty={
              <EmptyState
                icon="download"
                title={kuinn === 'all' && !search.suppressed ? 'No listings read yet' : 'Nothing matches'}
                description={
                  kuinn === 'all' && !search.suppressed ? 'Import your listings from Amazon and they show here.' : 'No listing matches these filters. Try another one.'
                }
              />
            }
          />
          </RowCtx.Provider>
        </div>
      )}
      {/* What Bring into Kuinn does, before it does it. */}
      <AlertDialog open={!!confirm} onOpenChange={(o) => (o ? null : setConfirm(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Bring {confirm ? rowName(confirm) : 'this listing'} into Kuinn?</AlertDialogTitle>
            <AlertDialogDescription>
              Kuinn makes a product and a listing from the text Amazon shows now. Nothing is sent to Amazon now.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-small text-ink-2" data-testid="adopt-promise">
            <li>Later, Kuinn only ever sends changed text, and only after it is approved in Kuinn.</li>
            <li>Kuinn never sends images, price or your seller details for this listing.</li>
          </ul>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => confirm && runAdopt(confirm)} data-testid="adopt-confirm">
              Bring into Kuinn
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  )
}
