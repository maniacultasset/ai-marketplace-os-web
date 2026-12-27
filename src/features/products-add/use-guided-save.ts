/**
 * Saving a product from the add form, and everything that follows: the product once, then its photos, then its
 * sizes (./add-sizes.ts), then, only when the person pressed the button that writes, one POST /listings/generate
 * per marketplace. The listing waits until every size is added or left out: once it is asked for, the server takes
 * no more sizes.
 *
 * The product is made once. The moment the server answers, what is left is written down
 * (./guided-draft.ts `UnfinishedSave`), so a reload, a lost answer or a failed photo never leads to a second
 * product, and a listing asked for again goes out under the same request key. Nothing here runs by itself:
 * writing costs money, so it starts from `saveAndWrite` only. On opening, a save left unfinished is only read
 * again, to drop what was done elsewhere since, and sizes that were being added are followed to their end.
 *
 * A save goes on when its form is left (./running-save.ts). A form opened meanwhile only follows it (`follow`),
 * and is opened anew with what it ended with (`end`).
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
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
import { newSizesLeft, notSent, readSizesResult, sendSizesFile, sizesFile, sizesOpen, waitForSizes } from './add-sizes'
import { changedSince, madeBy, newAttempt, withType, writeUnfinished, type SavedProduct, type SizesLeft, type UnfinishedSave, type WriteLeft } from './guided-draft'
import { errorOrder, mapCreateErrors, toProductCreate, validateGuided, type GuidedErrors, type GuidedValues, type ProductCreateBody } from './guided-model'
import { holdsOne, photoRef, samePlace, type PhotoRef } from './new-images-model'
import { takenMessage, type SkuAvailability } from './sku-check'
import { fetchTakenSkus } from './sku-batch'
import { sizeRows, sizesOf, takenLine, takenSizes } from './sizes-model'
import { startSave, type RunningSave, type SaveEnd } from './running-save'
import type { DraftKeeper } from './use-guided-draft'
import type { GuidedPhotos, SendAlone } from './use-guided-photos'

/** What saving is doing right now. */
export type SavePhase = { kind: 'saving' } | { kind: 'images'; done: number; total: number } | { kind: 'sizes'; count: number } | { kind: 'checking' } | { kind: 'drafts'; done: number; total: number }

export const phaseText = (p: SavePhase) =>
  p.kind === 'saving'
    ? 'Saving product…'
    : p.kind === 'images'
      ? `Uploading photos ${p.done + 1}/${p.total}…`
      : p.kind === 'sizes'
        ? `Adding ${p.count} ${p.count === 1 ? 'size' : 'sizes'}…`
        : p.kind === 'checking'
          ? 'Checking photos…'
          : p.total === 1
            ? 'Starting the listing…'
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
  /** Photos or listings are still to do: the page stays, with Try again. Sizes are told in `saved.sizes`. */
  unfinished: boolean
  /** Sizes are still to be added, or wait for a type. */
  sizesLeft: boolean
  /** Listings asked for in this press, with each answer. */
  written: ItemOutcome[]
}

/** What a save says when something is in the way. */
export interface SaveSaid {
  formError: unknown
  conflict: SkuConflict | null
  /** Why a listing did not start, from this visit. */
  writeErrors: Partial<Record<Marketplace, string>>
  /** Answers that were refused, by field. */
  errors: GuidedErrors
}
const NOTHING_SAID: SaveSaid = { formError: null, conflict: null, writeErrors: {}, errors: {} }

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

