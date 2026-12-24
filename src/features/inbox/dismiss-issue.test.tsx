import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/errors'
import { useKeys } from '@/lib/query-keys'
import type { Issue } from './model'

vi.mock('@/lib/auth', () => ({ useSession: () => ({ tenantId: 't' }) }))
const said = { success: vi.fn(), info: vi.fn(), error: vi.fn() }
vi.mock('@/lib/toast', () => ({
  toast: { success: (...a: unknown[]) => said.success(...a), info: (...a: unknown[]) => said.info(...a) },
  toastError: (...a: unknown[]) => said.error(...a),
}))
const post = vi.fn<() => Promise<unknown>>()
vi.mock('@/api/client', async (orig) => ({ ...(await orig<typeof import('@/api/client')>()), api: { POST: () => post() } }))

const { DismissIssueButton } = await import('./dismiss-issue')

beforeEach(() => {
  vi.clearAllMocks()
  post.mockImplementation(() => {
    const body = { id: 'i1', status: 'dismissed' }
    return Promise.resolve({ data: body, error: undefined, response: new Response(JSON.stringify(body), { status: 200 }) })
  })
})
afterEach(cleanup)

const open = async (source: string) => {
  const issue = { id: 'i1', listing_id: 'l1', source, status: 'open', severity: 'warning', error_code: 'HEALTH_CONTENT_WEAK', message: 'Add the main keyword.', field_path: 'content.title' }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DismissIssueButton issue={issue as unknown as Issue} />
    </QueryClientProvider>,
  )
  await userEvent.click(screen.getByTestId('issue-dismiss'))
  return (await screen.findByTestId('dismiss-dialog')).textContent
}

describe('when a dismissed warning comes back', () => {
  it('a health warning: only as a Critical', async () => {
    const text = await open('health')
    expect(text).toContain('comes back only if a later scan finds it is Critical.')
    expect(text).not.toContain('finds it again')
  })

  it('any other warning: when a later check finds it again', async () => {
    expect(await open('rules_engine')).toContain('comes back if a later check finds it again.')
  })
})

/**
 * As on the issue page and in the Inbox: the button shows only while the warning is open, so the issue,
 * read again, takes it away. The listing, also read again, can answer later.
 */
function Screen({ read }: { read: () => Promise<Issue | null> }) {
  const keys = useKeys()
  const q = useQuery({ queryKey: [...keys.issues.all(), 'one'], queryFn: read })
  useQuery({ queryKey: keys.listings.detail('l1'), queryFn: () => new Promise((r) => setTimeout(() => r({}), 60)) })
  return q.data ? <DismissIssueButton issue={q.data} /> : <p>No longer open</p>
}

describe('the button is gone before every read has answered', () => {
  const dismiss = async () => {
    const issue = { id: 'i1', listing_id: 'l1', source: 'health', status: 'open', severity: 'warning', error_code: 'HEALTH_CONTENT_WEAK', message: 'Add the main keyword.', field_path: 'content.title' } as unknown as Issue
    const read = vi.fn<() => Promise<Issue | null>>().mockResolvedValueOnce(issue).mockResolvedValue(null)
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Screen read={read} />
      </QueryClientProvider>,
    )
    await userEvent.click(await screen.findByTestId('issue-dismiss'))
    await userEvent.click(await screen.findByTestId('dismiss-confirm'))
    await screen.findByText('No longer open')
  }

  it('still says that the warning was dismissed', async () => {
    await dismiss()
    await waitFor(() => expect(said.success).toHaveBeenCalledTimes(1))
    expect(said.success).toHaveBeenCalledWith('Warning dismissed', { description: 'Find it under Dismissed.' })
  })

  it('still says why it could not be dismissed', async () => {
    post.mockRejectedValue(new ApiError({ type: 'INVALID_STATUS_TRANSITION', status: 409, message: 'x' }))
    await dismiss()
    await waitFor(() => expect(said.info.mock.calls.length + said.error.mock.calls.length).toBe(1))
  })
})
