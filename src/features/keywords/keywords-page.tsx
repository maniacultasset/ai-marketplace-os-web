/**
 * Keywords for one listing, /listings/$listingId/keywords (V2 Week 2). Draft pending the team's
 * flow review.
 *
 * The latest keyword set from the listing's health scan: its clusters in the server's order, each
 * term with its relevance and where it comes from (no search volumes), the coverage map, a notice
 * when the listing changed after the scan, and "Add to search terms" for the strong and good
 * matches. An apply is a seller edit: one new version that another person approves, or the owner while
 * owner approval is on. How full the marketplace's search terms are shows where terms are picked, and
 * picks that do not fit are said before the click. Below lg a bar at the bottom carries the count and
 * the button.
 * Behind GET /tenants/me `capabilities.keywords_enabled`; a 501 or 404 read hides the screen.
 */
import { Link } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { describeError, isApiError, isNotFound, isNotImplemented } from '@/api/errors'
import { useIntentKey } from '@/api/idempotency'
import { Page, PageHeader } from '@/components/app/page-header'
import { Banner, CardHead, Icon, LaCard, ProgressBar } from '@/components/la'
import { FooterBar } from '@/components/la/footer-bar'
import { CHIP_TONE } from '@/components/la/status-chip'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { NotAvailableYet } from '@/components/states/not-available-yet'
import { NotFound } from '@/components/states/not-found'
import { ReferenceId } from '@/components/states/reference-id'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useBrandProfile } from '@/features/brand/api'
import { clock, mpName } from '@/features/listing-flow/format'
import { useListing } from '@/features/listings/api'
import { LAMPS } from '@/features/products/categories'
import { OTHER_CLOTHING } from '@/features/products/own-words'
import { useOwnerMayApproveOwn } from '@/features/team-account/approver'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { cn } from '@/lib/utils'
import { useApplyKeywords, useKeywordsEnabled, useListingKeywords } from './api'
import {
  applyNote,
  applyRefusal,
  applyResult,
  CLUSTER_NOTE,
  clusterName,
  coverageRows,
  MAX_APPLY_TERMS,
  mayRefuseEdit,
  NOT_USED,
  PLACEMENT_NAME,
  PLACEMENTS,
  pickableTerms,
  relevanceMeta,
  searchSpace,
  skipReason,
  sourceLabel,
  termAt,
  type KeywordApplyOut,
  type KeywordSet,
  type KeywordTerm,
  type ListingStatus,
  type SearchSpaceView,
  type SpaceProblem,
} from './model'

/** The Search terms card on Review, where a seller removes some. */
const TERMS_CARD = 'section-keywords'

/** Types Kuinn has no keyword data for: a scan never finds a term for them. */
const NO_KEYWORDS_FOR: readonly string[] = [OTHER_CLOTHING, LAMPS]

/** A glyph and a word, so a status never rests on its colour alone. */
function GlyphChip({ glyph, label, tone, ...rest }: { glyph: string; label: string; tone: keyof typeof CHIP_TONE; 'data-relevance'?: string }) {
  return (
    <span {...rest} className={cn('inline-flex h-[22px] shrink-0 items-center gap-[5px] rounded-full border px-[9px] text-caption font-semibold whitespace-nowrap', CHIP_TONE[tone])}>
      <span aria-hidden className="text-[10px] leading-none">
        {glyph}
      </span>
      {label}
    </span>
  )
}

function RelevanceChip({ relevance }: { relevance: string }) {
  const m = relevanceMeta(relevance)
  return <GlyphChip data-relevance={relevance} glyph={m.glyph} label={m.label} tone={m.tone} />
}

function ReviewLink({ listingId, at = 'terms' }: { listingId: string; at?: 'terms' | 'page' }) {
  return (
    <Link to="/listings/$listingId/review" params={{ listingId }} hash={at === 'terms' ? TERMS_CARD : undefined} className="hit-area inline-block font-semibold underline underline-offset-2">
      Open Review
    </Link>
  )
}

