/**
 * Monitoring alerts, /monitoring (V2 Week 2). Draft pending the team's flow review.
 *
 * On top, one plain line per live listing (`ListingLines`): can be bought, needs the seller, or not read since.
 * Then the alerts monitoring raised on live listings, newest first as the server sends them, paged
 * with its cursor; an open/all filter and one by kind of problem; each alert's lifecycle (open, seen, resolved) in
 * words; the chosen alert's detail with what changed (`AlertChanges`, read with the alert) and Mark as seen. With room for two panes and no alert chosen,
 * the first one shows (on one listing, the one behind its line's reason), without a new URL. With no Amazon account, or one to connect again, the page
 * says that Kuinn is not reading the listings, and who can connect it. Behind GET /tenants/me
 * `capabilities.monitoring_enabled`; a 501 hides the list. A backend without the listing answers and
 * the kinds yet shows the alerts alone, with no kind filter.
 */
import { Link } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { describeError, isApiError, isNotFound, isNotImplemented } from '@/api/errors'
import { STICKY_ASIDE } from '@/components/app/split-layout'
import { Page, PageHeader } from '@/components/app/page-header'
import { Banner, CardHead, LaCard } from '@/components/la'
import { CHIP_TONE } from '@/components/la/status-chip'
import { Segmented } from '@/components/la/tabs'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { NotAvailableYet } from '@/components/states/not-available-yet'
import { NotFound } from '@/components/states/not-found'
import { ReferenceId } from '@/components/states/reference-id'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useBrandProfile } from '@/features/brand/api'
import { MARKETPLACE_LABEL } from '@/features/inbox/model'
import { clock, fieldLabel } from '@/features/listing-flow/format'
import { useListing } from '@/features/listings/api'
import { ConnectAmazon } from '@/features/marketplaces/connect-amazon'
import { useProduct } from '@/features/products/api'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useMediaQuery } from '@/lib/use-media-query'
import { cn } from '@/lib/utils'
import { AlertChanges } from './alert-changes'
import { useAcknowledgeAlert, useAmazonWatch, useMonitoringAlert, useMonitoringAlerts, useMonitoringEnabled, useMonitoringListings } from './api'
import { ListingLines } from './listing-lines'
import { aboutSent, ALERT_FILTERS, ALERT_KIND, ALERT_KINDS, alertOfReason, alertSeverity, canAcknowledge, kindLabel, lifecycleMeta, lifecycleSteps, listingLine, notAllClear, stateNotHere, type AlertKind, type MonitoringAlert, type MonitoringSearch } from './model'
import { AlertAnswers } from './sent-actions'
import { SENT_HASH } from './sent-place'

function LifecycleChip({ lifecycle }: { lifecycle: string }) {
  const m = lifecycleMeta(lifecycle)
  return (
    <span data-lifecycle={lifecycle} className={cn('inline-flex h-[22px] shrink-0 items-center gap-[5px] rounded-full border px-[9px] text-caption font-semibold whitespace-nowrap', CHIP_TONE[m.tone])}>
      <span aria-hidden className="text-[10px] leading-none">
        {m.glyph}
      </span>
      {m.label}
    </span>
  )
}

function AlertRow({ alert, selected, onOpen }: { alert: MonitoringAlert; selected: boolean; onOpen: () => void }) {
  const sev = alertSeverity(alert.severity)
  const kind = kindLabel(alert.kind)
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={selected ? 'true' : undefined}
        data-testid="alert-row"
        className={cn(
          'focus-ring flex w-full flex-col gap-1 rounded-tile border px-4 py-3 text-left transition-colors duration-150',
          selected ? 'border-brand bg-surface' : 'border-line bg-surface hover:border-line-strong',
        )}
      >
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0 text-body font-medium text-ink">{alert.message}</span>
          <LifecycleChip lifecycle={alert.lifecycle} />
        </span>
        <span className="text-caption text-ink-2">
          <span aria-hidden>{sev.glyph} </span>
          {sev.label}
          {kind ? ` · ${kind}` : ''} · {MARKETPLACE_LABEL[alert.marketplace] ?? alert.marketplace}
          {alert.seller_sku ? ` · SKU ${alert.seller_sku}` : ''} · last found {clock(alert.last_seen_at)}
          {alert.reraised ? ' · raised again' : ''}
        </span>
      </button>
    </li>
  )
}

