import { createFileRoute } from '@tanstack/react-router'
import { SnapshotReportPage } from '@/features/marketplace-listings/snapshot-report-page'

// V2 G2: the read-only health report of a marketplace listing that is not in Kuinn, behind
// GET /tenants/me capabilities.listing_health_enabled.
export const Route = createFileRoute('/_app/marketplace-listings_/$snapshotId')({
  staticData: { title: 'Listing health' },
  component: SnapshotReportRoute,
})

function SnapshotReportRoute() {
  const { snapshotId } = Route.useParams()
  return <SnapshotReportPage key={snapshotId} snapshotId={snapshotId} />
}
