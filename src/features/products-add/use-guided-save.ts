/**
 * Saving a product from the add form, and everything that follows: the product once, then its photos, then,
 * only when the person pressed the button that writes, one POST /listings/generate per marketplace.
 *
 * The product is made once. The moment the server answers, what is left is written down
 * (./guided-draft.ts `UnfinishedSave`), so a reload, a lost answer or a failed photo never leads to a second
 * product, and a listing asked for again goes out under the same request key. Nothing here runs by itself:
 * writing costs money, so it starts from `saveAndWrite` only. On opening, a save left unfinished is only read
 * again, to drop what was done elsewhere since.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { api, unwrap } from '@/api/client'
import { isApiError, isNotFound } from '@/api/errors'
import { newIdempotencyKey } from '@/api/idempotency'
import { fetchListingsPage, invalidateListingWork } from '@/features/listings/api'
import { rememberJob } from '@/features/listings/job-memory'
import { fetchProduct } from '@/features/products/api'
import { bodyErrorKey } from '@/features/products/intake-model'
import { SKU_PATTERN } from '@/features/products/schema'
import { useKeys } from '@/lib/query-keys'
import { useAllProducts } from './catalog'
import type { Marketplace, Product } from './catalog-model'
import { generateMany, planGenerate, type ItemOutcome } from './generate'
import { changedSince, madeBy, newAttempt, writeUnfinished, type SavedProduct, type UnfinishedSave, type WriteLeft } from './guided-draft'
import { errorOrder, mapCreateErrors, toProductCreate, validateGuided, type GuidedErrors, type GuidedValues, type ProductCreateBody } from './guided-model'
import { holdsOne, photoRef, samePlace, type PhotoRef } from './new-images-model'
import { takenMessage, type SkuAvailability } from './sku-check'
import type { DraftKeeper } from './use-guided-draft'
import type { GuidedPhotos } from './use-guided-photos'

/** What saving is doing right now. */
export type SavePhase = { kind: 'saving' } | { kind: 'images'; done: number; total: number } | { kind: 'checking' } | { kind: 'drafts'; done: number; total: number }

export const phaseText = (p: SavePhase) =>
  p.kind === 'saving'
    ? 'Saving product…'
    : p.kind === 'images'
      ? `Uploading photos ${p.done + 1}/${p.total}…`
      : p.kind === 'checking'
        ? 'Checking photos…'
        : `Starting listings ${p.done}/${p.total}…`

/** The product that already has the SKU. `mine`: a try of this form made it, and its answer was lost. */
export interface SkuConflict {
  product: Product
  mine: boolean
  /** Answers were changed after that try, so the saved product does not have them. */
  changed: boolean
}

export interface SaveOutcome {
  product: SavedProduct
  /** Photos or listings are still to do: the page stays, with Try again. */
  unfinished: boolean
  /** Listings asked for in this press, with each answer. */
  written: ItemOutcome[]
}

/** How long the save waits for the last SKU check before it goes ahead (the create still refuses a taken SKU). */
const SKU_CHECK_WAIT_MS = 2500

/** Whether the SKU is free, taken, or not known because the check is slow or failed. */
async function checkSku(sku: string): Promise<{ kind: 'free' | 'unknown' } | { kind: 'taken'; by: SkuAvailability }> {
  if (!SKU_PATTERN.test(sku)) return { kind: 'unknown' }
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), SKU_CHECK_WAIT_MS)
  })
  try {
    const found = await Promise.race([unwrap(api.GET('/skus/availability', { params: { query: { sku } } })), late])
    if (!found) return { kind: 'unknown' }
    return found.available ? { kind: 'free' } : { kind: 'taken', by: found }
  } catch {
    return { kind: 'unknown' }
  } finally {
    clearTimeout(timer)
  }
}

export const PHOTO_CHECK_LIMIT_MS = 20_000
const PHOTO_CHECK_EVERY_MS = 1500

/**
 * Waits until no photo check of the product is running, so the first listing sees the photos. Never longer than
 * the limit, and one failed read does not end the wait: writing then starts anyway.
 */
