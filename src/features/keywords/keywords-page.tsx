/**
 * Keywords for one listing, /listings/$listingId/keywords (V2 Week 2). Draft pending the team's
 * flow review.
 *
 * The latest keyword set from the listing's health scan: its clusters in the server's order, each
 * term with its relevance and where it comes from (no search volumes), the coverage map, a notice
 * when the listing changed after the scan, and "Add to search terms" for the strong and good
 * matches. An apply is a seller edit: one new version that another person approves, or the owner while
 * owner approval is on. Below lg a bar at the bottom carries the count and the button.
 * Behind GET /tenants/me `capabilities.keywords_enabled`; a 501 or 404 read hides the screen.
 */
import { Link } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { describeError, isApiError, isNotFound, isNotImplemented } from '@/api/errors'
import { useIntentKey } from '@/api/idempotency'
import { Page, PageHeader } from '@/components/app/page-header'
import { Banner, CardHead, LaCard } from '@/components/la'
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
  NOT_USED,
  PLACEMENT_NAME,
  PLACEMENTS,
  pickableTerms,
  relevanceMeta,
  skipReason,
  sourceLabel,
  termAt,
  type KeywordApplyOut,
  type KeywordSet,
  type KeywordTerm,
} from './model'

function RelevanceChip({ relevance }: { relevance: string }) {
  const m = relevanceMeta(relevance)
  return (
    <span data-relevance={relevance} className={cn('inline-flex h-[22px] shrink-0 items-center gap-[5px] rounded-full border px-[9px] text-caption font-semibold whitespace-nowrap', CHIP_TONE[m.tone])}>
      <span aria-hidden className="text-[10px] leading-none">
        {m.glyph}
      </span>
      {m.label}
    </span>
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
        <Checkbox id={id} checked={checked} disabled={locked || (!checked && full)} onCheckedChange={onToggle} aria-label={term.term} />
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

function ApplyError({ error }: { error: unknown }) {
  if (isNotImplemented(error))
    return (
      <Banner tone="neutral" role="status" title="Adding terms is not available yet" data-testid="apply-not-available">
        Nothing was changed.
      </Banner>
    )
  const calm = applyRefusal(error)
  if (calm)
    return (
      <Banner tone="attention" role="status" title={calm.title} data-testid={calm.testId}>
        {calm.line}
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
          if (isApiError(e) && e.type === 'STALE_VERSION') {
            void read.refetch()
            void listing.refetch()
          }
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
          ) : read.error ? (
            isNotImplemented(read.error) ? (
              <LaCard pad="none">
                <NotAvailableYet title="Keywords are not available yet" description="Your listings keep the search terms they have." />
              </LaCard>
            ) : (
              <LaCard pad="none">
                <ErrorState error={read.error} title="Couldn’t load the keywords" onRetry={() => void read.refetch()} />
              </LaCard>
            )
          ) : !set ? (
            <LaCard pad="none" data-testid="keywords-empty">
              <EmptyState
                icon="search"
                title="No keywords yet"
                description="Kuinn finds keywords when it scans the listing. Scan it on the Listing health page, then come back here."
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
                  These keywords were found on an older version. Scan the listing again on the Listing health page for a fresh set; you can still add terms from this one.
                </Banner>
              ) : null}
              <div ref={answer} className="flex scroll-mt-4 flex-col gap-4 empty:hidden">
                {result ? <ApplyOutcome out={result} listingId={listingId} ownApproval={ownApproval} /> : null}
                {apply.error ? <ApplyError error={apply.error} /> : null}
              </div>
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
                    <CardHead title="Add to search terms" sub="Strong and good matches can be added to the listing’s hidden search terms." />
                    {canApply && !versionId ? (
                      <p className="mt-3 text-small text-ink-2" data-testid="apply-no-draft">
                        The listing has no draft to add terms to yet.
                      </p>
                    ) : canApply ? (
                      <>
                        {/* Below lg the bar at the bottom takes both over once a term is chosen. */}
                        <p className={cn('mt-3 text-small text-ink-2', chosen.length && 'max-lg:hidden')} aria-live="polite">
                          {choice}
                        </p>
                        <Button className={cn('mt-3', chosen.length && 'max-lg:hidden')} onClick={submit} disabled={!chosen.length || !versionId || apply.isPending} data-testid="apply-keywords">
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
          <FooterBar status={choice}>
            <Button onClick={submit} disabled={!versionId || apply.isPending}>
              {applyLabel}
            </Button>
          </FooterBar>
        </div>
      ) : null}
    </div>
  )
}