/** Why no more terms, or not these ones, fit, and what to do about it. */
function SpaceProblemNote({ problem, listingId, id, className }: { problem: SpaceProblem; listingId: string; id?: string; className?: string }) {
  return (
    <div id={id} className={cn('flex items-start gap-2 text-small text-attention-ink', className)} data-testid="space-problem">
      <Icon name="alert" size={14} className="mt-[calc((1lh-14px)/2)] shrink-0" />
      <div className="min-w-0">
        <p className="font-semibold">{problem.title}</p>
        <p>{problem.line}</p>
        <p className="mt-1">
          <ReviewLink listingId={listingId} />
        </p>
      </div>
    </div>
  )
}

/** How full the marketplace's search terms are, by the server's own count. */
function SearchSpaceMeter({ view, mp, picks }: { view: SearchSpaceView; mp: string; picks: number }) {
  return (
    <div data-testid="search-space">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="text-small font-semibold text-ink">{mp} search terms</p>
        <GlyphChip {...view.chip} />
      </div>
      <ProgressBar className="mt-2" value={view.limit > 0 ? view.used / view.limit : 1} label={`${mp} search terms used`} />
      <p className="mt-2 text-small text-ink-2 tabular-nums">
        {view.used} of {view.limit} bytes used{view.withChosen !== null ? `, ${view.withChosen} with your ${picks === 1 ? 'pick' : 'picks'}` : ''}
      </p>
      <p className="text-caption text-ink-3">{mp} limits search terms and backend keywords together. An English letter uses 1 byte, a Hindi letter or sign uses 3.</p>
    </div>
  )
}

