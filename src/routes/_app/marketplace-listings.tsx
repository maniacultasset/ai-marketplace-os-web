import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { zodValidator } from '@tanstack/zod-adapter'
import { MarketplaceListingsPage } from '@/features/marketplace-listings/marketplace-listings-page'
import { marketplaceListingsSearchSchema, type MarketplaceListingsSearch } from '@/features/marketplace-listings/model'
import { LISTINGS_ON_AMAZON } from '@/lib/page-names'

// V2 Week 2 marketplace listings (catalog import and Bring into Kuinn), behind GET /tenants/me
// capabilities.catalog_import_enabled. Draft pending the team's flow review.
export const Route = createFileRoute('/_app/marketplace-listings')({
  staticData: { title: LISTINGS_ON_AMAZON },
  validateSearch: zodValidator(marketplaceListingsSearchSchema),
  component: MarketplaceListingsRoute,
})

function MarketplaceListingsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const onSearch = (patch: Partial<MarketplaceListingsSearch>) => void navigate({ search: (s) => ({ ...s, ...patch }), replace: true })
  return <MarketplaceListingsPage search={search} onSearch={onSearch} />
}
