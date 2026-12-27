/**
 * On a product's own page: the sizes ticked on the add form that it does not have yet (./guided-draft.ts
 * `SizesLeft`). The page can ask for a listing, and one written first leaves the sizes out, so it says so. In this page's
 * word: what the add form calls a type is a category here.
 */
import { Link } from '@tanstack/react-router'
import { Banner } from '@/components/la'
import { Button } from '@/components/ui/button'
import { sizeList } from '@/features/analytics-images/images/photo-views'
import { useSession } from '@/lib/auth'
import { useCan } from '@/lib/permissions'
import { sizesOpen } from './add-sizes'
import type { Product } from './catalog-model'
import { readUnfinished } from './guided-draft'
import { savingNow } from './running-save'

/** `listed`: a listing was asked for, or nobody knows yet. */
export function WaitingSizes({ product, listed }: { product: Pick<Product, 'id' | 'category' | 'archived_at'>; listed: boolean }) {
  const { tenantId, userId } = useSession()
  const can = useCan()
  if (listed || product.archived_at || !can('product:import')) return null
  const kept = readUnfinished(tenantId)
  // While the form's save goes on, or its job adds them, they are on their way.
  if (kept?.product.id !== product.id || !sizesOpen(kept.sizes) || kept.sizes.job || savingNow(tenantId, userId)) return null
  const { left } = kept.sizes
  const one = left.length === 1
  const count = one ? '1 size' : `${left.length} sizes`
  if (!product.category)
    return (
      <Banner tone="attention" role="status" title={`${count} ${one ? 'waits' : 'wait'} for a category: ${sizeList(left)}`} className="mb-4" data-testid="waiting-sizes">
        Choose the category here, then add the {one ? 'size' : 'sizes'}. Ask for the listing after that.
      </Banner>
    )
  return (
    <Banner
      tone="attention"
      role="status"
      title={`${count} ${one ? 'is' : 'are'} not added yet: ${sizeList(left)}`}
      className="mb-4"
      data-testid="waiting-sizes"
      action={
        <Button asChild size="sm" className="max-sm:min-h-11!">
          <Link to="/add/guided">Add the {one ? 'size' : 'sizes'}</Link>
        </Button>
      }
    >
      Add {one ? 'it' : 'them'} before you ask for the listing. A listing written first leaves {one ? 'it' : 'them'} out.
    </Banner>
  )
}
