import { createFileRoute } from '@tanstack/react-router'
import { SimilarProductsPage } from '@/features/competitors/similar-products-page'

// V2 research: similar products of a product with no listing, behind GET /tenants/me capabilities.competitors_enabled.
export const Route = createFileRoute('/_app/products/$productId_/similar')({
  staticData: { title: 'Similar products' },
  component: SimilarProductsRoute,
})

function SimilarProductsRoute() {
  const { productId } = Route.useParams()
  return <SimilarProductsPage key={productId} productId={productId} />
}
