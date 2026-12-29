/**
 * The photos of the add form: chosen, checked, sent. They live in this tab's memory (./kept-photos.ts), so
 * leaving the form keeps them; the draft holds only their names.
 *
 * - A file is read before it takes its place, so a bad one never pushes a good photo out; it is named in
 *   `leftOut` instead (./new-images-model.ts `sortFiles`).
 * - Before the save, the Front goes to the store under a minted product id (`stageImageForNewProduct`)
 *   and the others wait. A slow store never holds the save: past `PHOTO_READY_LIMIT_MS` the Front waits too,
 *   and so does one whose form was closed before it was read.
 * - After the save (`join`) every photo that is not attached goes up, one by one, each with a time limit.
 *   What fails stays in `images`, with its reason and a retry.
 * - They go up for the brand and person they were added by (`Work`, @/api/work): after a switch none is sent.
 */
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { isApiError } from '@/api/errors'
import { newIdempotencyKey } from '@/api/idempotency'
import { startWork, type Work } from '@/api/work'
import { checkImageReadable, validateImageFile, type ImageRole, type ImageSlot } from '@/features/analytics-images/images/report'
import { StageUnavailable, stageImageForNewProduct, uploadImage } from '@/features/analytics-images/images/upload'
import { useKeys } from '@/lib/query-keys'
import { useKeptPhotos } from './kept-photos'
import type { KeptCheck } from './photo-draft'
import { holdsOne, newPendingImage, PhotoTooSlow, placePending, samePlace, sortFiles, type LeftOutFile, type PendingImage } from './new-images-model'

/** How long the save waits for photos still being read or sent to the store. */
export const PHOTO_READY_LIMIT_MS = 20_000
/** How long one photo may take to go up after the save: 10 MB on a slow phone line. */
export const PHOTO_SEND_LIMIT_MS = 120_000

export type SendProgress = (done: number, total: number) => void
export type SendAlone = (work: (onProgress?: SendProgress) => Promise<number>) => Promise<unknown>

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

