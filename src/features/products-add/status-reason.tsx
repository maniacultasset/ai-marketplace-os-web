import { PHOTO_CLASH_TEXT } from '@/api/errors'
import { recallJob } from '@/features/listings/job-memory'
import { ITEM_ERROR_COPY, statusReasonLabel, type Listing } from '@/features/listings/model'
import { useJobPolling } from '@/hooks/use-job-polling'

/** The run's last word and the listing's status are written together: a wider gap is another run's failure. */
const SAME_RUN_MS = 60_000

/**
 * Why a listing stands where it does. Writing that was accepted and then stopped (the day's budget ran out while
 * it waited) says only "Writing failed" on the listing itself: when this tab started that run, its own reason is
 * said too.
 */
export function StatusReason({ listing }: { listing: Pick<Listing, 'id' | 'status_reason' | 'status_changed_at'> }) {
  const stopped = listing.status_reason === 'generation_failed'
  const job = useJobPolling(stopped ? recallJob(listing.id) : null).data
  const ended = job?.finished_at ? Date.parse(job.finished_at) : NaN
  const same = stopped && Math.abs(ended - Date.parse(listing.status_changed_at)) < SAME_RUN_MS
  const error = same ? job?.error : null
  const said = error?.errors?.[0]?.message
  // Writing stopped because the photo and the details do not agree: the shared words are about an approval.
  const why = error?.error_code === 'IMAGE_NON_COMPLIANT' ? (said ?? PHOTO_CLASH_TEXT) : ((error?.error_code && ITEM_ERROR_COPY[error.error_code]) ?? said)
  return <>{[statusReasonLabel(listing.status_reason), why].filter(Boolean).join('. ')}</>
}
