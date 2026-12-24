/**
 * "Changes on the marketplace": a listing's change timeline on the listing health page (V2 Week
 * 2). Draft pending the team's flow review. The server's events in the server's order (newest
 * first), paged with its cursor. Renders nothing while monitoring is off, and nothing when the
 * read answers 501 or 404, so the page ships before the backend does.
 */
import { Link } from '@tanstack/react-router'
import { isNotFound, isNotImplemented } from '@/api/errors'
import { CardHead, LaCard } from '@/components/la'
import { SupportDetails } from '@/components/la/support-details'
import { severityMeta } from '@/components/la/health-model'
import { ErrorState } from '@/components/states/error-state'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { clock } from '@/features/listing-flow/format'
import { useListingTimeline, useMonitoringEnabled } from './api'
import { eventCode, eventDetail, eventKey, eventLabel } from './model'

/**
 * `notSent`: the listing was never sent to the marketplace (`marketplace_state` not_submitted), so
 * there is no live listing to read yet and the empty line says so.
 */
export function TimelineCard({ listingId, notSent = false }: { listingId: string; notSent?: boolean }) {
  const enabled = useMonitoringEnabled()
  const list = useListingTimeline(listingId)
  if (!enabled) return null
  if (isNotImplemented(list.error) || isNotFound(list.error)) return null
  const events = list.rows
  return (
    <LaCard data-testid="monitoring-timeline">
      <CardHead
        title="Changes on the marketplace"
        sub="What Kuinn saw change on the live listing, newest first."
        action={
          <Button variant="ghost" size="sm" asChild>
            <Link to="/monitoring" search={{ listing: listingId }}>
              Alerts
            </Link>
          </Button>
        }
      />
      {list.isPending ? (
        <Skeleton className="mt-3 h-16 w-full" />
      ) : list.error && !events.length ? (
        <ErrorState compact error={list.error} title="Couldn’t load the changes" onRetry={() => void list.refetch()} />
      ) : events.length ? (
        <ol className="mt-3 flex flex-col" aria-label="Changes, newest first">
          {events.map((e, i) => {
            const sev = severityMeta(e.severity)
            const extra = eventDetail(e)
            const code = eventCode(e)
            return (
              <li key={eventKey(e, i)} className="flex flex-col gap-0.5 border-b border-line py-2 last:border-b-0" data-testid="timeline-event" data-kind={e.kind}>
                <span className="flex items-start justify-between gap-3">
                  <span className="text-small text-ink">{eventLabel(e.kind)}</span>
                  <span className="shrink-0 text-caption text-ink-3">{clock(e.occurred_at)}</span>
                </span>
                <span className="text-caption text-ink-2">
                  <span aria-hidden>{sev.glyph} </span>
                  {sev.label}
                  {extra ? ` · ${extra}` : ''}
                </span>
                {code ? <SupportDetails rows={[{ label: 'Marketplace error code', value: code, copy: 'error code' }]} /> : null}
              </li>
            )
          })}
        </ol>
      ) : list.hasNextPage ? null : (
        <p className="mt-3 text-small text-ink-2" data-testid="timeline-empty">
          {notSent ? 'Changes show here once the listing is live on the marketplace.' : 'No changes seen yet. Kuinn reads the live listing on a schedule and lists what changed here.'}
        </p>
      )}
      {list.hasNextPage ? (
        <Button variant="ghost" size="sm" className="mt-2" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} data-testid="timeline-more">
          {list.isFetchingNextPage ? 'Loading…' : 'Show older changes'}
        </Button>
      ) : null}
    </LaCard>
  )
}
