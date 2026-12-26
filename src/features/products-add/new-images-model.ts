/** Images picked for a product that is not saved yet (see ./new-images.tsx and ./kept-photos.ts). */
import { newIdempotencyKey } from '@/api/idempotency'
import { imageLabel, photoSlotOf, validateImageFile, type ImageRole, type ImageSlot } from '@/features/analytics-images/images/report'

export type PendingStage =
  | { kind: 'invalid'; message: string }
  /** Main image going to the store now. */
  | { kind: 'staging' }
  /** In the store under the minted id; attached by the create. */
  | { kind: 'staged'; productId: string; storageKey: string }
  /** Uploads right after the product is saved. */
  | { kind: 'queued' }
  | { kind: 'uploading' }
  | { kind: 'done' }
  | { kind: 'failed'; error: unknown }

export interface PendingImage {
  localId: string
  file: File
  previewUrl: string
  slot: ImageSlot
  /** SI12: Back or Close-up (secondary slot only). */
  role: ImageRole | null
  /** Idempotency-Key for the after-save upload; reused when it is retried. */
  multipartKey: string
  stage: PendingStage
}

/** Where a photo goes: a tile (Front, Back, Close-up, Size chart), or one kind of "More photos". */
export interface PhotoPlace {
  slot: ImageSlot
  role: ImageRole | null
}

export function newPendingImage(file: File, slot: ImageSlot, role: ImageRole | null = null): PendingImage {
  const problem = validateImageFile(file)
  return {
    localId: newIdempotencyKey(),
    file,
    previewUrl: URL.createObjectURL(file),
    slot,
    role: slot === 'secondary' ? role : null,
    multipartKey: newIdempotencyKey(),
    stage: problem ? { kind: 'invalid', message: problem } : { kind: 'queued' },
  }
}


/**
 * The pending images after adding `added` to one tile: Front, Back, Close-up and Size chart each
 * hold one photo, so a valid new one replaces the tile's old one. "More photos" keep adding.
 * Returns the kept list and the ones dropped (their preview URLs are revoked by the caller).
 */
export function placePending(list: readonly PendingImage[], added: readonly PendingImage[]): { next: PendingImage[]; dropped: PendingImage[] } {
  const single = (i: Pick<PendingImage, 'slot' | 'role'>) => i.slot === 'main' || i.slot === 'size_chart' || (i.slot === 'secondary' && !!i.role)
  const valid = added.filter((a) => a.stage.kind !== 'invalid')
  const replaces = (old: PendingImage) => valid.some((a) => single(a) && a.slot === old.slot && a.role === old.role)
  const dropped = list.filter(replaces)
  const next = [...list.filter((i) => !dropped.includes(i)), ...added].slice(0, 20)
  return { next, dropped }
}

/** Feedback 7: the checklist view a pending photo fills (a plain secondary fills none). */
export function pendingView(img: Pick<PendingImage, 'slot' | 'role'>): string | null {
  if (img.slot === 'lifestyle' || img.slot === 'packaging_label') return img.slot
  return photoSlotOf(img.slot, img.role)
}

/** The views the chosen photos fill (a refused file fills none). */
export function filledViews(images: readonly PendingImage[]): Set<string> {
  return new Set(images.flatMap((i) => (i.stage.kind === 'invalid' ? [] : [pendingView(i)])).filter((v): v is string => !!v))
}

/** Front, Back, Close-up and Size chart hold one photo each. */
export const holdsOne = (p: PhotoPlace) => photoSlotOf(p.slot, p.role) !== null
export const samePlace = (a: PhotoPlace, b: PhotoPlace) => a.slot === b.slot && a.role === b.role

/** A photo by its place and file name: what is remembered of it when the file itself is gone. */
export interface PhotoRef extends PhotoPlace {
  name: string
}

export const photoRef = (img: Pick<PendingImage, 'slot' | 'role' | 'file'>): PhotoRef => ({ slot: img.slot, role: img.role, name: img.file.name })
/** What a photo is called in a sentence: its tile, or the file's own name under "More photos". */
export const refName = (r: PhotoRef) => (holdsOne(r) ? imageLabel(r.slot, r.role) : r.name)

/** The remembered photos nobody has added again yet: a tile by its place, another photo by its file name. */
export const stillLost = (lost: readonly PhotoRef[], images: readonly PendingImage[]): PhotoRef[] =>
  lost.filter((l) => !images.some((i) => i.stage.kind !== 'invalid' && samePlace(i, l) && (holdsOne(l) || i.file.name === l.name)))