/** The first size whose SKU another product has, as a line; null when all are free, or the check is slow or failed. */
async function checkSizeSkus(sku: string, sizes: readonly string[]): Promise<string | null> {
  if (!sizes.length) return null
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), SKU_CHECK_WAIT_MS)))
  try {
    const taken = await Promise.race([fetchTakenSkus(sizeRows(sku, sizes).map((r) => r.sku)), late])
    return taken && takenLine(takenSizes(sku, sizes, taken))
  } catch {
    return null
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
  follow,
  end,
  mine,
  onErrors,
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
  lost: readonly PhotoRef[]
  draft: DraftKeeper
  /** A save this form did not finish on an earlier visit, or the one it waited for (`end`). */
  restored: UnfinishedSave | null
  /** A save started before this form opened, still running: this form shows it, and does nothing itself. */
  follow: RunningSave | null
  /** The save this form waited for has ended with this. */
  end: SaveEnd | null
  mine: boolean
  /** Show these on their fields and go to the first one. */
  onErrors: (errors: GuidedErrors) => void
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
  const [said, setSaid] = useState<SaveSaid>(end?.said ?? NOTHING_SAID)
  /** Also read once the form is gone. */
  const saidRef = useRef(said)
  const say = (next: Partial<SaveSaid>) => {
    saidRef.current = { ...saidRef.current, ...next }
    setSaid(saidRef.current)
  }
  const refuse = (errors: GuidedErrors) => {
    say({ errors })
    onErrors(errors)
  }
  const [rechecking, setRechecking] = useState(restored !== null && !end)
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])

  /** The save of this form that is running, for a form that opens meanwhile. */
  const own = useRef<RunningSave | null>(null)
  /** Nobody looks: the save follows no job any more, and asks for no listing after one. */
  const left = () => gone.current && !own.current?.isWaitedFor()
  const followed = useSyncExternalStore(
    useCallback((fn: () => void) => follow?.subscribe(fn) ?? (() => {}), [follow]),
    () => follow?.read() ?? null,
  )

  const show = (next: SavePhase | null) => {
    setPhase(next)
    own.current?.tell({ phase: next })
  }
  const keep = (next: UnfinishedSave) => {
    savedRef.current = next
    setSaved(next)
    own.current?.tell({ saved: next })
    if (mine) writeUnfinished(tenantId, next)
  }

  const photoPhase = (done: number, total: number) => show({ kind: 'images', done, total })
  const photosLeft = (): PhotoRef[] => photos.current().filter((i) => i.stage.kind !== 'done').map(photoRef)
  /** The product exists: its photos go up, and what is left is noted here too, for a form that closed meanwhile. */
  const sendPhotos = async (id: string, how: { keepFront?: boolean } = {}) => {
    await photos.join(id, { ...how, onProgress: photoPhase })
    notePhotos()
  }
  const notePhotos = () => keep({ ...savedRef.current!, photos: [...photos.kept.read().lost, ...photosLeft()] })
  /** A photo sent on its own after the save. This form stays open to the person, and one opened meanwhile waits for it. */
  const sendAlone: SendAlone = async (work) => {
    if (!savedRef.current) return work()
    const job = startSave(tenantId, { kind: 'save', photos: photos.kept, values, saved: savedRef.current })
    try {
      await work((done, total) => job.tell({ phase: { kind: 'images', done, total } }))
      notePhotos()
    } finally {
      job.end({ saved: savedRef.current, said: saidRef.current, out: null })
    }
  }
  const { alone } = photos
  useEffect(() => {
    alone.current = sendAlone
  })

  // A photo that went up on its own Try again, was added again or was taken away is no longer left.
  const lostKey = JSON.stringify(lost)
  useEffect(() => {
    const s = savedRef.current
    if (!s || rechecking) return
    const left = [...lost, ...photos.images.filter((i) => i.stage.kind !== 'done').map(photoRef)]
    if (JSON.stringify(left) !== JSON.stringify(s.photos)) keep({ ...s, photos: left })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `lostKey` stands for `lost`; `keep` only stores.
  }, [photos.images, lostKey, rechecking])

  /** The sizes of the note, and never a change to one the person closed. */
  const keepSizes = (sizes: SizesLeft | null) => keep({ ...savedRef.current!, sizes })

  /** The note, without what was done since it was kept. Throws when the product cannot be read. */
  const reread = async (s: UnfinishedSave): Promise<UnfinishedSave & { has: Product['image_details'] }> => {
    const open = sizesOpen(s.sizes)
    const [product, listings, all] = await Promise.allSettled([
      fetchProduct(s.product.id),
      s.writes.length || open || !s.asked ? fetchListingsPage({ productId: s.product.id }, undefined) : Promise.resolve(null),
      open ? products.refetch() : Promise.resolve(null),
    ])
    if (product.status === 'rejected') throw product.reason
    const p = product.value
    const started = (listings.status === 'fulfilled' ? (listings.value?.data ?? []) : []).filter((l) => l.status !== 'created')
    const values = withType(s.values, p)
    // The type that was chosen meanwhile may have no sizes at all.
    let sizes = sizesOf(values).length ? s.sizes : null
    if (sizesOpen(sizes)) {
      const added = new Set((all.status === 'fulfilled' ? (all.value?.data?.rows ?? []) : []).filter((x) => x.parent_product_id === p.id).map((x) => x.sku))
      const left = sizeRows(p.sku, sizes.left).flatMap((r) => (added.has(r.sku) ? [] : [r.size]))
      // Colours were added on the other page: its sizes are made there, one per colour.
      if (!left.length || p.variation_theme === 'color' || p.variation_theme === 'size_color') sizes = null
      else sizes = { ...sizes, left, closed: started.length > 0 }
    }
    // A listing asked for on the product page is not offered again here.
    return { ...s, product: asSaved(p), values, asked: s.asked || started.length > 0, sizes, writes: s.writes.filter((w) => !started.some((l) => l.marketplace === w.marketplace)), has: p.image_details }
  }

  /** Follow the job that adds the sizes, and note what it left. */
  const followSizes = async () => {
    const s = savedRef.current!
    if (!sizesOpen(s.sizes) || !s.sizes.job) return
    show({ kind: 'sizes', count: s.sizes.left.length })
    const job = await waitForSizes(s.sizes.job.jobId, left)
    if (left() || job === 'running') return
    try {
      keepSizes(job === 'unknown' ? { ...s.sizes, job: null, file: null } : await readSizesResult(s.product, s.sizes))
    } catch {
      // The job ended, but its rows could not be read: the next press reads them.
    }
    void qc.invalidateQueries({ queryKey: keys.products.all() })
  }

  /** Add the sizes that are left. `again`: not the first try, so what the server has now is read first. */
  const addSizes = async (again: boolean) => {
    if (!sizesOpen(savedRef.current!.sizes)) return
    show({ kind: 'sizes', count: savedRef.current!.sizes!.left.length })
    if (again && !savedRef.current!.sizes!.job) {
      try {
        const { has: _, ...next } = await reread(savedRef.current!)
        keep(next)
      } catch (err) {
        return keepSizes(notSent(savedRef.current!.sizes!, err))
      }
    }
    const { product, values: answers, sizes } = savedRef.current!
    // A size takes its product's type: with none, the sizes wait.
    if (!sizesOpen(sizes) || !product.category || left()) return
    if (!sizes.job) {
      const file = sizesFile(product, sizes, answers)
      const sending = { ...sizes, file, why: {}, reason: null }
      keepSizes(sending)
      try {
        keepSizes({ ...sending, job: await sendSizesFile(product.sku, file) })
      } catch (err) {
        return keepSizes(notSent(sending, err))
      }
    }
    await followSizes()
  }

  /** Sizes that were being added when the page went away: only looked at, so nothing is sent or paid. */
  const goOnFollowing = (s: UnfinishedSave) => {
    if (!sizesOpen(s.sizes) || !s.sizes.job) return
    void run('save', async () => {
      await followSizes()
      return null
    })
  }

  // Opened with an unfinished save: read what was done since, on the product page or by a request whose answer was lost.
  useEffect(() => {
    if (!restored) return
    let off = false
    photos.belongTo(restored.product.id)
    if (end) {
      // It has just ended in this tab, so nothing is newer. Its photos are still here; only the ones that are not are asked for.
      photos.kept.setLost(restored.photos)
      return goOnFollowing(restored)
    }
    void (async () => {
      const now = await reread(restored).catch((err: unknown) => (isNotFound(err) ? null : { ...restored, has: [] }))
      if (off) return
      if (!now) {
        if (mine) writeUnfinished(tenantId, null)
        return onFinishedElsewhere()
      }
      const { has, ...rest } = now
      const next: UnfinishedSave = { ...rest, photos: restored.photos.filter((p) => !(holdsOne(p) && (has ?? []).some((d) => samePlace(p, { slot: d.slot, role: d.role ?? null })))) }
      keep(next)
      // Reading it again showed which photos the product still misses.
      photos.kept.setLost(next.photos)
      if (!next.photos.length && !next.writes.length && !next.sizes) return onFinishedElsewhere()
      setRechecking(false)
      goOnFollowing(next)
    })()
    return () => {
      off = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for what was read on opening.
  }, [])

  // Waiting for a type: one chosen in another tab counts once the person is back in this one.
  const typeWaits = !!saved && !saved.product.category
  useEffect(() => {
    if (!typeWaits) return
    const look = async () => {
      if (running.current) return
      const now = await reread(savedRef.current!).catch(() => null)
      if (now && !gone.current && !running.current) keep({ ...savedRef.current!, product: now.product, values: now.values, asked: now.asked, sizes: now.sizes, writes: now.writes })
    }
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `reread` and `keep` only read and store what is saved now.
  }, [typeWaits])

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
    if (restored || follow || !sku || !draft.attemptsFor(sku).length) return
    let off = false
    void whoHas(sku).then((found) => {
      if (!off && found?.mine) say({ conflict: found })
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
    say({ formError: null, errors: {} })
    const problems = validateGuided(values, listable)
    if (errorOrder(Object.keys(problems)).length) {
      refuse({})
      return null
    }
    show({ kind: 'saving' })
    const sku = values.sku.trim()
    const before = draft.attemptsFor(sku)
    // Client feedback 11 Nov: a SKU already in the brand is caught here, before the create answers 409. A slow or
    // failed check never blocks the save. After a create that got no answer the check is skipped: the product
    // holding the SKU may be that create's, and only the create's 409 offers "Continue with it".
    const check = before.length ? ({ kind: 'unknown' } as const) : await checkSku(sku)
    if (check.kind === 'taken') {
      refuse({ sku: takenMessage(sku, check.by) })
      return null
    }
    const sizes = sizesOf(values)
    const sizeTaken = await checkSizeSkus(sku, sizes)
    if (sizeTaken) {
      refuse({ 'sizes.sku': sizeTaken })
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
      keep({ product: asSaved(p), values, photos: photosLeft(), asked: writes.length > 0, writes, sizes: newSizesLeft(sizes) })
      draft.forget()
      say({ conflict: null })
      await sendPhotos(p.id)
      return savedRef.current
    } catch (err) {
      if (isApiError(err) && err.status !== 0) draft.dropAttempt(attempt)
      if (isApiError(err) && (err.status === 422 || err.status === 409)) {
        if (err.type === 'SKU_CONFLICT') {
          const found = await whoHas(sku)
          say({ conflict: found })
          // It went through the first time: the product is shown, not a SKU to change.
          if (found?.mine) return null
        }
        const { fields, unmapped } = mapCreateErrors(err, values)
        if (Object.keys(fields).length) refuse(fields)
        if (unmapped || !Object.keys(fields).length) say({ formError: err })
      } else {
        say({ formError: err })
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
      show({ kind: 'checking' })
      await waitForImageChecks(s.product.id)
    }
    const { send } = planGenerate([s.product], s.writes.map((w) => w.marketplace), () => ({}), (_, m) => s.writes.find((w) => w.marketplace === m)!.key)
    show({ kind: 'drafts', done: 0, total: send.length })
    const out = await generateMany(send, (done) => show({ kind: 'drafts', done, total: send.length }))
    // "Already has a listing there" is what an earlier try with a lost answer leaves behind: it is not left to do.
    // The product page finds the run by it: its progress, or why it stopped.
    for (const o of out) if (o.kind === 'accepted' && o.accepted.listing_id) rememberJob(o.accepted.listing_id, o.accepted.job_id)
    const failed = out.flatMap((o) => (o.kind === 'failed' && !(isApiError(o.error) && o.error.type === 'INVALID_STATUS_TRANSITION') ? [o] : []))
    keep({
      ...savedRef.current!,
      writes: failed.map((o) => ({ marketplace: o.item.marketplace, key: isApiError(o.error) && o.error.type === 'IDEMPOTENCY_KEY_REUSED' ? newIdempotencyKey() : o.item.key })),
    })
    say({ writeErrors: Object.fromEntries(failed.map((o) => [o.item.marketplace, o.message])) })
    invalidateListingWork(qc, keys, out.flatMap((o) => (o.kind === 'accepted' && o.accepted.listing_id ? [o.accepted.listing_id] : [])))
    return out
  }

  const outcome = (written: ItemOutcome[]): SaveOutcome => {
    const s = savedRef.current!
    return { product: s.product, written, sizesLeft: sizesOpen(s.sizes), unfinished: s.writes.length > 0 || lost.length > 0 || photosLeft().length > 0 }
  }

  const run = async (kind: 'save' | 'write', work: () => Promise<SaveOutcome | null>): Promise<SaveOutcome | null> => {
    if (running.current || follow) return null
    running.current = true
    setBusy(kind)
    const job = startSave(tenantId, { kind, photos: photos.kept, values, saved: savedRef.current })
    own.current = job
    let out: SaveOutcome | null = null
    try {
      // It goes on when the form closes, and still needs to know which photos went up.
      out = await photos.kept.during(work())
      return out
    } finally {
      own.current = null
      running.current = false
      setBusy(null)
      setPhase(null)
      job.end({ saved: savedRef.current, said: saidRef.current, out })
    }
  }

  return {
    /** The product exists. Its answers are locked from here on. */
    saved: followed ? followed.saved : saved,
    /** Read at the moment of leaving, when the state of the last render may be old. */
    isSaved: () => savedRef.current !== null,
    busy: follow ? follow.kind : busy,
    phase: followed ? followed.phase : phase,
    formError: said.formError,
    conflict: said.conflict,
    clearConflict: () => say({ conflict: null }),
    writeErrors: said.writeErrors,
    /** The restored save is being read again: what is left is not known yet. */
    rechecking,

    /** Save the product, its photos and its sizes. Writes nothing, so nothing is paid. `sizes` false: they wait for the other page. */
    save: ({ sizes = true }: { sizes?: boolean } = {}) =>
      run('save', async () => {
        if (!(await ensureSaved(false))) return null
        if (sizes) await addSizes(false)
        return outcome([])
      }),

    /** Save if needed, send what did not go up, then ask for the listings that are still to write. */
    saveAndWrite: () =>
      run('write', async () => {
        const was = savedRef.current
        const s = await ensureSaved(true)
        if (!s) return null
        if (was) {
          // Pressed again after the save: the photos that failed go first, so the listing can use them.
          await sendPhotos(s.product.id)
          // Saved without asking for a listing: with sizes left, this press is for them only.
          const writes = !was.asked && was.product.category && !sizesOpen(was.sizes) ? newWrites() : []
          if (writes.length) keep({ ...savedRef.current!, asked: true, writes })
        }
        say({ writeErrors: {} })
        const waiting = sizesOpen(savedRef.current!.sizes)
        await addSizes(!!was)
        // Never a listing while a size may still come: the server would refuse the size after it.
        if (sizesOpen(savedRef.current!.sizes) || (waiting && left())) return outcome([])
        if (waiting && was && !was.asked) return outcome([])
        return outcome(await write())
      }),

    /** The person goes on without the sizes that were not added. First that is noted, then the listing is asked for. */
    writeAnyway: () =>
      run('write', async () => {
        const s = savedRef.current!
        if (!sizesOpen(s.sizes) || s.sizes.job) return null
        keep({ ...s, sizes: { ...s.sizes, closed: true }, ...(s.asked ? {} : { asked: true, writes: newWrites() }) })
        say({ writeErrors: {} })
        return outcome(await write())
      }),

    /** The lost answer's product is this one: go on with it. Its missing photos go up now. */
    continueWith: (p: Product) =>
      run('save', async () => {
        const hasFront = p.image_details ? p.image_details.some((d) => d.slot === 'main') : true
        say({ conflict: null, formError: null })
        keep({ product: asSaved(p), values, photos: photosLeft(), asked: false, writes: [], sizes: newSizesLeft(sizesOf(values)) })
        draft.forget()
        await sendPhotos(p.id, { keepFront: hasFront })
        await addSizes(false)
        return outcome([])
      }),

    /** The person moves on: what is left is not asked for again here. */
    letGo: () => {
      if (mine) writeUnfinished(tenantId, null)
    },
  }
}

export type GuidedSave = ReturnType<typeof useGuidedSave>
