/**
 * The checks on Review and Mapping wait for every rule. A marketplace has about 150 and the API
 * gives up to 200 at once, so one call is enough; the rules table still loads 50 at a time.
 */
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const server = { rules: 150, queries: [] as { limit: number; cursor?: string; marketplace?: string }[] }
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<object>()),
  api: {
    GET: async (_path: string, { params }: { params: { query: { limit: number; cursor?: string; marketplace?: string } } }) => {
      const { limit, cursor } = params.query
      server.queries.push(params.query)
      // As a network does: each page takes a moment, so the loading state shows in between.
      await new Promise((r) => setTimeout(r, 5))
      const from = Number(cursor ?? 0)
      const data = Array.from({ length: Math.min(limit, server.rules - from) }, (_, i) => ({ id: `r${from + i}` }))
      const more = from + limit < server.rules
      return { data: { data, page: { limit, has_more: more, next_cursor: more ? String(from + limit) : null } }, response: new Response() }
    },
  },
}))
let tenantId = 't1'
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<object>()), useSession: () => ({ tenantId }) }))

const { createQueryClient } = await import('@/lib/query-client')
const { keysFor } = await import('@/lib/query-keys')
const { useAllRules, useRulesList } = await import('./use-rules')

let qc: QueryClient
beforeEach(() => {
  Object.assign(server, { rules: 150, queries: [] })
  tenantId = 't1'
  qc = createQueryClient()
})
afterEach(() => {
  cleanup()
  qc.clear()
})
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
const amazon = { marketplace: 'amazon' } as const

describe('useAllRules', () => {
  it('has every rule of a marketplace after one call', async () => {
    const { result } = renderHook(() => useAllRules(amazon), { wrapper })
    await waitFor(() => expect(result.current.complete).toBe(true))
    expect(result.current.rows).toHaveLength(150)
    expect(server.queries).toEqual([{ limit: 200, cursor: undefined, marketplace: 'amazon', category: undefined }])
  })

  it('goes on until the last page for a brand with more rules', async () => {
    server.rules = 450
    const { result } = renderHook(() => useAllRules(amazon), { wrapper })
    await waitFor(() => expect(result.current.complete).toBe(true))
    expect(result.current.rows).toHaveLength(450)
    expect(server.queries.map((q) => q.cursor)).toEqual([undefined, '200', '400'])
  })

  it('leaves the table its own pages of 50, and both are the brand’s own', async () => {
    const all = renderHook(() => useAllRules(amazon), { wrapper })
    await waitFor(() => expect(all.result.current.complete).toBe(true))
    const table = renderHook(() => useRulesList(amazon), { wrapper })
    await waitFor(() => expect(table.result.current.rows).toHaveLength(50))
    expect(table.result.current.hasNextPage).toBe(true)
    expect(server.queries.map((q) => q.limit)).toEqual([200, 50])
    // One invalidation of the brand's rules reaches both; another brand reads its own.
    await act(() => qc.invalidateQueries({ queryKey: keysFor('t1').rules.all() }))
    expect(server.queries.map((q) => q.limit).sort()).toEqual([200, 200, 50, 50])
    tenantId = 't2'
    all.rerender()
    await waitFor(() => expect(server.queries).toHaveLength(5))
  })
})
