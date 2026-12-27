/**
 * Adding the ticked sizes to a saved product: the small file goes to POST /products/bulk, its job is followed,
 * and what each size became is read from the rows. ./use-guided-save.ts keeps the note of it (`SizesLeft`)
 * before each step, so a reload or a lost answer goes on from there.
 *
 * The same file always goes out under the same key, which the server answers with the same job. Another file
 * needs another key. Sending a size twice is harmless: the import updates the product that has its SKU.
 */
import { api, unwrap } from '@/api/client'
import { describeError, isApiError, isNotFound } from '@/api/errors'
import { idempotencyHeader, newIdempotencyKey } from '@/api/idempotency'
import { plainRowError, rowProblems } from '@/features/imports/row-errors'
import { isTerminalJob } from '@/hooks/use-job-polling'
import type { Product } from './catalog-model'
import type { SavedProduct, SizesLeft } from './guided-draft'
import { isHomeCategory, type GuidedValues } from './guided-model'
import { inTime } from './in-time'
import { buildSizesCsv, sizeRows } from './sizes-model'

/** How long the page follows the job before it lets the person go; the job itself goes on. */
export const SIZES_WAIT_MS = 60_000
const SIZES_EVERY_MS = 1000

/** Sizes wait for a type: a size takes its product's. */
export const sizesOpen = (sizes: SizesLeft | null | undefined): sizes is SizesLeft => !!sizes && !sizes.closed && sizes.left.length > 0

export const newSizesLeft = (sizes: readonly string[]): SizesLeft | null => (sizes.length ? { left: [...sizes], file: null, job: null, why: {}, reason: null, closed: false } : null)

/** The sizes the product still lacks. None for a type without sizes, or once it has colours: its sizes are made on the other page then, one per colour. */
export function sizesLacking(left: readonly string[], p: Pick<Product, 'sku' | 'category' | 'variation_theme'>, variants: readonly Pick<Product, 'sku'>[]): string[] {
  if (isHomeCategory(p.category) || p.variation_theme === 'color' || p.variation_theme === 'size_color') return []
  const has = new Set(variants.map((v) => v.sku))
  return sizeRows(p.sku, left).flatMap((r) => (has.has(r.sku) ? [] : [r.size]))
}

/** What to send now, under a key: the one of the same file when it went out before. */
export function sizesFile(product: SavedProduct, sizes: SizesLeft, values: GuidedValues): NonNullable<SizesLeft['file']> {
  const text = buildSizesCsv({ sku: product.sku, title: product.title, category: product.category ?? '' }, sizes.left, values)
  return sizes.file?.text === text ? sizes.file : { text, key: newIdempotencyKey() }
}

export async function sendSizesFile(sku: string, file: NonNullable<SizesLeft['file']>): Promise<NonNullable<SizesLeft['job']>> {
  const body = new FormData()
  body.append('file', new File([file.text], `${sku}-sizes.csv`, { type: 'text/csv' }))
  const res = await inTime((signal) => unwrap(api.POST('/products/bulk', { params: { header: idempotencyHeader(file.key) }, body: body as never, signal })))
  return { importId: res.import_id, jobId: res.job_id }
}

/** The note after a send that was not taken. A lost answer keeps the file, so the same one goes out again. */
export function notSent(sizes: SizesLeft, err: unknown): SizesLeft {
  const lost = !isApiError(err) || err.status === 0
  const busy = isApiError(err) && err.status === 429
  const again = lost || busy || (isApiError(err) && err.status >= 500)
  return {
    ...sizes,
    file: again ? sizes.file : null,
    // The note is read after signing in again, so it does not ask for that.
    reason: lost ? 'The connection dropped.' : busy ? 'Kuinn is busy with other uploads. Try again in a minute.' : isApiError(err) && err.status === 401 ? 'Your session ended.' : describeError(err),
  }
}

/** Follows the job until it ends. `ended`: false when it still runs, or the page went away. */
export async function waitForSizes(jobId: string, off: () => boolean): Promise<'ended' | 'running' | 'unknown'> {
  const until = Date.now() + SIZES_WAIT_MS
  while (!off() && Date.now() < until) {
    try {
      const job = await inTime(() => unwrap(api.GET('/jobs/{job_id}', { params: { path: { job_id: jobId } } })))
      if (isTerminalJob(job.status)) return 'ended'
    } catch (err) {
      if (isNotFound(err)) return 'unknown'
      // One failed read does not end the wait.
    }
    await new Promise((r) => setTimeout(r, SIZES_EVERY_MS))
  }
  return 'running'
}

/** What the ended job left: the sizes it did not add, each with its reason. Throws when the rows cannot be read. */
export async function readSizesResult(product: SavedProduct, sizes: SizesLeft): Promise<SizesLeft | null> {
  const { data } = await inTime(() => unwrap(api.GET('/imports/{import_id}/rows', { params: { path: { import_id: sizes.job!.importId }, query: { limit: 200 } } })))
  const bySku = new Map(data.map((r) => [r.sku, r]))
  const reasonOf = (sku: string) => {
    const problem = rowProblems(bySku.get(sku)?.errors)[0]
    return problem ? plainRowError(problem) : null
  }
  const failed = sizeRows(product.sku, sizes.left).filter(({ sku }) => bySku.get(sku)?.status !== 'imported')
  if (!failed.length) return null
  // A file refused for the product itself says so on the product's row.
  const whole = reasonOf(product.sku)
  const why = Object.fromEntries(failed.flatMap(({ size, sku }) => (reasonOf(sku) ? [[size, reasonOf(sku)!]] : [])))
  return { left: failed.map((f) => f.size), file: null, job: null, why, reason: whole ?? (Object.keys(why).length ? null : 'Something went wrong while adding them.'), closed: false }
}
