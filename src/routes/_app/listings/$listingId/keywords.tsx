import { createFileRoute } from '@tanstack/react-router'
import { KeywordsPage } from '@/features/keywords/keywords-page'

// V2 Week 2 keywords, behind GET /tenants/me capabilities.keywords_enabled. Draft pending the
// team's flow review.
export const Route = createFileRoute('/_app/listings/$listingId/keywords')({
  staticData: { title: 'Keywords' },
  component: KeywordsRoute,
})

function KeywordsRoute() {
  const { listingId } = Route.useParams()
  return <KeywordsPage key={listingId} listingId={listingId} />
}
