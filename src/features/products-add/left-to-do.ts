import { marketplaceNames } from '@/features/products/needs'
import type { Marketplace } from './catalog-model'
import type { WriteLeft } from './guided-draft'
import { photoErrorText, photoRef, refName, type PendingImage, type PhotoRef } from './new-images-model'

/** The photos and listings still to do, one line each. Empty when all is done. */
export function leftToDo({
  images,
  lost,
  writes,
  writeErrors,
  cannotWrite,
}: {
  images: readonly PendingImage[]
  lost: readonly PhotoRef[]
  writes: readonly WriteLeft[]
  writeErrors: Partial<Record<Marketplace, string>>
  /** Why this person cannot ask for the listing now, when they cannot. */
  cannotWrite?: string
}): string[] {
  const out: string[] = []
  const byReason = new Map<string, string[]>()
  for (const i of images) {
    if (i.stage.kind !== 'failed') continue
    const why = photoErrorText(i.stage.error)
    byReason.set(why, [...(byReason.get(why) ?? []), refName(photoRef(i))])
  }
  for (const [why, names] of byReason) out.push(`${names.length === 1 ? 'This photo is' : 'These photos are'} not added yet: ${names.join(', ')}. ${why}`)
  if (lost.length) out.push(`Add ${lost.length === 1 ? 'this photo' : 'these photos'} again: ${lost.map(refName).join(', ')}.`)
  if (writes.length) {
    const why = cannotWrite ? [cannotWrite] : [...new Set(writes.map((w) => writeErrors[w.marketplace]).filter(Boolean))]
    out.push([`Writing did not start for ${marketplaceNames(writes.map((w) => w.marketplace))}.`, ...why].join(' '))
  }
  return out
}
