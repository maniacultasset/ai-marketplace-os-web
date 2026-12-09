import { createFileRoute } from '@tanstack/react-router'
import { HealthPage } from '@/features/listing-health/health-page'

// V2 Week 1 listing health (FE-W1-05), behind GET /tenants/me capabilities.listing_health_enabled.
export const Route = createFileRoute('/_app/listings/$listingId/health')({
  staticData: { title: 'Listing health' },
  component: HealthRoute,
})

function HealthRoute() {
  const { listingId } = Route.useParams()
  return <HealthPage key={listingId} listingId={listingId} />
}
