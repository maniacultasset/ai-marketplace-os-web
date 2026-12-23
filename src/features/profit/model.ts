/**
 * Profit (V2 Week 4, tier A) screen logic, pure.
 *
 * The seller types their own price, costs and rates; this file turns them into the integer paise
 * and basis points POST /profit/calculate takes (money.ts, no float). Nothing is filled in for
 * them: a blank required field stops the request, it is never sent as 0. Kuinn holds no fee
 * numbers yet, so the server answers `fee_source` `none` with `fees_not_set` and every fee,
 * payout and profit null: the screen then shows no money figure at all (Q47).
 */
import { isApiError } from '@/api/errors'
import type { Schema } from '@/api/types'
import { lookup } from '@/components/la/health-model'
import { MARKETPLACE_LABEL } from '@/features/inbox/model'
import { waitWords } from '@/features/marketplace-listings/model'
import { categoryLabel } from '@/features/products/categories'
import { withAcronyms } from '@/lib/seller-text'
import { MAX_BPS, toBps, toPaise, type ParseProblem, type Parsed } from './money'

export type ProfitIn = Schema<'ProfitIn'>
export type ProfitOut = Schema<'ProfitOut'>
export type FeeTable = Schema<'FeeTableOut'>
export type FeeTableList = Schema<'FeeTableListOut'>
export type ProfitWarning = ProfitOut['warnings'] extends (infer W)[] | undefined ? W : never

/* --------------------------------------------------------------------------------- The form */

export const PROFIT_FIELDS = ['price', 'mrp', 'cost', 'gst', 'shipping', 'packaging', 'returns', 'ads', 'margin'] as const
export type ProfitField = (typeof PROFIT_FIELDS)[number]
export type ProfitForm = Record<ProfitField, string>

export const EMPTY_FORM: ProfitForm = { price: '', mrp: '', cost: '', gst: '', shipping: '', packaging: '', returns: '', ads: '', margin: '' }

type Unit = 'paise' | 'bps'
interface FieldSpec {
  label: string
  unit: Unit
  /** The request key it fills. */
  key: keyof ProfitIn
  /** Blank is allowed (sent as null); otherwise the seller must type a value, even 0. */
  optional?: boolean
  /** The smallest value allowed, in paise or bps. */
  min?: number
  /** Below this, in bps (target margin must stay under 100%). */
  below?: number
  hint: string
}

export const FIELD_SPEC: Record<ProfitField, FieldSpec> = {
  price: { label: 'Selling price', unit: 'paise', key: 'price_paise', min: 1, hint: 'What the buyer pays, with GST, in rupees.' },
  mrp: { label: 'MRP', unit: 'paise', key: 'mrp_paise', optional: true, min: 1, hint: 'Optional. Kuinn tells you if the price is above it.' },
  cost: { label: 'Your cost', unit: 'paise', key: 'cost_paise', hint: 'What one piece costs you, in rupees. Type 0 if none.' },
  gst: { label: 'GST rate', unit: 'bps', key: 'gst_bps', hint: 'Your GST rate on this product, in percent.' },
  shipping: { label: 'Shipping', unit: 'paise', key: 'shipping_paise', hint: 'Your shipping cost per order, in rupees. Type 0 if none.' },
  packaging: { label: 'Packaging', unit: 'paise', key: 'packaging_paise', hint: 'Per order, in rupees. Type 0 if none.' },
  returns: { label: 'Returns', unit: 'bps', key: 'return_bps', hint: 'The share of orders you expect back, in percent.' },
  ads: { label: 'Ad spend', unit: 'bps', key: 'ad_bps', hint: 'Ad spend as a share of the price, in percent.' },
  margin: { label: 'Target margin', unit: 'bps', key: 'target_margin_bps', optional: true, below: MAX_BPS, hint: 'Optional, in percent.' },
}

/** A field's name inside a sentence: "selling price", with MRP and GST still in capitals. */
const inSentence = (label: string) => withAcronyms(label.toLowerCase())

function problemText(spec: FieldSpec, problem: ParseProblem): string {
  const example = spec.unit === 'paise' ? 'like 499 or 499.50' : 'like 7 or 7.5'
  switch (problem) {
    case 'blank':
      return `Enter ${inSentence(spec.label)}${spec.unit === 'paise' ? '' : ' in percent'}.`
    case 'decimals':
      return `Use at most 2 decimals, ${example}.`
    case 'too_large':
      return spec.unit === 'bps' ? 'Enter at most 100%.' : 'That amount is too large.'
    default:
      return spec.unit === 'paise' ? `Enter rupees, ${example}.` : `Enter a percent, ${example}.`
  }
}

