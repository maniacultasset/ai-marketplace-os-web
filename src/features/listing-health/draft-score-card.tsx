/**
 * The Health score on the V1 Review screen, above the checks (V2 Week 1, FE-W1-06): the
 * scan of the listing as it is now (else the newest finished scan) as a compact score with its band,
 * coverage and confidence, and a link to the health page. The score never stops an approval, so a
 * Critical one says what was found and that it should be fixed first, never that it blocks.
 *
 * Hidden, so Review stays exactly as in V1: while Listing Health is off for the brand, and while
 * the scans answer 404 or 501 (the frontend ships before the backend) or fail. With no finished
 * scan yet it is one quiet line, "No health score yet. Open health", or "Not scored yet" for a product in
 * the seller's own words, which Kuinn does not score.
 */
import { Link } from '@tanstack/react-router'
import { LaCard, ScoreSummary } from '@/components/la'
import { isCritical, NOT_SCORED_YET, recommendationText, showsCriticalChip } from '@/components/la/health-model'
import { Button } from '@/components/ui/button'
import { clock } from '@/features/listing-flow/format'
import type { ListingDetail } from '@/features/listings/model'
import { OTHER_CLOTHING } from '@/features/products/own-words'
import { useHealthScan, useHealthScans, useListingHealthEnabled } from './api'
import { criticalLine, dataAsOf, isCurrentScan, scanForListing, scannedText } from './model'

export function DraftScoreCard({ listing }: { listing: Pick<ListingDetail, 'id' | 'current_version_id' | 'approved_version_id' | 'status'> & Partial<Pick<ListingDetail, 'category'>> }) {
  const enabled = useListingHealthEnabled()
  const scans = useHealthScans(listing.id, { limit: 5 })
  const pick = scanForListing(scans.data?.data ?? [], listing)
  const scan = useHealthScan(listing.id, pick?.id)
  // 404 and 501 hide it (the backend may not serve scans yet); so does any other failed read: the
  // card is extra, and the checks below still decide approval. Nothing shows while it loads,
  // so the checks never jump.
  if (!enabled || scans.error || scan.error || scans.isPending) return null
  if (!pick && listing.category === OTHER_CLOTHING)
    return (
      <p className="text-small text-ink-2" data-testid="draft-not-scored">
        {NOT_SCORED_YET}
      </p>
    )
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
  const asOf = dataAsOf(report)
  const earlier = !isCurrentScan(pick, listing)
  const approved = !!listing.current_version_id && listing.approved_version_id === listing.current_version_id
  // What was found, in the report's own words. A hard gate alone may come with no Critical issue.
  const found = report.issues?.find((i) => i.severity === 'critical')
  return (
    <LaCard data-testid="draft-score-card">
      <ScoreSummary
        quality={report.content_quality}
        overall={report.overall}
        compliance={report.compliance_status?.state}
        compact
        title="Health score"
        action={
          <Button variant="ghost" size="sm" asChild>
            <Link to="/listings/$listingId/health" params={{ listingId: listing.id }} data-testid="open-health">
              Open health
            </Link>
          </Button>
        }
      />
      {isCritical(report) ? (
        <div className="mt-3 text-small break-words text-danger-ink" data-testid="draft-score-critical">
          <p className="font-semibold">{criticalLine({ status: listing.status, approved, earlier, chip: showsCriticalChip(report) })}</p>
          {found ? <p className="mt-0.5">{recommendationText(found.recommendation)}</p> : null}
        </div>
      ) : null}
      <p className="mt-2 text-caption text-ink-3" data-testid="scanned-at">
        {[scannedText(scan.data!), asOf ? `Data as of ${clock(asOf)}` : null, earlier ? 'Scored on an earlier version of this listing' : null].filter(Boolean).join(' · ')}
      </p>
    </LaCard>
  )
}
