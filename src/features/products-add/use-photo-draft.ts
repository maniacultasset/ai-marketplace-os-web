/**
 * Asks the photo check of the add form (./photo-draft.ts) once the person has left the questions it is about, and
 * holds its answer. It needs a photo, a name and a type; with no colour known only the product is asked about.
 * Each photo, colour and type is asked once: what was answered is kept while the page is open, so a colour put back
 * shows its answer at once. A check costs money, so nothing is asked while they still type.
 *
 * Slow, failed, switched off, refused or past a limit are all the same here: no answer, and nothing is said. The
 * check of the saved product asks before anything is written.
 */
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { api, unwrap } from '@/api/client'
import { idempotencyHeader, newIdempotencyKey } from '@/api/idempotency'
import { startWork } from '@/api/work'
import type { PhotoClash } from '@/features/products/photo-clash'
import { useKeys } from '@/lib/query-keys'
import { inTime } from './in-time'
import { CHECK_POLL_MS, CHECK_WAIT_MS, draftClash, productKept, sameColour, sameDetails, typeToCheck, wordsToCheck, type DraftAnswer, type DraftAsk, type KeptCheck } from './photo-draft'

async function askCheck(asked: DraftAsk, formId: string): Promise<DraftAnswer> {
  const work = startWork()
  const until = Date.now() + CHECK_WAIT_MS
  const { storageKey: storage_key, title, category, colour } = asked
  const product_type = wordsToCheck(asked)
  try {
    let check = await inTime(() => unwrap(api.POST('/catalog/photo-checks', { params: { header: idempotencyHeader(newIdempotencyKey()) }, body: { form_id: formId, storage_key, title, category, ...(colour && { colour }), ...(product_type !== null && { product_type }) } })))
    const id = check.check_id
    while (id && check.status === 'queued' && Date.now() < until) {
      await new Promise((r) => setTimeout(r, CHECK_POLL_MS))
      // Another brand is open now: it does not know this check.
      if (work.isOver()) return { asked, check: null }
      // One read that fails does not end the wait.
      check = await inTime(() => unwrap(api.GET('/catalog/photo-checks/{check_id}', { params: { path: { check_id: id } } }))).catch(() => check)
    }
    return { asked, check }
  } catch {
    return { asked, check: null }
  }
}

const isUuid = (id: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)

export function usePhotoDraft({
  front,
  draftId,
  title,
  category,
  productType,
  colour,
  away,
}: {
  /** The Front in the store; null while there is none, or it is still on its way. */
  front: { storageKey: string; kept?: KeptCheck } | null
  draftId: string
  title: string
  category: string
  productType: string
  colour: string
  /** The person is past the photo, the type and the question about the colour, and the product is not saved yet. */
  away: boolean
}): { clash: PhotoClash | null; checkId: string | null; running: boolean } {
  const keys = useKeys()
  // A draft from before it had an id goes by a time: the server wants an id.
  const [ownId] = useState(newIdempotencyKey)
  const asked: DraftAsk | null = front && title.trim() && typeToCheck({ category, productType }) ? { storageKey: front.storageKey, title: title.trim(), category: category.trim(), productType, colour: colour.trim() } : null
  const about = asked && ([asked.storageKey, typeToCheck(asked), sameColour(asked.colour)] as const)
  const kept = !!asked && !!front?.kept && sameDetails(front.kept, asked)
  const answer = useQuery({
    queryKey: [...keys.all(), 'catalog', 'photo-check', ...(about ?? [null, null, null]), asked?.title ?? null] as const,
    queryFn: () => askCheck(asked!, isUuid(draftId) ? draftId : ownId),
    // A kept photo is answered: a new name does not ask about it again.
    enabled: away && asked !== null && !kept,
    // While a new name is typed, and until it is asked about, the question of the old one stays.
    placeholderData: (before: DraftAnswer | undefined) => (before && asked && before.asked.storageKey === asked.storageKey && sameDetails(before.asked, asked) ? before : undefined),
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  return {
    clash: asked && !kept ? draftClash(answer.data, productKept(front?.kept, asked)) : null,
    checkId: answer.data?.check?.check_id ?? null,
    running: away && !kept && answer.isFetching,
  }
}
