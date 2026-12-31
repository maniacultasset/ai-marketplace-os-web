/**
 * A send that stopped before anything went out: the SKU is on the marketplace already or is gone from it,
 * a price does not fit the one there, or the version has nothing new. The job ends as failed and only the
 * job holds the reason, so a listing's own pages can give it
 * when this tab started that job (job-memory). The listing itself says only "Sending failed".
 */
import type { JobEnvelope } from '@/api/types'
import { useJobPolling } from '@/hooks/use-job-polling'
import { MARKETPLACES } from '@/components/la/marketplace'
import { recallJob } from './job-memory'
import type { Listing } from './model'

export interface StoppedSend {
  jobId: string
  at: string
  /** "Nothing was sent to Amazon": "nothing more" where an earlier send has no answer yet. */
  title: string
  /** The server's whole sentence: why, and what to do. */
  message: string
  /** What the way out it names also does; null when it names none that needs a word. */
  note: string | null
  /** The marketplace did not show the listing when the update was about to go. */
  gone: boolean
  /** The version has nothing the marketplace does not have: the same one would stop again. */
  nothingNew: boolean
}

type Job = Pick<JobEnvelope, 'job_id' | 'kind' | 'status' | 'finished_at' | 'error'>

const STOP_CODES: ReadonlySet<string> = new Set(['SKU_CONFLICT', 'SUBMISSION_NOT_APPLIED', 'PRICE_ABOVE_MRP', 'VALIDATION_FAILED', 'DUPLICATE_SUBMISSION_BLOCKED'])

/** Only from a sentence that says so itself: the same codes also come back from a send that went out. */
export function stoppedSend(job: Job | null | undefined, marketplace: string): StoppedSend | null {
  if (!job || job.kind !== 'listing_publish' || (job.status !== 'failed' && job.status !== 'dead_letter')) return null
  const code = job.error?.error_code ?? ''
  if (!STOP_CODES.has(code)) return null
  const message = job.error?.errors?.[0]?.message?.trim() ?? ''
  const said = /\bnothing (more )?was sent\b|\bthe update was not sent\b/i.exec(message)
  if (!said) return null
  const mp = MARKETPLACES.find((m) => m.id === marketplace)?.name ?? 'the marketplace'
  return {
    jobId: job.job_id,
    at: job.finished_at ?? '',
    title: `Nothing ${said[1] ? 'more ' : ''}was sent to ${mp}`,
    message,
    note: /\bremove that SKU\b/i.test(message) ? `Removing that SKU also deletes the listing it has on ${mp}.` : null,
    gone: code === 'SUBMISSION_NOT_APPLIED' && /\b(does not show|is no longer on)\b/.test(message),
    nothingNew: code === 'DUPLICATE_SUBMISSION_BLOCKED',
  }
}

/** The run's last word and the listing's status are written together: a wider gap is another run's failure. */
const SAME_RUN_MS = 60_000

/** The run this tab started for the listing, once it ended in the failure the listing stands in now. */
export function useFailedRun(listing: Pick<Listing, 'id' | 'status_changed_at'>, failed: boolean): JobEnvelope | null {
  const job = useJobPolling(failed ? recallJob(listing.id) : null).data
  const ended = failed && job?.finished_at ? Date.parse(job.finished_at) : NaN
  return job && Math.abs(ended - Date.parse(listing.status_changed_at)) < SAME_RUN_MS ? job : null
}

export function useStoppedSend(listing: Pick<Listing, 'id' | 'marketplace' | 'status_reason' | 'status_changed_at'>): StoppedSend | null {
  return stoppedSend(useFailedRun(listing, listing.status_reason === 'publish_failed'), listing.marketplace)
}