/** One typed field as its integer, or the words of what is wrong. Blank optional fields are null. */
export function readField(field: ProfitField, raw: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const spec = FIELD_SPEC[field]
  if (spec.optional && !raw.trim()) return { ok: true, value: null }
  const parsed: Parsed = spec.unit === 'paise' ? toPaise(raw) : toBps(raw)
  if (!parsed.ok) return { ok: false, error: problemText(spec, parsed.problem) }
  if (spec.min !== undefined && parsed.value < spec.min) return { ok: false, error: `Enter ${inSentence(spec.label)} above ₹0.` }
  if (spec.below !== undefined && parsed.value >= spec.below) return { ok: false, error: 'Enter less than 100%.' }
  return { ok: true, value: parsed.value }
}

export type BuiltBody = { ok: true; body: ProfitIn } | { ok: false; errors: Partial<Record<ProfitField, string>> }

/** The request for one listing: integer paise and bps only, `listing_id` (never a pair). */
export function buildProfitBody(listingId: string, form: ProfitForm): BuiltBody {
  const errors: Partial<Record<ProfitField, string>> = {}
  const body: Record<string, unknown> = { listing_id: listingId }
  for (const field of PROFIT_FIELDS) {
    const read = readField(field, form[field])
    if (!read.ok) errors[field] = read.error
    else body[FIELD_SPEC[field].key] = read.value
  }
  if (Object.keys(errors).length) return { ok: false, errors }
  return { ok: true, body: body as unknown as ProfitIn }
}

/** A server 422's fields, on the form's own names (`body.price_paise` → price). */
export function serverFieldErrors(error: unknown): Partial<Record<ProfitField, string>> {
  if (!isApiError(error) || error.status !== 422) return {}
  const out: Partial<Record<ProfitField, string>> = {}
  for (const d of error.details) {
    const key = d.loc[0] === 'body' ? String(d.loc[1] ?? '') : ''
    const field = PROFIT_FIELDS.find((f) => FIELD_SPEC[f].key === key)
    if (field && !out[field]) out[field] = 'Kuinn could not use this value. Check it and try again.'
  }
  return out
}

/* ------------------------------------------------------------------------------- The answer */

export const WARNING_LABEL: Record<ProfitWarning, string> = {
  fees_not_set: 'Fees are not set yet.',
  price_above_mrp: 'Your selling price is above the MRP.',
  loss_above_break_even: 'This price sells at a loss.',
}

export const warningLabel = (w: string) => lookup<string>(WARNING_LABEL, w, 'Kuinn has a note on this price.')

export type ProfitView =
  /** Tier A: no fee is known, so no fee, payout or profit figure is shown. */
  | { kind: 'fees_not_set'; notes: string[] }
  /** A fee source this build has no screen for yet (tier B): still no figure is shown. */
  | { kind: 'not_shown'; notes: string[] }

/** What the screen shows for an answer. It never shows a money figure in tier A. */
export function profitView(out: ProfitOut): ProfitView {
  const notes = (out.warnings ?? []).filter((w) => w !== 'fees_not_set').map(warningLabel)
  return out.fee_source === 'none' ? { kind: 'fees_not_set', notes } : { kind: 'not_shown', notes }
}

export interface CalmRefusal {
  title: string
  line: string
  testId: string
}

/** A refusal worth calm words (no error tone), else null. */
export function calculateRefusal(error: unknown): CalmRefusal | null {
  if (!isApiError(error)) return null
  if (error.status === 429)
    return { title: 'Too many checks', line: `Try again in ${waitWords(error.retryAfter)}.`, testId: 'profit-rate-limited' }
  // Sent for the marketplace + category form only; the listing form (this page) does not get it
  // in tier A, as the listing names its own pair. Kept so the words exist if that changes.
  if (error.status === 422 && error.details.some((d) => d.loc[0] === 'body' && d.loc[1] === 'category'))
    return {
      title: 'No fee table for this listing',
      line: 'Kuinn has no fee table for this listing’s marketplace and category yet.',
      testId: 'profit-unknown-pair',
    }
  return null
}

/* ------------------------------------------------------------------------------ Fee tables */

export interface FeeTableRow {
  id: string
  marketplace: string
  category: string
  /** "Not set" until the brand enters its own table. */
  state: string
  set: boolean
}

export function feeTableRows(list: FeeTableList | undefined): FeeTableRow[] {
  return (list?.data ?? []).map((t) => ({
    id: t.id,
    marketplace: lookup<string>(MARKETPLACE_LABEL, t.marketplace, t.marketplace),
    category: categoryLabel(t.category),
    state: t.source === 'not_set' ? 'Not set' : `Set by you, version ${t.version}`,
    set: t.source !== 'not_set',
  }))
}
