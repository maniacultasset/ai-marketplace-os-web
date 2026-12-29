/**
 * Similar products of one product, /products/$productId/similar (V2 research).
 *
 * For a product that is not on Amazon yet: up to 10 products of other sellers like it, five of them at first, and
 * where its saved price sits among theirs. Opening the page asks Amazon nothing; a press does, and changes nothing
 * there. The running or failed read comes with the answer (`last_refresh`), so a reload shows the same.
 * One message at a time: what stops a read comes before how the last one ended.
 * Every number and its order is the server's.
 */
import { Link } from '@tanstack/react-router'
import { useRef, useState, type ReactNode } from 'react'
import { isApiError, isNotFound, isNotImplemented } from '@/api/errors'
import { useIntentKey } from '@/api/idempotency'
import { Page, PageHeader } from '@/components/app/page-header'
import { Banner, CardHead, LaCard } from '@/components/la'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { NotAvailableYet } from '@/components/states/not-available-yet'
import { NotFound } from '@/components/states/not-found'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useBrandProfile } from '@/features/brand/api'
import { ConnectAmazon } from '@/features/marketplaces/connect-amazon'
import { useAmazonWatch } from '@/features/monitoring/api'
import { useProduct } from '@/features/products/api'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useCompetitorsEnabled, useListingToEdit, useReadSimilarProducts, useSimilarProducts } from './api'
import { NextSteps, ResearchMore, ShownByMost } from './insights-parts'
import { amountText, connectWords, type ComparableSet } from './model'
import { CompetitorsSkeleton, Gaps, ItemRow, PositionCard, RefreshError } from './parts'
import { categoryMissing, categoryNeeded, FIRST_VIEW, lastRead, priceGaps, researchRefusal, researchView, sourcesOf, when } from './research'

/** Every button here is 44px, and so is the way back in the breadcrumbs, which take no more room for it. */
const TAP =
  '[&_[data-slot=button]]:min-h-11! [&_[data-slot=breadcrumb-link]]:inline-flex [&_[data-slot=breadcrumb-link]]:min-h-11 [&_[data-slot=breadcrumb-link]]:items-center [&_[data-slot=breadcrumb-list]]:-my-3'

function Shell({ children }: { children: ReactNode }) {
  return <Page className={`max-w-[1180px] ${TAP}`}>{children}</Page>
}

/** To the product, with the editor open on one field. */
function EditLink({ productId, field, children }: { productId: string; field: string; children: string }) {
  return (
    <Button variant="secondary" size="sm" asChild>
      <Link to="/products/$productId" params={{ productId }} search={{ edit: field }}>
        {children}
      </Link>
    </Button>
  )
}

