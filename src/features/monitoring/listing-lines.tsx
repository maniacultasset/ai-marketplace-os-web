/**
 * "Is my listing still live and free of problems?": one plain line per live listing on /monitoring
 * (V2 Week 2, T49), from GET /monitoring/listings. The server answers; `listingLine` words it. The
 * lines that need the seller come first among the loaded ones, and the page says when there are more.
 * A line that needs the seller leads to its alert (this page, on that listing alone). Every other line
 * leads to its listing. So does a problem with no alert yet: the listing's live page has the reason (the
 * same answer, with GET /listings/{id}/status), the way to the marketplace and "Check status now".
 *
 * Nothing shows on a backend without the route. `only`: one listing's line (a link from the Inbox).
 */
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState, type Ref } from 'react'
import { CardHead, LaCard } from '@/components/la'
import { Glyph, type ChipStatus } from '@/components/la/status-chip'
import { ErrorState } from '@/components/states/error-state'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import type { MonitoringListings } from './api'
import { linesSummary, orderedLines, type LineState, type ListingLine, type MonitoringListing } from './model'

/** Lines in view before "Show more": the alerts under them stay in reach. The counts name every loaded line. */
const FOLD = 8

const MARK: Record<LineState, { glyph: ChipStatus; tone: string }> = {
  needs: { glyph: 'needs-you', tone: 'text-attention' },
  unread: { glyph: 'not-listed', tone: 'text-ink-2' },
  waiting: { glyph: 'working', tone: 'text-brand' },
  good: { glyph: 'live', tone: 'text-success' },
}

/** `here`: the page is already on this listing, and the next step is under the line (its alert). */
function Line({ row, line, alone, here, linkRef }: { row: MonitoringListing; line: ListingLine; alone: boolean; here: boolean; linkRef?: Ref<HTMLAnchorElement> }) {
  const title = row.product_title || 'Product with no title'
  const mark = MARK[line.state]
  const needs = line.state === 'needs'
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line py-3 last:border-b-0 last:pb-0" data-testid="listing-line" data-state={line.state}>
      {/* On a phone a long reason keeps a readable width, and its button goes under it. */}
      <div className={cn('flex min-w-0 flex-1 items-start gap-2.5 sm:basis-0', needs ? 'basis-64' : 'basis-44')}>
        <span className={cn('flex h-5 w-2.5 shrink-0 items-center justify-center', mark.tone)}>
          <Glyph status={mark.glyph} />
        </span>
        <div className="min-w-0">
          <p className="text-body font-semibold break-words text-ink">{title}</p>
          <p className={cn('text-small break-words', needs ? 'text-ink' : 'text-ink-2')}>{line.text}</p>
          <p className="text-caption text-ink-2">{line.meta}</p>
        </div>
      </div>
      {needs && alone && here ? null : !needs || alone ? (
        <Button asChild size="sm" variant={needs ? 'secondary' : 'ghost'} className={cn(needs && 'max-sm:ml-5')}>
          <Link ref={linkRef} to="/listings/$listingId/live" params={{ listingId: row.listing_id }} aria-label={`Open listing: ${title}`}>
            Open listing
          </Link>
        </Button>
      ) : (
        <Button asChild size="sm" variant="secondary" className="max-sm:ml-5">
          <Link ref={linkRef} to="/monitoring" search={{ listing: row.listing_id }} aria-label={`See the problem: ${title}`}>
            See the problem
          </Link>
        </Button>
      )}
    </li>
  )
}

/** `alertHere`: with `only`, false once it is known that the alert behind its reason is not under its line. */
export function ListingLines({ list, only, alertHere = true }: { list: MonitoringListings; only?: string; alertHere?: boolean }) {
  const [all, setAll] = useState(false)
  // "Show more" goes away with its press: focus moves on to the first line it opened.
  const next = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    if (all) next.current?.focus()
  }, [all])

  const rows = only ? list.rows.filter((r) => r.listing_id === only) : list.rows
  if (list.absent || (only && !rows.length && !list.error)) return null
  if (list.isPending) return <Skeleton className="h-32 rounded-card" data-testid="lines-loading" />
  if (list.error && !rows.length)
    return (
      <LaCard pad="none">
        <ErrorState compact error={list.error} title="Couldn’t load your listings" onRetry={() => void list.refetch()} />
      </LaCard>
    )
  if (!rows.length)
    return (
      <LaCard data-testid="lines-empty">
        <CardHead title="Your listings" sub="Kuinn has no listing to watch here. This list has only listings in Kuinn that a marketplace has confirmed live, not ones you have only on the marketplace." />
      </LaCard>
    )

  const lines = orderedLines(rows)
  const shown = all ? lines : lines.slice(0, FOLD)
  const folded = lines.length - shown.length
  const more = !only && !!list.hasNextPage
  return (
    <LaCard>
      <section aria-label="Your listings">
        <CardHead title={only ? 'This listing' : 'Your listings'} />
        {only ? null : (
          <p role="status" className="mt-0.5 text-small text-ink-2" data-testid="lines-summary">
            {linesSummary(lines.map((l) => l.line), more)}
          </p>
        )}
        {list.isRefetchError ? (
          <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-small text-ink-2">
            Couldn’t refresh your listings. These lines are from the last time it worked.
            <Button variant="outline" size="sm" onClick={() => void list.refetch()}>
              Try again
            </Button>
          </div>
        ) : null}
        <ul className="mt-1 flex flex-col">
          {shown.map(({ row, line }, i) => (
            <Line key={row.listing_id} row={row} line={line} alone={!!only} here={alertHere} linkRef={i === FOLD ? next : undefined} />
          ))}
        </ul>
        {more ? (
          <p className="mt-3 text-small text-ink-2" data-testid="lines-rest">
            You have more listings that are not loaded here. They may need you too.
          </p>
        ) : null}
        {list.isFetchNextPageError && more ? (
          <p role="alert" className="mt-2 text-small text-ink-2">
            Couldn’t load more listings. Try again.
          </p>
        ) : null}
        {folded || more ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {folded ? (
              <Button variant="ghost" size="sm" onClick={() => setAll(true)}>
                Show {folded} more
              </Button>
            ) : null}
            {more ? (
              <Button variant="ghost" size="sm" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage}>
                {list.isFetchingNextPage ? 'Loading…' : 'Load more listings'}
              </Button>
            ) : null}
          </div>
        ) : null}
      </section>
    </LaCard>
  )
}
