/**
 * Saving a product from the add form, and everything that follows: the product once, then its photos, then its
 * sizes (./add-sizes.ts), then, only when the person pressed the button that writes, one POST /listings/generate
 * per marketplace. The listing waits until every size is added or left out: once it is asked for, the server takes
 * no more sizes.
 *
 * The product is made once. The moment the server answers, what is left is written down
 * (./guided-draft.ts `UnfinishedSave`), so a reload, a lost answer or a failed photo never leads to a second
 * product, and a listing asked for again goes out under the same request key. Each later step changes only its
 * own part of that note (`change`). A request with no answer in time counts as a lost answer (./in-time.ts). Nothing here runs by itself:
 * writing costs money, so it starts from `saveAndWrite` only. On opening, a save left unfinished is only read
 * again, to drop what was done elsewhere since, and sizes that were being added are followed to their end.
 *
 * Before a listing is asked for, the photo and the answers must agree (@/features/products/photo-clash.ts). While
 * they clash the listings stay noted as left to write, and `clash` is the question. Its answer goes on to the
 * writing by itself (`answerClash`, `changePhoto`): the person already pressed the button that writes. The question
 * is never kept here: the product says it, also after a reload or a switch of brand.
 *
 * A save goes on when its form is left (./running-save.ts). A form opened meanwhile only follows it (`follow`),
 * and is opened anew with what it ended with (`end`).
 *
 * A save belongs to the brand and person it began with (`Work`, @/api/work). After a switch nothing more is sent;
 * what is left stays in the note of that brand, and the page of the next brand is told nothing about it.
 */
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api, unwrap } from '@/api/client'
import { describeError, isApiError, isNotFound, isPhotoClash } from '@/api/errors'
import { newIdempotencyKey } from '@/api/idempotency'
import { getSession } from '@/api/session'
import { startWork, type Work } from '@/api/work'
import { fetchListingsPage, invalidateListingWork } from '@/features/listings/api'
import { rememberJob } from '@/features/listings/job-memory'
import { fetchProduct, removePhoto } from '@/features/products/api'
import { bodyErrorKey } from '@/features/products/intake-model'
import { matchFailed, matchMayCome, openClash, photosSettled, sameClash, storedClash, type PhotoClash } from '@/features/products/photo-clash'
import { sendClashAnswer, type ClashAnswer } from '@/features/products/photo-clash-answer'
import { SKU_PATTERN } from '@/features/products/schema'
import { useKeys } from '@/lib/query-keys'
import { useAllProducts } from './catalog'
import type { Marketplace, Product } from './catalog-model'
import { generateMany, generateOne, planGenerate, type ItemOutcome } from './generate'
import { newSizesLeft, notSent, readSizesResult, sendSizesFile, sizesFile, sizesLacking, sizesOpen, waitForSizes } from './add-sizes'
import { changedSince, changeUnfinished, letGoUnfinished, madeBy, newAttempt, withSaved, writeUnfinished, type NoteChange, type SavedProduct, type SizesLeft, type UnfinishedSave, type WriteLeft } from './guided-draft'
import { errorOrder, mapCreateErrors, toProductCreate, validateGuided, type GuidedErrors, type GuidedValues, type ProductCreateBody } from './guided-model'
import { inTime } from './in-time'
import { holdsOne, photoRef, samePlace, type PhotoRef } from './new-images-model'
import { takenMessage, type SkuAvailability } from './sku-check'
import { fetchTakenSkus } from './sku-batch'
import { sizeRows, sizesOf, takenLine, takenSizes } from './sizes-model'
import { letGoRunning, startSave, type RunningSave, type SaveEnd } from './running-save'
import type { DraftKeeper } from './use-guided-draft'
import type { GuidedPhotos, SendAlone } from './use-guided-photos'

/** What saving is doing right now. */
export type SavePhase = { kind: 'saving' } | { kind: 'images'; done: number; total: number } | { kind: 'sizes'; count: number } | { kind: 'answer' } | { kind: 'checking' } | { kind: 'drafts'; done: number; total: number }

