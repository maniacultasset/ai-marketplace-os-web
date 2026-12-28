/**
 * The Monitoring row on Home (V2 Week 2): how many alerts are still open on the live listings,
 * with a link to /monitoring. Shown only while `capabilities.monitoring_enabled` is on and the
 * caller may read the tenant. Renders nothing while monitoring is off and nothing on a 501, so
 * Home ships before the backend does. With no Amazon account, or one to connect again, it says
 * that Kuinn is not watching, never "No open alerts".
 *
 *   GET /monitoring/alerts?state=open   the same first page /monitoring reads (shared cache).
 *
 * The API has no total, so past one page the count is a lower bound ("50+").
 */
import { Link } from '@tanstack/react-router'
import { isNotImplemented } from '@/api/errors'
import { LaCard } from '@/components/la/cards'
import { IconTile } from '@/components/la/icons'
import { ErrorState } from '@/components/states/error-state'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useCan } from '@/lib/permissions'
import { useAmazonWatch, useMonitoringAlerts, useMonitoringEnabled } from './api'
import { notWatchingLine, openAlertsView } from './model'

export function MonitoringHomeTile() {
  const can = useCan()
  const enabled = useMonitoringEnabled() && can('tenant:read')
  if (!enabled) return null
  return <MonitoringHomeTileBody />
}

function MonitoringHomeTileBody() {
  const list = useMonitoringAlerts({ state: 'open' })
  const watch = useAmazonWatch()
  const canConnect = useCan()('marketplace:connect')
  if (isNotImplemented(list.error)) return null

  // The count waits for the account: with none connected, it says something else.
  const loading = list.isPending || list.isPlaceholderData || (watch.state === 'reading' && !list.error)
  const failed = !loading && !!list.error && !list.rows.length
  const notWatching = watch.state === 'none' || watch.state === 'reconnect' ? notWatchingLine(watch.state, canConnect) : null
  const view = openAlertsView({ n: list.rows.length, more: !!list.hasNextPage, notWatching })

  return (
    <LaCard pad="sm" className="mt-4" data-testid="home-monitoring" aria-busy={loading || undefined}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <IconTile icon="bell" tone={view.attention && !loading && !failed ? 'warn' : 'neutral'} />
        {/* On a phone the text keeps a readable width, and the button goes under it (as in Banner). */}
        <div className="min-w-0 flex-1 basis-44 sm:basis-0">
          <h3 className="text-h3 text-ink">Monitoring</h3>
          {loading ? (
            <Skeleton className="mt-1 h-4 w-40" data-testid="home-monitoring-loading" />
          ) : failed ? null : (
            <p className="mt-0.5 text-small text-ink-2" data-testid="home-monitoring-caption">
              {view.value ? (
                <span className="font-semibold text-ink tabular-nums" data-testid="home-monitoring-value">
                  {view.value}{' '}
                </span>
              ) : null}
              {view.caption}
            </p>
          )}
        </div>
        <Button asChild size="sm" variant="secondary" data-testid="home-monitoring-link">
          <Link to="/monitoring">Open Monitoring</Link>
        </Button>
      </div>
      {failed ? <ErrorState compact error={list.error} title="Couldn’t load the alerts" onRetry={() => void list.refetch()} /> : null}
    </LaCard>
  )
}
