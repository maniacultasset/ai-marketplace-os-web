/**
 * Inbox > a question POST /tasks/{task_id}/answer does not take: a fact kept in a column of the
 * product or the brand (backend services/tasks.py FACT_TARGET), or a kind this build has no step
 * for. One sentence says where the value is set, with one link there for a role that may set it,
 * else who can, and the way to write the listing again after the save. Barcode and price questions have their own panes (inbox-detail.tsx).
 */
import { Link } from '@tanstack/react-router'
import { Banner } from '@/components/la/banner'
import { Icon } from '@/components/la/icons'
import { Button } from '@/components/ui/button'
import type { Task } from '@/features/inbox/model'
import { RegenerateListings } from '@/features/listings/regenerate-action'
import { BRAND_ROLES } from '@/features/inbox-groups/model'
import { fieldLabel } from '@/features/listing-flow/format'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { SUPPORT_EMAIL, supportMailto } from '@/lib/support'
import { withAcronyms } from '@/lib/seller-text'

/**
 * The facts the product editor holds, and where in it when the link cannot focus the field
 * (`?edit=` focuses `e-<key>`; for the others the editor just opens).
 */
const ON_PRODUCT: Record<string, string | null> = {
  title: null,
  style_number: null,
  brand_name: null,
  manufacturer: 'Manufacturer',
  package_dimensions: 'Tax and shipping',
  package_weight: 'Tax and shipping',
  product_weight: 'Tax and shipping',
}

export function FactTask({ task, remaining }: { task: Task; remaining: number }) {
  const can = useCan()
  const canProduct = can(OP_ACTION['PATCH /products/{product_id}'])
  const canBrand = can(OP_ACTION['PATCH /brand-profile'])
  const key = /^facts\.([a-z0-9_]+)$/.exec(task.target_path ?? '')?.[1] ?? ''
  const name = `the ${withAcronyms(fieldLabel(task.target_path).toLowerCase())}`
  const Name = name.replace(/^the/, 'The')
  const productId = task.product_id && key in ON_PRODUCT ? task.product_id : null
  const forBrand = (BRAND_ROLES as readonly string[]).includes(key)
  const under = ON_PRODUCT[key]
  const big = 'max-sm:h-[52px] max-sm:w-full'

  const canWrite = can('listing:regenerate')
  // Saving on the product or the brand leaves the question open until the listing is written again.
  let again = false
  let says
  let link = null
  if (forBrand && canBrand) {
    says = `${Name} is set once for the brand, in Legal details${key === 'manufacturer' ? '' : ', under Other companies on the label'}.`
    again = !!task.product_id
    link = (
      <Button asChild size="lg" className={big} data-testid="task-set-fact">
        <Link to="/settings/compliance">
          Set {name}
          <Icon name="arrow" size={16} />
        </Link>
      </Button>
    )
  } else if (productId && canProduct) {
    says = `${Name} ${key === 'package_dimensions' ? 'are' : 'is'} set on the product${under ? `, under ${under}` : ''}.`
    // The product uses the brand's until this is on, and its fields show only then.
    if (forBrand) says += ' Turn on “Different for this product” there.'
    again = true
    link = (
      <Button asChild size="lg" className={big} data-testid="task-set-fact">
        <Link to="/products/$productId" params={{ productId }} search={{ edit: key }}>
          Set {name}
          <Icon name="arrow" size={16} />
        </Link>
      </Button>
    )
  } else if (forBrand) {
    says = `An owner or admin sets ${name} for the brand.${productId ? ' An operator can set it on the product.' : ''}`
  } else if (productId) {
    says = `An operator or owner sets ${name} on the product.`
    again = true
    link = (
      <Button asChild variant="secondary" data-testid="task-open-product">
        <Link to="/products/$productId" params={{ productId }}>
          Open product
        </Link>
      </Button>
    )
  } else {
    says = (
      <>
        This can’t be answered in the Inbox yet. Email{' '}
        <a href={supportMailto('A question in my Inbox')} className="font-semibold underline underline-offset-2">
          {SUPPORT_EMAIL}
        </a>{' '}
        for help.
      </>
    )
  }
  return (
    <>
      <Banner tone={link ? 'attention' : 'neutral'} icon="info">
        <span data-testid="fact-place">
          {says}
          {again && !canWrite ? ' An owner, operator or reviewer then writes the listing again.' : null}
        </span>
      </Banner>
      {link ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          {link}
          {again && canWrite && task.product_id ? <RegenerateListings productId={task.product_id} variant="secondary" /> : null}
        </div>
      ) : null}
      {remaining > 0 ? <p className="text-center text-small text-ink-3 lg:hidden">{remaining} more after this</p> : null}
    </>
  )
}
