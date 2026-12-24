import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'

vi.mock('@tanstack/react-router', () => ({ Link: ({ children }: { children: ReactNode }) => <a>{children}</a> }))
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), useSession: () => ({ tenantId: 't1', userId: 'u1' }) }))
vi.mock('@/lib/permissions', async (orig) => ({ ...(await orig<typeof import('@/lib/permissions')>()), useCan: () => () => true }))
const toastError = vi.fn()
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() }, toastError: (...a: unknown[]) => toastError(...a) }))
const get = vi.fn()
const post = vi.fn()
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { GET: (...a: unknown[]) => get(...a), POST: (...a: unknown[]) => post(...a) },
}))

const { ImportReportView } = await import('./import-report')

const IMP = '55555555-5555-4555-8555-555555555555'
const JOB = '66666666-6666-4666-8666-666666666666'
const ok = (body: unknown) => Promise.resolve({ data: body, error: undefined, response: new Response(JSON.stringify(body), { status: 200 }) })

// The button has a tooltip, which measures itself once the pointer has rested on it.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})
afterEach(cleanup)

it('a refused row retry (429 with Retry-After) names the two-upload limit on the page, not in a toast', async () => {
  get.mockImplementation((path: string) => {
    if (path === '/jobs/{job_id}') return ok({ job_id: JOB, kind: 'bulk_import', status: 'partial', attempt: 1, max_attempts: 3, progress_pct: 100 })
    if (path === '/imports/{import_id}') return ok({ import_id: IMP, total_rows: 2, imported: 1, failed: 1, schema_version: '3.0.0' })
    if (path === '/imports/{import_id}/rows') return ok({ data: [], page: { has_more: false, next_cursor: null } })
    return new Promise(() => {})
  })
  const error = { error: { type: 'RATE_LIMITED', message: 'm', status: 429, correlation_id: 'req-cap', details: null, error_report: null } }
  post.mockImplementation(() => Promise.resolve({ data: undefined, error, response: new Response(JSON.stringify(error), { status: 429, headers: { 'Retry-After': '30' } }) }))
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <ImportReportView importId={IMP} jobId={JOB} tab="failed" onTabChange={vi.fn()} onJobChange={vi.fn()} headerSlot={(actions) => <div>{actions}</div>} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  const retry = (await screen.findByTestId('retry-failed')) as HTMLButtonElement
  await waitFor(() => expect(retry.disabled).toBe(false))
  await userEvent.click(retry)
  await waitFor(() => expect(post).toHaveBeenCalled())
  expect((await screen.findByTestId('retry-message')).textContent).toContain(
    'Kuinn runs two uploads at a time. Wait for one to finish. If none is running, try again in 30 seconds.',
  )
  expect(toastError).not.toHaveBeenCalled()
})
