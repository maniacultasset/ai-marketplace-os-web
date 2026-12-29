const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })

export function formatDateTime(iso: string | null | undefined) {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : dateTime.format(d)
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
]

/** "in 54 minutes", "3 days ago"; `now` lets callers re-render on a timer. */
export function formatRelative(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return '—'
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return '—'
  const diff = (t - now) / 1000
  const abs = Math.abs(diff)
  if (abs < 60) return diff >= 0 ? 'in under a minute' : 'just now'
  for (const [unit, secs] of UNITS) {
    if (abs >= secs) return rtf.format(Math.round(diff / secs), unit)
  }
  return rtf.format(Math.round(diff / 60), 'minute')
}

export function isPast(iso: string | null | undefined, now = Date.now()) {
  return !!iso && new Date(iso).getTime() <= now
}

/**
 * How a connection's access reads to a seller (prod QA 9 Nov, item 19). The Amazon access token
 * lives an hour and is renewed automatically, so its expiry ("in 60 minutes") is never shown:
 * an active account "Renews automatically", one the marketplace refused "Reconnect needed".
 */
export function accessText(status: 'active' | 'needs_reconnect' | 'revoked'): string {
  if (status === 'active') return 'Renews automatically'
  if (status === 'needs_reconnect') return 'Reconnect needed'
  return 'Revoked'
}

/** The backend deletes an account this long after it was revoked or stopped working (`PURGE_AFTER_DAYS`), at its next daily run. */
const KEPT_DAYS = 20

const longDay = (t: number) => new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })

/** The day until which the data is kept, or null when `since` is unknown or that day has come. */
function keptUntil(since: string | null | undefined, now: number): string | null {
  const start = since ? Date.parse(since) : Number.NaN
  if (Number.isNaN(start)) return null
  const end = start + KEPT_DAYS * 24 * 3600 * 1000
  return end > now && longDay(end) !== longDay(now) ? longDay(end) : null
}

const whatGoes = (marketplace: string) => `its listings in Kuinn, their history and what Kuinn read from ${marketplace}. Your products stay.`

/** Beside "Reconnect": until when Kuinn keeps the data of a connection that stopped. A reconnect keeps all of it. */
export function reconnectKeeps(marketplace: string, since: string | null | undefined, now: number, canConnect: boolean): string {
  const day = keptUntil(since, now)
  const act = canConnect ? 'Reconnect' : 'Ask an owner or admin to reconnect'
  return day
    ? `Kuinn keeps this account’s data until ${day}, then deletes it: ${whatGoes(marketplace)} ${act} before that date to keep it.`
    : `Kuinn deletes this account’s data after ${KEPT_DAYS} days without a connection: ${whatGoes(marketplace)} ${act} now to keep what is still there.`
}

/** Before a revoke now. Connecting the same seller again moves its listings and their history; what was read stays with the revoked account. */
export const revokeKeeps = (marketplace: string, now: number): string =>
  `Kuinn keeps this account’s data until ${longDay(now + KEPT_DAYS * 24 * 3600 * 1000)}, then deletes it: ${whatGoes(marketplace)} To keep the listings, connect the same seller again before that date.`
