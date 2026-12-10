/**
 * Draft score summary on the V1 Review screen, above Quality gates (V2 Week 1, FE-W1-06): the
 * scan of the current version (else the newest finished scan) as a compact score with its band,
 * coverage and confidence, and a link to the health page.
 *
 * Hidden, so Review stays exactly as in V1: while Listing Health is off for the brand, and while
 * the scans answer 404 or 501 (the frontend ships before the backend) or fail. With no finished
 * scan yet it is one quiet line, "No health score yet. Open health".
 */
import { Link } from '@tanstack/react-router'
import { LaCard, ScoreSummary } from '@/components/la'
import { isCritical } from '@/components/la/health-model'
import { Button } from '@/components/ui/button'
import type { ListingDetail } from '@/features/listings/model'
import { useHealthScan, useHealthScans, useListingHealthEnabled } from './api'
import { scanForVersion } from './model'

export function DraftScoreCard({ listing }: { listing: Pick<ListingDetail, 'id' | 'current_version_id'> }) {
  const enabled = useListingHealthEnabled()
  const scans = useHealthScans(listing.id, { limit: 5 })
  const pick = scanForVersion(scans.data?.data ?? [], listing.current_version_id)
  const scan = useHealthScan(listing.id, pick?.id)
  // 404 and 501 hide it (the backend may not serve scans yet); so does any other failed read: the
  // card is extra, and Quality gates below still decide approval. Nothing shows while it loads,
  // so Quality gates never jump.
  if (!enabled || scans.error || scan.error || scans.isPending) return null
  if (!pick)
    return (
      // No finished scan (never scanned, or only failed scans): still a way to its health page.
      <p className="flex flex-wrap items-center gap-x-2 text-small text-ink-2" data-testid="draft-not-scanned">
        No health score yet.
        <Link to="/listings/$listingId/health" params={{ listingId: listing.id }} className="font-semibold text-brand hover:underline" data-testid="open-health">
          Open health
        </Link>
      </p>
    )
  if (scan.isPending) return null
  const report = scan.data?.report
  if (!report) return null
  const earlier = !!pick && pick.listing_version_id !== listing.current_version_id
  return (
    <LaCard data-testid="draft-score-card">
      <ScoreSummary
        quality={report.content_quality}
        overall={report.overall}
        compliance={report.compliance_status?.state}
        compact
        title="Draft score"
        action={
          <Button variant="ghost" size="sm" asChild>
            <Link to="/listings/$listingId/health" params={{ listingId: listing.id }} data-testid="open-health">
              Open health
            </Link>
          </Button>
        }
      />
      {isCritical(report) ? (
        <p className="mt-3 text-small font-semibold text-danger-ink">A verified problem blocks this listing. Open health to see it first.</p>
      ) : null}
      {earlier ? <p className="mt-2 text-caption text-ink-3">Scored on an earlier version of this listing.</p> : null}
    </LaCard>
  )
}