function TermRow({
  term,
  selectable,
  checked,
  full,
  locked,
  onToggle,
  id,
}: {
  term: KeywordTerm
  selectable: boolean
  checked: boolean
  full: boolean
  /** An apply is on its way: the choice it carries can't change under it. */
  locked: boolean
  onToggle: () => void
  id: string
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2.5 last:border-b-0" data-testid="keyword-term">
      {selectable ? (
        <Checkbox id={id} className="after:-inset-[15px]" checked={checked} disabled={locked || (!checked && full)} onCheckedChange={onToggle} aria-label={term.term} />
      ) : (
        <span aria-hidden className="size-[18px] shrink-0" />
      )}
      <label htmlFor={selectable ? id : undefined} className="min-w-0 flex-1 text-body break-words text-ink" data-testid="keyword-name">
        {term.term}
      </label>
      {/* On a phone the match and the source sit under the term, so the term keeps the row. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 max-sm:basis-full max-sm:pl-[30px]" data-testid="keyword-meta">
        <RelevanceChip relevance={term.relevance} />
        <span className="text-caption text-ink-3">{sourceLabel(term.source)}</span>
        {term.covered ? <span className="text-caption text-ink-2">Already in the copy</span> : null}
      </div>
    </li>
  )
}

const placementNames = (cells: readonly { placement: (typeof PLACEMENTS)[number] }[]) => cells.map((c) => PLACEMENT_NAME[c.placement]).join(', ')

function CoverageMap({ set }: { set: KeywordSet }) {
  const rows = coverageRows(set.coverage)
  return (
    <LaCard data-testid="coverage-map">
      <CardHead title="Where the copy covers each group" sub="Checked by Kuinn on the scanned version of the listing." />
      {rows.length ? (
        <div className="mt-4 md:overflow-x-auto">
          {/* A phone has no room for five columns: one block per group. */}
          <ul className="flex flex-col gap-3 md:hidden" aria-label="Groups">
            {rows.map((r) => {
              const inCopy = r.cells.filter((c) => c.covered)
              const notIn = r.cells.filter((c) => !c.covered)
              return (
                <li key={r.kind} className="text-small text-ink-2" data-testid="coverage-group">
                  <p className="font-semibold text-ink">{r.name}</p>
                  {r.unused ? <p>{NOT_USED}</p> : null}
                  {inCopy.length ? <p>In: {placementNames(inCopy)}</p> : null}
                  {notIn.length && !r.unused ? <p>Not in: {placementNames(notIn)}</p> : null}
                </li>
              )
            })}
          </ul>
          <table className="hidden w-full text-small md:table">
            <thead>
              <tr className="text-left text-caption text-ink-3">
                <th scope="col" className="py-1.5 pr-3 font-semibold">
                  Group
                </th>
                {PLACEMENTS.map((p) => (
                  <th key={p} scope="col" className="px-2 py-1.5 font-semibold">
                    {PLACEMENT_NAME[p]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.kind} className="border-t border-line">
                  <th scope="row" className="py-2 pr-3 text-left font-medium text-ink">
                    {r.name}
                  </th>
                  {r.unused ? (
                    <td colSpan={PLACEMENTS.length} className="px-2 py-2 text-ink-2">
                      {NOT_USED}
                    </td>
                  ) : (
                    r.cells.map((c) => (
                      <td key={c.placement} className={cn('px-2 py-2', c.covered ? 'text-success' : 'text-ink-3')}>
                        <span aria-hidden>{c.covered ? '● ' : '– '}</span>
                        {c.covered ? 'Covered' : 'Not covered'}
                      </td>
                    ))
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-3 text-small text-ink-2">No coverage was measured in this scan.</p>
      )}
    </LaCard>
  )
}

function ApplyOutcome({ out, listingId, ownApproval }: { out: KeywordApplyOut; listingId: string; ownApproval: boolean }) {
  const r = applyResult(out, ownApproval)
  return (
    <Banner tone={r.added.length ? 'success' : 'neutral'} role="status" title={r.title} data-testid="apply-result">
      <p>{r.line}</p>
      {r.added.length ? (
        <>
          <p className="mt-2 text-small font-semibold">Added</p>
          <ul className="mt-1 flex flex-col gap-0.5 text-small" aria-label="Added terms">
            {r.added.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </>
      ) : null}
      {r.skipped.length ? (
        <>
          <p className="mt-2 text-small font-semibold">Not added</p>
          <ul className="mt-1 flex flex-col gap-0.5 text-small" aria-label="Terms not added">
            {r.skipped.map((s) => (
              <li key={s.term}>
                {s.term}: {skipReason(s.reason)}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {r.added.length ? (
        <p className="mt-2">
          <Link to="/listings/$listingId/review" params={{ listingId }} className="font-semibold underline underline-offset-2">
            Open the Review screen
          </Link>
        </p>
      ) : null}
    </Banner>
  )
}

function ApplyError({ error, listingId, status }: { error: unknown; listingId: string; status?: ListingStatus }) {
  if (isNotImplemented(error))
    return (
      <Banner tone="neutral" role="status" title="Adding terms is not available yet" data-testid="apply-not-available">
        Nothing was changed.
      </Banner>
    )
  const calm = applyRefusal(error, status)
  if (calm)
    return (
      <Banner tone="attention" role="status" title={calm.title} data-testid={calm.testId}>
        <p>{calm.line}</p>
        {calm.review ? (
          <p className="mt-2">
            <ReviewLink listingId={listingId} at={calm.review} />
          </p>
        ) : null}
      </Banner>
    )
  return (
    <Banner tone="danger" role="alert" title="The terms could not be added">
      <p>{describeError(error)}</p>
      {isApiError(error) ? <ReferenceId id={error.correlationId} /> : null}
    </Banner>
  )
}

function KeywordsSkeleton() {
  return (
    <div aria-busy="true" className="grid items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
      <Skeleton className="h-72 rounded-card" />
      <Skeleton className="h-48 rounded-card" />
    </div>
  )
}

export function KeywordsPage({ listingId }: { listingId: string }) {
  const profile = useBrandProfile()
  const enabled = useKeywordsEnabled()
  const can = useCan()
  const canApply = can(OP_ACTION['POST /keywords/listings/{listing_id}/apply'])
  const ownApproval = useOwnerMayApproveOwn()
  const listing = useListing(listingId, { enabled })
  const read = useListingKeywords(listingId)
  const apply = useApplyKeywords(listingId)
  const intent = useIntentKey()
  const [picked, setPicked] = useState<readonly string[]>([])
  const [result, setResult] = useState<KeywordApplyOut | null>(null)

  const set = read.data?.keyword_set ?? null
  const versionId = listing.data?.data.current_version_id ?? null
  // The terms a person may pick, in the server's order, one per server key (`keyword_key`).
  const selectable = useMemo(() => pickableTerms(set?.clusters ?? []), [set])
  const boxAt = useMemo(() => new Map(selectable.map((p) => [p.at, p.key])), [selectable])
  // Choices are keys. A choice only holds for the set it was made on.
  const chosen = picked.filter((k) => selectable.some((p) => p.key === k))
  const full = chosen.length >= MAX_APPLY_TERMS

  // A new key for every new intent: another set, another version or another choice.
  const { reset } = intent
  useEffect(() => {
    reset()
  }, [set?.id, versionId, reset])

  // The answer shows above the groups, and the bar can be pressed from far below it.
  const answer = useRef<HTMLDivElement>(null)
  const answered = !!result || !!apply.error
  useEffect(() => {
    if (answered) answer.current?.scrollIntoView?.({ block: 'nearest' })
  }, [answered])

  const toggle = (key: string) => {
    intent.reset()
    apply.reset()
    setResult(null)
    setPicked((p) => (p.includes(key) ? p.filter((x) => x !== key) : [...p, key]))
  }

  const submit = () => {
    if (!set || !versionId || !chosen.length) return
    // The stored spelling of each chosen key, in the server's order: the same choice is the same request.
    const terms = selectable.filter((p) => chosen.includes(p.key)).map((p) => p.term)
    apply.mutate(
      { key: intent.get(), keywordSetId: set.id, basedOnVersionId: versionId, terms },
      {
        onSuccess: (out) => {
          intent.reset()
          setPicked([])
          setResult(out)
        },
        onError: (e) => {
          // Any conflict means the next try is a new intent; a stale read is read again.
          if (isApiError(e) && (e.status === 409 || e.type === 'IDEMPOTENCY_KEY_REUSED')) intent.reset()
          // No room for them after all: the numbers on the page are old, so both are read again too.
          if (isApiError(e) && (e.type === 'STALE_VERSION' || applyRefusal(e)?.testId === 'apply-no-room')) {
            void read.refetch()
            void listing.refetch()
          }
          // The listing moved since the page loaded: what to say depends on where it is now.
          if (isApiError(e) && e.type === 'INVALID_STATUS_TRANSITION') void listing.refetch()
        },
      },
    )
  }

  if (profile.isPending) return <Page><KeywordsSkeleton /></Page>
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
        <NotFound title="Keywords are not on for this brand" description="Your listings keep the search terms they have." backTo={`/listings/${listingId}/review`} backLabel="Back to the listing" />
      </Page>
    )
  if (isNotFound(listing.error) || isNotFound(read.error))
    return <Page><NotFound title="Listing not found" backTo="/products" backLabel="Go to products" /></Page>
  if (listing.error && !listing.data)
    return (
      <Page>
        <LaCard pad="none">
          <ErrorState error={listing.error} title="Couldn’t load the listing" onRetry={() => void listing.refetch()} />
        </LaCard>
      </Page>
    )

  const detail = listing.data?.data
  const title = detail?.content?.content?.title
  const mp = detail ? mpName(detail.marketplace) : ''
  const own = detail?.content?.keywords
  const ownTerms = [...(own?.search_terms ?? []), ...(own?.hidden_terms ?? [])]
  const space = canApply
    ? searchSpace({
        space: read.data?.search_terms_space,
        mp,
        chosen: selectable.filter((p) => chosen.includes(p.key)).map((p) => p.term),
        pickable: selectable.map((p) => p.term),
        present: ownTerms,
      })
    : null
  const problem = space?.problem ?? null
  const misfit = problem?.blocks === true
  const foundNone = read.data?.scanned_without_keywords === true
  const choice = `${chosen.length ? `${chosen.length} of ${MAX_APPLY_TERMS} chosen` : 'Pick terms from the groups.'}${full ? ' That is the most you can add at once.' : ''}`
  const applyLabel = (
    <>
      {apply.isPending ? <Spinner data-icon="inline-start" aria-hidden /> : null}
      Add to search terms
    </>
  )

  return (
    <div className="flex min-h-[calc(100svh-56px)] flex-col">
      <Page className="max-w-[1180px] flex-1">
        <PageHeader
          title="Keywords"
          description={detail ? `${title ?? 'Untitled listing'} · ${mpName(detail.marketplace)}` : <span aria-hidden className="inline-block h-4 w-56 max-w-full rounded-md bg-muted align-middle" />}
          breadcrumbs={[{ label: 'Products', to: '/products' }, { label: 'Health', to: `/listings/${listingId}/health` }, { label: 'Keywords' }]}
          actions={
            <Button variant="ghost" size="sm" asChild>
              <Link to="/listings/$listingId/health" params={{ listingId }}>
                Back to health
              </Link>
            </Button>
          }
        />
        <div className="flex flex-col gap-4">
          {read.isPending || listing.isPending ? (
            <KeywordsSkeleton />
          ) : read.error && (!read.data || isNotImplemented(read.error)) ? (
            // A later read that fails keeps the loaded keywords and the choice; a 501 still hides them.
            isNotImplemented(read.error) ? (
              <LaCard pad="none">
                <NotAvailableYet title="Keywords are not available yet" description="Your listings keep the search terms they have." />
              </LaCard>
            ) : (
              <LaCard pad="none">
                <ErrorState error={read.error} title="Couldn’t load the keywords" onRetry={() => void read.refetch()} />
              </LaCard>
            )
          ) : !set && detail?.category && NO_KEYWORDS_FOR.includes(detail.category) ? (
            // Kuinn finds none for this type, so a scan is no way on. A set from another category still shows.
            <LaCard pad="none" data-testid="keywords-not-for-type">
              <EmptyState
                icon="search"
                title="Kuinn does not find keywords for this type yet"
                description="Your listing keeps the search terms it has."
                actions={
                  <Button variant="secondary" size="sm" className="max-lg:h-11" asChild>
                    <Link to="/listings/$listingId/review" params={{ listingId }} hash={TERMS_CARD}>
                      Open Review
                    </Link>
                  </Button>
                }
              />
            </LaCard>
          ) : !set && foundNone ? (
            <LaCard pad="none" data-testid="keywords-none-found">
              <EmptyState
                icon="search"
                title="No keywords found for this listing"
                description="Kuinn scanned it and found none. A wrong category can cause this. Check it on the product. Scanning the same text again will normally not help. If the listing changes, scan it again."
                actions={
                  <Button variant="secondary" size="sm" className="max-lg:h-11" asChild>
                    <Link to="/listings/$listingId/health" params={{ listingId }}>
                      Go to listing health
                    </Link>
                  </Button>
                }
              />
            </LaCard>
          ) : !set ? (
            <LaCard pad="none" data-testid="keywords-empty">
              <EmptyState
                icon="search"
                title="No keyword ideas yet"
                description={`${ownTerms.length ? 'Your listing already has search terms. A scan can suggest more.' : 'Kuinn finds keywords when it scans the listing.'} Scan it on the Listing health page, then come back here.`}
                actions={
                  <Button variant="secondary" size="sm" asChild>
                    <Link to="/listings/$listingId/health" params={{ listingId }}>
                      Go to listing health
                    </Link>
                  </Button>
                }
              />
            </LaCard>
          ) : (
            <>
              {set.stale ? (
                <Banner tone="attention" role="status" title="The listing changed after this scan" data-testid="keywords-stale">
                  {foundNone
                    ? 'These keywords were found on an older version. A scan of the new text found no keywords, so scanning it again will normally not help. A wrong category can cause this. Check it on the product. You can still add terms from this set.'
                    : 'These keywords were found on an older version. Scan the listing again on the Listing health page for a fresh set; you can still add terms from this one.'}
                </Banner>
              ) : null}
              {detail && canApply && versionId && mayRefuseEdit(detail) && !apply.error ? (
                <Banner tone="attention" role="status" title="New terms may be refused" data-testid="apply-may-be-refused">
                  <p>Something is holding this listing back. Fix it on Review first, or adding terms may not work.</p>
                  <p className="mt-2">
                    <ReviewLink listingId={listingId} at="page" />
                  </p>
                </Banner>
              ) : null}
              <div ref={answer} className="flex scroll-mt-4 flex-col gap-4 empty:hidden">
                {result ? <ApplyOutcome out={result} listingId={listingId} ownApproval={ownApproval} /> : null}
                {apply.error ? <ApplyError error={apply.error} listingId={listingId} status={detail?.status} /> : null}
              </div>
              {/* Below lg the panel sits under the groups, so how full the terms are shows before them. */}
              {space ? (
                <LaCard className="lg:hidden" data-testid="space-on-phone">
                  <SearchSpaceMeter view={space} mp={mp} picks={chosen.length} />
                  {/* Once a term is chosen the bar at the bottom says it. */}
                  {problem && !chosen.length ? <SpaceProblemNote problem={problem} listingId={listingId} className="mt-3" /> : null}
                </LaCard>
              ) : null}
              <div className="grid items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
                <div className="flex min-w-0 flex-col gap-4">
                  {set.clusters.length ? (
                    set.clusters.map((c, ci) => (
                      <LaCard key={c.kind} data-testid="keyword-cluster" data-kind={c.kind}>
                        <CardHead title={clusterName(c.kind)} sub={CLUSTER_NOTE[c.kind]} />
                        {c.terms?.length ? (
                          <ul className="mt-3 flex flex-col" aria-label={clusterName(c.kind)}>
                            {c.terms.map((t, i) => {
                              // Only the first copy of a term the server would add carries a checkbox.
                              const key = canApply && versionId ? boxAt.get(termAt(ci, i)) : undefined
                              return (
                                <TermRow
                                  key={`${c.kind}:${i}:${t.term}`}
                                  id={`kw-${ci}-${i}`}
                                  term={t}
                                  selectable={key !== undefined}
                                  checked={key !== undefined && chosen.includes(key)}
                                  full={full}
                                  locked={apply.isPending}
                                  onToggle={() => {
                                    if (key !== undefined) toggle(key)
                                  }}
                                />
                              )
                            })}
                          </ul>
                        ) : (
                          <p className="mt-3 text-small text-ink-2">No terms in this group.</p>
                        )}
                      </LaCard>
                    ))
                  ) : (
                    <LaCard>
                      <p className="text-small text-ink-2">This scan found no keyword groups.</p>
                    </LaCard>
                  )}
                </div>
                <div className="flex min-w-0 flex-col gap-4">
                  <LaCard data-testid="apply-panel">
                    <CardHead title="Add to search terms" sub="Strong and good matches can be added to the listing’s search terms." />
                    {canApply && !versionId ? (
                      <p className="mt-3 text-small text-ink-2" data-testid="apply-no-draft">
                        The listing has no draft to add terms to yet.
                      </p>
                    ) : canApply ? (
                      <>
                        {space ? (
                          <div className="mt-4 max-lg:hidden" data-testid="space-in-panel">
                            <SearchSpaceMeter view={space} mp={mp} picks={chosen.length} />
                          </div>
                        ) : null}
                        {/* Below lg the bar at the bottom takes both over once a term is chosen. */}
                        <p className={cn('mt-3 text-small text-ink-2', chosen.length && 'max-lg:hidden')} aria-live="polite">
                          {choice}
                        </p>
                        <div className="max-lg:hidden" aria-live="polite">
                          {problem ? <SpaceProblemNote problem={problem} listingId={listingId} id="space-problem" className="mt-3" /> : null}
                        </div>
                        <Button
                          className={cn('mt-3', chosen.length && 'max-lg:hidden')}
                          onClick={submit}
                          disabled={!chosen.length || !versionId || misfit || apply.isPending}
                          aria-describedby={problem ? 'space-problem' : undefined}
                          data-testid="apply-keywords"
                        >
                          {applyLabel}
                        </Button>
                        <p className="mt-3 text-caption text-ink-3">{applyNote(ownApproval)}</p>
                      </>
                    ) : (
                      <p className="mt-3 text-small text-ink-2" data-testid="apply-no-permission">
                        Only an owner or operator can add search terms.
                      </p>
                    )}
                  </LaCard>
                  <CoverageMap set={set} />
                  <p className="text-caption text-ink-3">Found {clock(set.created_at)}.</p>
                </div>
              </div>
            </>
          )}
        </div>
      </Page>
      {chosen.length ? (
        <div className="contents lg:hidden" data-testid="apply-bar">
          <FooterBar
            statusRow={misfit}
            status={
              <>
                <p>{choice}</p>
                {problem && misfit ? <SpaceProblemNote problem={problem} listingId={listingId} className="mt-1" /> : null}
              </>
            }
          >
            <Button className="h-11" onClick={submit} disabled={!versionId || misfit || apply.isPending}>
              {applyLabel}
            </Button>
          </FooterBar>
        </div>
      ) : null}
    </div>
  )
}