export const phaseText = (p: SavePhase) =>
  p.kind === 'saving'
    ? 'Saving product…'
    : p.kind === 'images'
      ? `Uploading photos ${p.done + 1}/${p.total}…`
      : p.kind === 'sizes'
        ? `Adding ${p.count} ${p.count === 1 ? 'size' : 'sizes'}…`
        : p.kind === 'answer'
          ? 'Saving your answer…'
          : p.kind === 'checking'
            ? 'Checking the photo against your details…'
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
  /** The photo could not be checked against the answers, and writing went on. */
  unchecked: boolean
}

/** What a save says when something is in the way. */
export interface SaveSaid {
  formError: unknown
  conflict: SkuConflict | null
  /** Why a listing did not start, from this visit. */
  writeErrors: Partial<Record<Marketplace, string>>
  /** Answers that were refused, by field. */
  errors: GuidedErrors
  /** The photo and the answers do not agree: nothing more is written until the person says which is right. */
  clash: PhotoClash | null
  /** Why the last answer to that did not go through. */
  clashError: string | null
}
const NOTHING_SAID: SaveSaid = { formError: null, conflict: null, writeErrors: {}, errors: {}, clash: null, clashError: null }

/** How long the save waits for the last SKU check before it goes ahead (the create still refuses a taken SKU). */
const SKU_CHECK_WAIT_MS = 2500

/** Whether the SKU is free, taken, or not known because the check is slow or failed. */
async function checkSku(sku: string): Promise<{ kind: 'free' | 'unknown' } | { kind: 'taken'; by: SkuAvailability }> {
  if (!SKU_PATTERN.test(sku)) return { kind: 'unknown' }
  try {
    const found = await inTime(() => unwrap(api.GET('/skus/availability', { params: { query: { sku } } })), SKU_CHECK_WAIT_MS)
    return found.available ? { kind: 'free' } : { kind: 'taken', by: found }
  } catch {
    return { kind: 'unknown' }
  }
}

/** The first size whose SKU another product has, as a line; null when all are free, or the check is slow or failed. */
async function checkSizeSkus(sku: string, sizes: readonly string[]): Promise<string | null> {
  if (!sizes.length) return null
  try {
    return takenLine(takenSizes(sku, sizes, await inTime(() => fetchTakenSkus(sizeRows(sku, sizes).map((r) => r.sku)), SKU_CHECK_WAIT_MS)))
  } catch {
    return null
  }
}

/** For the upload checks and the photo match together. */
export const PHOTO_CHECK_LIMIT_MS = 30_000
const PHOTO_CHECK_EVERY_MS = 1500

/**
 * Waits until no photo check of the product is running, and until its front photo was looked at beside the
 * answers, so a clash is asked about before anything is written. Never longer than the limit, and one failed read
 * does not end the wait. Returns the product as it was last read; null when it never could be. `off`: stop looking.
 * `sent`: photos went up just now, so a product that shows none yet is read again.
 */
