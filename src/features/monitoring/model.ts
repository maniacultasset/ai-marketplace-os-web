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
import { clock, mpName } from '@/features/listing-flow/format'

export type MonitoringAlert = Schema<'MonitoringAlertOut'>
export type MonitoringEvent = Schema<'MonitoringEventOut'>
export type MonitoringListing = Schema<'MonitoringListingOut'>

/** The one alert that a listing is still not as it was sent. Its place is the comparison on the listing's page. */
export const aboutSent = (a: { field_path?: string | null }): boolean => a.field_path === 'sent_version'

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
  resolved: { label: 'Resolved', glyph: '●', tone: 'success', line: 'Closed after a new check of the marketplace.' },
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

/** What kind of problem an alert is, in plain words, in the order of the filter. */
export const ALERT_KIND = {
  hidden: 'Hidden from search',
  not_for_sale: 'Cannot be bought',
  gone: 'Not found',
  changed: 'Changed on the marketplace',
  price: 'Price problem',
  image: 'Photo problem',
  barcode: 'Barcode problem',
  category: 'Category problem',
  approval: 'Approval or rules',
  missing: 'Missing fact',
  wrong_value: 'Value not accepted',
  score: 'Health score fell',
  other: 'General problem',
} as const
export type AlertKind = keyof typeof ALERT_KIND
export const ALERT_KINDS = Object.keys(ALERT_KIND) as AlertKind[]

/** The kind in words; one this build does not know is a general problem. Null when the server names none. */
export const kindLabel = (kind: string | null | undefined): string | null => (kind ? lookup<string>(ALERT_KIND, kind, ALERT_KIND.other) : null)

export type EventKind =
  | 'suppressed'
  | 'unsuppressed'
  | 'buyable_lost'
  | 'status_change'
  | 'marketplace_error'
  | 'content_drift'
  | 'content_published'
  | 'content_changed'
  | 'asin_changed'
  | 'amazon_title_changed'
  | 'amazon_image_changed'
  | 'fact_lost'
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
  asin_changed: 'The product number (ASIN) changed',
  amazon_title_changed: 'Amazon shows another title',
  amazon_image_changed: 'Amazon shows another main image',
  fact_lost: 'A detail is gone from the listing',
  price_change: 'Price changed',
  score_drop: 'The health score dropped',
}

export const eventLabel = (kind: string) => lookup<string>(EVENT_LABEL, kind, 'Something changed on the marketplace')

/** The marketplace's status tokens in plain words; one this build does not know is said to be unknown. */
export const MARKETPLACE_STATUS_WORDS: Record<string, string> = {
  BUYABLE: 'can be bought',
  DISCOVERABLE: 'shows in search',
}

/** What a `fact_lost` event names in `detail.fact`; one this build does not know says nothing more. */
const LOST_FACT: Record<string, string> = {
  main_image: 'It no longer has a main photo.',
  other_images: 'It has fewer extra photos than before.',
  barcode: 'It no longer has a barcode or a barcode exemption.',
  fabric: 'It no longer has a fabric or material.',
  size: 'It no longer has a size.',
  color: 'It no longer has a colour.',
}

const statusWords = (tokens: readonly string[]) => (tokens.length ? tokens.map((t) => MARKETPLACE_STATUS_WORDS[t] ?? 'a status Kuinn does not know yet').join(', ') : 'neither')

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null)
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter((x): x is string => !!x) : [])

/**
 * The one line of facts an event's `detail` carries, as given (never computed): the statuses
 * before and after, the price or product number before and after, the lost detail, how many fields changed, the scores. Null when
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
    case 'fact_lost':
      return lookup<string | null>(LOST_FACT, str(d.fact) ?? '', null)
    case 'asin_changed': {
      const from = str(d.from)
      const to = str(d.to)
      return from && to ? `Was ${from}, now ${to}.` : null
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

/** `unread`: Kuinn cannot say how the listing is now. `waiting`: the marketplace still works on what was sent. */
export type LineState = 'needs' | 'unread' | 'waiting' | 'good'
export interface ListingLine {
  state: LineState
  text: string
  /** The marketplace, and for a problem its kind and how old the answer is. */
  meta: string
}

