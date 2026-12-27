/**
 * Monitoring (V2 Week 2) screen logic, pure. Draft pending the team's flow review.
 *
 * The server raises, orders and resolves alerts and builds the change timeline; this file words
 * how far an alert got (its lifecycle) and each change kind, and reads the few values an event's `detail` carries.
 * Event kinds come from the backend `MonitorEventKind` (services/monitoring/events.py); a kind
 * this build does not know reads as a plain change.
 */
import { z } from 'zod'
import type { Schema } from '@/api/types'
import { lookup } from '@/components/la/health-model'

export type MonitoringAlert = Schema<'MonitoringAlertOut'>
export type MonitoringEvent = Schema<'MonitoringEventOut'>
export type AlertLifecycle = MonitoringAlert['lifecycle']

export const LIFECYCLE_STEPS: readonly { state: AlertLifecycle; label: string }[] = [
  { state: 'open', label: 'Open' },
  { state: 'acknowledged', label: 'Seen' },
  { state: 'resolved', label: 'Resolved' },
]

/** Each lifecycle in words, with a glyph so it never rests on colour alone. */
export const LIFECYCLE_META: Record<AlertLifecycle, { label: string; glyph: string; tone: 'attention' | 'brand' | 'success' | 'neutral'; line: string }> = {
  open: { label: 'Open', glyph: '▲', tone: 'attention', line: 'Nobody has looked at this yet.' },
  acknowledged: {
    label: 'Seen',
    glyph: '◐',
    tone: 'brand',
    line: 'Someone marked it as seen. It stays until a fresh read of the marketplace shows it is fixed.',
  },
  resolved: { label: 'Resolved', glyph: '●', tone: 'success', line: 'A fresh read of the marketplace showed it is fixed.' },
  dismissed: { label: 'Dismissed', glyph: '–', tone: 'neutral', line: 'This alert was set aside and needs nothing more.' },
}

export const lifecycleMeta = (l: string) =>
  lookup<(typeof LIFECYCLE_META)[AlertLifecycle]>(LIFECYCLE_META, l, { label: 'Updated', glyph: '–', tone: 'neutral', line: 'This alert moved on. Refresh the page to see where it is.' })

/** "Mark as seen" (the API's acknowledge) is offered only on an open alert, also one raised again after it was seen. */
export const canAcknowledge = (a: Pick<MonitoringAlert, 'lifecycle'>) => a.lifecycle === 'open'

/** The alert's lifecycle against the three steps: how far it got, and whether it ended off them. */
export function lifecycleSteps(a: Pick<MonitoringAlert, 'lifecycle'>): { state: AlertLifecycle; label: string; reached: boolean; current: boolean }[] {
  // A dismissed alert (or a lifecycle this build does not know) is on none of the three steps.
  const at = LIFECYCLE_STEPS.findIndex((s) => s.state === a.lifecycle)
  return LIFECYCLE_STEPS.map((s, i) => ({ ...s, reached: at >= 0 && i <= at, current: i === at }))
}

export const ALERT_SEVERITY: Record<MonitoringAlert['severity'], { label: string; glyph: string }> = {
  error: { label: 'Needs fixing', glyph: '■' },
  warning: { label: 'Worth a look', glyph: '▲' },
}

export const alertSeverity = (s: string) => lookup(ALERT_SEVERITY, s, { label: 'Alert', glyph: '–' })

/** The open/all filter. `open` includes the alerts marked as seen (the server's default): they are not fixed yet either. */
export const ALERT_FILTERS = [
  { value: 'open', label: 'Not fixed yet' },
  { value: 'all', label: 'All' },
] as const

export type EventKind =
  | 'suppressed'
  | 'unsuppressed'
  | 'buyable_lost'
  | 'status_change'
  | 'marketplace_error'
  | 'content_drift'
  | 'content_published'
  | 'content_changed'
  | 'price_change'
  | 'score_drop'

export const EVENT_LABEL: Record<EventKind, string> = {
  suppressed: 'Hidden from search on the marketplace',
  unsuppressed: 'Back in search on the marketplace',
  buyable_lost: 'Shoppers can no longer buy it',
  status_change: 'Marketplace status changed',
  marketplace_error: 'The marketplace reported an error',
  content_drift: 'The content changed on the marketplace, not through Kuinn',
  content_published: 'Your change is now on the marketplace',
  content_changed: 'The content changed on the marketplace',
  price_change: 'Price changed',
  score_drop: 'The health score dropped',
}

export const eventLabel = (kind: string) => lookup<string>(EVENT_LABEL, kind, 'Something changed on the marketplace')

