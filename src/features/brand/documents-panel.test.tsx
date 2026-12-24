/**
 * Brand documents against the real client and a fake fetch: the row, its delete dialog and the
 * message all come from one list read, which drops the row once the document is deleted.
 */
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { clearSession, storeTokens } from '@/api/session'
import { queryClient } from '@/lib/query-client'
import { envelope, installFetch, json, jwt } from '@/test/fake-api'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
const said = { success: vi.fn(), info: vi.fn(), error: vi.fn() }
vi.mock('@/lib/toast', () => ({
  toast: { success: (...a: unknown[]) => said.success(...a), info: (...a: unknown[]) => said.info(...a) },
  toastError: (...a: unknown[]) => said.error(...a),
}))

const { DocumentsPanel } = await import('./documents-panel')

const memberships = [{ tenant_id: 't1', tenant_name: 'Acme', role: 'owner' as const }]
const doc = { id: 'd1', filename: 'style-guide.md', type: 'tone_rule', status: 'ready', chunk_count: 3, created_at: '2026-12-10T10:00:00Z', error: null }

afterEach(() => {
  cleanup()
  clearSession('logout')
  queryClient.clear()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

/** The network between the delete and the list that follows it: at once, or a while later. */
async function remove(wait: number, answer: () => Response) {
  let there = true
  storeTokens({ access_token: jwt(), refresh_token: 'rt-1', expires_in: 1800, token_type: 'bearer', memberships })
  installFetch({
    'GET /brand/documents': async () => {
      if (!there) await new Promise((r) => setTimeout(r, wait))
      return json(200, { data: there ? [doc] : [], page: { has_more: false, limit: 20, next_cursor: null } })
    },
    'DELETE /brand/documents/d1': () => {
      there = false
      return answer()
    },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <DocumentsPanel canManage />
    </QueryClientProvider>,
  )
  await userEvent.click(await screen.findByRole('button', { name: 'Delete style-guide.md' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
  await screen.findByText('No documents yet')
}

it.each([0, 60])('says the document was deleted although its row has left the list (%i ms)', async (wait) => {
  await remove(wait, () => new Response(null, { status: 204 }))
  await waitFor(() => expect(said.success).toHaveBeenCalledWith('Deleted style-guide.md'))
})

it('says the document was already deleted although its row has left the list', async () => {
  await remove(60, () => envelope(404, 'NOT_FOUND'))
  await waitFor(() => expect(said.info).toHaveBeenCalledWith('style-guide.md was already deleted'))
})
