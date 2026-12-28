/**
 * The photos of the add form, in this tab's memory and outside the form: they are files, so the draft in
 * the browser cannot hold them, and leaving the form must not lose them.
 *
 * - One set per brand, for one person and one draft. A set is opened again only for the draft it was chosen
 *   for (`draftId`), so photos never join another product, brand or person.
 * - Uploads on their way (`staging`) live here too: a photo that arrives while the form is closed is
 *   ready when it opens again, and is never sent twice.
 * - A saved product takes its photos with it (`saved`), and one that was saved on an earlier visit gets a set
 *   of its own, so the draft beside it keeps its photos. A sign out drops them all; a session that only ran
 *   out keeps them for the same person.
 * - A reload or a closed tab does lose them, so the browser asks first while any is not saved.
 * - Preview URLs are made with the photo and released here, when it leaves the set.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { newIdempotencyKey } from '@/api/idempotency'
import { getSession, onSessionEnd, subscribeSession } from '@/api/session'
import { photoRef, stillLost, type PendingImage, type PhotoRef } from './new-images-model'

interface Kept {
  images: readonly PendingImage[]
  /** Photos of this draft whose files a reload took: only their places and names are known. */
  lost: readonly PhotoRef[]
}

export interface KeptPhotos {
  readonly userId: string | null
  /** The draft these photos belong to. */
  readonly draftId: string
  /** Say whether that draft is in the browser now. Not: it holds nothing yet, or the browser keeps nothing. */
  noteDraft: (stored: boolean) => void
  /** These photos were chosen for what the browser holds now (null: no draft). */
  belongTo: (draftId: string | null) => boolean
  /** Uploads and checks on their way, by photo. The save waits for them. */
  readonly staging: Map<string, Promise<void>>
  /** Everything now, also after the form closed. */
  read: () => Kept
  subscribe: (fn: () => void) => () => void
  update: (fn: (list: readonly PendingImage[]) => readonly PendingImage[]) => void
  patch: (localId: string, next: Partial<PendingImage>) => void
  /** Ask for these again, but for the ones that are back. None: stop asking. */
  setLost: (refs: readonly PhotoRef[]) => void
  /** The form is on screen, until the returned function runs. */
  show: () => () => void
  isShown: () => boolean
  /** The product exists: these are its photos now, and the next product starts with none. */
  saved: () => void
  /** Hold on to the photos until this work ends, also when the form closes first. */
  during: <T>(work: Promise<T>) => Promise<T>
  /** Let go of all of them, for good. */
  drop: () => void
  isDropped: () => boolean
}

const byBrand = new Map<string, KeptPhotos>()
/** Every set that still holds photos, a saved product's too while its photos go up. */
const open = new Set<KeptPhotos>()

const unsaved = (i: PendingImage) => i.stage.kind !== 'done'
const askFirst = (e: BeforeUnloadEvent) => {
  e.preventDefault()
  e.returnValue = ''
}
/** The browser's own question, only while a photo would be lost. */
function watchLeaving() {
  if ([...open].some((p) => p.read().images.some(unsaved))) window.addEventListener('beforeunload', askFirst)
  else window.removeEventListener('beforeunload', askFirst)
}

interface DraftPhotos {
  id: string
  photos: readonly PhotoRef[]
}

function makePhotos(brand: string, userId: string | null, draft: DraftPhotos | null, missing: readonly PhotoRef[] = draft?.photos ?? []): KeptPhotos {
  let kept: Kept = { images: [], lost: missing }
  let shown = 0
  let working = 0
  let isSaved = false
  let isDropped = false
  let draftStored = !!draft
  const listeners = new Set<() => void>()
  const set = (images: readonly PendingImage[], lost: readonly PhotoRef[]) => {
    for (const i of kept.images) if (!images.some((n) => n.localId === i.localId)) URL.revokeObjectURL(i.previewUrl)
    kept = { images, lost }
    if (images.length) open.add(photos)
    else open.delete(photos)
    watchLeaving()
    listeners.forEach((fn) => fn())
  }
  const leaveBrand = () => {
    if (byBrand.get(brand) === photos) byBrand.delete(brand)
  }
  /** A saved product's photos are needed only while they are on screen or going up. */
  const tidy = () => {
    if (isSaved && !shown && !working) set([], kept.lost)
  }
  const photos: KeptPhotos = {
    userId,
    draftId: draft?.id ?? newIdempotencyKey(),
    noteDraft: (stored) => {
      draftStored = stored
    },
    belongTo: (draftId) => (draftId === null ? !draftStored : draftId === photos.draftId),
    staging: new Map(),
    read: () => kept,
    subscribe: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    update: (fn) => {
      const images = fn(kept.images)
      set(images, stillLost(kept.lost, images))
    },
    patch: (localId, next) => set(kept.images.map((i) => (i.localId === localId ? { ...i, ...next } : i)), kept.lost),
    setLost: (refs) => set(kept.images, stillLost(refs, kept.images)),
    show: () => {
      shown++
      return () => {
        shown--
        tidy()
      }
    },
    isShown: () => shown > 0,
    saved: () => {
      isSaved = true
      leaveBrand()
    },
    during: async (work) => {
      working++
      try {
        return await work
      } finally {
        working--
        tidy()
      }
    },
    // Their names stay, so the form can still say which photos to add again.
    drop: () => {
      isDropped = true
      leaveBrand()
      set([], [...kept.lost, ...kept.images.filter(unsaved).map(photoRef)])
    },
    isDropped: () => isDropped,
  }
  return photos
}

interface PhotosFrom {
  tenantId: string | null
  userId: string | null
  /** The draft the form opened with. */
  draft: DraftPhotos | null
  /** Instead of a draft: the photos that a product saved on an earlier visit still misses. */
  savedWithout?: readonly PhotoRef[]
  /** The photos of a save that is running, or has just ended, in this tab (./running-save.ts). */
  held?: KeptPhotos
}

/** The photos of this brand's draft: the ones chosen earlier in this tab, or a new empty set. */
export function openPhotos({ tenantId, userId, draft, savedWithout }: PhotosFrom): KeptPhotos {
  const brand = tenantId ?? 'none'
  if (savedWithout) {
    const own = makePhotos(brand, userId, null, savedWithout)
    own.saved()
    return own
  }
  const before = byBrand.get(brand)
  if (before) {
    if (before.userId === userId && before.belongTo(draft?.id ?? null)) {
      // Another tab may have added photos to the same draft: only their names are known here.
      if (draft) before.setLost(draft.photos)
      return before
    }
    before.drop()
  }
  const photos = makePhotos(brand, userId, draft)
  byBrand.set(brand, photos)
  return photos
}

onSessionEnd((reason) => {
  if (reason !== 'expired') for (const p of new Set([...byBrand.values(), ...open])) p.drop()
})
// Another person signed in after a session ran out.
subscribeSession(() => {
  const { status, userId } = getSession()
  if (status === 'authenticated') for (const p of byBrand.values()) if (p.userId !== userId) p.drop()
})

/** The photos of the draft the form opened with (`draft`), live. */
export function useKeptPhotos(from: PhotosFrom) {
  const [photos] = useState(() => from.held ?? openPhotos(from))
  const { images, lost } = useSyncExternalStore(photos.subscribe, photos.read)
  useEffect(() => photos.show(), [photos])
  return { photos, images, lost }
}
