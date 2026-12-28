import { marketplaceNames } from '@/features/products/needs'
import type { Marketplace } from './catalog-model'
import { sizeList } from '@/features/analytics-images/images/photo-views'
import type { SizesLeft, WriteLeft } from './guided-draft'
import { photoErrorText, photoRef, refName, type PendingImage, type PhotoRef } from './new-images-model'

/** The sizes that are not on the product, and why. `typed`: it has a type. */
export function sizesLine(s: SizesLeft, typed: boolean): string {
  const [n, names] = [s.left.length, sizeList(s.left)]
  if (s.closed) return `${n === 1 ? 'Size' : 'Sizes'} ${names} ${n === 1 ? 'was' : 'were'} left out.`
  const count = `${n} ${n === 1 ? 'size' : 'sizes'}`
  if (!typed) return `${count} ${n === 1 ? 'waits' : 'wait'} for a type: ${names}. Choose the type on the product page, then come back here to add ${n === 1 ? 'it' : 'them'}.`
  if (s.job) return `${count} ${n === 1 ? 'is' : 'are'} still being added: ${names}. You can close this page and come back.`
  const why = [...new Set([s.reason, ...s.left.map((z) => s.why[z])].filter(Boolean))]
  return [`${count} ${n === 1 ? 'is' : 'are'} not added yet: ${names}.`, ...why].join(' ')
}

/** The photos, sizes and listings still to do, one line each. Empty when all is done. */
export function leftToDo({
  images,
  lost,
  sizes,
  typed,
  writes,
  writeErrors,
  asks = false,
  cannotWrite,
}: {
  images: readonly PendingImage[]
  lost: readonly PhotoRef[]
  sizes: SizesLeft | null
  /** The saved product has a type. */
  typed: boolean
  writes: readonly WriteLeft[]
  writeErrors: Partial<Record<Marketplace, string>>
  /** The question about the photo waits for its answer. */
  asks?: boolean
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
  if (sizes) out.push(sizesLine(sizes, typed))
  // The listing is asked for after the sizes, so it did not fail: it waits.
  if (sizes && !sizes.closed) {
    if (writes.length) out.push('Kuinn writes once the sizes are added.')
  } else if (writes.length && asks) {
    out.push('Kuinn writes once you answer the question about the photo.')
  } else if (writes.length) {
    const why = cannotWrite ? [cannotWrite] : [...new Set(writes.map((w) => writeErrors[w.marketplace]).filter(Boolean))]
    out.push([`Writing did not start for ${marketplaceNames(writes.map((w) => w.marketplace))}.`, ...why].join(' '))
  }
  return out
}
