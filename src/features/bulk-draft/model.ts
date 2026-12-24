/**
 * Server-side bulk drafting (V2 Week 1, plan 2.9): the batch's per-row counts in words. The run's
 * status is the batch's `items.outcome` (the driver job only tracks sending); a batch made before
 * per-row state has only its jobs' counts. Every number is the server's; the browser only adds up
 * the finished rows for the progress bar.
 */
import type { Schema } from '@/api/types'

export type Batch = Schema<'BatchEnvelope'>
export type BatchAccepted = Schema<'BatchDraftAccepted'>
export type FailedItem = Schema<'FailedItemOut'>
export type SheetRead = Schema<'SheetRead'>
export type BatchOutcome = NonNullable<Batch['items']>['outcome']

/** The server asks for at most one batch read per 3 s. */
export const BATCH_POLL_MIN_MS = 3_000

const n = (v: number | undefined) => v ?? 0
const plural = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString('en-IN')} ${k === 1 ? one : many}`

export interface BatchView {
  outcome: BatchOutcome
  total: number
  drafted: number
  /** Drafted rows whose listing is blocked right now (0 on a backend that does not count them). */
  blocked: number
  /** Drafted rows that are not blocked. */
  ready: number
  failed: number
  /** Rows Kuinn could not draft because of the product's category. */
  noCategory: number
  /** Rows that needed no new draft. */
  skipped: number
  /** Queued or drafting now; on a stopped run, the rows it never sent. */
  waiting: number
  /** Failed rows, rows with a category problem and blocked drafts: the ones a person has to act on. */
  needsAttention: number
  /** Finished rows (drafted, failed, skipped or not draftable) over all rows, 0..1. */
  progress: number
  done: boolean
  headline: string
  line: string
}

const JOB_DONE: readonly string[] = ['succeeded', 'partial', 'failed', 'cancelled', 'dead_letter']

/** The driver's skip reasons that are about the category. Today the server sends only `no_category`, for all of them. */
const CATEGORY_SKIPS = ['no_category', 'no_template', 'category_off'] as const

/** The batch in words. */
export function batchView(b: Batch): BatchView {
  const total = b.item_count
  if (!b.items) {
    // A batch made before per-row state: read its jobs.
    const c = b.counts_by_state ?? {}
    const drafted = n(c.succeeded) + n(c.partial) // a partial generation made a draft too
    const failed = n(c.failed) + n(c.dead_letter) + n(c.cancelled)
    const waiting = n(c.waiting) + n(c.queued) + n(c.running)
    const done = waiting === 0 && !!b.driver && JOB_DONE.includes(b.driver.status)
    const outcome: BatchOutcome = !done ? 'running' : failed === 0 ? 'succeeded' : drafted === 0 ? 'failed' : 'partial'
    return finish({ outcome, total, drafted, blocked: 0, ready: drafted, failed, noCategory: 0, skipped: 0, waiting, needsAttention: failed }, b)
  }
  const c = b.items.counts ?? {}
  const drafted = n(c.drafted)
  const blocked = Math.min(drafted, n(b.items.drafted_blocked))
  // The rows say how many were skipped; only the driver says why. Never more than the rows count.
  const why = b.driver?.skipped ?? {}
  const noCategory = Math.min(
    n(c.skipped),
    CATEGORY_SKIPS.reduce((sum, r) => sum + n(why[r]), 0),
  )
  return finish(
    {
      outcome: b.items.outcome,
      total,
      drafted,
      blocked,
      ready: drafted - blocked,
      failed: n(c.failed),
      noCategory,
      skipped: n(c.skipped) - noCategory,
      waiting: n(c.queued) + n(c.drafting),
      needsAttention: n(c.failed) + noCategory + blocked,
    },
    b,
  )
}

function finish(v: Omit<BatchView, 'progress' | 'done' | 'headline' | 'line'>, b: Batch): BatchView {
  const finished = v.drafted + v.failed + v.noCategory + v.skipped
  const progress = v.total > 0 ? Math.max(0, Math.min(1, finished / v.total)) : 0
  const done = v.outcome !== 'running'
  const stopped = b.driver?.stopped_reason
  const attention = `${v.needsAttention.toLocaleString('en-IN')} ${v.needsAttention === 1 ? 'needs' : 'need'} attention`
  const split = `${v.ready.toLocaleString('en-IN')} ready for review, ${attention}`
  const blockedLine = v.blocked ? `${plural(v.blocked, 'listing is', 'listings are')} blocked. Open ${v.blocked === 1 ? 'it' : 'each one'} to see what to do.` : null
  // The API does not list these rows one by one, so the line says what to check and how to draft them after.
  // Starting the run again (batches/{id}/retry-failed) sends failed and unsent rows only, never these.
  const again = v.failed || v.waiting ? ` Trying this run again does not include ${v.noCategory === 1 ? 'it' : 'them'}.` : ''
  const categoryLine = v.noCategory
    ? `${plural(v.noCategory, v.failed ? 'more row was' : 'row was', v.failed ? 'more rows were' : 'rows were')} not written because of the category. It may be missing, or Kuinn may not write it for this marketplace yet. Check the category on the product. Once it is right, select the product on the Products page and choose Add marketplace.${again}`
    : null
  const withCategory = (text: string) => (categoryLine ? `${text} ${categoryLine}` : text)
  let headline: string
  let line: string
  switch (v.outcome) {
    case 'running':
      headline = `Writing ${finished.toLocaleString('en-IN')} of ${v.total.toLocaleString('en-IN')}…`
      line = 'Writing runs on the server. You can close this tab; it keeps going and this page picks up where it is.'
      break
    case 'succeeded':
      headline = !v.drafted ? 'No listings were written' : v.needsAttention ? split : `${plural(v.drafted, 'listing')} ready for review`
      line = blockedLine
        ? withCategory(blockedLine)
        : (categoryLine ??
          (v.skipped
            ? `${plural(v.skipped, 'product')} needed no new listing.`
            : v.drafted
              ? 'Every listing was written. A person approves each one before it is sent.'
              : 'Nothing in this run was sent for writing.'))
      break
    case 'partial':
      headline = v.blocked ? split : `${v.drafted.toLocaleString('en-IN')} written, ${attention}`
      line = withCategory(
        v.blocked
          ? `${blockedLine} ${plural(v.failed, 'row was', 'rows were')} not written: see why below, fix, then retry.`
          : 'Each row below says why and what to do. Fix them, then retry only those rows.',
      )
      break
    case 'failed':
      headline = 'No listings were written'
      line = 'Each row below says why. Fix them, then retry the failed rows.'
      break
    case 'stopped':
      headline = v.blocked ? `Stopped: ${split}` : `Stopped after ${plural(v.drafted, 'listing')}`
      // Nothing continues a stopped run by itself: a person starts it again (batches/{id}/retry-failed).
      line = withCategory(
        stopped === 'budget'
          ? // Started before the reset it is usually accepted, drafts nothing and stops again: the run stops a little under the cap.
            'The AI allowance for the day was used. The rest waits until someone starts it again. Do that after 5:30 am IST, when the allowance resets. If you start sooner, it will probably stop again.'
          : stopped === 'ai_paused'
            ? 'AI was paused. The rest waits until someone starts it again, once AI is back.'
            : 'The run stopped before every listing was written. The rest waits until someone starts it again.',
      )
      break
  }
  return { ...v, progress, done, headline, line }
}

/** The next read of a running batch: the job backoff, never faster than 3 s; none once it ends. */
export function batchPollDelay(b: Batch | undefined, base: number): number | false {
  if (b && batchView(b).done) return false
  return Math.max(BATCH_POLL_MIN_MS, base)
}

/** An XLSX file (by extension or type). */
export function isXlsx(f: Pick<File, 'name' | 'type'>): boolean {
  return /\.xlsx$/i.test(f.name) || f.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** A US$ amount as the summary shows it ("US$0.42"); null when absent. */
export function costText(v: number | string | null | undefined): string | null {
  if (v === null || v === undefined || v === '') return null
  const x = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(x)) return null
  return `US$${x.toFixed(2)}`
}
