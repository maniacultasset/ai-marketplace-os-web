/**
 * Which tab keeps the draft. A brand has one draft in this browser, so only one tab may write it: the first
 * one to open the form holds a lock the browser frees by itself when that tab goes away. Another tab reads
 * the draft, says so, and writes only after the person chooses to use it there (`take`).
 *
 * A browser without the Web Locks API cannot tell: every tab keeps the draft, as before.
 */
import { useCallback, useEffect, useRef, useState } from 'react'

export type DraftTab = 'checking' | 'mine' | 'other'

/** A page that was just left (or a second mount in development) frees its lock a moment later. */
const SECOND_LOOK_MS = 250

const locks = () => (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null)

export function useDraftTab(tenantId: string | null): { tab: DraftTab; take: () => Promise<void> } {
  const [tab, setTab] = useState<DraftTab>(() => (locks() ? 'checking' : 'mine'))
  const takeRef = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    const manager = locks()
    if (!manager) return
    const name = `guided-draft.${tenantId ?? 'none'}`
    let left = false
    let free = () => {}
    /** Resolves true once this tab holds the lock, false when another tab does. */
    const ask = (options: LockOptions) =>
      new Promise<boolean>((resolve) => {
        manager
          .request(name, options, (lock) => {
            resolve(!!lock)
            if (!lock || left) return
            setTab('mine')
            return new Promise<void>((done) => (free = done))
          })
          // Another tab took it over.
          .catch(() => {
            resolve(false)
            if (!left) setTab('other')
          })
      })
    void (async () => {
      if (await ask({ ifAvailable: true })) return
      await new Promise((r) => setTimeout(r, SECOND_LOOK_MS))
      if (!left && !(await ask({ ifAvailable: true })) && !left) setTab('other')
    })()
    takeRef.current = async () => void (await ask({ steal: true }))
    return () => {
      left = true
      free()
    }
  }, [tenantId])

  return { tab, take: useCallback(() => takeRef.current(), []) }
}
