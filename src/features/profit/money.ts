/**
 * Profit money (V2 Week 4, Q1): what a seller types, as integer paise and integer basis points.
 *
 * String maths only. The digits a person typed are joined into one integer string and read once,
 * so "499.50" is 49950 paise and never 499.5 * 100. More than 2 decimals ("1.005") is refused,
 * never rounded. A missing amount (null) reads "Not set", never ₹0.
 */

/** The contract's largest amount: 12 rupee digits plus paise. */
export const MAX_PAISE = 99_999_999_999_999
/** 100% in basis points. */
export const MAX_BPS = 10_000
/** Shown for an amount the server could not give (null). Never "₹0". */
export const NOT_SET = 'Not set'

export type ParseProblem = 'blank' | 'format' | 'decimals' | 'too_large'
export type Parsed = { ok: true; value: number } | { ok: false; problem: ParseProblem }

const DECIMAL = /^([0-9]+)(?:\.([0-9]+))?$/

/** A decimal with at most 2 places, as an integer of hundredths, up to `max`. */
function hundredths(v: string, max: number): Parsed {
  if (!v) return { ok: false, problem: 'blank' }
  const m = DECIMAL.exec(v)
  if (!m) return { ok: false, problem: 'format' }
  const frac = m[2] ?? ''
  if (frac.length > 2) return { ok: false, problem: 'decimals' }
  const digits = `${m[1]}${frac.padEnd(2, '0')}`.replace(/^0+(?=[0-9])/, '')
  if (digits.length > String(max).length) return { ok: false, problem: 'too_large' }
  const value = Number(digits)
  if (!Number.isSafeInteger(value) || value > max) return { ok: false, problem: 'too_large' }
  return { ok: true, value }
}

/** Rupees as typed ("499.50", "₹1,299") to integer paise. */
export const toPaise = (raw: string): Parsed =>
  hundredths(raw.trim().replace(/^(₹|rs\.?|inr)\s*/i, '').replace(/[,\s]/g, ''), MAX_PAISE)

/** A percent as typed ("18", "12.5%") to integer basis points, at most 100%. */
export const toBps = (raw: string): Parsed => hundredths(raw.trim().replace(/\s*%$/, '').replace(/\s/g, ''), MAX_BPS)

const GROUP = new Intl.NumberFormat('en-IN')

/** Integer paise as "₹1,299.50" (Indian grouping); null or a non-integer reads "Not set". */
export function formatPaise(paise: number | null | undefined): string {
  if (paise == null || !Number.isSafeInteger(paise)) return NOT_SET
  const digits = String(Math.abs(paise)).padStart(3, '0')
  const whole = GROUP.format(BigInt(digits.slice(0, -2)))
  return `${paise < 0 ? '-' : ''}₹${whole}.${digits.slice(-2)}`
}

/** Integer basis points as "12.5%"; null or a non-integer reads "Not set". */
export function formatBps(bps: number | null | undefined): string {
  if (bps == null || !Number.isSafeInteger(bps)) return NOT_SET
  const digits = String(Math.abs(bps)).padStart(3, '0')
  const frac = digits.slice(-2).replace(/0+$/, '')
  return `${bps < 0 ? '-' : ''}${digits.slice(0, -2)}${frac ? `.${frac}` : ''}%`
}
