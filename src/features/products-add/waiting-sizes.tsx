/**
 * On a product's own page: the sizes ticked on the add form that it does not have yet (./guided-draft.ts
 * `SizesLeft`). The page can ask for a listing, and one written first leaves the sizes out, so it says so. In this page's
 * word: what the add form calls a type is a category here. They are added on the form, which goes on with this
 * product; once the person has gone on to another one there, on the page for sizes, which has them filled in.
 */
import { Link } from '@tanstack/react-router'
import { Banner } from '@/components/la'
import { Button } from '@/components/ui/button'
import { sizeList } from '@/features/analytics-images/images/photo-views'
import { useSession } from '@/lib/auth'
import { useCan } from '@/lib/permissions'
import { sizesLacking, sizesOpen } from './add-sizes'
import type { Product } from './catalog-model'
import { readUnfinished } from './guided-draft'
import { savingNow } from './running-save'

/** `variants`: the sizes it has, null while nobody knows. `listed`: a listing was asked for, or nobody knows yet. */
export function WaitingSizes({ product, variants, listed }: { product: Pick<Product, 'id' | 'sku' | 'category' | 'variation_theme' | 'archived_at'>; variants: readonly Pick<Product, 'sku'>[] | null; listed: boolean }) {
  const { tenantId, userId } = useSession()
  const can = useCan()
  if (listed || !variants || product.archived_at || !can('product:import')) return null
  const kept = readUnfinished(tenantId, product.id)
  // While the form's save goes on, or its job adds them, they are on their way.
  if (!kept || !sizesOpen(kept.sizes) || kept.sizes.job || savingNow(tenantId, userId)?.read().saved?.product.id === product.id) return null
  // Some may be added since, here or on another computer.
  const left = sizesLacking(kept.sizes.left, product, variants)
  if (!left.length) return null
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
          <Link {...(kept.letGo ? { to: '/add/variants', search: { product: product.id } } : { to: '/add/guided' })}>Add the {one ? 'size' : 'sizes'}</Link>
        </Button>
      }
    >
      Add {one ? 'it' : 'them'} before you ask for the listing. A listing written first leaves {one ? 'it' : 'them'} out.
    </Banner>
  )
}
