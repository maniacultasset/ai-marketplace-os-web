import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { fakeLocks } from '@/test/fake-locks'
import { useDraftTab } from './use-draft-tab'

const withLocks = (value: LockManager | undefined) => Object.defineProperty(navigator, 'locks', { value, configurable: true })
afterEach(() => {
  cleanup()
  withLocks(undefined)
})
const open = (brand = 't1') => renderHook(({ id }) => useDraftTab(id), { initialProps: { id: brand } })

describe('which tab keeps the draft', () => {
  it('the first tab does; the second one learns it, and takes over only when asked', async () => {
    withLocks(fakeLocks())
    const first = open()
    await waitFor(() => expect(first.result.current.tab).toBe('mine'))
    const second = open()
    expect(second.result.current.tab).toBe('checking')
    await waitFor(() => expect(second.result.current.tab).toBe('other'))
    expect(first.result.current.tab).toBe('mine')
    await act(() => second.result.current.take())
    expect(second.result.current.tab).toBe('mine')
    await waitFor(() => expect(first.result.current.tab).toBe('other'))
  })

  it('leaving the form frees it, and each brand has its own', async () => {
    withLocks(fakeLocks())
    const first = open()
    await waitFor(() => expect(first.result.current.tab).toBe('mine'))
    const otherBrand = open('t2')
    await waitFor(() => expect(otherBrand.result.current.tab).toBe('mine'))
    first.unmount()
    const again = open()
    await waitFor(() => expect(again.result.current.tab).toBe('mine'))
  })

  it('a double mount in development is not another tab', async () => {
    withLocks(fakeLocks())
    const seen: string[] = []
    const { result } = renderHook(
      () => {
        const t = useDraftTab('t1')
        seen.push(t.tab)
        return t
      },
      { wrapper: StrictMode },
    )
    await waitFor(() => expect(result.current.tab).toBe('mine'))
    expect(seen).not.toContain('other')
  })

  it('a browser without locks keeps the draft at once, as before', () => {
    withLocks(undefined)
    expect(open().result.current.tab).toBe('mine')
  })
})
