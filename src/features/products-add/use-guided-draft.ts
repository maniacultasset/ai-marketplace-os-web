/** Keeps the draft of the add form while it is typed (./guided-draft.ts): a moment after the last change, and at once when the page goes away. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { writeDraft, type GuidedDraft, type SaveAttempt } from './guided-draft'
import { emptyGuided, type GuidedValues } from './guided-model'
import type { PhotoRef } from './new-images-model'

const KEEP_AFTER_MS = 600

export function useGuidedDraft({
  tenantId,
  initial,
  values,
  photos,
  mine,
}: {
  tenantId: string | null
  /** What was read when the form opened. It is not written back until something changes. */
  initial: GuidedDraft | null
  values: GuidedValues
  /** Photos that a reload would lose. */
  photos: PhotoRef[]
  /** This tab keeps the draft (./use-draft-tab.ts). */
  mine: boolean
}) {
  const [savedAt, setSavedAt] = useState(initial?.savedAt ?? null)
  const attempts = useRef<SaveAttempt[]>(initial?.attempts ?? [])
  const now = useRef({ values, photos })
  const open = useRef(true)
  const kept = useRef(JSON.stringify([initial?.values ?? emptyGuided(), initial?.photos ?? [], initial?.attempts ?? []]))

  const keep = useCallback(() => {
    if (!mine || !open.current) return
    const text = JSON.stringify([now.current.values, now.current.photos, attempts.current])
    if (text === kept.current) return
    kept.current = text
    setSavedAt(writeDraft(tenantId, { ...now.current, attempts: attempts.current }))
  }, [tenantId, mine])

  useEffect(() => {
    now.current = { values, photos }
    const t = setTimeout(keep, KEEP_AFTER_MS)
    return () => clearTimeout(t)
  }, [values, photos, keep])

  // The last words before a reload, a closed tab, Back or a brand switch.
  useEffect(() => {
    window.addEventListener('pagehide', keep)
    return () => {
      window.removeEventListener('pagehide', keep)
      keep()
    }
  }, [keep])

  return {
    savedAt,
    attemptsFor: (sku: string) => attempts.current.filter((a) => a.sku === sku),
    /** Before a create is sent: its answer may be lost, with the page too. */
    noteAttempt: (attempt: SaveAttempt) => {
      attempts.current = [...attempts.current.filter((a) => a.sku === attempt.sku), attempt]
      keep()
    },
    /** That create was answered, and made nothing. */
    dropAttempt: (attempt: SaveAttempt) => {
      attempts.current = attempts.current.filter((a) => a !== attempt)
      keep()
    },
    /** The product is saved: nothing is kept from here on. */
    forget: () => {
      open.current = false
      if (mine) writeDraft(tenantId, null)
      setSavedAt(null)
    },
  }
}

export type DraftKeeper = ReturnType<typeof useGuidedDraft>