/**
 * One listing's answer in words. "Can be bought" is said only for a `good` answer with the time of its
 * read, and never "no problems": advice (a lower health score, a warning) can be open beside it. An
 * answer this build does not know reads as not read (the contract's rule).
 */
export function listingLine(row: Pick<MonitoringListing, 'answer' | 'marketplace'>): ListingLine {
  const mp = mpName(row.marketplace)
  const a = row.answer
  if (!a) return { state: 'waiting', text: `Waiting for ${mp}: it is still working on what was sent.`, meta: mp }
  const read = clock(a.last_read_at)
  if (a.answer === 'needs_you')
    return {
      state: 'needs',
      text: `Needs you: ${a.reason || 'Kuinn found a problem with this listing.'}`,
      meta: [mp, kindLabel(a.kind), read && `last read ${read}`].filter(Boolean).join(' · '),
    }
  if (a.answer === 'good' && read) return { state: 'good', text: `Live and can be bought, last read ${read}`, meta: mp }
  return { state: 'unread', text: `${read ? `Not read since ${read}` : 'Not read lately'}. Kuinn can’t say how it is now.`, meta: mp }
}

const LINE_ORDER: readonly LineState[] = ['needs', 'unread', 'waiting', 'good']

/** The loaded listings, the ones that need the seller first; the server's order inside each group. */
export const orderedLines = (rows: readonly MonitoringListing[]): { row: MonitoringListing; line: ListingLine }[] =>
  rows.map((row) => ({ row, line: listingLine(row) })).sort((a, b) => LINE_ORDER.indexOf(a.line.state) - LINE_ORDER.indexOf(b.line.state))

/** How many of the loaded listings have each answer. `more`: the server has listings that are not loaded. */
export function linesSummary(lines: readonly ListingLine[], more: boolean): string {
  const n = (s: LineState) => lines.filter((l) => l.state === s).length
  const words: Record<LineState, string> = {
    needs: n('needs') === 1 ? 'needs you' : 'need you',
    unread: 'not read lately',
    waiting: 'waiting for a marketplace',
    good: 'live and can be bought',
  }
  const counts = LINE_ORDER.filter((s) => n(s)).map((s) => `${n(s)} ${words[s]}`)
  return `${more ? `In the newest ${lines.length} loaded: ` : ''}${counts.join(' · ')}`
}

/**
 * The alert behind a listing's reason: the open one with the same words, else of the same kind (the
 * words can move on between two reads). None when the problem has no alert yet.
 */
export function alertOfReason(alerts: readonly MonitoringAlert[], answer: MonitoringListing['answer']): MonitoringAlert | undefined {
  const open = answer?.answer === 'needs_you' ? alerts.filter((a) => a.status === 'open') : []
  return open.find((a) => a.message === answer?.reason) ?? open.find((a) => a.kind && a.kind === answer?.kind)
}

/** Why no open alert is not an all-clear for one listing whose line is not here. */
export function stateNotHere(c: { failed: boolean; more: boolean }): string {
  const why = c.failed ? 'This listing did not load just now' : c.more ? 'This listing is not among the newest ones loaded here' : 'This listing is not in the list of the ones a marketplace has confirmed live'
  return `${why}, so Kuinn can’t say here how it is now.`
}

/** Why an empty alert list is not an all-clear; null when every listing was read and is good. */
export function notAllClear(c: { failed: boolean; more: boolean; lines: readonly ListingLine[] }): string | null {
  const has = (s: LineState) => c.lines.some((l) => l.state === s)
  if (c.failed) return 'Kuinn couldn’t load your listings just now, so it can’t say that all is well.'
  if (!c.lines.length) return 'Kuinn raises one here when a live listing needs you.'
  if (has('needs')) return 'A listing above still needs you.'
  if (has('unread')) return 'Kuinn has not read a listing above lately, so it can’t say that all is well.'
  if (has('waiting')) return 'A marketplace is still working on a listing above.'
  return c.more ? 'Load the rest of your listings above to see if one needs you.' : null
}

/** /monitoring URL search: the filter, one listing, the open alert, one kind of problem. */
export const monitoringSearchSchema = z.object({
  state: z.enum(['open', 'all']).optional().catch(undefined),
  listing: z.uuid().optional().catch(undefined),
  alert: z.uuid().optional().catch(undefined),
  kind: z.enum(ALERT_KINDS).optional().catch(undefined),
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
