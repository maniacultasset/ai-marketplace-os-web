/**
 * Inbox > an account task a refused publish opened (`marketplace_error_review`,
 * `permission_decision`). These take no answer, so instead of answer controls the pane shows
 * what the marketplace said, in its own words and in plain language, and the real next steps:
 *
 *   Open issue details  /issues/$issueId
 *   Open … listing      /listings/$listingId/review (its status and what can be done next)
 *   Edit product        /products/$productId (Edit is on its Overview)
 *   Generate again      POST /listings/{id}/regenerate (Idempotency-Key), marketplace errors only,
 *                       gated like everywhere else by listingActions().regenerate; not for a refused
 *                       price or country or a catalogue conflict, where new text changes nothing
 *
 * One live task covers every listing the same refusal hit (one task per account and kind, or per
 * category), so the pane has one block per listing, each with its own error and actions. The
 * issues come from GET /issues?status=open (`human_task_id`), each listing from
 * GET /listings/{id}, its SKU and title from GET /products/{id}. The pane paints once all have answered.
 */
import { useQueries } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Banner } from '@/components/la/banner'
import { LaCard } from '@/components/la/cards'
import { CONCEPT_ICON } from '@/components/la/concept-icons'
import { IconGlyph } from '@/components/la/icons'
import { SupportDetails } from '@/components/la/support-details'
import { ErrorState } from '@/components/states/error-state'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { openListingLabel } from '@/features/listing-flow/format'
import { usePublishGate } from '@/features/listing-flow/publishing'
import { accountTaskHelp, countryStep, hasSellerStep, isCountryRefusal, issueHeadline, issuesByListing, MARKETPLACE_LABEL, type AccountReviewKind, type Issue, type Task } from '@/features/inbox/model'
import { listingDetailQuery } from '@/features/listings/api'
import { RegenerateAction } from '@/features/listings/regenerate-action'
import type { ListingDetail } from '@/features/listings/model'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useKeys } from '@/lib/query-keys'
import { questionText } from '@/lib/seller-text'
import { supportMailto } from '@/lib/support'
import { useProductsById, useTaskIssues, type ProductSummary } from './api'
import { CloseTaskActions } from './close-task'
import { supportsClose } from './close-task-api'
import { isMarketplaceResponse, rawMarketplaceText } from './model'
import { CodeBlock } from './parts'

export function AccountTask({ task, kind, remaining }: { task: Task; kind: AccountReviewKind; remaining: number }) {
  const keys = useKeys()
  const issues = useTaskIssues(task.id)
  const groups = issuesByListing(issues.data ?? [])
  // Every listing is read before the pane paints, so the blocks land together.
  const listings = useQueries({ queries: groups.map((g) => listingDetailQuery(keys, g.listingId)) })
  const products = useProductsById(listings.map((l) => l.data?.data.product_id))
  const marketplace = groups[0]?.issues[0]?.marketplace ?? null
  const { paused } = usePublishGate(marketplace ?? '')

  if (issues.isPending || listings.some((l) => l.isPending) || products.pending)
    return (
      <div className="flex flex-col gap-3" aria-busy="true" data-testid="account-task-loading">
        <Skeleton className="h-24 w-full rounded-card" />
        <Skeleton className="h-10 w-64 rounded-control" />
      </div>
    )
  if (issues.error) return <ErrorState compact error={issues.error} title="Couldn’t load what the marketplace said" onRetry={() => void issues.refetch()} />

  const stored = hasSellerStep(task)
  const country = !stored && isCountryRefusal(task, issues.data ?? [])
  const help = stored ? questionText(task.question) : country ? countryStep(marketplace) : accountTaskHelp(kind, marketplace, paused, task.target_path)
  const onProduct = country || task.target_path === 'account.review.refused_price'
  return (
    <div className="flex flex-col gap-4" data-testid="account-task">
      {help ? (
        <Banner tone="attention" icon={kind === 'permission_decision' ? 'lock' : 'alert'}>
          <span data-testid="account-task-help">{help}</span>
        </Banner>
      ) : null}

      {groups.length ? (
        <section className="flex flex-col gap-3" aria-labelledby={`account-task-count-${task.id}`}>
          <h3 id={`account-task-count-${task.id}`} className="font-sans text-small font-semibold text-ink-2" data-testid="account-task-count">
            {groups.length} {groups.length === 1 ? 'listing' : 'listings'}
          </h3>
          {groups.map((g, i) => (
            <ListingBlock
              key={g.listingId}
              rewrite={kind === 'marketplace_error_review' && !stored && !country}
              onProduct={onProduct}
              issues={g.issues}
              listing={listings[i]?.data?.data}
              product={products.map.get(listings[i]?.data?.data.product_id ?? '')}
              alone={groups.length === 1}
            />
          ))}
        </section>
      ) : (
        <>
          <p className="text-small text-ink-2" data-testid="account-task-no-issue">
            No open marketplace error is linked to this right now. Check the listing on Products.
          </p>
          <Button asChild variant="secondary" className="self-start" data-testid="task-open-products">
            <Link to="/products">Open products</Link>
          </Button>
        </>
      )}

      {supportsClose(task) ? <CloseTaskActions task={task} /> : <p className="text-caption text-ink-3">You can’t close this from here yet.</p>}
      {remaining > 0 ? <p className="text-center text-small text-ink-3 lg:hidden">{remaining} more after this</p> : null}
    </div>
  )
}

