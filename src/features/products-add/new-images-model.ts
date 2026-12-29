/** Photos picked for a product that is not saved yet (see ./new-images.tsx, ./kept-photos.ts and ./use-guided-photos.ts). */
import { describeError, isApiError } from '@/api/errors'
import { newIdempotencyKey } from '@/api/idempotency'
import { IMAGE_FILES_LINE, imageLabel, photoSlotOf, validateImageFile, type ImageRole, type ImageSlot, type Marketplace } from '@/features/analytics-images/images/report'
import { marketplaceNames } from '@/features/products/needs'
import type { KeptCheck } from './photo-draft'

export type PendingStage =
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
  /** The person kept this photo when the check on the form asked about it (./photo-draft.ts). It goes with the photo. */
  kept?: KeptCheck
}

/** Where a photo goes: a tile (Front, Back, Close-up, Size chart), or one kind of "More photos". */
export interface PhotoPlace {
  slot: ImageSlot
  role: ImageRole | null
}

/** A chosen file that was not added, and why. It is never a photo of the product. */
export interface LeftOutFile extends PhotoPlace {
  name: string
  reason: string
}

/** How many photos the add form takes. The backend checks at most 20 photos of a brand at once. */
export const MAX_PHOTOS = 20

export function newPendingImage(file: File, slot: ImageSlot, role: ImageRole | null = null): PendingImage {
  return {
    localId: newIdempotencyKey(),
    file,
    previewUrl: URL.createObjectURL(file),
    slot,
    role: slot === 'secondary' ? role : null,
    multipartKey: newIdempotencyKey(),
    stage: { kind: 'queued' },
  }
}

/** Front, Back, Close-up and Size chart hold one photo each. */
export const holdsOne = (p: PhotoPlace) => photoSlotOf(p.slot, p.role) !== null
export const samePlace = (a: PhotoPlace, b: PhotoPlace) => a.slot === b.slot && a.role === b.role
const sameFile = (a: File, b: File) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified

/**
 * Which of the files dropped on one place may be added, and which are left out and why: a wrong type
 * or size, a photo already chosen, more than one on a tile, more than the product holds.
 */
export function sortFiles(list: readonly PendingImage[], files: readonly File[], place: PhotoPlace): { take: File[]; left: LeftOutFile[] } {
  const take: File[] = []
  const left: LeftOutFile[] = []
  const one = holdsOne(place)
  const others = one ? list.filter((i) => !samePlace(i, place)).length : list.length
  for (const file of files) {
    const again = list.find((i) => sameFile(i.file, file))
    const reason =
      validateImageFile(file) ??
      (again
        ? `It is already added as ${imageLabel(again.slot, again.role)}.`
        : take.some((t) => sameFile(t, file))
          ? 'It was chosen twice, so it is added once.'
          : one && take.length
            ? 'This place holds one photo. Add the others under More photos.'
            : others + take.length >= MAX_PHOTOS
              ? `You can add ${MAX_PHOTOS} photos here, and more on the product page later.`
              : null)
    if (reason) left.push({ ...place, name: file.name, reason })
    else take.push(file)
  }
  return { take, left }
}

/** The left-out files as lines, one per reason, each naming its files. */
export function leftOutLines(left: readonly LeftOutFile[]): string[] {
  const by = new Map<string, string[]>()
  for (const f of left) by.set(f.reason, [...(by.get(f.reason) ?? []), f.name])
  return [...by].map(([reason, names]) => `${names.join(', ')} ${names.length === 1 ? 'was' : 'were'} not added. ${reason}`)
}

/**
 * The photos after adding `added`: a new photo in a tile replaces the tile's old one, "More photos" keep
 * adding. Only checked files come here, so a bad file never pushes a good photo out. `dropped` are the
 * replaced ones.
 */
export function placePending(list: readonly PendingImage[], added: readonly PendingImage[]): { next: PendingImage[]; dropped: PendingImage[] } {
  const dropped = list.filter((old) => holdsOne(old) && added.some((a) => samePlace(a, old)))
  return { next: [...list.filter((i) => !dropped.includes(i)), ...added], dropped }
}

/** Feedback 7: the checklist view a pending photo fills (a plain secondary fills none). */
export function pendingView(img: PhotoPlace): string | null {
  if (img.slot === 'lifestyle' || img.slot === 'packaging_label') return img.slot
  return photoSlotOf(img.slot, img.role)
}

/** The views the chosen photos fill. */
export function filledViews(images: readonly PendingImage[]): Set<string> {
  return new Set(images.map(pendingView).filter((v): v is string => !!v))
}

/** A photo by its place and file name: what is remembered of it when the file itself is gone. */
export interface PhotoRef extends PhotoPlace {
  name: string
}

export const photoRef = (img: Pick<PendingImage, 'slot' | 'role' | 'file'>): PhotoRef => ({ slot: img.slot, role: img.role, name: img.file.name })
/** What a photo is called in a sentence: its tile, or the file's own name under "More photos". */
export const refName = (r: PhotoRef) => (holdsOne(r) ? imageLabel(r.slot, r.role) : r.name)

/** The remembered photos nobody has added again yet: a tile by its place, another photo by its file name. */
export const stillLost = (lost: readonly PhotoRef[], images: readonly PendingImage[]): PhotoRef[] =>
  lost.filter((l) => !images.some((i) => samePlace(i, l) && (holdsOne(l) || i.file.name === l.name)))

/** Sending a photo ran past the time limit. */
export class PhotoTooSlow extends Error {}

export const PHOTOS_BUSY = 'Kuinn is still checking other photos. Try again in a minute.'

/** Why a photo did not go up. A 429 here is the brand's limit of photo checks at once. */
export function photoErrorText(error: unknown): string {
  if (error instanceof PhotoTooSlow) return 'Sending it took too long. Check your connection and try again.'
  if (isApiError(error) && error.status === 429) return PHOTOS_BUSY
  return describeError(error)
}

/** The files line under the tiles. It names a marketplace, and its background rule, only when it is ticked. */
export function photoRulesText(sellOn: readonly Marketplace[]): string {
  const rules = sellOn.length ? ` Kuinn checks them against the rules of ${marketplaceNames(sellOn)} after you save.` : ''
  const white = sellOn.includes('amazon') ? ' Amazon wants a white background on the front photo. Another background does not stop the save.' : ''
  return `${IMAGE_FILES_LINE}.${rules}${white}`
}