/** The marketplace's status tokens in plain words; one this build does not know is said to be unknown. */
export const MARKETPLACE_STATUS_WORDS: Record<string, string> = {
  BUYABLE: 'can be bought',
  DISCOVERABLE: 'shows in search',
}

const statusWords = (tokens: readonly string[]) => (tokens.length ? tokens.map((t) => MARKETPLACE_STATUS_WORDS[t] ?? 'a status Kuinn does not know yet').join(', ') : 'neither')

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null)
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter((x): x is string => !!x) : [])

/**
 * The one line of facts an event's `detail` carries, as given (never computed): the statuses
 * before and after, the price before and after, how many fields changed, the scores. Null when
 * the detail holds nothing this build can word.
 */
export function eventDetail(e: Pick<MonitoringEvent, 'kind' | 'detail'>): string | null {
  const d = (e.detail ?? {}) as Record<string, unknown>
  switch (e.kind) {
    case 'suppressed':
      return d.first === true ? 'It was hidden the first time Kuinn read it.' : null
    case 'status_change':
    case 'buyable_lost': {
      const from = list(d.from)
      const to = list(d.to)
      return from.length || to.length ? `Before: ${statusWords(from)}. Now: ${statusWords(to)}.` : null
    }
    case 'price_change': {
      const from = str(d.from)
      const to = str(d.to)
      return from || to ? `Was ${from ?? 'not set'}, now ${to ?? 'not set'}.` : null
    }
    case 'content_drift':
    case 'content_published':
    case 'content_changed': {
      const n = list(d.paths).length
      return n ? `${n} ${n === 1 ? 'field' : 'fields'} changed.` : null
    }
    case 'marketplace_error':
      return 'Check this listing on the marketplace to see why.'
    case 'score_drop': {
      const score = str(d.score)
      const base = str(d.baseline)
      return score && base ? `Now ${score}, was ${base}.` : null
    }
    default:
      return null
  }
}

/** The marketplace's own error code, for support only (`SupportDetails`). */
export function eventCode(e: Pick<MonitoringEvent, 'kind' | 'detail'>): string | null {
  if (e.kind !== 'marketplace_error') return null
  const d = (e.detail ?? {}) as Record<string, unknown>
  return str(d.raw_code) ?? str(d.error_code)
}

/** A stable key for an event (the contract gives events no id). */
export const eventKey = (e: Pick<MonitoringEvent, 'kind' | 'occurred_at' | 'seller_sku' | 'snapshot_id' | 'scan_id'>, i: number) =>
  `${e.occurred_at}:${e.kind}:${e.seller_sku}:${e.snapshot_id ?? e.scan_id ?? ''}:${i}`

/** /monitoring URL search: the filter, one listing, the open alert. */
export const monitoringSearchSchema = z.object({
  state: z.enum(['open', 'all']).optional().catch(undefined),
  listing: z.uuid().optional().catch(undefined),
  alert: z.uuid().optional().catch(undefined),
})
export type MonitoringSearch = z.infer<typeof monitoringSearchSchema>

/**
 * The Home row's words for the open alert count. `more`: the list has more pages, so `n` is a
 * lower bound (the API has no total). Open includes the alerts marked as seen, as on /monitoring.
 * `notWatching` (`notWatchingLine`): Kuinn is not reading the listings, so a count is an old one
 * and no count means nothing.
 */
export function openAlertsView(c: { n: number; more: boolean; notWatching?: string | null }): { value: string | null; caption: string; attention: boolean } {
  if (c.n === 0 && !c.more) return { value: null, caption: c.notWatching ?? 'No open alerts', attention: false }
  const value = `${c.n.toLocaleString('en-IN')}${c.more ? '+' : ''}`
  const words = c.n === 1 && !c.more ? 'open alert' : 'open alerts'
  return { value, caption: c.notWatching ? `${words} from the last read. ${c.notWatching}` : `${words} on your live listings, including ones marked as seen`, attention: true }
}

/** The Home row's line while Kuinn is not reading the listings: what to do, or who can do it. */
export function notWatchingLine(state: 'none' | 'reconnect', canConnect: boolean): string {
  if (state === 'none')
    return canConnect
      ? 'Connect Amazon so Kuinn can watch your listings.'
      : 'No Amazon account is connected, so Kuinn is not watching your listings. An owner or admin can connect it.'
  return canConnect
    ? 'Connect Amazon again so Kuinn can watch your listings.'
    : 'Amazon has to be connected again, so Kuinn is not watching your listings. An owner or admin can reconnect it.'
}
