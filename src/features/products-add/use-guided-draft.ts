/** Keeps the draft of the add form while it is typed (./guided-draft.ts): a moment after the last change, and at once when the page goes away. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getSession } from '@/api/session'
import { readDraft, writeDraft, type GuidedDraft, type SaveAttempt } from './guided-draft'
import { emptyGuided, isEmptyGuided, type GuidedValues } from './guided-model'
import type { KeptPhotos } from './kept-photos'
import type { PhotoRef } from './new-images-model'

const KEEP_AFTER_MS = 600

export function useGuidedDraft({
  tenantId,
  initial,
  values,
  photos,
  names,
  mine,
}: {
  tenantId: string | null
  /** What was read when the form opened. It is not written back until something changes. */
  initial: GuidedDraft | null
  values: GuidedValues
  /** The photos of this draft: they carry its id, and are told whether the browser holds it. */
  photos: Pick<KeptPhotos, 'draftId' | 'noteDraft'>
  /** Photos that a reload would lose. */
  names: PhotoRef[]
  /** This tab keeps the draft (./use-draft-tab.ts). */
  mine: boolean
}) {
  const [savedAt, setSavedAt] = useState(initial && !isEmptyGuided(initial.values) ? initial.savedAt : null)
  const attempts = useRef<SaveAttempt[]>(initial?.attempts ?? [])
  const now = useRef({ values, photos: names })
  const open = useRef(true)
  // Someone else may be signed in by the time this form closes: these answers are kept for this person, or not at all.
  const [person] = useState(() => getSession().userId)
  const kept = useRef(JSON.stringify([initial?.values ?? emptyGuided(), initial?.photos ?? [], initial?.attempts ?? []]))

  /** Returns when it was kept, or null. */
  const store = useCallback(
    (draft: Parameters<typeof writeDraft>[1]) => {
      const at = writeDraft(tenantId, draft, person)
      photos.noteDraft(readDraft(tenantId, person)?.id === photos.draftId)
      return at
    },
    [tenantId, person, photos],
  )

  const keep = useCallback(() => {
    if (!mine || !open.current) return
    const text = JSON.stringify([now.current.values, now.current.photos, attempts.current])
    if (text === kept.current) return
    kept.current = text
    const at = store({ ...now.current, id: photos.draftId, attempts: attempts.current })
    // The time shown speaks of the answers: photos are not kept in the browser.
    setSavedAt(isEmptyGuided(now.current.values) ? null : at)
  }, [mine, store, photos])

  // Another tab took the draft over and may have changed it: once it is this tab's again, all it shows is kept anew.
  const wasMine = useRef(mine)
  useEffect(() => {
    if (wasMine.current && !mine) kept.current = ''
    wasMine.current = mine
  }, [mine])

  useEffect(() => {
    now.current = { values, photos: names }
    const t = setTimeout(keep, KEEP_AFTER_MS)
    return () => clearTimeout(t)
  }, [values, names, keep])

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
      if (mine) store(null)
      setSavedAt(null)
    },
  }
}

export type DraftKeeper = ReturnType<typeof useGuidedDraft>
