/**
 * 18 "What {marketplace} receives" (/listings/$listingId/mapping), drawn on the listing's real
 * marketplace (Amazon or Flipkart; Myntra is not in the API, C-5). Reads (use-listing-checks.ts):
 * the listing, its latest validation, the adapter preview and the rules. The mapping table is
 * mapping.ts; the gates are gates.ts. "Needs you" opens the Inbox
 * (issues view), where its open issues are; answering there is not in the API yet.
 */
import { Link } from '@tanstack/react-router'
import { isApiError, isNotFound } from '@/api/errors'
import { Page } from '@/components/app/page-header'
import { Banner, CardHead, LaCard, StatusChip, TagChip } from '@/components/la'
import { ErrorState } from '@/components/states/error-state'
import { NotFound } from '@/components/states/not-found'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { recallJob } from '@/features/listings/job-memory'
import type { ListingDetail } from '@/features/listings/model'
import { categoryText } from '@/features/products/own-words'
import { listingChip, needsYourInfo } from '@/lib/listing-chip'
import { WaitingLine } from './waiting-line'
import { useChipContext } from './publishing'
import { cn } from '@/lib/utils'
import { STICKY_ASIDE } from '@/components/app/split-layout'
import { categoryLabel, clock, fieldLabel, findingText, isProductField, mpName } from './format'
import { FindingSkus } from './findings-card'
import { CHECKS_TITLE, groupRepeats, plural, type ErrorItem } from './gates'
import { attrLabel, mappingRows, otherFindings, type MappingRow, type RowState } from './mapping'
import { CardSkeleton, GATE_CHIP, GateLegend, GateList, GateListSkeleton, HeadSkeleton, ScreenHead } from './ui'
import { useListingChecks } from './use-listing-checks'

export function MappingScreen({ listingId }: { listingId: string }) {
  const c = useListingChecks(listingId)
  if (c.listingQ.isPending)
    return (
      <Page>
        <div aria-busy="true" aria-label="Loading what the marketplace receives">
          <HeadSkeleton />
          <Skeleton className="mb-4 h-[50px] w-full rounded-banner" />
          <div className="grid items-start gap-4 lg:grid-cols-[1.7fr_1fr]">
            <TableSkeleton />
            <CardSkeleton lines={9} />
          </div>
        </div>
      </Page>
    )
  if (c.listingQ.error || !c.listing) {
    if (isNotFound(c.listingQ.error) || (isApiError(c.listingQ.error) && c.listingQ.error.status === 422))
      return (
        <Page>
          <NotFound title="Listing not found" description="There is no listing with this ID in this brand." backTo="/products" backLabel="Back to products" />
        </Page>
      )
    return (
      <Page>
        <LaCard>
          <ErrorState error={c.listingQ.error} title="Couldn’t load this listing" onRetry={() => void c.listingQ.refetch()} />
        </LaCard>
      </Page>
    )
  }
  return <MappingBody checks={c} listing={c.listing} />
}

const STATE_WORD: Record<RowState, string> = { passed: 'Passed', warning: 'Warning', blocked: 'Blocked', unchecked: 'Not checked yet' }

