/**
 * The photos of the add form: chosen, checked, sent. They live in memory only, never in the draft.
 *
 * - A file is read before it takes its place, so a bad one never pushes a good photo out; it is named in
 *   `leftOut` instead (./new-images-model.ts `sortFiles`).
 * - Before the save, the Front goes to the store under a minted product id (`stageImageForNewProduct`)
 *   and the others wait. A slow store never holds the save: past `PHOTO_READY_LIMIT_MS` the Front waits too.
 * - After the save (`join`) every photo that is not attached goes up, one by one, each with a time limit.
 *   What fails stays in `images`, with its reason and a retry.
 */
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { isApiError } from '@/api/errors'
import { newIdempotencyKey } from '@/api/idempotency'
import { checkImageReadable, type ImageRole, type ImageSlot } from '@/features/analytics-images/images/report'
import { StageUnavailable, stageImageForNewProduct, uploadImage } from '@/features/analytics-images/images/upload'
import { useKeys } from '@/lib/query-keys'
import { holdsOne, newPendingImage, PhotoTooSlow, placePending, samePlace, sortFiles, type LeftOutFile, type PendingImage } from './new-images-model'

/** How long the save waits for photos still being read or sent to the store. */
export const PHOTO_READY_LIMIT_MS = 20_000
/** How long one photo may take to go up after the save: 10 MB on a slow phone line. */
export const PHOTO_SEND_LIMIT_MS = 120_000

export type SendProgress = (done: number, total: number) => void

/** Resolves when `work` settles or the time is up, whichever is first. */
async function within(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([work.then(() => undefined, () => undefined), new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))])
  clearTimeout(timer)
}

async function sendPhoto(img: PendingImage, productId: string): Promise<void> {
  const limit = new AbortController()
  const timer = setTimeout(() => limit.abort(), PHOTO_SEND_LIMIT_MS)
  try {
    await uploadImage({ file: img.file, productId, slot: img.slot, role: img.role, multipartKey: img.multipartKey, signal: limit.signal })
  } catch (error) {
    throw limit.signal.aborted ? new PhotoTooSlow() : error
  } finally {
    clearTimeout(timer)
  }
}

