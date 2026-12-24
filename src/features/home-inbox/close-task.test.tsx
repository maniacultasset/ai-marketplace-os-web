import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/errors'
import { useKeys } from '@/lib/query-keys'

const calls = vi.hoisted(() => ({
  list: [] as { path: string; body: unknown; key: string | undefined }[],
  fail: null as unknown,
  role: 'owner' as string,
}))
vi.mock('@/api/client', () => ({
  api: {
    POST: async (path: string, init: { body: unknown; params: { header: Record<string, string> } }) => {
      calls.list.push({ path, body: init.body, key: init.params.header['Idempotency-Key'] })
      if (calls.fail) throw calls.fail
      return { data: { id: 't1', status: 'applied', resolution: 'done' }, response: new Response() }
    },
  },
  unwrap: async (p: Promise<{ data: unknown }>) => (await p).data,
}))
vi.mock('@/lib/auth', () => ({
  useSession: () => ({ tenantId: 't' }),
  useMe: () => ({ data: { role: calls.role, is_platform_admin: false } }),
}))
const success = vi.fn()
vi.mock('@/lib/toast', () => ({ toast: { success: (...a: unknown[]) => success(...a) } }))

const { CloseTaskActions } = await import('./close-task')
const { closeRefusal, supportsClose } = await import('./close-task-api')

afterEach(() => {
  cleanup()
  calls.list = []
  calls.fail = null
  calls.role = 'owner'
  success.mockClear()
})

const setup = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CloseTaskActions task={{ id: 't1', status: 'open', resolution: null }} />
    </QueryClientProvider>,
  )

describe('CloseTaskActions', () => {
  it('marks an account task done with an Idempotency-Key', async () => {
    setup()
    await userEvent.click(screen.getByTestId('task-mark-done'))
    await waitFor(() => expect(calls.list).toHaveLength(1))
    expect(calls.list[0]).toMatchObject({ path: '/tasks/{task_id}/close', body: { resolution: 'done' } })
    expect(calls.list[0]!.key).toMatch(/^[\x21-\x7E]{1,255}$/)
  })

  it('explains a refusal inline', async () => {
    calls.fail = new ApiError({ type: 'INVALID_STATUS_TRANSITION', status: 409, message: 'x' })
    setup()
    await userEvent.click(screen.getByTestId('task-dismiss'))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByText(/already closed/)).toBeTruthy()
  })
})

/**
 * As in the Inbox: the pane shows these buttons only while the task is open, so the list, read again,
 * takes them away. Another read under the same key (the rest of the Inbox) can answer later.
 */
function Pane({ read }: { read: () => Promise<{ id: string; status: 'open'; resolution: null } | null> }) {
  const keys = useKeys()
  const q = useQuery({ queryKey: [...keys.tasks.all(), 'pane'], queryFn: read })
  useQuery({ queryKey: [...keys.tasks.all(), 'rest'], queryFn: () => new Promise((r) => setTimeout(() => r([]), 60)) })
  return q.data ? <CloseTaskActions task={q.data} /> : <p>All done</p>
}

it.each([
  ['task-mark-done', 'Marked done'],
  ['task-dismiss', 'Closed'],
])('%s still says so when the Inbox has already taken the task away', async (button, title) => {
  const read = vi.fn<() => Promise<{ id: string; status: 'open'; resolution: null } | null>>().mockResolvedValueOnce({ id: 't1', status: 'open', resolution: null }).mockResolvedValue(null)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Pane read={read} />
    </QueryClientProvider>,
  )
  await userEvent.click(await screen.findByTestId(button))
  await screen.findByText('All done')
  await waitFor(() => expect(success).toHaveBeenCalledTimes(1))
  expect(success).toHaveBeenCalledWith(title, { description: 'It leaves your open Inbox.' })
})

describe('CloseTaskActions permission (SI9: tasks_close needs marketplace:connect)', () => {
  it.each(['owner', 'admin'])('offers Mark done to an %s', (role) => {
    calls.role = role
    setup()
    expect(screen.getByTestId('task-mark-done')).toBeTruthy()
    expect(screen.getByTestId('task-dismiss')).toBeTruthy()
  })

  it.each(['operator', 'reviewer'])('hides Mark done from a %s and says who can', (role) => {
    calls.role = role
    setup()
    expect(screen.queryByTestId('task-mark-done')).toBeNull()
    expect(screen.queryByTestId('task-dismiss')).toBeNull()
    expect(screen.getByTestId('task-close-who').textContent).toBe('An owner or admin can mark this done.')
  })
})

describe('close task model', () => {
  it('is offered only by a backend that sends resolution', () => {
    expect(supportsClose({ resolution: null })).toBe(true)
    expect(supportsClose({})).toBe(false)
  })
  it('words each refusal', () => {
    expect(closeRefusal(new ApiError({ type: 'VALIDATION_FAILED', status: 422, message: 'x' }))).toMatch(/closes on its own/)
  })
})