function MappingBody({ checks, listing }: { checks: ReturnType<typeof useListingChecks>; listing: ListingDetail }) {
  const mp = mpName(listing.marketplace)
  const category = listing.category ?? listing.content?.category ?? null
  const { findings, checked, stage } = checks.current
  const previewErrors = checks.previewErrors
  const categoryName = category ? categoryText(category, checks.product.data?.product_type) : categoryLabel(category)
  const all = [...findings, ...previewErrors]
  const payload = checks.preview.data?.items?.find((i) => i.item_role !== 'parent')?.payload ?? checks.preview.data?.items?.[0]?.payload
  const rows = mappingRows({ attributes: listing.content?.attributes, payload, rules: checks.rules ?? [], findings: all, checked })
  const others = otherFindings(all)
  const needsYou = (f: (typeof all)[number]) => f.severity === 'error' && (f.retry_class === 'user_action' || !f.auto_fixable)
  // Only validation findings become Inbox issues (services/issues.py: version validation runs and
  // publish results). The preview writes nothing, so its errors are listed apart and not counted.
  const needs = findings.filter(needsYou)
  const previewNeeds = previewErrors.filter(needsYou)
  // Each field once: a fact missing on five sizes is one name, not five.
  const fieldNames = (list: typeof all) => [...new Set(list.map((f) => fieldLabel(f.field)))]
  const needNames = fieldNames(needs)
  const previewNames = fieldNames(previewNeeds)
  const chip = listingChip(listing, useChipContext())
  const busy = listing.status === 'generating' || listing.status === 'publishing'
  const runJob = busy ? recallJob(listing.id) : null
  const rulesLine = [
    stage?.rules_version != null ? `Rules version ${stage.rules_version}.` : '',
    checks.rules ? `${plural(checks.rules.length, 'rule')} ${checks.rules.length === 1 ? 'applies' : 'apply'}.` : '',
  ]
    .filter(Boolean)
    .join(' ')
  const tableLoading = !checks.rules && checks.rulesQ.isPending
  const productId = listing.product_id ?? null

  return (
    <Page>
      <ScreenHead
        title={checks.product.data ? checks.product.data.title : checks.product.isPending ? null : 'Untitled product'}
        sub={`What ${mp} receives · Category: ${categoryName}`}
        right={
          // The listing's one headline, with the server's count. This page's own findings are never counted beside it.
          <>
            <Button variant="ghost" size="sm" asChild>
              <Link to="/listings/$listingId/review" params={{ listingId: listing.id }}>
                Back to review
              </Link>
            </Button>
            {needs.length && !needsYourInfo(listing) ? (
              <StatusChip status="needs-you" data-testid="mapping-chip">
                Needs you
              </StatusChip>
            ) : (
              <StatusChip status={chip.status} data-testid="mapping-chip">
                {chip.label}
              </StatusChip>
            )}
          </>
        }
      />

      <WaitingLine listings={[listing]} className="mb-3 text-small" />
      {busy ? (
        <Banner
          tone="neutral"
          role="status"
          className="mb-3 animate-page-in"
          title={listing.status === 'generating' ? 'Kuinn is rewriting this listing…' : `Sending to ${mp}…`}
          action={
            runJob ? (
              <Button size="sm" variant="secondary" asChild>
                <Link to="/runs/$runId" params={{ runId: runJob }}>
                  Watch the run
                </Link>
              </Button>
            ) : undefined
          }
        >
          This page updates on its own.
        </Banner>
      ) : null}

      <Banner
        tone="info"
        icon="file"
        className="mb-4"
        action={
          <Button size="sm" variant="secondary" asChild>
            <Link to="/rules" search={{ marketplace: listing.marketplace, category: category ?? undefined }}>
              View rules
            </Link>
          </Button>
        }
      >
        Rules used:{' '}
        <b>
          {mp} · {categoryName}
        </b>
        {stage ? ` · checked ${clock(stage.created_at)}` : ' · this version has not been checked yet'}
        {rulesLine ? (
          <details data-testid="rules-details">
            <summary className="focus-ring w-fit cursor-pointer rounded-sm py-1 font-semibold">Details</summary>
            <p>{rulesLine}</p>
          </details>
        ) : null}
      </Banner>

      <div
        aria-busy={busy}
        className={cn('grid items-start gap-4 transition-opacity duration-200 lg:grid-cols-[1.7fr_1fr]', busy && 'opacity-60')}
      >
        <div className="flex min-w-0 flex-col gap-4">
          {/* Said once, above the table: the rows themselves only say "Not matched". */}
          {!tableLoading && rows.some(unmatched) ? (
            <p className="text-small text-ink-2" data-testid="not-matched-note">
              Kuinn could not match the rows marked “Not matched” to a field name on {mp}.
            </p>
          ) : null}
          {!tableLoading && rows.some((r) => !r.yourValue && !r.marketplaceField) ? (
            <p className="text-small text-ink-2" data-testid="not-sent-note">
              Add these on the product if you know them.{' '}
              {productId ? (
                <Link to="/products/$productId" params={{ productId }} className="focus-ring rounded-sm font-semibold text-brand hover:underline">
                  Open the product
                </Link>
              ) : null}
            </p>
          ) : null}
          <MappingTable rows={rows} mp={mp} loading={tableLoading} />
          {others.length ? <OtherFindings items={others} productId={productId} /> : null}
        </div>
        <div className={cn('flex min-w-0 flex-col gap-4', STICKY_ASIDE)}>
          <LaCard data-testid="gates-card">
            <h3 className="text-h3 text-ink">{CHECKS_TITLE}</h3>
            {checks.gatesReady ? (
              <>
                <GateList gates={checks.gates} layout="list" />
                {/* A gate blocked without a finding (no image) has no row in the table: say why here. */}
                {checks.gates
                  .filter((g) => g.state === 'blocked' && g.findings.length === 0 && g.id !== 'submission')
                  .map((g) => (
                    <p key={g.id} className="mt-2 text-small text-attention-ink" data-testid={`gate-note-${g.id}`}>
                      {g.label}: {g.note}
                    </p>
                  ))}
              </>
            ) : (
              <GateListSkeleton layout="list" />
            )}
            <GateLegend className="mt-3" />
          </LaCard>
          {needs.length || previewNeeds.length ? (
            <LaCard emphasis="attention" data-testid="needs-input">
              <b className="text-ink">Needs you</b>
              {needs.length ? (
                <>
                  <p className="mt-1 text-small text-attention-ink">
                    {needNames.slice(0, 3).join(', ')}
                    {needNames.length > 3 ? ` and ${needNames.length - 3} more` : ''}. The open items are in your Inbox.
                  </p>
                  <Button size="sm" variant="warn" className="mt-3" asChild>
                    <Link to="/inbox" search={{ view: 'issues' }}>
                      Open Inbox
                    </Link>
                  </Button>
                </>
              ) : null}
              {previewNeeds.length ? (
                <p className="mt-2 text-small text-attention-ink" data-testid="preview-needs">
                  {mp} would also refuse {previewNames.slice(0, 3).join(', ')}
                  {previewNames.length > 3 ? ` and ${previewNames.length - 3} more` : ''}. These are not in the Inbox: fix them in the product or the listing.
                </p>
              ) : null}
            </LaCard>
          ) : null}
        </div>
      </div>
    </Page>
  )
}

