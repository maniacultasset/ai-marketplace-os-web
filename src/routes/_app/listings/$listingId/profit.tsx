import { createFileRoute } from '@tanstack/react-router'
import { ProfitPage } from '@/features/profit/profit-page'

// V2 Week 4 profit check (tier A), behind GET /tenants/me capabilities.profit_enabled.
export const Route = createFileRoute('/_app/listings/$listingId/profit')({
  staticData: { title: 'Profit check' },
  component: ProfitRoute,
})

function ProfitRoute() {
  const { listingId } = Route.useParams()
  return <ProfitPage key={listingId} listingId={listingId} />
}