export function SimilarProductsPage({ productId }: { productId: string }) {
  const profile = useBrandProfile()
  const enabled = useCompetitorsEnabled()
  const can = useCan()
  const canRead = can(OP_ACTION['POST /competitors/products/{product_id}/refresh'])
  const canEdit = can(OP_ACTION['PATCH /products/{product_id}'])
  const read = useSimilarProducts(productId, { follow: true })
  // A size or a colour answers for its style: its name and its fields are the ones meant here.
  const id = read.data?.product_id ?? productId
  const product = useProduct(id)
  const watch = useAmazonWatch()
  const start = useReadSimilarProducts(productId)
  const intent = useIntentKey()
  const result = useRef<HTMLDivElement>(null)
  const last = lastRead(read.data?.last_refresh)
  const running = start.isPending || last === 'running'
  /** The server said a read runs while this page was open: its end is said to a screen reader. A press alone is no read. */
  const [followed, setFollowed] = useState(false)
  if (last === 'running' && !followed) setFollowed(true)

  const press = () => {
    // The button goes away or waits: focus stays where the answer comes.
    result.current?.focus({ preventScroll: true })
    // The read before it is over: a refusal must not say again that it finished.
    setFollowed(false)
    start.mutate(
      { key: intent.get() },
      {
        onSuccess: () => intent.reset(),
        // A refusal: the next press is a new request. After a lost answer it is the same one.
        onError: (e) => (isApiError(e) && e.status !== 0 ? intent.reset() : undefined),
      },
    )
  }

  const back = `/products/${id}`
  if (profile.isPending) return <Shell><CompetitorsSkeleton /></Shell>
  if (profile.isError && !profile.data)
    return (
      <Shell>
        <LaCard pad="none">
          <ErrorState error={profile.error} title="Couldn’t load your brand" onRetry={() => void profile.refetch()} />
        </LaCard>
      </Shell>
    )
  if (!enabled)
    return (
      <Shell>
        <NotFound title="Similar products are not on for this brand" description="Your product is not changed." backTo={back} backLabel="Back to the product" />
      </Shell>
    )
  if (isNotFound(product.error) || (isApiError(product.error) && product.error.status === 422))
    return (
      <Shell>
        <NotFound title="Product not found" description="There is no product with this ID in this brand." backTo="/products" backLabel="Go to products" />
      </Shell>
    )

  const title = product.data?.title
  const header = (action?: ReactNode) => (
    <PageHeader
      title="Similar products"
      description={title ?? (product.isError ? undefined : <span aria-hidden className="inline-block h-4 w-56 max-w-full rounded-md bg-muted align-middle" />)}
      breadcrumbs={[{ label: 'Products', to: '/products' }, { label: 'Product', to: back }, { label: 'Similar products' }]}
      actions={action}
    />
  )
  if (!read.data) {
    // The product is there and its research is not: this server does not have it yet.
    const missing = isNotImplemented(read.error) || (isNotFound(read.error) && !!product.data)
    return (
      <Shell>
        {header()}
        {missing ? (
          <LaCard pad="none" data-testid="similar-not-available">
            <NotAvailableYet title="Similar products are not available yet" description="Your product is not changed. Look again later." />
          </LaCard>
        ) : read.isPending || (isNotFound(read.error) && product.isPending) ? (
          <CompetitorsSkeleton />
        ) : (
          <LaCard pad="none">
            <ErrorState error={read.error} title="Couldn’t load the similar products" onRetry={() => void Promise.all([read.refetch(), product.refetch()])} />
          </LaCard>
        )}
      </Shell>
    )
  }

  const view = researchView(read.data)
  const shown = view.kind === 'found'
  const needsCategory = categoryMissing(read.data)
  const category = categoryNeeded(product.data?.category)
  const categoryLink = canEdit ? <EditLink productId={id} field="category">Choose a category</EditLink> : undefined
  const connect = watch.state === 'none' || watch.state === 'reconnect' ? connectWords(watch.state, can('marketplace:connect'), shown) : null
  const connectLink = connect?.button ? <ConnectAmazon label={connect.button} /> : undefined
  const refusal = start.error ? researchRefusal(start.error) : null
  const blocked = needsCategory || !!connect
  const again =
    canRead && !blocked && view.kind !== 'none' ? (
      <Button variant="secondary" size="sm" onClick={press} disabled={running} data-testid="read-again">
        {running ? <Spinner data-icon="inline-start" aria-hidden /> : null}
        {running ? 'Reading…' : 'Read again'}
      </Button>
    ) : undefined

  /** The one message above the products. */
  const message = running ? (
    <Banner
      tone="neutral"
      role="status"
      icon={null}
      title={
        <span className="flex items-center gap-2">
          <Spinner aria-hidden className="shrink-0" />
          Reading similar products from Amazon…
        </span>
      }
      data-testid="similar-running"
    >
      It can take a few minutes. Nothing is changed on Amazon, and you can leave this page.
    </Banner>
  ) : needsCategory ? (
    view.kind === 'none' ? null : (
      <Banner tone="attention" role="status" title={category.title} action={categoryLink} data-testid="similar-category">
        {category.line} These products are from the last read.
      </Banner>
    )
  ) : connect ? (
    view.kind === 'none' || !canRead ? null : (
      <Banner tone="attention" role="status" title={connect.title} action={connectLink} data-testid="similar-connection">
        {connect.line} This is the last read.
      </Banner>
    )
  ) : refusal ? (
    <Banner
      tone="attention"
      role="status"
      title={refusal.title}
      action={refusal.to === 'category' ? categoryLink : refusal.to === 'marketplaces' && can('marketplace:connect') ? <ConnectAmazon label="Go to marketplaces" /> : undefined}
      data-testid="similar-refused"
    >
      {refusal.line}
    </Banner>
  ) : start.error ? (
    <RefreshError error={start.error} />
  ) : last === 'failed' && view.kind !== 'none' ? (
    <Banner tone="attention" role="status" title="The last read did not finish" data-testid="similar-failed">
      This is from the read before it.{canRead ? ' You can read again.' : ''}
    </Banner>
  ) : null

  return (
    <Shell>
      {header(again)}
      <div ref={result} tabIndex={-1} role="region" aria-label="Similar products" className="flex flex-col gap-4 outline-none">
        <p role="status" className="sr-only" data-testid="similar-said">
          {followed && !running ? (last === 'failed' ? 'The read did not finish.' : shown ? `The read finished. ${countText(view.set.items!.length)}.` : view.kind === 'none' ? '' : 'The read finished. No products to show.') : ''}
        </p>
        {message}
        {view.kind === 'none' ? (
          running || (!needsCategory && watch.state === 'reading') ? (
            <CompetitorsSkeleton />
          ) : (
            <LaCard pad="none" data-testid="similar-empty">
              {needsCategory ? (
                <EmptyState icon="box" title={category.title} description={canEdit ? category.line : `${category.line} An owner or operator can choose it.`} actions={categoryLink} />
              ) : connect ? (
                <EmptyState icon="link" title={connect.title} description={connect.line} actions={connectLink} />
              ) : (
                <EmptyState
                  icon={last === 'failed' ? 'alert' : 'search'}
                  title={last === 'failed' ? 'The read did not finish' : 'No similar products read yet'}
                  description={
                    canRead
                      ? last === 'failed'
                        ? 'Nothing was changed on Amazon.'
                        : 'Kuinn looks on Amazon for products like this one, and shows where your price sits among them.'
                      : 'An owner or operator can read them from Amazon.'
                  }
                  actions={
                    canRead ? (
                      <Button size="sm" onClick={press} data-testid="read-similar">
                        {last === 'failed' ? 'Try again' : 'Read from Amazon'}
                      </Button>
                    ) : undefined
                  }
                />
              )}
            </LaCard>
          )
        ) : shown ? (
          <Found set={view.set} productId={id} canEdit={canEdit} canConnect={can('marketplace:connect')} />
        ) : (
          <LaCard pad="none" data-testid={view.kind === 'nothing' ? 'similar-nothing' : 'similar-unfinished'}>
            {view.kind === 'nothing' ? (
              <EmptyState
                icon="search"
                title="Amazon showed no similar products"
                description={`${view.set.query?.length ? `Kuinn searched for ${view.set.query.join(', ')}. ` : ''}Read ${when(view.set.fetched_at)}. A clearer name, fabric or fit can help the next search.`}
                actions={canEdit ? <EditLink productId={id} field="title">Edit the product</EditLink> : undefined}
              />
            ) : (
              <EmptyState icon="alert" title="The search could not finish" description={`${view.why} Read ${when(view.set.fetched_at)}. Try again later.`} />
            )}
          </LaCard>
        )}
      </div>
    </Shell>
  )
}