function RuleTag({ row }: { row: MappingRow }) {
  return (
    <TagChip tone="tag" className={cn('self-start', row.rule === 'No rule' && 'border-dashed text-ink-3')}>
      {row.rule}
    </TagChip>
  )
}

/** A value Kuinn could not place in a marketplace field. */
const unmatched = (r: Pick<MappingRow, 'yourValue' | 'marketplaceField'>) => !!r.yourValue && !r.marketplaceField

export function StateCell({ row }: { row: MappingRow }) {
  // Not matched to a field: nobody checked it there, so it never reads as passed.
  const state = unmatched(row) && row.state === 'passed' ? 'unchecked' : row.state
  return <StatusChip status={GATE_CHIP[state]} iconOnly label={`${attrLabel(row.key)}: ${STATE_WORD[state]}`} />
}

export function FieldCell({ row }: { row: MappingRow }) {
  // What to do about a missing value is said once, above the table; a blocking problem keeps its own words.
  const f = row.yourValue || row.state === 'blocked' ? row.findings[0] : undefined
  return (
    <span className="min-w-0">
      {row.marketplaceField ? (
        <span className="break-words text-ink" title={row.marketplaceField.name}>
          {attrLabel(row.key)}: {row.marketplaceField.value || <span className="text-ink-3">empty</span>}
        </span>
      ) : (
        <span className="text-ink-3">{row.yourValue ? 'Not matched' : 'Not sent, no value yet'}</span>
      )}
      {f ? <small className="block text-caption text-ink-3">{findingText(f).suggestion ?? findingText(f).message}</small> : null}
    </span>
  )
}

const COLS = 'grid grid-cols-[1.1fr_1.2fr_120px_56px] items-center gap-3'

/** Shaped like the table: the sunken header row, then four rows on the same column template. */
function TableSkeleton() {
  return (
    <LaCard pad="none" className="overflow-hidden" aria-hidden>
      <div className={cn(COLS, 'border-b border-line bg-sunken px-4 py-2.5')}>
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-4 w-12" />
        <Skeleton className="h-4 w-10" />
      </div>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className={cn(COLS, 'min-h-12 border-b border-line px-4 py-3 last:border-b-0')}>
          <Skeleton className="h-4" style={{ width: `${80 - i * 10}%` }} />
          <Skeleton className="h-4" style={{ width: `${70 - i * 8}%` }} />
          <Skeleton className="h-5 w-20 rounded-full" />
          <Skeleton className="size-6 rounded-full" />
        </div>
      ))}
    </LaCard>
  )
}