function LifecycleSteps({ alert }: { alert: MonitoringAlert }) {
  const steps = lifecycleSteps(alert)
  return (
    <ol className="mt-4 flex flex-wrap items-center gap-2" aria-label="Alert progress">
      {steps.map((s, i) => (
        <li key={s.state} className="flex items-center gap-2" aria-current={s.current ? 'step' : undefined}>
          <span className={cn('text-small', s.current ? 'font-bold text-ink' : s.reached ? 'text-ink-2' : 'text-ink-3')}>
            <span aria-hidden>{s.reached ? '● ' : '○ '}</span>
            {s.label}
            <span className="sr-only">{s.current ? ' (now)' : s.reached ? ' (done)' : ' (not yet)'}</span>
          </span>
          {i < steps.length - 1 ? (
            <span aria-hidden className="text-ink-3">
              →
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  )
}

function AlertDetail({ alertId, onClose }: { alertId: string; onClose: () => void }) {
  const q = useMonitoringAlert(alertId)
  const ack = useAcknowledgeAlert()
  const can = useCan()
  const canAck = can(OP_ACTION['POST /monitoring/alerts/{alert_id}/acknowledge'])
  // Mark as seen unmounts its own button: focus moves to the lifecycle line, which also announces it.
  const lifeLine = useRef<HTMLParagraphElement>(null)
  // No SKU on the alert: its listing names the product instead.
  const noSku = !!q.data && !q.data.seller_sku
  const listing = useListing(q.data?.listing_id ?? '', { enabled: noSku })
  const product = useProduct(noSku ? listing.data?.data.product_id : null)
  if (q.isPending) return <Skeleton className="h-64 rounded-card" />
  if (q.error)
    return (
      <LaCard pad="none">
        {isNotFound(q.error) ? (
          <EmptyState compact icon="file" title="Alert not found" description="It may belong to another brand, or the link is wrong." actions={<Button variant="outline" size="sm" onClick={onClose}>Back to the list</Button>} />
        ) : (
          <ErrorState compact error={q.error} title="Couldn’t load this alert" onRetry={() => void q.refetch()} className="max-sm:[&_button]:min-h-11!" />
        )}
      </LaCard>
    )
  const a = q.data
  const life = lifecycleMeta(a.lifecycle)
  const sev = alertSeverity(a.severity)
  const field = fieldLabel(a.field_path)
  const firstFound = clock(a.first_seen_at)
  const lastFound = clock(a.last_seen_at)
  const once = firstFound === lastFound
  // The changes name their own fields, in better words than the alert's one path.
  const told = !!a.changes?.length
  // Something is another value there: the seller can answer it here too.
  const answers = (aboutSent(a) || a.kind === 'changed') && (a.lifecycle === 'open' || a.lifecycle === 'acknowledged')
  return (
    <LaCard data-testid="alert-detail">
      <CardHead title={a.message} sub={[sev.label, kindLabel(a.kind), MARKETPLACE_LABEL[a.marketplace] ?? a.marketplace].filter(Boolean).join(' · ')} />
      <LifecycleSteps alert={a} />
      <p ref={lifeLine} tabIndex={-1} role="status" aria-live="polite" className="mt-3 text-small text-ink-2 outline-none" data-testid="alert-lifecycle-line">
        {life.line}
        {a.reraised ? ' It was raised again by a new change after someone marked it as seen.' : ''}
      </p>
      <AlertChanges alert={a} className="mt-4" />
      {answers ? <AlertAnswers key={a.listing_id} listingId={a.listing_id} marketplace={a.marketplace} both={!aboutSent(a)} className="mt-4" /> : null}
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-small">
        {/* "Listing" names no field: the alert is about the whole listing. */}
        {a.field_path && field !== 'Listing' && !told ? (
          <>
            <dt className="text-ink-3">Field</dt>
            <dd className="text-ink">{field}</dd>
          </>
        ) : null}
        {a.seller_sku ? (
          <>
            <dt className="text-ink-3">SKU</dt>
            <dd className="text-ink">{a.seller_sku}</dd>
          </>
        ) : product.data ? (
          <>
            <dt className="text-ink-3">Product</dt>
            <dd className="text-ink">{product.data.title}</dd>
          </>
        ) : null}
        {once ? null : (
          <>
            <dt className="text-ink-3">First found</dt>
            <dd className="text-ink">{firstFound}</dd>
          </>
        )}
        <dt className="text-ink-3">{once ? 'Found' : 'Last found'}</dt>
        <dd className="text-ink">
          {lastFound}
          {a.occurrences > 1 ? ` · found ${a.occurrences} times` : ''}
        </dd>
        {a.acknowledged_at ? (
          <>
            <dt className="text-ink-3">Seen</dt>
            <dd className="text-ink">{clock(a.acknowledged_at)}</dd>
          </>
        ) : null}
        {a.resolved_at ? (
          <>
            <dt className="text-ink-3">Resolved</dt>
            <dd className="text-ink">{clock(a.resolved_at)}</dd>
          </>
        ) : null}
      </dl>
      {ack.error ? (
        <Banner tone="danger" role="alert" title="Couldn’t mark this alert as seen" className="mt-4">
          <p>{describeError(ack.error)}</p>
          {isApiError(ack.error) ? <ReferenceId id={ack.error.correlationId} /> : null}
        </Banner>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {/* The way to the problem leads: marking an alert as seen fixes nothing. */}
        <Button asChild className={aboutSent(a) ? 'max-sm:min-h-11!' : undefined}>
          {aboutSent(a) ? (
            <Link to="/listings/$listingId/live" params={{ listingId: a.listing_id }} hash={SENT_HASH}>
              See both side by side
            </Link>
          ) : (
            <Link to="/listings/$listingId/health" params={{ listingId: a.listing_id }}>
              Open listing health
            </Link>
          )}
        </Button>
        {canAck && canAcknowledge(a) ? (
          <Button variant="secondary" className="max-sm:min-h-11!" onClick={() => ack.mutate(a.id, { onSuccess: () => lifeLine.current?.focus() })} disabled={ack.isPending} data-testid="acknowledge">
            {ack.isPending ? <Spinner data-icon="inline-start" aria-hidden /> : null}
            Mark as seen
          </Button>
        ) : null}
      </div>
      {canAck && canAcknowledge(a) ? (
        <p className="mt-2 text-caption text-ink-3">Mark as seen tells your team you have looked. The alert closes by itself once it is fixed.</p>
      ) : null}
    </LaCard>
  )
}

type AmazonWatch = ReturnType<typeof useAmazonWatch>

/**
 * Above the lists: Kuinn is not reading the listings now, so any alert is from the last read.
 * `sayNone` false: the empty list under it says that no account is connected (NoAlerts).
 */
function AmazonConnection({ watch, hasAlerts, sayNone }: { watch: AmazonWatch; hasAlerts: boolean; sayNone: boolean }) {
  const canConnect = useCan()('marketplace:connect')
  const old = hasAlerts ? ' These alerts are from the last read.' : ''
  if (watch.state === 'none' && sayNone)
    return (
      <Banner tone="attention" title="No Amazon account is connected" action={canConnect ? <ConnectAmazon label="Connect Amazon" /> : undefined} data-testid="amazon-connection">
        Kuinn can’t watch your listings until one is.{old}
        {canConnect ? '' : ' An owner or admin can connect it.'}
      </Banner>
    )
  if (watch.state === 'reconnect')
    return (
      <Banner
        tone="attention"
        title={canConnect ? 'Connect Amazon again' : 'Amazon has to be connected again'}
        action={canConnect ? <ConnectAmazon label="Reconnect Amazon" /> : undefined}
        data-testid="amazon-connection"
      >
        {watch.since ? `Amazon has not accepted the connection since ${clock(watch.since)}` : 'Amazon no longer accepts the connection'}, so Kuinn can’t read your listings.{old}
        {canConnect ? '' : ' An owner or admin can reconnect it.'}
      </Banner>
    )
  return null
}

/**
 * No alert to list: what that means depends on whether Kuinn is reading the listings at all, and on
 * what it last read. `doubt`: why this is no all-clear (null when it is one). `told`: a notice at the
 * top of the page already says that the account is not connected. `listing`: the one listing the page is
 * on, when its line is not here.
 */
function NoAlerts({ watch, state, doubt, told, listing }: { watch: AmazonWatch; state: 'open' | 'all'; doubt: string | null; told: boolean; listing?: string }) {
  const canConnect = useCan()('marketplace:connect')
  if (watch.state === 'none' && !told)
    return canConnect ? (
      <EmptyState
        icon="link"
        title="Connect Amazon so Kuinn can watch your listings"
        description="No Amazon account is connected, so Kuinn is not reading your listings."
        actions={<ConnectAmazon label="Connect Amazon" />}
      />
    ) : (
      <EmptyState icon="link" title="No Amazon account is connected" description="Kuinn can’t watch your listings until one is. An owner or admin can connect it." />
    )
  const none = state === 'open' ? 'No open alerts' : 'No alerts yet'
  if (watch.state === 'none') return <EmptyState icon="bell" title={none} description="Kuinn is not reading your listings now." />
  if (watch.state === 'reconnect') return <EmptyState icon="bell" title={none} description="Kuinn has not read your listings since the connection stopped." />
  if (watch.state === 'unknown')
    return (
      <EmptyState
        icon="bell"
        title={none}
        description="Kuinn couldn’t check the Amazon connection, so it can’t say if your listings are being read."
        actions={
          <Button variant="outline" size="sm" onClick={watch.retry}>
            Try again
          </Button>
        }
      />
    )
  if (doubt && (state === 'open' || listing))
    return (
      <EmptyState
        icon="bell"
        title={none}
        description={doubt}
        actions={
          listing ? (
            <Button asChild variant="outline" size="sm">
              <Link to="/listings/$listingId/live" params={{ listingId: listing }}>
                Open listing
              </Link>
            </Button>
          ) : undefined
        }
      />
    )
  return (
    <EmptyState
      icon="check"
      title={state === 'open' ? 'Nothing needs a look' : none}
      description={state === 'open' ? 'Kuinn keeps reading your live listings and lists any change that needs you here.' : 'Kuinn has not raised an alert for your live listings.'}
    />
  )
}

const EVERY_KIND = 'every'

function KindPicker({ kind, onKind }: { kind: AlertKind | undefined; onKind: (k: AlertKind | undefined) => void }) {
  return (
    <Select value={kind ?? EVERY_KIND} onValueChange={(v) => onKind(v === EVERY_KIND ? undefined : (v as AlertKind))}>
      <SelectTrigger size="sm" aria-label="Kind of problem" data-testid="alert-kind">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={EVERY_KIND}>Every kind</SelectItem>
        {ALERT_KINDS.map((k) => (
          <SelectItem key={k} value={k}>
            {ALERT_KIND[k]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export type OnMonitoringSearch = (patch: Partial<MonitoringSearch>, opts?: { replace?: boolean }) => void

export function AlertsPage({ search, onSearch }: { search: MonitoringSearch; onSearch: OnMonitoringSearch }) {
  const profile = useBrandProfile()
  const enabled = useMonitoringEnabled()
  const state = search.state ?? 'open'
  const list = useMonitoringAlerts({ state, listingId: search.listing, kind: search.kind })
  const listings = useMonitoringListings()
  const watch = useAmazonWatch()
  // From 1024px (the two panes below) a URL with no alert shows the first one, kept while it is still in
  // the list, so a newer alert never swaps the one being read. It is not written to the URL.
  const twoPanes = useMediaQuery('(min-width: 1024px)')
  // On one listing it is the alert behind the reason on its line, so it waits for that line.
  const [first, setFirst] = useState<{ id: string; listing: string | undefined } | null>(null)
  const kept = first && first.listing === search.listing && list.rows.some((a) => a.id === first.id) ? first.id : null
  const lineReady = !search.listing || (!listings.isPending && !list.isPlaceholderData)
  const answer = search.listing ? listings.rows.find((r) => r.listing_id === search.listing)?.answer : null
  const behind = alertOfReason(list.rows, answer)
  const firstNow = kept ?? (lineReady ? (behind ?? list.rows[0])?.id : null) ?? null
  if (firstNow && !kept) setFirst({ id: firstNow, listing: search.listing })
  const shown = search.alert ?? (twoPanes ? firstNow : null)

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
        <NotFound title="Monitoring is not on for this brand" description="Your listings are still checked when you send them." backTo="/home" backLabel="Go to home" />
      </Page>
    )

  const off = isNotImplemented(list.error)
  // A backend with no kinds yet ignores the filter, so none is offered or claimed there.
  const kinds = list.rows.some((a) => a.kind) || (!listings.absent && !!(listings.data || search.kind))
  const kind = kinds ? search.kind : undefined
  const onKind = (k: AlertKind | undefined) => onSearch({ kind: k, alert: undefined })
  // The lines on top: the notice about the account then leads the page, above them.
  const lines = search.listing ? listings.rows.filter((r) => r.listing_id === search.listing) : listings.rows
  const onTop = lines.length > 0
  const hasAlerts = list.rows.length > 0
  const doubt = listings.absent
    ? null
    : search.listing
      ? !onTop
        ? stateNotHere({ failed: !!listings.error, more: !!listings.hasNextPage })
        : // A problem can be known before its alert is raised.
          lines.some((r) => listingLine(r).state === 'needs')
          ? 'The listing above still needs you.'
          : 'This listing has no open alert.'
      : notAllClear({ failed: !!listings.error, more: !!listings.hasNextPage, lines: lines.map(listingLine) })
  // The rows of the filter before are no answer to this one.
  const loading = list.isPending || (!hasAlerts && (list.isPlaceholderData || (!list.error && (watch.state === 'reading' || listings.isPending))))
  return (
    <Page className="max-w-[1180px]">
      <PageHeader title="Monitoring" description="Changes Kuinn found on your live listings. Each open alert is also in your Inbox." />
      {off ? null : (
        // One pane at a time below 1024px: an open alert takes the screen.
        <div className={cn('flex-col gap-4 not-empty:mb-6', search.alert ? 'hidden lg:flex' : 'flex')}>
          {onTop ? <AmazonConnection watch={watch} hasAlerts={hasAlerts} sayNone /> : null}
          <ListingLines list={listings} only={search.listing} alertHere={loading || !!behind} />
        </div>
      )}
      {off ? (
        <LaCard pad="none">
          <NotAvailableYet title="Monitoring is not available yet" description="Your listings are still checked when you send them." />
        </LaCard>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          {/* Below 1024px one pane at a time, as in the Inbox: the list, or the alert with a way back. */}
          <section className={cn('min-w-0 flex-col gap-3', search.alert ? 'hidden lg:flex' : 'flex')} aria-label="Alerts">
            {onTop ? <h3 className="text-h3 text-ink">Alerts</h3> : null}
            <div className="flex flex-wrap items-center gap-2">
              <Segmented<'open' | 'all'>
                label="Which alerts"
                value={state}
                options={ALERT_FILTERS.map((f) => ({ value: f.value, label: f.label }))}
                onChange={(v) => onSearch({ state: v === 'open' ? undefined : v, alert: undefined })}
              />
              {kinds ? <KindPicker kind={kind} onKind={onKind} /> : null}
              {search.listing ? (
                <Button variant="ghost" size="sm" onClick={() => onSearch({ listing: undefined, alert: undefined })} data-testid="clear-listing">
                  Show every listing
                </Button>
              ) : null}
            </div>
            {onTop || listings.isPending || list.isPending || (list.error && !hasAlerts) ? null : <AmazonConnection watch={watch} hasAlerts={hasAlerts} sayNone={hasAlerts || !!kind || !!list.hasNextPage} />}
            {/* An empty list waits for the account and the listings too: what it means depends on them. */}
            {loading ? (
              <Skeleton className="h-40 rounded-card" />
            ) : list.error && !hasAlerts ? (
              <LaCard pad="none">
                <ErrorState error={list.error} title="Couldn’t load the alerts" onRetry={() => void list.refetch()} />
              </LaCard>
            ) : hasAlerts ? (
              <ul className={cn('flex flex-col gap-2', list.isPlaceholderData && 'opacity-60')} aria-label="Alerts, newest first">
                {list.rows.map((a) => (
                  <AlertRow key={a.id} alert={a} selected={a.id === shown} onOpen={() => onSearch({ alert: a.id })} />
                ))}
              </ul>
            ) : list.hasNextPage ? (
              // A page of one kind can be empty while older alerts follow: that is not "none".
              <p role="status" className="text-small text-ink-2" data-testid="alerts-so-far">
                {kind ? 'None of this kind so far.' : 'None so far.'} There are older alerts to look through.
              </p>
            ) : (
              <LaCard pad="none" data-testid="alerts-empty">
                {kind ? (
                  <EmptyState
                    icon="bell"
                    title={state === 'open' ? 'No open alerts of this kind' : 'No alerts of this kind'}
                    actions={
                      <Button variant="outline" size="sm" onClick={() => onKind(undefined)}>
                        Show every kind
                      </Button>
                    }
                  />
                ) : (
                  <NoAlerts watch={watch} state={state} doubt={doubt} told={onTop} listing={onTop ? undefined : search.listing} />
                )}
              </LaCard>
            )}
            {!loading && list.hasNextPage && (hasAlerts || !list.error) ? (
              <Button variant={hasAlerts ? 'ghost' : 'secondary'} size="sm" className="self-start" onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} data-testid="alerts-more">
                {list.isFetchingNextPage ? 'Loading…' : hasAlerts ? 'Load more' : 'Show more'}
              </Button>
            ) : null}
          </section>
          <aside className={cn('min-w-0', STICKY_ASIDE)} aria-label="Alert detail">
            {!shown && twoPanes && !lineReady && list.rows.length ? (
              <Skeleton className="h-64 rounded-card" />
            ) : shown ? (
              <div className="flex flex-col gap-2">
                <Button variant="ghost" size="sm" className="self-start lg:hidden" onClick={() => onSearch({ alert: undefined })} data-testid="alert-back">
                  Back to the alerts
                </Button>
                <AlertDetail key={shown} alertId={shown} onClose={() => onSearch({ alert: undefined })} />
              </div>
            ) : list.rows.length ? (
              <LaCard pad="none" className="hidden lg:block">
                <EmptyState compact icon="bell" title="Choose an alert to see what changed" />
              </LaCard>
            ) : null}
          </aside>
        </div>
      )}
    </Page>
  )
}
