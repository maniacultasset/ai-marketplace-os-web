import { PHOTO_CLASH_TEXT } from '@/api/errors'
import { ITEM_ERROR_COPY, statusReasonLabel, type Listing } from '@/features/listings/model'
import { stoppedSend, useFailedRun } from '@/features/listings/stopped-send'

/**
 * Why a listing stands where it does. Writing that was accepted and then stopped (the day's budget ran out while
 * it waited) says only "Writing failed" on the listing itself: when this tab started that run, its own reason is
 * said too. The same for a send that stopped before anything went out.
 */
export function StatusReason({ listing }: { listing: Pick<Listing, 'id' | 'marketplace' | 'status_reason' | 'status_changed_at'> }) {
  const writing = listing.status_reason === 'generation_failed'
  const run = useFailedRun(listing, writing || listing.status_reason === 'publish_failed')
  const unsent = stoppedSend(run, listing.marketplace)
  if (unsent) return <span className="text-[15px] leading-[22px]">{[`${statusReasonLabel(listing.status_reason)}.`, unsent.message, unsent.note].filter(Boolean).join(' ')}</span>
  const error = writing ? run?.error : null
  const said = error?.errors?.[0]?.message
  // Writing stopped because the photo and the details do not agree: the shared words are about an approval.
  const why = error?.error_code === 'IMAGE_NON_COMPLIANT' ? (said ?? PHOTO_CLASH_TEXT) : ((error?.error_code && ITEM_ERROR_COPY[error.error_code]) ?? said)
  return <>{[statusReasonLabel(listing.status_reason), why].filter(Boolean).join('. ')}</>
}