function MappingTable({ rows, mp, loading }: { rows: readonly MappingRow[]; mp: string; loading: boolean }) {
  if (loading) return <TableSkeleton />
  if (!rows.length)
    return (
      <LaCard data-testid="mapping-empty">
        <CardHead title="No product details to show" sub="This listing has no product details, and no rule for this category asks for one." />
      </LaCard>
    )
  // Tables become cards below 1024px (build notes).
  return (
    <LaCard pad="none" className="overflow-hidden" data-testid="mapping-table">
      <div className="hidden lg:block" role="table" aria-label={`What ${mp} receives`}>
        <div role="row" className={cn(COLS, 'border-b border-line bg-sunken px-4 py-2.5 text-caption font-bold text-ink-2')}>
          <span role="columnheader">Your product</span>
          <span role="columnheader">{mp} field</span>
          <span role="columnheader">Rule</span>
          <span role="columnheader">State</span>
        </div>
        {rows.map((r) => (
          <div
            role="row"
            key={r.path}
            data-row={r.key}
            data-state={r.state}
            className={cn(
              COLS,
              'min-h-12 border-b border-line px-4 py-3 text-body last:border-b-0',
              (r.state === 'blocked' || r.state === 'warning') && 'bg-attention-tint',
            )}
          >
            <span role="cell" className="min-w-0 break-words text-ink">
              {attrLabel(r.key)}: {r.yourValue ?? <span className="text-ink-3">not provided</span>}
            </span>
            <span role="cell" className="min-w-0">
              <FieldCell row={r} />
            </span>
            <span role="cell">
              <RuleTag row={r} />
            </span>
            <span role="cell">
              <StateCell row={r} />
            </span>
          </div>
        ))}
      </div>
      <ul className="m-0 list-none p-0 lg:hidden" aria-label={`What ${mp} receives`}>
        {rows.map((r) => (
          <li key={r.path} className={cn('flex flex-col gap-2 border-b border-line p-4 last:border-b-0', (r.state === 'blocked' || r.state === 'warning') && 'bg-attention-tint')}>
            <div className="flex items-center justify-between gap-3">
              <b className="text-ink">{attrLabel(r.key)}</b>
              <StateCell row={r} />
            </div>
            <p className="text-small text-ink">Yours: {r.yourValue ?? <span className="text-ink-3">not provided</span>}</p>
            <div className="text-small">
              <FieldCell row={r} />
            </div>
            <RuleTag row={r} />
          </li>
        ))}
      </ul>
    </LaCard>
  )
}

export function OtherFindings({ items, productId }: { items: readonly ErrorItem[]; productId: string | null }) {
  return (
    <LaCard data-testid="other-findings">
      <CardHead title="Other findings" sub="Not about one product detail: the text, the photos or the whole listing." />
      <ul className="m-0 mt-3 flex list-none flex-col p-0">
        {groupRepeats(items).map((row, i) => {
          const f = row.finding
          const text = findingText(f)
          // B13: a product fact is fixed on the product page; say so and link there.
          const onProduct = !!productId && isProductField(f.field)
          return (
            <li key={i} className="flex items-start gap-3 border-b border-line py-3 last:border-b-0 last:pb-0">
              <StatusChip status={f.severity === 'error' ? 'blocked' : 'needs-you'} iconOnly label={f.severity === 'error' ? 'Blocking' : 'Warning'} />
              <div className="min-w-0">
                <p className="text-body text-ink">{text.message}</p>
                <FindingSkus row={row} />
                {text.suggestion ? <p className="text-small text-ink-2">{text.suggestion}</p> : null}
                {f.field ? (
                  <p className="text-caption text-ink-3" title={f.field}>
                    {fieldLabel(f.field)}
                  </p>
                ) : null}
                {onProduct ? (
                  <Link
                    to="/products/$productId"
                    params={{ productId: productId! }}
                    className="mt-1 inline-flex min-h-10 items-center text-small font-bold text-brand underline-offset-4 hover:underline"
                    data-testid="finding-product-link"
                  >
                    Open the product page
                  </Link>
                ) : null}
              </div>
            </li>
          )
        })}
      </ul>
    </LaCard>
  )
}
