import { createFileRoute } from '@tanstack/react-router'
import { CompetitorsPage } from '@/features/competitors/competitors-page'

// V2 Week 4 competitors, behind GET /tenants/me capabilities.competitors_enabled.
export const Route = createFileRoute('/_app/listings/$listingId/competitors')({
  staticData: { title: 'Competitors' },
  component: CompetitorsRoute,
})

function CompetitorsRoute() {
  const { listingId } = Route.useParams()
  return <CompetitorsPage key={listingId} listingId={listingId} />
}
