/**
 * The brand's own AI spend (V2 Week 3, GET /analytics/ai-spend). Pure functions, no INR.
 *
 * Money stays the server's decimal string (6 places). It is never turned into a float: a sub-cent
 * figure such as 0.000800 shows as $0.0008, never $0.00. Sums use whole micro-dollars (BigInt).
 * `brand` is drafting only; listing-health scans have their own cap in `scans`; `total` is the
 * server's brand + scans and is shown as sent.
 */
import type { Schema } from '@/api/types'
import { MARKETPLACE_LABEL } from '@/features/inbox/model'

export type AiSpend = Schema<'AiSpendOut'>
export type AiSpendCap = Schema<'AiSpendCap'>
export type AiSpendDay = Schema<'AiSpendDay'>
export type AiSpendAgentRow = Schema<'AiSpendAgent'>
export type AiSpendFeatureRow = Schema<'AiSpendFeature'>
export type AiSpendMarketplaceRow = Schema<'AiSpendMarketplace'>
export type AiSpendSkuRow = Schema<'AiSpendSku'>
export type NextGeneration = AiSpend['next_generation']

/** The ranges the page offers. The backend allows at most 31 days. */
export const SPEND_RANGES = [7, 31] as const
export type SpendRange = (typeof SPEND_RANGES)[number]
export const DEFAULT_SPEND_RANGE: SpendRange = 7
export const isSpendRange = (v: unknown): v is SpendRange => SPEND_RANGES.includes(v as SpendRange)

/** Shown for a figure the server could not give (null). Never "$0". */
export const UNKNOWN = 'Not known'
/** Label for spend recorded with no feature, marketplace or agent tag. */
export const UNTAGGED = 'Not tagged'
/** Label for spend recorded with no SKU. */
export const NO_SKU = 'No SKU'

const MONEY = /^(-?)(\d+)(?:\.(\d+))?$/

/** Whole micro-dollars from a decimal string; null when the string is not a number. */
export function toMicros(usd: string | null | undefined): bigint | null {
  const m = usd == null ? null : MONEY.exec(usd.trim())
  if (!m) return null
  const frac = (m[3] ?? '').padEnd(6, '0').slice(0, 6)
  const v = BigInt(m[2]!) * 1_000_000n + BigInt(frac)
  return m[1] ? -v : v
}

/** A 6-place decimal string from micro-dollars. */
export function fromMicros(v: bigint): string {
  const neg = v < 0n
  const a = neg ? -v : v
  const whole = a / 1_000_000n
  const frac = (a % 1_000_000n).toString().padStart(6, '0')
  return `${neg ? '-' : ''}${whole}.${frac}`
}

/** a + b on decimal strings, exact. Null when either is not known. */
export function addUsd(a: string | null | undefined, b: string | null | undefined): string | null {
  const x = toMicros(a)
  const y = toMicros(b)
  return x === null || y === null ? null : fromMicros(x + y)
}