const countText = (n: number) => (n === 1 ? '1 product found' : `${n} products found`)

function Found({ set, productId, canEdit, canConnect }: { set: ComparableSet; productId: string; canEdit: boolean; canConnect: boolean }) {
  const [all, setAll] = useState(false)
  const items = set.items ?? []
  const position = set.price_position
  const range = position ?? set.price_range
  // When not one of them has a rank, that is said once below, not on every row.
  const ranked = items.some((i) => i.sales_rank != null)
  const facts = sourcesOf(items.map((i) => i.facts_source))
  const prices = sourcesOf(items.map((i) => i.price_source))
  const own = sourcesOf([position?.own_source])
  // Null on a server that does not work it out yet: the page is then as it was.
  const insights = set.insights
  const places = { productId, listingId: useListingToEdit(insights, productId) }
  const price = (
    <PositionCard set={set} own={amountText(position?.own_price)} range={range}>
      <Gaps reasons={priceGaps(set)} testId="price-gaps" />
      {own ? (
        <p className="mt-3 text-caption text-ink-2" data-testid="own-source">
          Your price: {own}.
        </p>
      ) : null}
      {range && !position ? (
        <div className="mt-3 flex flex-col items-start gap-2 text-small text-ink-2" data-testid="no-own-price">
          <p>This product has no single selling price, so Kuinn can’t say where yours sits.</p>
          {canEdit ? <EditLink productId={productId} field="selling_price">Add a selling price</EditLink> : null}
        </div>
      ) : null}
      {set.pricing === 'role_missing' ? (
        <div className="mt-3 flex flex-col items-start gap-2 text-small text-ink-2" data-testid="no-price-access">
          <p>{canConnect ? 'Connecting the same Amazon account again may turn prices on.' : 'An owner or admin can connect the same Amazon account again. That may turn prices on.'}</p>
          {canConnect ? <ConnectAmazon label="Go to marketplaces" /> : null}
        </div>
      ) : null}
    </PositionCard>
  )
  const grid = (
    <div className="grid items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
      <LaCard className="min-w-0" data-testid="similar-products">
        <CardHead title={countText(items.length)} sub={set.query?.length ? <span className="[overflow-wrap:anywhere]">Searched for {set.query.join(', ')}</span> : undefined} />
        <ul id="similar-list" className="mt-2 flex flex-col" aria-label="Similar products on Amazon">
          {items.slice(0, all ? undefined : FIRST_VIEW).map((item) => (
            <ItemRow key={item.asin} item={item} quiet={ranked ? undefined : 'sales_rank'} onAmazon={!!insights} />
          ))}
        </ul>
        {items.length > FIRST_VIEW ? (
          <Button variant="secondary" size="sm" className="mt-3" aria-expanded={all} aria-controls="similar-list" onClick={() => setAll((on) => !on)} data-testid="show-all">
            {all ? `Show the first ${FIRST_VIEW}` : `Show all ${items.length}`}
          </Button>
        ) : null}
        <div className="mt-3 flex flex-col gap-0.5 text-caption text-ink-2" data-testid="similar-sources">
          {facts ? <p>{ranked ? 'Names, brands and ranks' : 'Names and brands'}: {facts}.</p> : null}
          {prices ? <p>Prices: {prices}.</p> : null}
          {facts || prices ? null : <p>Read {when(set.fetched_at)}.</p>}
          <p>{ranked ? '' : 'No sales ranks for these products. '}{insights ? 'Amazon does not give ratings.' : 'Reviews and ratings are never read.'}</p>
        </div>
      </LaCard>
      {insights ? (
        <div className="flex min-w-0 flex-col gap-4">
          {price}
          <ShownByMost insights={insights} />
        </div>
      ) : (
        price
      )}
    </div>
  )
  if (!insights) return grid
  return (
    <div className="flex flex-col gap-4">
      <NextSteps insights={insights} readAt={set.fetched_at} places={places} />
      {grid}
      <ResearchMore insights={insights} places={places} />
    </div>
  )
}
