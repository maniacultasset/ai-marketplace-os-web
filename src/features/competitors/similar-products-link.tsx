/**
 * "See similar products" for a product that is not on Amazon yet: a quiet button on its page, and a line at the end
 * of the add form. It shows once the server has answered for this product, so it is never there while competitors
 * are off for the brand, or on a server that does not know the page's reads yet. Nothing waits for it.
 */
import { Link } from '@tanstack/react-router'
import { Icon } from '@/components/la'
import { Button } from '@/components/ui/button'
import { useSimilarProducts } from './api'
import { categoryMissing } from './research'

const LABEL = 'See similar products'

export function SimilarProductsButton({ productId }: { productId: string }) {
  const { data } = useSimilarProducts(productId)
  if (!data) return null
  return (
    // Hit area 44px, visual size unchanged.
    <Button variant="ghost" size="sm" className="relative after:absolute after:inset-x-0 after:-inset-y-2 after:content-['']" asChild>
      <Link to="/products/$productId/similar" params={{ productId }} data-testid="see-similar">
        <Icon name="search" size={16} />
        {LABEL}
      </Link>
    </Button>
  )
}

/** Optional, so it is left out where the page could only ask for something. */
export function SimilarProductsLine({ productId }: { productId: string }) {
  const { data } = useSimilarProducts(productId)
  if (!data || categoryMissing(data)) return null
  return (
    <p>
      <Link to="/products/$productId/similar" params={{ productId }} className="inline-flex min-h-11 items-center font-semibold underline" data-testid="see-similar">
        {LABEL}
      </Link>
    </p>
  )
}
