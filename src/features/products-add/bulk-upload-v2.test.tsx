/**
 * Bulk upload with V2 on (GET /tenants/me capabilities.listing_health_enabled, FE-W1-03): Excel
 * files read through POST /imports/sheet-read with a sheet picker, drafting on the server
 * (POST /imports/{id}/draft) with the batch id in the URL, live progress, and the partial-failure
 * report with its CSV and "Retry failed rows".
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'

const navigate = vi.fn()
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, search, children, ...rest }: { to: string; search?: Record<string, string>; children: ReactNode }) => (
    <a href={search ? `${to}?${new URLSearchParams(search)}` : to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => navigate,
}))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), useSession: () => ({ tenantId: 't1', userId: 'u1' }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => () => true }))
vi.mock('@/features/assist/flags', async (orig) => ({ ...(await orig<object>()), useLampsEnabled: () => ({ enabled: false, pending: false }) }))
vi.mock('@/features/ai-credit/use-ai-paused', () => ({ useAiPaused: () => false }))

const get = vi.fn()
const post = vi.fn()
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { GET: (...a: unknown[]) => get(...a), POST: (...a: unknown[]) => post(...a) },
}))

const { BulkUpload } = await import('./bulk-upload')

const ok = (body: unknown, status = 200) => Promise.resolve({ data: body, error: undefined, response: new Response(JSON.stringify(body), { status }) })
const notImplemented = () => {
  const body = { error: { type: 'NOT_IMPLEMENTED', message: 'm', status: 501, correlation_id: 'r', details: null, error_report: null } }
  return Promise.resolve({ data: undefined, error: body, response: new Response(JSON.stringify(body), { status: 501 }) })
}
const page = (data: unknown[]) => ({ data, page: { has_more: false, next_cursor: null } })

const IMPORT = '0b1c2d3e-0000-4000-8000-000000007001'
const JOB = '0b1c2d3e-0000-4000-8000-000000007002'
const BATCH = '0b1c2d3e-0000-4000-8000-000000007003'
const BATCH2 = '0b1c2d3e-0000-4000-8000-000000007004'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const tenant = { id: 't1', name: 'Acme', slug: 'acme', status: 'active', capabilities: { listing_health_enabled: true } }

const batch = (outcome: string, counts: Record<string, number>, needs = counts.failed ?? 0) => ({
  batch_id: BATCH,
  kind: 'generate',
  item_count: 200,
  counts_by_state: {},
  created_at: '2026-12-09T10:00:00Z',
  import_id: IMPORT,
  items: { counts, outcome, needs_attention: needs, cost_usd: '1.20', failed_items_url: 'x', failed_items_csv_url: 'y', retry_url: 'z' },
})
const failed = [
  { item_id: 'i1', position: 4, product_id: 'p5', sku: 'KS-5', marketplace: 'amazon', error_code: 'CRITICAL_FACT_MISSING', retryable: false, reason: 'The fabric is not known.', next_step: 'Add the fabric on the product, then retry.', attempts: 1, cost_usd: '0' },
  { item_id: 'i2', position: 9, product_id: 'p10', sku: 'KS-10', marketplace: 'amazon', error_code: 'TIMEOUT', retryable: true, reason: 'The AI model did not answer in time.', next_step: 'Retry the row.', attempts: 3, cost_usd: '0.01' },
]

function serve(extra: (path: string, init?: unknown) => unknown = () => undefined) {
  get.mockImplementation((path: string, init?: unknown) => {
    const hit = extra(path, init)
    if (hit) return hit
    if (path === '/tenants/me') return ok(tenant)
    if (path === '/jobs/{job_id}') return ok({ job_id: JOB, kind: 'bulk_import', status: 'succeeded', attempt: 1, max_attempts: 3, progress_pct: 100 })
    if (path === '/imports/{import_id}') return ok({ import_id: IMPORT, total_rows: 1, imported: 1, failed: 0, schema_version: '3.0.0' })
    if (path === '/imports/{import_id}/rows') return ok(page([{ row_number: 2, sku: 'KS-1', status: 'imported', product_id: 'p1', errors: [] }]))
    if (path === '/marketplaces/accounts') return ok(page([{ id: 'a0', marketplace: 'amazon', status: 'active' }]))
    if (path === '/products') return ok(page([{ id: 'p1', sku: 'KS-1', title: 'Kurta', parent_product_id: null }]))
    if (path === '/listings') return ok(page([]))
    return new Promise(() => {})
  })
}

function renderBulk(props: { importId: string | null; jobId: string | null; batchId?: string | null }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <BulkUpload listOn={['amazon']} importId={props.importId} jobId={props.jobId} batchId={props.batchId ?? null} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  get.mockReset()
  post.mockReset()
  navigate.mockReset()
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(cleanup)

describe('Bulk upload, V2 on', () => {
  it('reads an Excel file through the server, offers its sheets and uploads it with the chosen sheet', async () => {
    serve()
    const csv = 'seller_sku,product_name,category\nKS-1,Kurta,ethnic_wear_kurta_sets\n'
    post.mockImplementation((path: string, init: { body: FormData }) => {
      if (path === '/imports/sheet-read') {
        const name = init.body.get('sheet')
        return ok({ sheets: ['Products', 'Notes'], sheet: name ?? 'Products', csv })
      }
      if (path === '/products/bulk') return ok({ import_id: IMPORT, job_id: JOB }, 202)
      // No column maps on this backend: the read-only column table stays.
      if (path === '/imports/column-maps') return notImplemented()
      return new Promise(() => {})
    })
    renderBulk({ importId: null, jobId: null })
    await userEvent.click(screen.getByTestId('bulk-next'))
    const input = await screen.findByLabelText('CSV or Excel file')
    expect(screen.getByText('CSV or Excel (.xlsx), up to 10 MB')).toBeTruthy()
    await userEvent.upload(input, new File(['PK'], 'catalog.xlsx', { type: XLSX }))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/imports/sheet-read', expect.anything()))
    const picker = await screen.findByTestId('sheet-picker')
    expect(within(picker).getByRole('combobox', { name: 'Sheet to read' }).textContent).toContain('Products')
    await waitFor(() => expect(screen.getByTestId('bulk-upload').textContent).toBe('Upload 1 row'))
    await userEvent.click(screen.getByTestId('bulk-upload'))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/products/bulk', expect.anything()))
    const fd = (post.mock.calls.find((c) => c[0] === '/products/bulk')![1] as { body: FormData }).body
    expect((fd.get('file') as File).name).toBe('catalog.xlsx')
    expect(fd.get('sheet')).toBe('Products')
  })

  it('a refused upload (429) names the two-upload limit and the wait, true for either limit', async () => {
    serve()
    const csv = 'seller_sku,product_name,category\nKS-1,Kurta,ethnic_wear_kurta_sets\n'
    const body = { error: { type: 'RATE_LIMITED', message: 'm', status: 429, correlation_id: 'req-cap', details: null, error_report: null } }
    post.mockImplementation((path: string) => {
      if (path === '/imports/sheet-read') return ok({ sheets: ['Products'], sheet: 'Products', csv })
      if (path === '/imports/column-maps') return notImplemented()
      if (path === '/products/bulk')
        return Promise.resolve({ data: undefined, error: body, response: new Response(JSON.stringify(body), { status: 429, headers: { 'Retry-After': '30' } }) })
      return new Promise(() => {})
    })
    renderBulk({ importId: null, jobId: null })
    await userEvent.click(screen.getByTestId('bulk-next'))
    await userEvent.upload(await screen.findByLabelText('CSV or Excel file'), new File(['PK'], 'catalog.xlsx', { type: XLSX }))
    await waitFor(() => expect(screen.getByTestId('bulk-upload').textContent).toBe('Upload 1 row'))
    await userEvent.click(screen.getByTestId('bulk-upload'))
    const alert = await screen.findByText('The file was refused')
    expect(alert.closest('[role="alert"]')!.textContent).toContain(
      'Kuinn runs two uploads at a time. Wait for one to finish. If none is running, try again in 30 seconds.',
    )
  })

  it('an Excel file waits in the neutral "Matching columns" state until its column match is back', async () => {
    serve()
    const csv = 'SKU,Product Title,category\nKS-1,Kurta,ethnic_wear_kurta_sets\n'
    const known = {
      id: '0b1c2d3e-0000-4000-8000-000000007005',
      status: 'ready',
      created_at: '2026-12-09T10:00:00Z',
      needs_review_count: 0,
      mappings: [
        { position: 1, header_shown: 'SKU', key: 'seller_sku', method: 'alias', confidence: 1, needs_review: false },
        { position: 2, header_shown: 'Product Title', key: 'product_name', method: 'alias', confidence: 1, needs_review: false },
        { position: 3, header_shown: 'category', key: 'category', method: 'exact', confidence: 1, needs_review: false },
      ],
    }
    let answer: (v: unknown) => void = () => {}
    post.mockImplementation((path: string) => {
      if (path === '/imports/sheet-read') return ok({ sheets: ['Products'], sheet: 'Products', csv })
      if (path === '/imports/column-maps') return new Promise((r) => (answer = r))
      return new Promise(() => {})
    })
    renderBulk({ importId: null, jobId: null })
    await userEvent.click(screen.getByTestId('bulk-next'))
    await userEvent.upload(await screen.findByLabelText('CSV or Excel file'), new File(['PK'], 'catalog.xlsx', { type: XLSX }))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/imports/column-maps', expect.anything()))
    expect(screen.getByTestId('column-matching').textContent).toBe('Matching columns…')
    expect(screen.queryByText('Unknown')).toBeNull()
    const upload = screen.getByTestId('bulk-upload') as HTMLButtonElement
    expect(upload.textContent).toBe('Matching columns…')
    expect(upload.disabled).toBe(true)

    answer(await ok(known, 201))
    await screen.findByTestId('column-map-review')
    expect(screen.queryByTestId('column-matching')).toBeNull()
    await waitFor(() => expect(upload.disabled).toBe(false))
    expect(upload.textContent).toBe('Upload 1 row')
  })

  it('drafts the import on the server and puts the batch in the URL', async () => {
    serve()
    post.mockImplementation((path: string) =>
      path === '/imports/{import_id}/draft'
        ? ok({ batch_id: BATCH, job_id: 'j9', item_count: 1, poll_url: '/api/v1/jobs/j9', batch_url: `/api/v1/batches/${BATCH}` }, 202)
        : new Promise(() => {}),
    )
    renderBulk({ importId: IMPORT, jobId: JOB })
    const send = await screen.findByTestId('bulk-send')
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false))
    await userEvent.click(send)
    await waitFor(() => expect(post).toHaveBeenCalled())
    const [path, init] = post.mock.calls[0] as [string, { params: { path: { import_id: string }; header: Record<string, string> }; body: unknown }]
    expect(path).toBe('/imports/{import_id}/draft')
    expect(init.params.path.import_id).toBe(IMPORT)
    expect(init.params.header['Idempotency-Key']).toMatch(/\S/)
    expect(init.body).toEqual({ marketplaces: ['amazon'] })
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ search: expect.objectContaining({ import: IMPORT, batch: BATCH }) })))
  })

  it('resumes a running batch from the URL and shows live progress', async () => {
    serve((path) => (path === '/batches/{batch_id}' ? ok(batch('running', { drafted: 110, failed: 6, skipped: 4, drafting: 20, queued: 60 })) : undefined))
    renderBulk({ importId: IMPORT, jobId: JOB, batchId: BATCH })
    const progress = await screen.findByTestId('batch-progress')
    expect(progress.getAttribute('data-outcome')).toBe('running')
    expect(progress.textContent).toContain('Writing 120 of 200…')
    expect(screen.getByRole('progressbar', { name: 'Writing progress' }).getAttribute('aria-valuenow')).toBe('60')
    expect(screen.queryByTestId('failed-rows')).toBeNull()
    expect(screen.queryByTestId('bulk-send')).toBeNull()
  })

  it('a run that drafted nothing because of the category is not shown as done', async () => {
    serve((path) =>
      path === '/batches/{batch_id}'
        ? ok({ ...batch('succeeded', { skipped: 200 }), driver: { job_id: 'j', status: 'succeeded', sent: 0, skipped: { no_category: 200 }, not_sent: 0 } })
        : undefined,
    )
    renderBulk({ importId: IMPORT, jobId: JOB, batchId: BATCH })
    const text = (await screen.findByTestId('batch-progress')).textContent
    expect(text).toContain('No listings were written')
    expect(text).toContain('Not written')
    expect(text).toContain('Check the category on the product.')
    // The next step after the fix; this run has no retry button, so the line does not mention one.
    expect(text).toContain('select the product on the Products page and choose Add marketplace.')
    expect(text).not.toContain('Trying this run again')
    expect(screen.queryByTestId('retry-failed')).toBeNull()
    expect(text).toContain('200need attention')
    expect(text).toContain('0needed no new listing')
    expect(text).not.toContain('Done')
    expect(await screen.findByText('Writing finished. No listings were written.')).toBeTruthy()
    expect(screen.queryByTestId('batch-review-drafts')).toBeNull()
  })

  it('finds the run again from the import history when the URL has no batch (a reopened tab)', async () => {
    localStorage.setItem(
      'mkos.imports.t1.u1',
      JSON.stringify([{ import_id: IMPORT, job_id: JOB, filename: 'catalog.xlsx', size: 10, created_at: '2026-12-09T10:00:00Z', batch_id: BATCH }]),
    )
    serve((path) => (path === '/batches/{batch_id}' ? ok(batch('running', { drafted: 10, queued: 190 })) : undefined))
    renderBulk({ importId: IMPORT, jobId: JOB })
    expect((await screen.findByTestId('batch-progress')).textContent).toContain('Writing 10 of 200…')
    localStorage.clear()
  })

  it('a partial run lists each failed row with its reason and next step, downloads them and retries only them', async () => {
    serve((path) => {
      if (path === '/batches/{batch_id}') return ok(batch('partial', { drafted: 180, failed: 20 }))
      if (path === '/batches/{batch_id}/failed-items') return ok(page(failed))
      if (path === '/batches/{batch_id}/failed-items.csv') return ok('position,sku\n4,KS-5\n')
      return undefined
    })
    post.mockImplementation((path: string) =>
      path === '/batches/{batch_id}/retry-failed'
        ? ok({ batch_id: BATCH2, job_id: 'j10', item_count: 20, poll_url: 'p', batch_url: 'b' }, 202)
        : new Promise(() => {}),
    )
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    renderBulk({ importId: IMPORT, jobId: JOB, batchId: BATCH })
    expect((await screen.findByTestId('batch-progress')).textContent).toContain('180 written, 20 need attention')
    const rows = await screen.findAllByTestId('failed-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.textContent).toContain('KS-5')
    expect(rows[0]!.textContent).toContain('The fabric is not known.')
    expect(rows[0]!.textContent).toContain('Add the fabric on the product, then retry.')
    expect(rows[1]!.textContent).toContain('Temporary: tried 3 times.')
    // Below lg the same rows stack instead of five squeezed columns, with every column's value.
    const stacked = screen.getAllByTestId('failed-row-stacked')
    expect(stacked).toHaveLength(2)
    expect(stacked[0]!.textContent).toContain('Item 5 · KS-5 · Amazon')
    expect(stacked[0]!.textContent).toContain('The fabric is not known.')
    expect(stacked[0]!.textContent).toContain('Next step: Add the fabric on the product, then retry.')
    expect(stacked[1]!.textContent).toContain('Item 10 · KS-10 · Amazon')
    expect(stacked[1]!.textContent).toContain('Temporary: tried 3 times.')

    await userEvent.click(screen.getByTestId('failed-csv'))
    await waitFor(() => expect(get).toHaveBeenCalledWith('/batches/{batch_id}/failed-items.csv', expect.objectContaining({ parseAs: 'text' })))

    await userEvent.click(screen.getByTestId('retry-failed'))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/batches/{batch_id}/retry-failed', expect.anything()))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ search: expect.objectContaining({ batch: BATCH2 }) })))
  })

  it('a finished run changes the footer to say drafting finished', async () => {
    serve((path) => {
      if (path === '/batches/{batch_id}') return ok(batch('partial', { drafted: 199, failed: 1 }))
      if (path === '/batches/{batch_id}/failed-items') return ok(page(failed.slice(0, 1)))
      return undefined
    })
    renderBulk({ importId: IMPORT, jobId: JOB, batchId: BATCH })
    expect((await screen.findByTestId('batch-progress')).textContent).toContain('199 written, 1 needs attention')
    await waitFor(() => expect(screen.getByText(/Writing finished\. Review the listings, or fix the failed rows/)).toBeTruthy())
  })

  it('a run stopped with no failed row offers to draft the rest, and never reads as finished', async () => {
    serve((path) => (path === '/batches/{batch_id}' ? ok({ ...batch('stopped', { drafted: 90, queued: 110 }), driver: { job_id: 'j', status: 'succeeded', sent: 90, skipped: {}, not_sent: 110, stopped_reason: 'budget' } }) : undefined))
    post.mockImplementation((path: string) =>
      path === '/batches/{batch_id}/retry-failed' ? ok({ batch_id: BATCH, job_id: 'j11', item_count: 110, poll_url: 'p', batch_url: 'b' }, 202) : new Promise(() => {}),
    )
    renderBulk({ importId: IMPORT, jobId: JOB, batchId: BATCH })
    const progress = await screen.findByTestId('batch-progress')
    expect(progress.textContent).toContain('Stopped after 90 listings')
    expect(progress.textContent).toContain('110waiting')
    expect(screen.queryByTestId('failed-rows')).toBeNull()
    expect(screen.queryByText(/This also moves/)).toBeNull()
    expect(screen.getByRole('progressbar', { name: 'Writing progress' }).firstElementChild!.className).not.toContain('bg-success')
    expect(screen.getByText('Writing stopped before the end. The rest waits until someone starts it again.')).toBeTruthy()
    expect(screen.queryByText(/Writing finished/)).toBeNull()

    const reads = () => get.mock.calls.filter((c) => c[0] === '/batches/{batch_id}').length
    const before = reads()
    const rest = screen.getByTestId('draft-remaining')
    expect(rest.textContent).toBe('Write the remaining 110')
    await userEvent.click(rest)
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    const [path, init] = post.mock.calls[0] as [string, { params: { path: { batch_id: string }; header: Record<string, string> } }]
    expect(path).toBe('/batches/{batch_id}/retry-failed')
    expect(init.params.path.batch_id).toBe(BATCH)
    expect(init.params.header['Idempotency-Key']).toMatch(/\S/)
    // The same run is read again, so its progress comes back.
    await waitFor(() => expect(reads()).toBeGreaterThan(before))
  })

  it('a stopped run with failed rows has one button, and says the failed rows go again too', async () => {
    serve((path) => {
      if (path === '/batches/{batch_id}') return ok(batch('stopped', { drafted: 90, failed: 2, queued: 108 }))
      if (path === '/batches/{batch_id}/failed-items') return ok(page(failed))
      return undefined
    })
    renderBulk({ importId: IMPORT, jobId: JOB, batchId: BATCH })
    expect((await screen.findByTestId('draft-remaining')).textContent).toBe('Write the remaining 108')
    expect(screen.getByText('This also moves the 2 failed rows below back to waiting, so they leave this list. Fix them first if you can, and download the CSV to keep the reasons.')).toBeTruthy()
    expect(await screen.findAllByTestId('failed-row')).toHaveLength(2)
    expect(screen.queryByTestId('retry-failed')).toBeNull()
  })

  it('started again before the allowance resets: accepted, stopped again with the failed rows gone, and the page had said both', async () => {
    // The run stops a little under the cap, so the server accepts the call, queues the failed rows and then sends nothing.
    const stopped = (counts: Record<string, number>, sent: number) => ({
      ...batch('stopped', counts),
      driver: { job_id: 'j', status: 'succeeded', sent, skipped: {}, not_sent: counts.queued, stopped_reason: 'budget' },
    })
    let again = false
    serve((path) => {
      if (path === '/batches/{batch_id}') return ok(again ? stopped({ drafted: 90, queued: 110 }, 0) : stopped({ drafted: 90, failed: 2, queued: 108 }, 92))
      if (path === '/batches/{batch_id}/failed-items') return ok(page(again ? [] : failed))
      return undefined
    })
    post.mockImplementation(() => {
      again = true
      return ok({ batch_id: BATCH, job_id: 'j12', item_count: 110, poll_url: 'p', batch_url: 'b' }, 202)
    })
    renderBulk({ importId: IMPORT, jobId: JOB, batchId: BATCH })
    const rest = await screen.findByTestId('draft-remaining')
    const why = /Do that after 5:30 am IST, when the allowance resets\. If you start sooner, it will probably stop again\./
    expect(screen.getByTestId('batch-progress').textContent).toMatch(why)
    expect(screen.getByText(/so they leave this list\..*download the CSV to keep the reasons/)).toBeTruthy()
    expect(screen.getByTestId('failed-csv')).toBeTruthy()

    await userEvent.click(rest)
    await waitFor(() => expect(screen.getByTestId('draft-remaining').textContent).toBe('Write the remaining 110'))
    expect(screen.queryByTestId('failed-rows')).toBeNull()
    expect(screen.queryByText(/This also moves/)).toBeNull()
    // The reason stays on the page: the click did nothing because the allowance has not reset.
    expect(screen.getByTestId('batch-progress').textContent).toMatch(why)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('today’s allowance still used: the refusal reads calm and the button stays', async () => {
    serve((path) => (path === '/batches/{batch_id}' ? ok(batch('stopped', { drafted: 90, queued: 110 })) : undefined))
    const body = { error: { type: 'BUDGET_EXCEEDED', message: '', status: 429, correlation_id: 'r', details: null, error_report: null } }
    post.mockImplementation(() => Promise.resolve({ data: undefined, error: body, response: new Response(JSON.stringify(body), { status: 429 }) }))
    renderBulk({ importId: IMPORT, jobId: JOB, batchId: BATCH })
    await userEvent.click(await screen.findByTestId('draft-remaining'))
    expect((await screen.findByTestId('run-refusal-calm')).textContent).toContain('The remaining rows were not started')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByTestId('draft-remaining')).toBeTruthy()
  })

  it('a good run with blocked drafts says so, and its links open lists that hold them', async () => {
    const run = batch('succeeded', { drafted: 200 })
    serve((path) => (path === '/batches/{batch_id}' ? ok({ ...run, items: { ...run.items, drafted_blocked: 33 } }) : undefined))
    renderBulk({ importId: IMPORT, jobId: JOB, batchId: BATCH })
    const progress = await screen.findByTestId('batch-progress')
    expect(progress.textContent).toContain('167 ready for review, 33 need attention')
    expect(screen.getByTestId('batch-review-drafts').getAttribute('href')).toBe('/listings/bulk?status=all')
    expect(screen.getByTestId('batch-blocked-drafts').getAttribute('href')).toBe('/listings/bulk?status=blocked')
    expect(screen.queryByTestId('draft-remaining')).toBeNull()
  })

  it('without the blocked count (an older backend) the drafts link still opens All', async () => {
    serve((path) => (path === '/batches/{batch_id}' ? ok(batch('succeeded', { drafted: 200 })) : undefined))
    renderBulk({ importId: IMPORT, jobId: JOB, batchId: BATCH })
    expect((await screen.findByTestId('batch-progress')).textContent).toContain('200 listings ready for review')
    expect(screen.getByTestId('batch-review-drafts').getAttribute('href')).toBe('/listings/bulk?status=all')
    expect(screen.queryByTestId('batch-blocked-drafts')).toBeNull()
  })

  it('"nothing left to draft" (409 INVALID_STATUS_TRANSITION) reads calm, never as an alert', async () => {
    serve()
    const body = { error: { type: 'INVALID_STATUS_TRANSITION', message: 'm', status: 409, correlation_id: 'r', details: null, error_report: null } }
    post.mockImplementation((path: string) =>
      path === '/imports/{import_id}/draft'
        ? Promise.resolve({ data: undefined, error: body, response: new Response(JSON.stringify(body), { status: 409 }) })
        : new Promise(() => {}),
    )
    renderBulk({ importId: IMPORT, jobId: JOB })
    const send = await screen.findByTestId('bulk-send')
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false))
    await userEvent.click(send)
    expect((await screen.findByTestId('run-refusal-calm')).textContent).toContain('Nothing is left to write')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('Bulk upload, V2 off (or rolled back)', () => {
  it('ignores a batch in the URL and in the import history: no /batches read, and the V1 picker and Send stay', async () => {
    localStorage.setItem(
      'mkos.imports.t1.u1',
      JSON.stringify([{ import_id: IMPORT, job_id: JOB, filename: 'catalog.csv', size: 10, created_at: '2026-12-09T10:00:00Z', batch_id: BATCH }]),
    )
    serve((path) => (path === '/tenants/me' ? ok({ ...tenant, capabilities: { listing_health_enabled: false } }) : undefined))
    renderBulk({ importId: IMPORT, jobId: JOB, batchId: BATCH })
    const send = await screen.findByTestId('bulk-send')
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false))
    expect(screen.queryByTestId('batch-progress')).toBeNull()
    expect(screen.getByRole('group', { name: 'Sell on' })).toBeTruthy()
    expect(get.mock.calls.some((c) => String(c[0]).startsWith('/batches'))).toBe(false)
    localStorage.clear()
  })
})
