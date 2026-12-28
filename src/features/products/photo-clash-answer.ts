/**
 * Sending the answer to an open clash (./photo-clash.ts): keep the photo, or change the Colour.
 *
 * The product is read first, each time. The question may be answered already: in another tab, or by a request
 * whose answer was lost. Then nothing is sent, and the caller goes on from the product as it is. Photo reads
 * change the product too, so a Colour change that meets a newer version reads it again and tries once more.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { isApiError, isNotFound } from '@/api/errors'
import { isStaleVersion } from '@/api/etag'
import { startWork } from '@/api/work'
import { useKeys } from '@/lib/query-keys'
import { fetchProduct, keepPhoto, patchProduct, showEdited, type ProductDetail } from './api'
import { sameClash, storedClashes, type PhotoClash } from './photo-clash'

export type ClashAnswer = { kind: 'keep' } | { kind: 'colour'; colour: string }

/** Each request goes through this: it stops after a switch of brand, and may have a time limit. */
type Send = <T>(step: () => Promise<T>) => Promise<T>

/**
 * The product as this left it; after a keep, as it was read just before. `key`: the same one for the same
 * question, so a keep sent again is one keep.
 */
export async function sendClashAnswer(productId: string, clash: PhotoClash, answer: ClashAnswer, { send, key }: { send: Send; key: string }): Promise<ProductDetail> {
  for (let again = false; ; again = true) {
    const now = await send(() => fetchProduct(productId))
    if (!storedClashes(now).some((c) => sameClash(c, clash))) return now
    try {
      if (answer.kind === 'colour') return await send(() => patchProduct(productId, { attributes: { color: answer.colour } }, now.etag))
      await send(() => keepPhoto(clash.imageId, key))
      return now
    } catch (err) {
      // The photo is gone, or it asks nothing any more: there is nothing left to answer.
      if (answer.kind === 'keep' && (isNotFound(err) || (isApiError(err) && err.type === 'INVALID_STATUS_TRANSITION'))) return now
      if (again || answer.kind !== 'colour' || !isStaleVersion(err)) throw err
    }
  }
}

/** The answer on the product page: the page then shows the product as it is now. Nothing is written by it. */
export function useClashAnswer(productId: string) {
  const keys = useKeys()
  const qc = useQueryClient()
  return useMutation({
    meta: { toast: false },
    mutationFn: ({ clash, answer, key }: { clash: PhotoClash; answer: ClashAnswer; key: string }) => sendClashAnswer(productId, clash, answer, { send: startWork().send, key }),
    onSuccess: (product, { answer }) => {
      if (answer.kind === 'colour') showEdited(qc, keys, product, { attributes: { color: answer.colour } })
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.products.detail(productId) }),
  })
}
