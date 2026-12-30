import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rememberJob } from '@/features/listings/job-memory'

const get = vi.fn()
vi.mock('@/api/client', async (orig) => ({ ...(await orig<object>()), api: { GET: (...a: unknown[]) => get(...a) } }))
const { StatusReason } = await import('./status-reason')

const AT = '2026-12-26T09:00:00Z'
const job = (over: object = {}) => ({ job_id: 'j1', status: 'failed', finished_at: AT, error: { error_code: 'BUDGET_EXCEEDED', errors: [{ message: 'The daily AI budget is used up.' }] }, ...over })
const answer = (data: unknown) => get.mockResolvedValue({ data, error: undefined, response: new Response(null, { status: 200 }) })
const reason = (status_reason = 'generation_failed') =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <StatusReason listing={{ id: 'l1', marketplace: 'amazon', status_reason, status_changed_at: AT }} />
    </QueryClientProvider>,
  ).container

beforeEach(() => {
  sessionStorage.clear()
  get.mockReset()
})
afterEach(cleanup)

describe('StatusReason', () => {
  it('the day’s budget ran out after the request was accepted: it says so, and when writing can start again', async () => {
    rememberJob('l1', 'j1')
    answer(job())
    const c = reason()
    await waitFor(() => expect(c.textContent).toBe('Writing failed. Today’s budget for writing is spent. Writing can start again after 5:30 am IST.'))
  })

  it('the photo and the details did not agree: the reason is about writing, not about an approval', async () => {
    rememberJob('l1', 'j1')
    answer(job({ error: { error_code: 'IMAGE_NON_COMPLIANT', errors: [{ message: 'Your photo looks blue. You wrote Magenta.' }] } }))
    const c = reason()
    await waitFor(() => expect(c.textContent).toBe('Writing failed. Your photo looks blue. You wrote Magenta.'))
  })

  it('sending stopped before anything went out: the whole reason, with what removing the SKU does', async () => {
    const said = 'The SKU K1 is already on Amazon, so nothing was sent. Or remove that SKU in your Amazon seller account, then send again.'
    rememberJob('l1', 'j1')
    answer(job({ kind: 'listing_publish', error: { error_code: 'SKU_CONFLICT', errors: [{ message: said }] } }))
    const c = reason('publish_failed')
    await waitFor(() => expect(c.textContent).toBe(`Sending failed. ${said} Removing that SKU also deletes the listing it has on Amazon.`))
  })

  it('never gives the reason of another run', async () => {
    rememberJob('l1', 'j1')
    answer(job({ finished_at: '2026-12-25T09:00:00Z' }))
    const c = reason()
    await waitFor(() => expect(get).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    expect(c.textContent).toBe('Writing failed')
  })

  it('reads no run for any other reason, or for a run this tab does not know', () => {
    expect(reason().textContent).toBe('Writing failed')
    rememberJob('l1', 'j1')
    expect(reason('validation_errors').textContent).toBe('Checks found blocking issues')
    expect(get).not.toHaveBeenCalled()
  })
})