function group(int: string): string {
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/**
 * "$1.33", "$0.0008", "$1,204.50", "$0.00". Trailing zeros past the cents go; every non-zero
 * digit stays. Null or a bad string reads "Not known".
 */
export function formatUsd(usd: string | null | undefined): string {
  const m = usd == null ? null : MONEY.exec(usd.trim())
  if (!m) return UNKNOWN
  const frac = (m[3] ?? '').replace(/0+$/, '').padEnd(2, '0')
  const zero = /^0*$/.test(m[2]!) && /^0*$/.test(frac)
  return `${m[1] && !zero ? '-' : ''}$${group(m[2]!.replace(/^0+(?=\d)/, ''))}.${frac}`
}

export type CapState = 'no-cap' | 'reached' | 'open'

/** A cap of 0 means no AI spend is allowed today; `reached` is the server's word. */
export function capState(cap: Pick<AiSpendCap, 'cap_usd' | 'reached'>): CapState {
  if (toMicros(cap.cap_usd) === 0n) return 'no-cap'
  return cap.reached ? 'reached' : 'open'
}

/** Share of the cap used, 0-100, rounded down to whole percent. Null for a cap of 0 or a bad figure. */
export function usedPercent(cap: Pick<AiSpendCap, 'cap_usd' | 'used_usd'>): number | null {
  const c = toMicros(cap.cap_usd)
  const u = toMicros(cap.used_usd)
  if (c === null || u === null || c <= 0n) return null
  const p = Number((u * 100n) / c)
  return Math.max(0, Math.min(100, p))
}

export const CAP_TEXT = {
  brand: {
    title: 'Drafting',
    sub: 'Listing drafts, fixes and bulk drafting. Listing health scans are not in it.',
  },
  scans: {
    title: 'Listing health scans',
    sub: 'Scans of your live listings, with their own daily budget.',
  },
} as const

export function capStateLine(state: CapState): string {
  if (state === 'no-cap') return 'No budget is set for today, so nothing of this kind runs.'
  if (state === 'reached') return 'Today’s budget is used up. It resets at 5:30 am IST.'
  return 'Within today’s budget.'
}

export const NEXT_GENERATION: Record<NextGeneration, { label: string; line: string; tone: 'success' | 'attention' | 'neutral' }> = {
  allowed: { label: 'Can start now', line: 'One more listing draft would start now.', tone: 'success' },
  brand_cap: {
    label: 'Waits for the reset',
    line: 'Less than one listing draft is left in today’s drafting budget. New drafts start after the reset.',
    tone: 'attention',
  },
  platform_cap: {
    label: 'Waits for the reset',
    line: 'Kuinn’s shared daily AI limit is reached. New drafts start after the reset.',
    tone: 'attention',
  },
  paused: { label: 'Paused', line: 'AI drafting is paused. Your work is saved.', tone: 'neutral' },
}

export function nextGeneration(v: string): (typeof NEXT_GENERATION)[NextGeneration] {
  return NEXT_GENERATION[v as NextGeneration] ?? { label: 'Not known', line: 'Kuinn could not say whether a draft would start now.', tone: 'neutral' }
}

/**
 * The page's first line: can a listing still be drafted today? `resetTime` is `resets_at` in IST.
 * Null where the next-draft line already is the whole answer (paused, or a state we don't know).
 */
export function spendLead(s: Pick<AiSpend, 'next_generation'> & { brand: Pick<AiSpendCap, 'cap_usd' | 'reached'> }, resetTime: string, canDraft: boolean): string | null {
  if (capState(s.brand) === 'no-cap') return 'No drafting budget is set for today'
  if (s.next_generation === 'allowed') return canDraft ? 'You can still draft listings today' : 'Listings can still be drafted today'
  if (s.next_generation === 'brand_cap' || s.next_generation === 'platform_cap') return `Drafting starts again at ${resetTime}`
  return null
}

const FEATURE_LABEL: Record<NonNullable<AiSpendFeatureRow['feature']>, string> = {
  creation: 'New listings',
  health_scan: 'Listing health scans',
  fix: 'Fixes',
  bulk: 'Bulk drafting',
}

const AGENT_LABEL: Record<AiSpendAgentRow['agent_name'], string> = {
  content: 'Content',
  keyword: 'Keywords',
  attribute: 'Attributes',
  image: 'Images',
  correction: 'Corrections',
  embedding: 'Product matching',
  quality: 'Quality checks',
  health: 'Listing health',
}

export const featureLabel = (f: string | null | undefined): string =>
  f == null ? UNTAGGED : (FEATURE_LABEL[f as keyof typeof FEATURE_LABEL] ?? f)
export const agentLabel = (a: string): string => AGENT_LABEL[a as keyof typeof AGENT_LABEL] ?? a
export const marketplaceLabel = (m: string | null | undefined): string =>
  m == null ? UNTAGGED : (MARKETPLACE_LABEL[m as keyof typeof MARKETPLACE_LABEL] ?? m)
export const skuLabel = (s: string | null | undefined): string => (s == null || s === '' ? NO_SKU : s)

/** One day's whole spend: drafting + scans (the two never overlap). */
export function dayTotal(d: AiSpendDay): string | null {
  return addUsd(d.drafting_spent_usd, d.scan_spent_usd)
}

/** Whether the server's total equals brand + scans (it should; the page shows the server's). */
export function totalMatches(s: Pick<AiSpend, 'brand' | 'scans' | 'total'>): boolean {
  return toMicros(s.total.used_usd) !== null && addUsd(s.brand.used_usd, s.scans.used_usd) === fromMicros(toMicros(s.total.used_usd)!)
}

/** Nothing recorded over the whole range: no spend on any day and no call in any breakdown. */
export function isEmptyRange(s: Pick<AiSpend, 'days' | 'by_agent' | 'by_feature'>): boolean {
  return (
    s.by_agent.length === 0 &&
    s.by_feature.length === 0 &&
    s.days.every((d) => toMicros(d.drafting_spent_usd) === 0n && toMicros(d.scan_spent_usd) === 0n)
  )
}

const callsFmt = new Intl.NumberFormat('en-IN')
export function formatCalls(n: number): string {
  return `${callsFmt.format(n)} ${n === 1 ? 'call' : 'calls'}`
}

const dayFmt = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
/** "Mon, 7 Dec" for a UTC day. */
export function formatSpendDay(iso: string): string {
  return dayFmt.format(new Date(`${iso}T00:00:00Z`))
}