export async function waitForImageChecks<P extends Pick<Product, 'image_details'>>(
  productId: string,
  read: (id: string) => Promise<P>,
  off: () => boolean = () => false,
  sent = true,
): Promise<P | null> {
  const until = Date.now() + PHOTO_CHECK_LIMIT_MS
  let last: P | null = null
  let looked = false
  while (!off() && Date.now() < until) {
    const product = await inTime(() => read(productId), until - Date.now()).catch(() => null)
    last = product ?? last
    if (product && !sent && !product.image_details?.length) return product
    if (product && photosSettled(product)) {
      // The match starts a moment after the checks end: one more look before it counts as not coming.
      if (looked || !matchMayCome(product)) return product
      looked = true
    }
    await new Promise((r) => setTimeout(r, PHOTO_CHECK_EVERY_MS))
  }
  return last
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
  /** One key for one question, so an answer sent again is one answer. */
  const clashKey = useRef<{ clash: PhotoClash; key: string } | null>(null)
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

  /** The note is this person's, also when the save ends after their session. */
  const [person] = useState(() => getSession().userId)

  /** The person moves on: what is left is not asked for again here, and nothing of this product is written from here any more. */
  const letGo = () => {
    const id = savedRef.current?.product.id
    if (!id) return
    if (mine) letGoUnfinished(tenantId, id, person)
    letGoRunning(tenantId, id)
  }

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
  const remember = (note: UnfinishedSave) => {
    savedRef.current = note
    setSaved(note)
    own.current?.tell({ saved: note })
  }
  /** The product exists now: its note begins. */
  const begin = (note: UnfinishedSave) => {
    remember(note)
    if (mine) writeUnfinished(tenantId, note, person)
  }
  /** Change these fields of the note. Another page may have changed the rest, so what is stored counts, and this form remembers that. */
  const change = (to: NoteChange) => {
    const was = savedRef.current!
    remember((mine && changeUnfinished(tenantId, was.product.id, to, person)) || { ...was, ...to(was) })
  }

  const photoPhase = (done: number, total: number) => show({ kind: 'images', done, total })
  const photosLeft = (): PhotoRef[] => photos.current().filter((i) => i.stage.kind !== 'done').map(photoRef)
  /** The product exists: its photos go up, and what is left is noted here too, for a form that closed meanwhile. */
  const sendPhotos = async (id: string, session: Work, how: { keepFront?: boolean } = {}) => {
    await photos.join(id, session, { ...how, onProgress: photoPhase })
    notePhotos()
  }
  const notePhotos = () => {
    const left = [...photos.kept.read().lost, ...photosLeft()]
    change(() => ({ photos: left }))
  }
  /** A photo sent on its own after the save. This form stays open to the person, and one opened meanwhile waits for it. */
  const sendAlone: SendAlone = async (work) => {
    if (!savedRef.current) return work()
    const job = startSave(tenantId, { kind: 'save', photos: photos.kept, values, saved: savedRef.current })
    try {
      // The form may close meanwhile: the photos stay until what is left of them is noted.
      await photos.kept.during(work((done, total) => job.tell({ phase: { kind: 'images', done, total } })).then(notePhotos))
    } finally {
      job.end({ saved: savedRef.current, said: saidRef.current, out: null })
    }
    // It may be the photo that was asked about.
    if (saidRef.current.clash) void look()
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
    if (JSON.stringify(left) !== JSON.stringify(s.photos)) change(() => ({ photos: left }))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `lostKey` stands for `lost`; `change` only stores.
  }, [photos.images, lostKey, rechecking])

  /** What became of the sizes. Never of ones that were closed, or added on the other page, meanwhile. */
  const keepSizes = (sizes: SizesLeft | null) => change((now) => (sizesOpen(now.sizes) ? { sizes } : {}))

  /** What was done since on the product: the change it makes to the note, and the photos it has. Throws when the product cannot be read. */
  const lookAgain = async (): Promise<{ change: NoteChange; has: NonNullable<Product['image_details']>; clash: PhotoClash | null }> => {
    const s = savedRef.current!
    const open = sizesOpen(s.sizes)
    const [product, listings, all] = await Promise.allSettled([
      inTime(() => fetchProduct(s.product.id)),
      s.writes.length || open || !s.asked ? inTime(() => fetchListingsPage({ productId: s.product.id }, undefined)) : Promise.resolve(null),
      open ? inTime(() => products.refetch()) : Promise.resolve(null),
    ])
    if (product.status === 'rejected') throw product.reason
    const p = product.value
    const started = (listings.status === 'fulfilled' ? (listings.value?.data ?? []) : []).filter((l) => l.status !== 'created')
    const variants = (all.status === 'fulfilled' ? (all.value?.data?.rows ?? []) : []).filter((x) => x.parent_product_id === p.id)
    return {
      has: p.image_details ?? [],
      clash: openClash(p),
      change: (now) => {
        // The type that was chosen meanwhile may have no sizes at all.
        const left = sizesOpen(now.sizes) ? sizesLacking(now.sizes.left, p, variants) : []
        return {
          product: asSaved(p),
          values: withSaved(now.values, p),
          // A listing asked for on the product page is not offered again here, and leaves the open sizes out.
          asked: now.asked || started.length > 0,
          writes: now.writes.filter((w) => !started.some((l) => l.marketplace === w.marketplace)),
          ...(sizesOpen(now.sizes) ? { sizes: left.length ? { ...now.sizes, left, closed: started.length > 0 } : null } : {}),
        }
      },
    }
  }

  /** Follow the job that adds the sizes, and note what it left. */
  const followSizes = async (session: Work) => {
    const s = savedRef.current!
    if (!sizesOpen(s.sizes) || !s.sizes.job) return
    show({ kind: 'sizes', count: s.sizes.left.length })
    // After a switch the job would be asked for in the next brand, which does not know it.
    const off = () => left() || session.isOver()
    const job = await waitForSizes(s.sizes.job.jobId, off)
    if (off() || job === 'running') return
    try {
      keepSizes(job === 'unknown' ? { ...s.sizes, job: null, file: null } : await readSizesResult(s.product, s.sizes))
    } catch {
      // The job ended, but its rows could not be read: the next press reads them.
    }
    void qc.invalidateQueries({ queryKey: keys.products.all() })
  }

  /** Add the sizes that are left. `again`: not the first try, so what the server has now is read first. */
  const addSizes = async (session: Work, again: boolean) => {
    if (!sizesOpen(savedRef.current!.sizes) || session.isOver()) return
    show({ kind: 'sizes', count: savedRef.current!.sizes!.left.length })
    if (again && !savedRef.current!.sizes!.job) {
      try {
        change((await lookAgain()).change)
      } catch (err) {
        const { sizes: open } = savedRef.current!
        return open ? keepSizes(notSent(open, err)) : undefined
      }
    }
    const { product, values: answers, sizes } = savedRef.current!
    // A size takes its product's type: with none, the sizes wait.
    if (!sizesOpen(sizes) || !product.category || left() || session.isOver()) return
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
    await followSizes(session)
  }

  /** Sizes that were being added when the page went away: only looked at, so nothing is sent or paid. */
  const goOnFollowing = () => {
    const { sizes } = savedRef.current!
    if (!sizesOpen(sizes) || !sizes.job) return false
    void run('save', async (session) => {
      await followSizes(session)
      return null
    })
    return true
  }

  /** A question only while a listing waits for its answer: a save that wrote nothing asks nothing. */
  const ask = (clash: PhotoClash | null) => {
    const waits = savedRef.current!.writes.length > 0 ? clash : null
    const was = saidRef.current.clash
    say({ clash: waits, ...(waits && was && sameClash(waits, was) ? {} : { clashError: null }) })
  }

  /** The type, sizes and listings may have changed on the product page, and its question may be answered. A save that runs reads them itself. */
  const look = async () => {
    if (running.current) return
    const now = await lookAgain().catch(() => null)
    if (!now || gone.current || running.current) return
    change(now.change)
    ask(now.clash)
  }

  // Opened with an unfinished save: read what was done since, on the product page or by a request whose answer was lost.
  useEffect(() => {
    if (!restored) return
    let off = false
    photos.belongTo(restored.product.id)
    if (end) {
      // It has just ended in this tab. Its photos are still here; only the ones that are not are asked for.
      photos.kept.setLost(restored.photos)
      if (!goOnFollowing()) void look()
      return
    }
    void (async () => {
      const now = await lookAgain().catch((err: unknown) => (isNotFound(err) ? null : { change: () => ({}), has: [], clash: null }))
      if (off) return
      if (now) {
        change((note) => ({ ...now.change(note), photos: note.photos.filter((p) => !(holdsOne(p) && now.has.some((d) => samePlace(p, { slot: d.slot, role: d.role ?? null })))) }))
        // Reading it again showed which photos the product still misses.
        photos.kept.setLost(savedRef.current!.photos)
        ask(now.clash)
      }
      const { photos: left, writes, sizes } = savedRef.current!
      if (!now || (!left.length && !writes.length && !sizes)) {
        letGo()
        return onFinishedElsewhere()
      }
      setRechecking(false)
      goOnFollowing()
    })()
    return () => {
      off = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for what was read on opening.
  }, [])

  // Waiting for a type or an answer: one given in another tab counts once the person is back in this one.
  const waits = !!saved && (!saved.product.category || said.clash !== null)
  useEffect(() => {
    if (!waits) return
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `look` only reads and stores what is saved now.
  }, [waits])

  /** A create that is too slow is a lost answer: the next press finds its product, and offers "Continue with it". */
  const create = async (body: ProductCreateBody): Promise<Product> => {
    try {
      const p = await inTime((signal) => unwrap(api.POST('/products', { body, signal })))
      void qc.invalidateQueries({ queryKey: keys.products.list() })
      return p
    } catch (err) {
      if (isApiError(err) && err.status === 0) void qc.invalidateQueries({ queryKey: keys.products.list() })
      throw err
    }
  }

  /** The product that has the SKU now, and whether a try of this form made it. */
  const whoHas = async (sku: string): Promise<SkuConflict | null> => {
    const fresh = await inTime(() => products.refetch()).catch(() => null)
    const product = fresh?.data?.rows.find((p) => p.sku === sku)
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
      if (!off && found?.mine) say({ conflict: found, formError: null })
    })
    return () => {
      off = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for what was read on opening.
  }, [])

  const newWrites = (): WriteLeft[] => (mayWrite ? listOn.map((marketplace) => ({ marketplace, key: newIdempotencyKey() })) : [])

  /** Validate and create the product once; later presses reuse it. */
  const ensureSaved = async (session: Work, write: boolean): Promise<UnfinishedSave | null> => {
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
    const sizeTaken = await session.send(() => checkSizeSkus(sku, sizes))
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
        p = await session.send(() => create(toProductCreate(values, uploads)))
      } catch (err) {
        // The staged photo could not be attached (expired or missing in the store): save the product without it, and
        // upload it the usual way right after.
        const imageRefused = uploads && isApiError(err) && (err.status === 404 || (err.status === 422 && err.details.some((d) => bodyErrorKey(d.loc) === 'images')))
        if (!imageRefused) throw err
        photos.unstage()
        p = await session.send(() => create(toProductCreate(values)))
      }
      // First what is left, then the draft goes: a crash between the two never loses the product.
      const writes = write && p.category ? newWrites() : []
      begin({ product: asSaved(p), values, photos: photosLeft(), asked: writes.length > 0, writes, sizes: newSizesLeft(sizes) })
      draft.forget()
      say({ conflict: null })
      await sendPhotos(p.id, session)
      return savedRef.current
    } catch (err) {
      if (isApiError(err) && err.status !== 0) draft.dropAttempt(attempt)
      if (isApiError(err) && (err.status === 422 || err.status === 409)) {
        if (err.type === 'SKU_CONFLICT' && !session.isOver()) {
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

  /**
   * Ask for the listings that are still to write, each under its own kept key. `again`: the product was there
   * before this press, so it may have photos that this form does not hold.
   */
  const write = async (session: Work, again: boolean): Promise<SaveOutcome> => {
    const s = savedRef.current!
    if (!s.writes.length || !mayWrite) return outcome([])
    let unchecked = false
    // Kuinn reads photos once their check has prepared them, and nothing is written over a photo that clashes with
    // the answers: wait for both (briefly).
    const sent = photos.current().some((i) => i.stage.kind === 'done')
    if (sent || again) {
      show({ kind: 'checking' })
      const product = await waitForImageChecks(s.product.id, fetchProduct, session.isOver, sent)
      if (!session.isOver()) {
        ask(openClash(product))
        if (saidRef.current.clash) return outcome([])
        unchecked = matchFailed(product)
      }
    }
    const { send } = planGenerate([s.product], s.writes.map((w) => w.marketplace), () => ({}), (_, m) => s.writes.find((w) => w.marketplace === m)!.key)
    show({ kind: 'drafts', done: 0, total: send.length })
    const out = await session.send(() =>
      generateMany(
        send,
        (done) => show({ kind: 'drafts', done, total: send.length }),
        (item) => inTime(() => generateOne(item)),
      ),
    )
    // "Already has a listing there" is what an earlier try with a lost answer leaves behind: it is not left to do.
    // The product page finds the run by it: its progress, or why it stopped.
    for (const o of out) if (o.kind === 'accepted' && o.accepted.listing_id) rememberJob(o.accepted.listing_id, o.accepted.job_id)
    const failed = out.flatMap((o) => (o.kind === 'failed' && !(isApiError(o.error) && o.error.type === 'INVALID_STATUS_TRANSITION') ? [o] : []))
    const writes = failed.map((o) => ({ marketplace: o.item.marketplace, key: isApiError(o.error) && o.error.type === 'IDEMPOTENCY_KEY_REUSED' ? newIdempotencyKey() : o.item.key }))
    change(() => ({ writes }))
    say({ writeErrors: Object.fromEntries(failed.map((o) => [o.item.marketplace, o.message])) })
    invalidateListingWork(qc, keys, out.flatMap((o) => (o.kind === 'accepted' && o.accepted.listing_id ? [o.accepted.listing_id] : [])))
    // The server saw a clash that ended its check after the wait here, or could not check a changed name: its question is on the product now.
    if (failed.some((o) => isPhotoClash(o.error))) ask(await session.send(() => inTime(() => fetchProduct(s.product.id))).then(storedClash, () => null))
    return outcome(out, unchecked)
  }

  const outcome = (written: ItemOutcome[], unchecked = false): SaveOutcome => {
    const s = savedRef.current!
    return { product: s.product, written, unchecked, sizesLeft: sizesOpen(s.sizes), unfinished: s.writes.length > 0 || lost.length > 0 || photosLeft().length > 0 }
  }

  const run = async (kind: 'save' | 'write', work: (session: Work) => Promise<SaveOutcome | null>): Promise<SaveOutcome | null> => {
    if (running.current || follow) return null
    running.current = true
    setBusy(kind)
    const job = startSave(tenantId, { kind, photos: photos.kept, values, saved: savedRef.current })
    own.current = job
    let out: SaveOutcome | null = null
    const session = startWork()
    try {
      // It goes on when the form closes, and still needs to know which photos went up.
      out = await photos.kept.during(work(session))
      return session.isOver() ? null : out
    } catch (err) {
      // Stopped by a switch: what is left is in the note.
      if (!session.isOver()) throw err
      return null
    } finally {
      own.current = null
      running.current = false
      setBusy(null)
      setPhase(null)
      job.end({ saved: savedRef.current, said: saidRef.current, out })
    }
  }

  /**
   * Send what answers the question, then go on to the writing. `send` returns what is wrong, to be said on the
   * question ('' when the page says it already); then nothing is written.
   */
  const answered = (send: (session: Work, clash: PhotoClash) => Promise<string | null>) =>
    run('write', async (session) => {
      const { clash } = saidRef.current
      if (!clash || !savedRef.current) return null
      say({ clashError: null, writeErrors: {} })
      show({ kind: 'answer' })
      try {
        const problem = await send(session, clash)
        if (problem !== null) {
          say({ clashError: problem || null })
          return outcome([])
        }
      } catch (err) {
        if (session.isOver()) throw err
        say({ clashError: describeError(err) })
        return outcome([])
      }
      return write(session, true)
    })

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
    /** What the person must say before anything more is written. */
    clash: said.clash,
    clashError: said.clashError,
    /** The restored save is being read again: what is left is not known yet. */
    rechecking,

    /** Save the product, its photos and its sizes. Writes nothing, so nothing is paid. `sizes` false: they wait for the other page. */
    save: ({ sizes = true }: { sizes?: boolean } = {}) =>
      run('save', async (session) => {
        if (!(await ensureSaved(session, false))) return null
        if (sizes) await addSizes(session, false)
        return outcome([])
      }),

    /** Save if needed, send what did not go up, then ask for the listings that are still to write. */
    saveAndWrite: () =>
      run('write', async (session) => {
        const was = savedRef.current
        const s = await ensureSaved(session, true)
        if (!s) return null
        if (was) {
          // Pressed again after the save: the photos that failed go first, so the listing can use them.
          await sendPhotos(s.product.id, session)
          // Saved without asking for a listing: with sizes left, this press is for them only.
          const writes = !was.asked && was.product.category && !sizesOpen(was.sizes) ? newWrites() : []
          if (writes.length) change(() => ({ asked: true, writes }))
        }
        say({ writeErrors: {} })
        const waiting = sizesOpen(savedRef.current!.sizes)
        await addSizes(session, !!was)
        // Never a listing while a size may still come: the server would refuse the size after it.
        if (sizesOpen(savedRef.current!.sizes) || (waiting && left())) return outcome([])
        if (waiting && was && !was.asked) return outcome([])
        return write(session, !!was)
      }),

    /** The person goes on without the sizes that were not added. First that is noted, then the listing is asked for. */
    writeAnyway: () =>
      run('write', async (session) => {
        const s = savedRef.current!
        if (!sizesOpen(s.sizes) || s.sizes.job) return null
        keepSizes({ ...s.sizes, closed: true })
        if (!s.asked) change(() => ({ asked: true, writes: newWrites() }))
        say({ writeErrors: {} })
        return write(session, true)
      }),

    /** The lost answer's product is this one: go on with it. Its missing photos go up now. */
    continueWith: (p: Product) =>
      run('save', async (session) => {
        const hasFront = p.image_details ? p.image_details.some((d) => d.slot === 'main') : true
        say({ conflict: null, formError: null })
        begin({ product: asSaved(p), values, photos: photosLeft(), asked: false, writes: [], sizes: newSizesLeft(sizesOf(values)) })
        draft.forget()
        await sendPhotos(p.id, session, { keepFront: hasFront })
        await addSizes(session, false)
        return outcome([])
      }),

    /** Keep the photo, or change the Colour. */
    answerClash: (answer: ClashAnswer) =>
      answered(async (session, clash) => {
        if (!clashKey.current || !sameClash(clashKey.current.clash, clash)) clashKey.current = { clash, key: newIdempotencyKey() }
        const product = await sendClashAnswer(savedRef.current!.product.id, clash, answer, { send: (step) => session.send(() => inTime(step)), key: clashKey.current.key })
        change((now) => ({ values: withSaved(now.values, product) }))
        void qc.invalidateQueries({ queryKey: keys.products.all() })
        return null
      }),

    /** Another photo in the place of the one that was asked about. */
    changePhoto: (file: File) =>
      answered(async (session, clash) => {
        const problem = await photos.swap(file, clash.slot, clash.role ?? null)
        if (problem) return problem
        await sendPhotos(savedRef.current!.product.id, session)
        // It is named under what is left to do, with its reason.
        if (photos.current().some((i) => i.stage.kind === 'failed' && samePlace(i, { slot: clash.slot, role: clash.role ?? null }))) return ''
        // A new front takes the place of the old one by itself. Elsewhere the old photo stays beside it, and would be asked about again.
        if (clash.slot !== 'main')
          await session.send(() => inTime(() => removePhoto(clash.imageId))).catch((err: unknown) => {
            if (!isNotFound(err)) throw err
          })
        return null
      }),

    letGo,
  }
}

export type GuidedSave = ReturnType<typeof useGuidedSave>