export function useGuidedPhotos() {
  const qc = useQueryClient()
  const keys = useKeys()
  const [images, setState] = useState<PendingImage[]>([])
  const list = useRef<PendingImage[]>([])
  const [leftOut, setLeftOut] = useState<LeftOutFile[]>([])
  const [reading, setReading] = useState(0)
  /** The product these photos belong to, once it is saved. */
  const productId = useRef<string | null>(null)
  /** Picks are read one after the other, so the last one chosen for a tile is the one that stays. */
  const picks = useRef<Promise<void>>(Promise.resolve())
  const staging = useRef(new Map<string, Promise<void>>())

  const update = (fn: (l: PendingImage[]) => PendingImage[]) => {
    list.current = fn(list.current)
    setState(list.current)
  }
  const patch = (localId: string, next: Partial<PendingImage>) => update((l) => l.map((i) => (i.localId === localId ? { ...i, ...next } : i)))
  const stageOf = (localId: string) => list.current.find((i) => i.localId === localId)?.stage.kind

  useEffect(() => {
    const ref = list
    return () => ref.current.forEach((i) => URL.revokeObjectURL(i.previewUrl))
  }, [])

  const stage = (img: PendingImage) => {
    patch(img.localId, { stage: { kind: 'staging' } })
    // An answer after the save stopped waiting is ignored: the photo goes up with the others then.
    const settle = (next: PendingImage['stage']) => {
      if (stageOf(img.localId) === 'staging') patch(img.localId, { stage: next })
    }
    const run = stageImageForNewProduct(img.file, img.slot)
      .then((out) => settle({ kind: 'staged', productId: out.productId, storageKey: out.storageKey }))
      // No signed upload here (for example no CORS on the bucket): it uploads after the save instead.
      .catch((error: unknown) => settle(error instanceof StageUnavailable ? { kind: 'queued' } : { kind: 'failed', error }))
      .finally(() => {
        if (staging.current.get(img.localId) === run) staging.current.delete(img.localId)
      })
    staging.current.set(img.localId, run)
  }

  /** Send photos to the saved product, one by one. Returns how many failed. */
  const send = async (id: string, photos: readonly PendingImage[], onProgress?: SendProgress): Promise<number> => {
    let failed = 0
    for (const [done, img] of photos.entries()) {
      onProgress?.(done, photos.length)
      patch(img.localId, { stage: { kind: 'uploading' } })
      try {
        await sendPhoto(img, id)
        patch(img.localId, { stage: { kind: 'done' } })
      } catch (error) {
        failed++
        patch(img.localId, { stage: { kind: 'failed', error }, ...(isApiError(error) && error.type === 'IDEMPOTENCY_KEY_REUSED' ? { multipartKey: newIdempotencyKey() } : {}) })
      }
    }
    if (photos.length) void qc.invalidateQueries({ queryKey: keys.products.detail(id) })
    return failed
  }

  const add = (files: File[], slot: ImageSlot, role: ImageRole | null = null): Promise<void> => {
    const place = { slot, role: slot === 'secondary' ? role : null }
    setReading((n) => n + 1)
    const run = picks.current
      .then(async () => {
        const { take, left } = sortFiles(list.current, files, place)
        const good: File[] = []
        for (const file of take) {
          const problem = await checkImageReadable(file)
          if (problem) left.push({ ...place, name: file.name, reason: problem })
          else good.push(file)
        }
        const here = (f: LeftOutFile) => (holdsOne(place) ? samePlace(f, place) : !holdsOne(f))
        setLeftOut((l) => [...l.filter((f) => !here(f)), ...left])
        const added = good.map((f) => newPendingImage(f, place.slot, place.role))
        update((l) => {
          const { next, dropped } = placePending(l, added)
          for (const gone of dropped) URL.revokeObjectURL(gone.previewUrl)
          return next
        })
        // Already saved: they go straight to the product.
        if (productId.current) void send(productId.current, added)
        else for (const a of added) if (a.slot === 'main') stage(a)
      })
      .finally(() => setReading((n) => n - 1))
    picks.current = run.catch(() => undefined)
    return run
  }

  const remove = (localId: string) =>
    update((l) => {
      const gone = l.find((i) => i.localId === localId)
      if (gone) URL.revokeObjectURL(gone.previewUrl)
      return l.filter((i) => i.localId !== localId)
    })

  const retry = (localId: string) => {
    const img = list.current.find((i) => i.localId === localId)
    if (!img) return
    if (productId.current) void send(productId.current, [img])
    else if (img.slot === 'main') stage(img)
    else patch(localId, { stage: { kind: 'queued' } })
  }

  /** Before the save: wait for photos being read or staged, but never longer than the limit. */
  const ready = async (limitMs = PHOTO_READY_LIMIT_MS): Promise<void> => {
    await within(picks.current.then(() => Promise.all(staging.current.values())), limitMs)
    for (const i of list.current) if (i.stage.kind === 'staging') patch(i.localId, { stage: { kind: 'queued' } })
  }

  /** The Front in the store, for the create to attach. */
  const staged = () => {
    const front = list.current.find((i) => i.slot === 'main' && i.stage.kind === 'staged')
    return front && front.stage.kind === 'staged' ? { id: front.stage.productId, images: [{ storage_key: front.stage.storageKey, slot: front.slot }] } : undefined
  }

  /** The create could not attach the staged Front: it goes up with the others after the save. */
  const unstage = () => {
    for (const i of list.current) if (i.stage.kind === 'staged') patch(i.localId, { stage: { kind: 'queued' } })
  }

  /** From now on the photos belong to this product: `add` and `retry` send them straight to it. */
  const belongTo = (id: string) => {
    productId.current = id
  }

  /** The product exists: what the create attached is done, the rest goes up now. Returns how many failed. */
  const join = (id: string, { keepFront = false, onProgress }: { keepFront?: boolean; onProgress?: SendProgress } = {}): Promise<number> => {
    belongTo(id)
    for (const i of list.current) if (i.stage.kind === 'staged' && i.stage.productId === id) patch(i.localId, { stage: { kind: 'done' } })
    // The product has a Front already: "Continue with it" fills gaps, it never replaces.
    if (keepFront) for (const i of list.current.filter((x) => x.slot === 'main' && x.stage.kind !== 'done')) remove(i.localId)
    return send(id, list.current.filter((i) => i.stage.kind !== 'done' && i.stage.kind !== 'uploading'), onProgress)
  }

  return { images, leftOut, reading: reading > 0, current: () => list.current, add, remove, retry, ready, staged, unstage, belongTo, join }
}

export type GuidedPhotos = ReturnType<typeof useGuidedPhotos>
