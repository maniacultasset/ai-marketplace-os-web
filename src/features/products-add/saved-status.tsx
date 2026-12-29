/** What the add form says once its product exists: it is saved, its answers are locked, and what is left to do, by name. */
import type { MouseEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { Banner } from '@/components/la'
import { Button } from '@/components/ui/button'
import { SimilarProductsLine } from '@/features/competitors/similar-products-link'
import { cn } from '@/lib/utils'
import type { SavedProduct } from './guided-draft'

export function SavedStatus({
  product,
  short = false,
  similar = false,
  left,
  checking,
  said,
  onPhotos,
  onSizes,
  onWriteAnyway,
}: {
  product: Pick<SavedProduct, 'id' | 'sku' | 'title'>
  /** The page's title says that it is saved: here only its name. */
  short?: boolean
  /** The end of the form: once nothing is left to do, similar products can be looked at. Optional, and nothing waits for it. */
  similar?: boolean
  left: readonly string[]
  /** What is left is being read again after a reload. */
  checking: boolean
  /** What the last press did. */
  said?: string | null
  /** Opens the photos, when some must be added again. */
  onPhotos?: () => void
  /** Asks for the listing without the sizes that were not added. */
  onWriteAnyway?: (e: MouseEvent) => void
  /** Opens the page for sizes and colours. */
  onSizes?: (e: MouseEvent) => void
}) {
  return (
    <Banner tone={left.length && !checking ? 'attention' : 'success'} role="status" title={short ? product.title || product.sku : `${product.title || product.sku} is saved`} data-testid="saved-status">
      {said ? <p>{said}</p> : null}
      {checking ? <p>Checking what is left to do.</p> : left.map((line) => <p key={line}>{line}</p>)}
      <p>
        The answers are saved.{' '}
        <Link to="/products/$productId" params={{ productId: product.id }} className="font-semibold underline">
          Open the product to change them
        </Link>
      </p>
      {similar && !checking && !left.length ? <SimilarProductsLine productId={product.id} /> : null}
      {onPhotos ? (
        <Button type="button" variant="secondary" size="sm" className="mt-2 max-sm:min-h-11!" onClick={onPhotos}>
          Go to photos
        </Button>
      ) : null}
      {onSizes ? (
        <Button type="button" variant="secondary" size="sm" className={cn('mt-2 max-sm:min-h-11!', onPhotos && 'ml-2')} onClick={onSizes} data-testid="saved-sizes">
          Add sizes and colours
        </Button>
      ) : null}
      {onWriteAnyway ? (
        <Button type="button" variant="secondary" size="sm" className="mt-2 max-sm:min-h-11!" onClick={onWriteAnyway} data-testid="write-anyway">
          Write anyway
        </Button>
      ) : null}
    </Banner>
  )
}
