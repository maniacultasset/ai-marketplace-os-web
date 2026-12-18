/**
 * "My category isn’t here" request (W3C-43), pure part. Contract:
 *   POST /catalog/category-requests  (product:import, Idempotency-Key)  {words, product_id?}
 *     201 {id, words, product_id, created_at, updated_at}. A later request for the same product
 *     replaces its words. 429 (Retry-After) after 100 a day without a product. 404 for a product
 *     that is not this brand's. 501 while the brand's CATEGORY_REQUESTS_ENABLED switch is off.
 * Behind GET /tenants/me `capabilities.category_requests_enabled`. The words go in the POST body
 * only (never a URL, never the form's saved values) and the backend never sends them to a model,
 * so nothing here passes them to the category suggestion either.
 */
import { isApiError } from '@/api/errors'
import type { Schema } from '@/api/types'

export type CategoryRequestIn = Schema<'CategoryRequestIn'>
export type CategoryRequestOut = Schema<'CategoryRequestOut'>

/** The backend's limit after NFC and trimming, in characters (code points). */
export const WORDS_MAX = 120

/**
 * Control, format and line or paragraph separators (newline and tab included): refused by the
 * backend, except the zero-width non-joiner and joiner (U+200C, U+200D) that Indic scripts use.
 */
const REFUSED = /(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

export const PROMPT_LINE = 'We read these to choose the next categories. What you type here is never used in AI prompts.'

export type WordsCheck = { ok: true; words: string } | { ok: false; message: string | null }

/** The words as the backend will store them (NFC, trimmed), or why they can't be sent (pure). */
export function checkWords(raw: string): WordsCheck {
  const words = raw.normalize('NFC').trim()
  if (!words) return { ok: false, message: null }
  if (REFUSED.test(words)) return { ok: false, message: 'Use letters, numbers and spaces on one line.' }
  const n = [...words].length
  if (n > WORDS_MAX) return { ok: false, message: `Keep it to ${WORDS_MAX} characters. This is ${n}.` }
  return { ok: true, words }
}

/** "about 5 hours" for a Retry-After in seconds (pure). The daily cap's wait runs to midnight UTC. */
export function waitText(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return 'later today'
  if (seconds < 90) return 'in a minute'
  if (seconds < 55 * 60) return `in about ${Math.round(seconds / 60)} minutes`
  const h = Math.round(seconds / 3600)
  return h <= 1 ? 'in about an hour' : `in about ${h} hours`
}

export type SendRefusal =
  /** 501 (switched off) or 404 without a product (no such route): calm, and the input goes away. */
  | { kind: 'closed'; message: string }
  /** 429: today's limit; try again later. */
  | { kind: 'wait'; message: string }
  /** 409: the key was used for other words; a new key on the next press. */
  | { kind: 'again'; message: string }
  | { kind: 'failed'; message: string }

export const CLOSED_TEXT = 'Category requests aren’t open for your brand right now. You can still save the product without a category.'

export const PRODUCT_GONE_TEXT = 'That product isn’t in your catalog any more, so this wasn’t saved.'

/**
 * What the input says for a failed send (pure). The backend's 404 names no field in a way to
 * branch on, so what was sent tells them apart: with a product, a 404 is that product (not this
 * brand's, or deleted) and the input stays; without one it can only be the route, so it closes.
 */
export function sendRefusal(err: unknown, describe: (e: unknown) => string, sent: { withProduct?: boolean } = {}): SendRefusal {
  if (isApiError(err)) {
    if (err.status === 404 && sent.withProduct) return { kind: 'failed', message: PRODUCT_GONE_TEXT }
    if (err.status === 501 || err.status === 404) return { kind: 'closed', message: CLOSED_TEXT }
    if (err.status === 429) {
      // A long wait is the daily cap (it runs to midnight UTC); a short one is the request limiter.
      const daily = err.retryAfter === null || err.retryAfter >= 55 * 60
      return { kind: 'wait', message: `${daily ? 'You’ve sent the most requests for today.' : 'Too many requests just now.'} Try again ${waitText(err.retryAfter)}.` }
    }
    if (err.status === 409) return { kind: 'again', message: 'That didn’t go through. Send it again.' }
    if (err.status === 422 || err.status === 400) return { kind: 'failed', message: 'Use letters, numbers and spaces on one line, up to 120 characters.' }
  }
  return { kind: 'failed', message: describe(err) }
}