const flat = (text: string) => text.replace(/\s+/g, ' ').replace(/[.\s]+$/, '').trim().toLowerCase()

/** One listing the refusal hit: its product, its newest error in plain words and unchanged, and its actions. */
function ListingBlock({
  rewrite,
  onProduct,
  issues,
  listing,
  product,
  alone,
}: {
  /** Writing the listing again can settle this error. */
  rewrite: boolean
  /** The step is a correction on the product, so Edit product leads. */
  onProduct: boolean
  issues: readonly Issue[]
  listing: ListingDetail | undefined
  product: ProductSummary | undefined
  /** The only listing of the task: its way on is the pane's one primary. */
  alone: boolean
}) {
  const first = issues[0]!
  const regen = rewrite && !!listing
  const canEdit = useCan()(OP_ACTION['PATCH /products/{product_id}'])
  const editLeads = alone && onProduct && !!listing && canEdit
  const headline = issueHeadline(first)
  const said = isMarketplaceResponse(first)
  // The same sentence twice helps nobody: with nothing to add, only its code is kept, for support.
  const adds = said && flat(first.raw_message ?? first.message) !== flat(headline)
  const mp = MARKETPLACE_LABEL[first.marketplace]
  return (
    <LaCard className="flex flex-col gap-3" data-testid="account-task-listing" data-listing-id={first.listing_id}>
      {product ? (
        <h4 className="font-sans text-small font-semibold [overflow-wrap:anywhere] text-ink" data-testid="account-task-product">
          {[product.sku, product.title].filter(Boolean).join(' · ')}
        </h4>
      ) : null}
      <div data-testid="account-task-error" className="flex flex-col gap-3">
        <div>
          <div className="text-caption text-ink-3">In plain language</div>
          <p className="mt-1 text-body text-ink">{headline}</p>
        </div>
        {/* Only a real marketplace answer is labelled as its words (B13 review). */}
        {adds ? (
          <div>
            <div className="text-caption text-ink-3">What {mp} said (unchanged)</div>
            <CodeBlock>{rawMarketplaceText(first)}</CodeBlock>
          </div>
        ) : said ? (
          <SupportDetails rows={[{ label: `What ${mp} said`, value: rawMarketplaceText(first), copy: `what ${mp} said` }]} />
        ) : null}
        {issues.length > 1 ? (
          <p className="text-caption text-ink-3">
            {issues.length - 1} more {issues.length === 2 ? 'error' : 'errors'} on this listing. Open the issue to see them all.
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center pointer-coarse:*:h-11">
        {regen ? <RegenerateAction listing={listing} /> : null}
        <Button asChild variant={regen || !alone || editLeads ? 'secondary' : 'primary'} data-testid="task-open-listing">
          <Link to="/listings/$listingId/review" params={{ listingId: first.listing_id }}>
            {openListingLabel(mp)}
          </Link>
        </Button>
        {listing && canEdit ? (
          <Button asChild variant={editLeads ? 'primary' : 'secondary'} data-testid="task-edit-product">
            <Link to="/products/$productId" params={{ productId: listing.product_id }}>
              <IconGlyph icon={CONCEPT_ICON.edit} size={16} />
              Edit product
            </Link>
          </Button>
        ) : null}
        <Button asChild variant="ghost" data-testid="task-open-issue">
          <Link to="/issues/$issueId" params={{ issueId: first.id }} search={{ listing: first.listing_id }}>
            Open issue details
          </Link>
        </Button>
        <Button asChild variant="ghost" data-testid="task-ask-support">
          <a href={supportMailto(`Help with ${first.error_code}`, `Issue ${first.id} on listing ${first.listing_id}.\n\n`)}>Ask support</a>
        </Button>
      </div>
    </LaCard>
  )
}

