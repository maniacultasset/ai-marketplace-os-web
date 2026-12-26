/**
 * "Your draft is ready. Sending to Amazon is not open for this type yet.", beside a listing's chip on
 * every screen (lib/listing-chip `waitsForFormat`). Nothing for any other listing, and nothing from an
 * older backend.
 */
import { waitingLine, waitsForFormat } from '@/lib/listing-chip'
import { cn } from '@/lib/utils'
import type { Listing } from '@/features/listings/model'

type Row = Pick<Listing, 'status' | 'marketplace'> & Partial<Pick<Listing, 'status_reason' | 'publish_state' | 'display_state' | 'needs_you_count'>>

export function WaitingLine({ listings, className }: { listings: readonly (Row | null | undefined)[]; className?: string }) {
  const waiting = listings.filter((l): l is Row => !!l && waitsForFormat(l)).map((l) => l.marketplace)
  if (!waiting.length) return null
  return (
    <span className={cn('block text-caption text-pretty whitespace-normal text-ink-2', className)} data-testid="waiting-line">
      {waitingLine(...waiting)}
    </span>
  )
}
