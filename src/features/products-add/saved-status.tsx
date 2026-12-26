/** What the add form says once its product exists: it is saved, its answers are locked, and what is left to do, by name. */
import { Link } from '@tanstack/react-router'
import { Banner } from '@/components/la'
import { Button } from '@/components/ui/button'
import type { SavedProduct } from './guided-draft'

export function SavedStatus({
  product,
  left,
  checking,
  writing,
  onPhotos,
  onStartNew,
}: {
  product: Pick<SavedProduct, 'id' | 'sku' | 'title'>
  left: readonly string[]
  /** What is left is being read again after a reload. */
  checking: boolean
  /** Said when a listing did start in this visit. */
  writing?: string | null
  /** Opens the photos, when some must be added again. */
  onPhotos?: () => void
  onStartNew: () => void
}) {
  return (
    <Banner tone={left.length && !checking ? 'attention' : 'success'} role="status" title={`${product.title || product.sku} is saved`} data-testid="saved-status">
      {writing ? <p>{writing}</p> : null}
      {checking ? <p>Checking what is left to do.</p> : left.map((line) => <p key={line}>{line}</p>)}
      <p className="mt-1">
        Your answers are locked here.{' '}
        <Link to="/products/$productId" params={{ productId: product.id }} className="font-semibold underline">
          Open the product to change them
        </Link>
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {onPhotos ? (
          <Button type="button" variant="secondary" size="sm" onClick={onPhotos}>
            Go to photos
          </Button>
        ) : null}
        <Button type="button" variant="secondary" size="sm" onClick={onStartNew} data-testid="start-new-product">
          Add another product
        </Button>
      </div>
    </Banner>
  )
}