export function useGuidedPhotos(from: Parameters<typeof useKeptPhotos>[0]) {
  const qc = useQueryClient()
  const keys = useKeys()
  const { photos: kept, images, lost } = useKeptPhotos(from)
  const { patch, staging } = kept
  const current = () => kept.read().images
  const [leftOut, setLeftOut] = useState<LeftOutFile[]>([])
  const [reading, setReading] = useState(0)
  /** The product these photos belong to, once it is saved. */
  const productId = useRef<string | null>(null)
  /** Picks are read one after the other, so the last one chosen for a tile is the one that stays. */
  const picks = useRef<Promise<void>>(Promise.resolve())

  /** How a photo goes to the saved product on its own (added again, or its Try again). ./use-guided-save.ts notes it as a save. */
  const alone = useRef<SendAlone>((work) => work())
  const sendAlone = (id: string, list: readonly PendingImage[], work = startWork()) => void alone.current((onProgress) => send(id, list, work, onProgress))

  const stageOf = (localId: string) => current().find((i) => i.localId === localId)?.stage.kind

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
        if (staging.get(img.localId) === run) staging.delete(img.localId)
      })
    staging.set(img.localId, run)
  }

  /** Send photos to the saved product, one by one, also when the form closes meanwhile. Returns how many failed. */
  const send = (id: string, photos: readonly PendingImage[], work: Work, onProgress?: SendProgress) => kept.during(sendAll(id, photos, work, onProgress))
  const sendAll = async (id: string, photos: readonly PendingImage[], work: Work, onProgress?: SendProgress): Promise<number> => {
    let failed = 0
    for (const [done, img] of photos.entries()) {
      onProgress?.(done, photos.length)
      patch(img.localId, { stage: { kind: 'uploading' } })
      try {
        await work.send(() => sendPhoto(img, id))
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
    const pick = newIdempotencyKey()
    const work = startWork()
    const run = picks.current
      .then(async () => {
        const { take, left } = sortFiles(current(), files, place)
        const good: File[] = []
        for (const file of take) {
          const problem = await checkImageReadable(file)
          if (problem) left.push({ ...place, name: file.name, reason: problem })
          else good.push(file)
        }
        // Signed out or started again meanwhile: they belong to nothing any more.
        if (kept.isDropped()) return
        const here = (f: LeftOutFile) => (holdsOne(place) ? samePlace(f, place) : !holdsOne(f))
        setLeftOut((l) => [...l.filter((f) => !here(f)), ...left])
        const added = good.map((f) => newPendingImage(f, place.slot, place.role))
        kept.update((l) => placePending(l, added).next)
        // Already saved: they go straight to the product.
        if (productId.current) sendAlone(productId.current, added, work)
        // The form closed or the brand changed meanwhile: it waits, and goes up after the save like the others.
        else if (kept.isShown() && !work.isOver()) for (const a of added) if (a.slot === 'main') stage(a)
      })
      .finally(() => {
        setReading((n) => n - 1)
        staging.delete(pick)
      })
    picks.current = run.catch(() => undefined)
    // Also for a save from the form opened again meanwhile.
    staging.set(pick, picks.current)
    return run
  }

  /**
   * Another photo in the place of one the saved product has. It is only put in its place here: the save that asks
   * for it sends it (`join`). Returns why the file cannot be used, or null.
   */
  const swap = async (file: File, slot: ImageSlot, role: ImageRole | null): Promise<string | null> => {
    const problem = validateImageFile(file) ?? (await checkImageReadable(file))
    if (problem) return problem
    if (!kept.isDropped()) kept.update((l) => placePending(l, [newPendingImage(file, slot, role)]).next)
    return null
  }

  /** Another Front before the save: it takes its place and goes to the store. Returns why the file cannot be used, or null. */
  const swapFront = async (file: File): Promise<string | null> => {
    const problem = await swap(file, 'main', null)
    const next = current().find((i) => i.slot === 'main' && i.file === file)
    if (!problem && next && !productId.current && kept.isShown()) stage(next)
    return problem
  }

  const remove = (localId: string) => kept.update((l) => l.filter((i) => i.localId !== localId))

  const retry = (localId: string) => {
    const img = current().find((i) => i.localId === localId)
    if (!img) return
    if (productId.current) sendAlone(productId.current, [img])
    else if (img.slot === 'main') stage(img)
    else patch(localId, { stage: { kind: 'queued' } })
  }

  /** Before the save: wait for photos being read or staged, but never longer than the limit. */
  const ready = async (limitMs = PHOTO_READY_LIMIT_MS): Promise<void> => {
    const settled = async () => {
      // A photo that was read goes to the store next, so look again until nothing is on its way.
      while (staging.size) await Promise.all(staging.values())
    }
    await within(settled(), limitMs)
    for (const i of current()) {
      if (i.stage.kind !== 'staging') continue
      staging.delete(i.localId)
      patch(i.localId, { stage: { kind: 'queued' } })
    }
  }

  /** The Front in the store, for the create to attach. */
  const staged = () => {
    const front = current().find((i) => i.slot === 'main' && i.stage.kind === 'staged')
    return front && front.stage.kind === 'staged' ? { id: front.stage.productId, images: [{ storage_key: front.stage.storageKey, slot: front.slot }], kept: front.kept } : undefined
  }

  /** The person keeps the Front that the check on the form asked about. */
  const keepFront = (check: KeptCheck) => {
    for (const i of current()) if (i.slot === 'main') patch(i.localId, { kept: check })
  }

  /** The create could not attach the staged Front: it goes up with the others after the save. */
  const unstage = () => {
    for (const i of current()) if (i.stage.kind === 'staged') patch(i.localId, { stage: { kind: 'queued' } })
  }

  /** From now on the photos belong to this product: `add` and `retry` send them straight to it. */
  const belongTo = (id: string) => {
    productId.current = id
    kept.saved()
  }

  /** The product exists: what the create attached is done, the rest goes up now. Returns how many failed. */
  const join = (id: string, work: Work, { keepFront = false, onProgress }: { keepFront?: boolean; onProgress?: SendProgress } = {}): Promise<number> => {
    belongTo(id)
    for (const i of current()) if (i.stage.kind === 'staged' && i.stage.productId === id) patch(i.localId, { stage: { kind: 'done' } })
    // The product has a Front already: "Continue with it" fills gaps, it never replaces.
    if (keepFront) for (const i of current().filter((x) => x.slot === 'main' && x.stage.kind !== 'done')) remove(i.localId)
    return send(id, current().filter((i) => i.stage.kind !== 'done' && i.stage.kind !== 'uploading'), work, onProgress)
  }

  return { kept, images, lost, leftOut, reading: reading > 0, current, add, swap, swapFront, remove, retry, ready, staged, keepFront, unstage, belongTo, join, alone }
}

export type GuidedPhotos = ReturnType<typeof useGuidedPhotos>