export async function waitForImageChecks(productId: string, read: (id: string) => Promise<Pick<Product, 'image_details'>> = fetchProduct): Promise<void> {
  const until = Date.now() + PHOTO_CHECK_LIMIT_MS
  while (Date.now() < until) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const slow = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), until - Date.now())))
    const product = await Promise.race([read(productId).catch(() => null), slow])
    clearTimeout(timer)
    const details = product?.image_details ?? []
    if (details.length && !details.some((d) => d.compliance_status === 'pending')) return
    await new Promise((r) => setTimeout(r, PHOTO_CHECK_EVERY_MS))
  }
}

const asSaved = (p: SavedProduct): SavedProduct => ({ id: p.id, sku: p.sku, title: p.title, category: p.category, created_at: p.created_at, parent_product_id: p.parent_product_id })

export function useGuidedSave({
  tenantId,
  values,
  listable,
  listOn,
  mayWrite,
  photos,
  lost,
  draft,
  restored,
  mine,
  onErrors,
  onLost,
  onFinishedElsewhere,
}: {
  tenantId: string | null
  values: GuidedValues
  listable: readonly string[] | null
  listOn: readonly Marketplace[]
  /** The role may ask for a listing and AI is on. */
  mayWrite: boolean
  photos: GuidedPhotos
  /** Photos remembered from before a reload, not added again yet. */
  lost: PhotoRef[]
  draft: DraftKeeper
  /** A save this form did not finish on an earlier visit. */
  restored: UnfinishedSave | null
  mine: boolean
  /** Show these on their fields and go to the first one. */
  onErrors: (errors: GuidedErrors) => void
  /** Reading the restored save again showed which photos the product still misses. */
  onLost: (photos: PhotoRef[]) => void
  /** Nothing of the restored save is left, or its product is gone: start with an empty form. */
  onFinishedElsewhere: () => void
}) {
  const qc = useQueryClient()
  const keys = useKeys()
  const products = useAllProducts()
  const [saved, setSaved] = useState<UnfinishedSave | null>(restored)
  const savedRef = useRef(saved)
  const [busy, setBusy] = useState<'save' | 'write' | null>(null)
  /** Set in the same tick as the press, so a second press never starts a second save. */
  const running = useRef(false)
  const [phase, setPhase] = useState<SavePhase | null>(null)
  const [formError, setFormError] = useState<unknown>(null)
  const [conflict, setConflict] = useState<SkuConflict | null>(null)
  /** Why a listing did not start, from this visit. */
  const [writeErrors, setWriteErrors] = useState<Partial<Record<Marketplace, string>>>({})
  const [rechecking, setRechecking] = useState(restored !== null)

  const keep = (next: UnfinishedSave) => {
    savedRef.current = next
    setSaved(next)
    if (mine) writeUnfinished(tenantId, next)
  }

  const photoPhase = (done: number, total: number) => setPhase({ kind: 'images', done, total })
  const photosLeft = (): PhotoRef[] => photos.current().filter((i) => i.stage.kind !== 'done').map(photoRef)

  // A photo that went up on its own Try again, was added again or was taken away is no longer left.
  const lostKey = JSON.stringify(lost)
  useEffect(() => {
    const s = savedRef.current
    if (!s || rechecking) return
    const left = [...lost, ...photos.images.filter((i) => i.stage.kind !== 'done').map(photoRef)]
    if (JSON.stringify(left) !== JSON.stringify(s.photos)) keep({ ...s, photos: left })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `lostKey` stands for `lost`; `keep` only stores.
  }, [photos.images, lostKey, rechecking])

  // Opened with an unfinished save: read what was done since, on the product page or by a request whose answer was lost.
  useEffect(() => {
    if (!restored) return
    let off = false
    photos.belongTo(restored.product.id)
    void (async () => {
      const [product, listings] = await Promise.allSettled([
        fetchProduct(restored.product.id),
        restored.writes.length ? fetchListingsPage({ productId: restored.product.id }, undefined) : Promise.resolve(null),
      ])
      if (off) return
      if (product.status === 'rejected' && isNotFound(product.reason)) {
        if (mine) writeUnfinished(tenantId, null)
        return onFinishedElsewhere()
      }
      const has = product.status === 'fulfilled' ? (product.value.image_details ?? []) : []
      const started = listings.status === 'fulfilled' ? (listings.value?.data ?? []) : []
      const next: UnfinishedSave = {
        ...restored,
        photos: restored.photos.filter((p) => !(holdsOne(p) && has.some((d) => samePlace(p, { slot: d.slot, role: d.role ?? null })))),
        writes: restored.writes.filter((w) => !started.some((l) => l.marketplace === w.marketplace && l.status !== 'created')),
      }
      keep(next)
      onLost(next.photos)
      if (!next.photos.length && !next.writes.length) return onFinishedElsewhere()
      setRechecking(false)
    })()
    return () => {
      off = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for what was read on opening.
  }, [])

  const create = useMutation({
    meta: { toast: false },
    mutationFn: (body: ProductCreateBody) => unwrap(api.POST('/products', { body })),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.products.list() }),
    onError: (err) => {
      if (isApiError(err) && err.status === 0) void qc.invalidateQueries({ queryKey: keys.products.list() })
    },
  })

  /** The product that has the SKU now, and whether a try of this form made it. */
  const whoHas = async (sku: string): Promise<SkuConflict | null> => {
    const fresh = await products.refetch()
    const product = fresh.data?.rows.find((p) => p.sku === sku)
    if (!product) return null
    const attempt = madeBy(product, draft.attemptsFor(sku))
    return { product, mine: !!attempt, changed: !!attempt && changedSince(attempt, values) }
  }

  // A create from before a reload that got no answer: if it went through, say so before the person tries again.
  useEffect(() => {
    const sku = values.sku.trim()
    if (restored || !sku || !draft.attemptsFor(sku).length) return
    let off = false
    void whoHas(sku).then((found) => {
      if (!off && found?.mine) setConflict(found)
    })
    return () => {
      off = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for what was read on opening.
  }, [])

  const newWrites = (): WriteLeft[] => (mayWrite ? listOn.map((marketplace) => ({ marketplace, key: newIdempotencyKey() })) : [])

  /** Validate and create the product once; later presses reuse it. */
  const ensureSaved = async (write: boolean): Promise<UnfinishedSave | null> => {
    if (savedRef.current) return savedRef.current
    setFormError(null)
    const problems = validateGuided(values, listable)
    if (errorOrder(Object.keys(problems)).length) {
      onErrors({})
      return null
    }
    setPhase({ kind: 'saving' })
    const sku = values.sku.trim()
    const before = draft.attemptsFor(sku)
    // Client feedback 11 Nov: a SKU already in the brand is caught here, before the create answers 409. A slow or
    // failed check never blocks the save. After a create that got no answer the check is skipped: the product
    // holding the SKU may be that create's, and only the create's 409 offers "Continue with it".
    const check = before.length ? ({ kind: 'unknown' } as const) : await checkSku(sku)
    if (check.kind === 'taken') {
      onErrors({ sku: takenMessage(sku, check.by) })
      return null
    }
    // The main photo may still be going to the store: wait for it (not for ever), then attach it to the create.
    await photos.ready()
    const uploads = photos.staged()
    const attempt = newAttempt(values, { id: uploads?.id ?? null, wasFree: check.kind === 'free' || before.some((a) => a.wasFree) })
    draft.noteAttempt(attempt)
    try {
      let p: Product
      try {
        p = await create.mutateAsync(toProductCreate(values, uploads))
      } catch (err) {
        // The staged photo could not be attached (expired or missing in the store): save the product without it, and
        // upload it the usual way right after.
        const imageRefused = uploads && isApiError(err) && (err.status === 404 || (err.status === 422 && err.details.some((d) => bodyErrorKey(d.loc) === 'images')))
        if (!imageRefused) throw err
        photos.unstage()
        p = await create.mutateAsync(toProductCreate(values))
      }
      // First what is left, then the draft goes: a crash between the two never loses the product.
      const writes = write && p.category ? newWrites() : []
      keep({ product: asSaved(p), values, photos: photosLeft(), asked: writes.length > 0, writes })
      draft.forget()
      setConflict(null)
      await photos.join(p.id, { onProgress: photoPhase })
      return savedRef.current
    } catch (err) {
      if (isApiError(err) && err.status !== 0) draft.dropAttempt(attempt)
      if (isApiError(err) && (err.status === 422 || err.status === 409)) {
        if (err.type === 'SKU_CONFLICT') {
          const found = await whoHas(sku)
          setConflict(found)
          // It went through the first time: the product is shown, not a SKU to change.
          if (found?.mine) return null
        }
        const { fields, unmapped } = mapCreateErrors(err, values)
        if (Object.keys(fields).length) onErrors(fields)
        if (unmapped || !Object.keys(fields).length) setFormError(err)
      } else {
        setFormError(err)
      }
      return null
    }
  }

  /** Ask for the listings that are still to write, each under its own kept key. */
  const write = async (): Promise<ItemOutcome[]> => {
    const s = savedRef.current!
    if (!s.writes.length || !mayWrite) return []
    // Kuinn reads photos once their check has prepared them: wait for that (briefly), so the first listing has them.
    if (photos.current().some((i) => i.stage.kind === 'done')) {
      setPhase({ kind: 'checking' })
      await waitForImageChecks(s.product.id)
    }
    const { send } = planGenerate([s.product], s.writes.map((w) => w.marketplace), () => ({}), (_, m) => s.writes.find((w) => w.marketplace === m)!.key)
    setPhase({ kind: 'drafts', done: 0, total: send.length })
    const out = await generateMany(send, (done) => setPhase({ kind: 'drafts', done, total: send.length }))
    // "Already has a listing there" is what an earlier try with a lost answer leaves behind: it is not left to do.
    // The product page finds the run by it: its progress, or why it stopped.
    for (const o of out) if (o.kind === 'accepted' && o.accepted.listing_id) rememberJob(o.accepted.listing_id, o.accepted.job_id)
    const failed = out.flatMap((o) => (o.kind === 'failed' && !(isApiError(o.error) && o.error.type === 'INVALID_STATUS_TRANSITION') ? [o] : []))
    keep({
      ...savedRef.current!,
      writes: failed.map((o) => ({ marketplace: o.item.marketplace, key: isApiError(o.error) && o.error.type === 'IDEMPOTENCY_KEY_REUSED' ? newIdempotencyKey() : o.item.key })),
    })
    setWriteErrors(Object.fromEntries(failed.map((o) => [o.item.marketplace, o.message])))
    invalidateListingWork(qc, keys, out.flatMap((o) => (o.kind === 'accepted' && o.accepted.listing_id ? [o.accepted.listing_id] : [])))
    return out
  }

  const outcome = (written: ItemOutcome[]): SaveOutcome => {
    const s = savedRef.current!
    return { product: s.product, written, unfinished: s.writes.length > 0 || lost.length > 0 || photosLeft().length > 0 }
  }

  const run = async (kind: 'save' | 'write', work: () => Promise<SaveOutcome | null>): Promise<SaveOutcome | null> => {
    if (running.current) return null
    running.current = true
    setBusy(kind)
    try {
      return await work()
    } finally {
      running.current = false
      setBusy(null)
      setPhase(null)
    }
  }

  return {
    /** The product exists. Its answers are locked from here on. */
    saved,
    /** Read at the moment of leaving, when the state of the last render may be old. */
    isSaved: () => savedRef.current !== null,
    busy,
    phase,
    formError,
    conflict,
    clearConflict: () => setConflict(null),
    writeErrors,
    /** The restored save is being read again: what is left is not known yet. */
    rechecking,

    /** Save the product and its photos. Writes nothing, so nothing is paid. */
    save: () => run('save', async () => ((await ensureSaved(false)) ? outcome([]) : null)),

    /** Save if needed, send what did not go up, then ask for the listings that are still to write. */
    saveAndWrite: () =>
      run('write', async () => {
        const was = savedRef.current
        const s = await ensureSaved(true)
        if (!s) return null
        if (was) {
          // Pressed again after the save: the photos that failed go first, so the listing can use them.
          await photos.join(s.product.id, { onProgress: photoPhase })
          const writes = !was.asked && was.product.category ? newWrites() : []
          if (writes.length) keep({ ...savedRef.current!, asked: true, writes })
        }
        setWriteErrors({})
        return outcome(await write())
      }),

    /** The lost answer's product is this one: go on with it. Its missing photos go up now. */
    continueWith: (p: Product) =>
      run('save', async () => {
        const hasFront = p.image_details ? p.image_details.some((d) => d.slot === 'main') : true
        setConflict(null)
        setFormError(null)
        keep({ product: asSaved(p), values, photos: photosLeft(), asked: false, writes: [] })
        draft.forget()
        await photos.join(p.id, { keepFront: hasFront, onProgress: photoPhase })
        return outcome([])
      }),

    /** The person moves on: what is left is not asked for again here. */
    letGo: () => {
      if (mine) writeUnfinished(tenantId, null)
    },
  }
}

export type GuidedSave = ReturnType<typeof useGuidedSave>
