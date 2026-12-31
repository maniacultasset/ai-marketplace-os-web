/**
 * Product detail (hi-fi p17) with tabs Overview, Variants, Media, Content, Marketplaces, Validation
 * and Activity (`?tab=`). Reads:
 *   GET /products/{id}                       the product (exact number literals kept)
 *   GET /products (walk)                     its variants (parent_product_id) and parent
 *   GET /listings?product_id=…               its listing per marketplace
 *   GET /issues?status=open (walk)           open issues of those listings
 *   GET /issues?status=auto_fixed&listing_id= what Kuinn fixed on each listing's current version
 *   GET /listings/{id}                       validation summary (Validation tab)
 *   GET /listings/{id}/history               per-listing history (Activity tab)
 *   GET /listings/{id}/versions              who made, edited and approved each version (Activity tab)
 * Writes: POST /listings/generate ("Write for …", AddMarketplaceDialog); image upload in the Media tab.
 */
import { useQueries } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { isNotFound } from '@/api/errors'
import { Page } from '@/components/app/page-header'
import {
  ComingSoon,
  AttentionCard,
  CardHead,
  CONCEPT_ICON,
  DashedCard,
  Icon,
  IconGlyph,
  LaCard,
  MARKETPLACES,
  MarketplaceName,
  RoadmapFoldItem,
  RoadmapChip,
  StatusChip,
  TagChip,
  UnavailableButton,
  VariantCell,
  WaitlistButton,
  type MarketplaceInfo,
} from '@/components/la'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { NotFound } from '@/components/states/not-found'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ProductImagesCard } from '@/features/analytics-images/images/images-card'
import { SimilarProductsButton } from '@/features/competitors/similar-products-link'
import { useFixCounts } from '@/features/home-inbox/api'
import { AutoFixedChip } from '@/features/listing-flow/auto-fix'
import { DRAFT_HINT, draftLabel, openListingLabel } from '@/features/listing-flow/format'
import { currentFindings, dedupeFindings, type ErrorItem } from '@/features/listing-flow/gates'
import { listingDetailQuery, listingPreviewQuery, useListingHistory, useListingSubmissions, useListingVersions } from '@/features/listings/api'
import { recallJob } from '@/features/listings/job-memory'
import { StatusReason } from './status-reason'
import { blockedReason, historyLabel, historyReason, isBusy, statusReasonLabel, validationBlocking } from '@/features/listings/model'
import { useStoppedSend } from '@/features/listings/stopped-send'
import { versionRow } from '@/features/listings/versions'
import { auditActorLabel } from '@/features/marketplaces-settings/model'
import { comingSoon, comingSoonReason, draftOpen } from '@/features/marketplaces/meta'
import { useProduct, type ProductDetail } from '@/features/products/api'
import { RelativeTime } from '@/features/products/format'
import { ProductMoreMenu } from '@/features/products/product-more-menu'
import { ARCHIVED_DRAFT_REASON, ARCHIVED_NOTE, archivedFamilyNote } from '@/features/products/archive'
import { Banner } from '@/components/la/banner'
import { mainView, useRefreshProductViews } from '@/features/products/image-views'
import { Can, OP_ACTION, useCan } from '@/lib/permissions'
import { useKeys } from '@/lib/query-keys'
import { useMe } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { AddMarketplaceDialog } from './add-marketplace-dialog'
import { useAllListings, useAllProducts, useArchivedProducts, useOpenIssues } from './catalog'
import {
  cellChip,
  firstListable,
  productCategoryLabel,
  variantAxis,
  matrixKey,
  mergeById,
  overallChip,
  sizeOnlyMatrix,
  variantMatrix,
  variantsSubtitle,
  type Listing,
  type Marketplace,
  type Product,
} from './catalog-model'
import { useConnectedMarketplaces } from './list-on'
import { ProductDetailsCard, ProductDetailsEditor } from './product-details'
import { useProductEditSession, type ProductEditSession } from './product-edit-session'
import { PhotoRemovedNote } from './photo-removed-note'
import { isThere, priceMayBeThere, priceWasSent, sharedPrices, type PriceField } from './price-on-amazon'
import { manufacturerSource } from '@/features/products/edit-model'
import { CategorySuggestionCard } from '@/features/assist/category-suggestion-card'
import { DETAIL_TABS, isEditTarget, type DetailTab } from './detail-tabs'
import { useEditAt } from './edit-at'
import { ProductThumb } from './products-page'
import { marketplaceLink } from '@/features/listings/external-link'
import { recategorizeState } from '@/features/products/recategorize'
import { CHANGE_CATEGORY_ID, ChangeCategoryButton } from '@/features/products/recategorize-dialog'
import { useChipContext } from '@/features/listing-flow/publishing'
import { isNotBuyable, isStoppedByProblem, needsYourInfo, needsYourInfoLabel, notBuyableNext, onlyWaitsForFormat, waitsForFormat, withoutFormatGap } from '@/lib/listing-chip'
import { WaitingSizes } from './waiting-sizes'
import { WaitingLine } from '@/features/listing-flow/waiting-line'

const TAB_LABEL: Record<DetailTab, string> = {
  overview: 'Overview',
  variants: 'Variants',
  media: 'Photos',
  content: 'Content',
  marketplaces: 'Marketplaces',
  validation: 'Checks',
  activity: 'Activity',
}

/** Same frame as the loaded page (header, tabs, the deep-linked tab's body) so nothing jumps. */
function DetailSkeleton({ tab }: { tab: DetailTab }) {
  return (
    <Page>
      <div aria-busy="true" aria-label="Loading product">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6">
          <div className="flex min-w-0 flex-1 basis-64 items-center gap-3.5">
            <Skeleton className="size-16 shrink-0 rounded-card" />
            <div className="flex min-w-0 flex-col gap-2">
              <Skeleton className="h-7 w-72 max-w-full" />
              <Skeleton className="h-4 w-56 max-w-full" />
            </div>
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-9 w-24 rounded-control" />
            <Skeleton className="h-9 w-24 rounded-control" />
          </div>
        </div>
        <div className="mb-5 flex h-[42px] items-center gap-6 overflow-hidden border-b border-line">
          {DETAIL_TABS.map((t) => (
            // Each bar about as wide as its label, so the real tabs land where the bars were.
            <Skeleton key={t} className="h-4 shrink-0" style={{ width: `${TAB_LABEL[t].length * 0.5 + 0.5}rem` }} />
          ))}
        </div>
        <DetailSkeletonBody tab={tab} />
      </div>
    </Page>
  )
}

function DetailSkeletonBody({ tab }: { tab: DetailTab }) {
  switch (tab) {
    case 'overview':
      return (
        <div className="flex flex-col gap-4">
          <PendingSupportedGrid />
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-56 rounded-card" />
            <Skeleton className="h-56 rounded-card" />
          </div>
        </div>
      )
    case 'marketplaces':
      return (
        <div className="flex flex-col gap-4">
          <PendingSupportedGrid detailed />
          <MoreMarketplaces />
        </div>
      )
    case 'media':
      return (
        <div className="max-w-4xl">
          <ImagesCardSkeleton />
        </div>
      )
    case 'variants':
      return (
        <LaCard pad="none" className="overflow-hidden">
          <div className="p-5">
            <CardHead title="Variants" sub="Each size and colour you make, as its own SKU." />
          </div>
          <VariantRowsSkeleton />
        </LaCard>
      )
    case 'content':
    case 'validation':
    case 'activity':
      return <TabCardsSkeleton />
  }
}

function PendingSupportedGrid({ detailed }: { detailed?: boolean }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {SUPPORTED.map((m) => (
        <PendingMarketplaceCard key={m.id} m={m} detailed={detailed} />
      ))}
    </div>
  )
}

/** The Media tab's images card while the product loads: head, drop zone, two image rows. */
function ImagesCardSkeleton() {
  return (
    <Card className="gap-0 py-0" aria-busy="true" aria-label="Loading photos">
      <CardHeader className="flex h-12 flex-row items-center justify-between gap-3 border-b py-0 [.border-b]:pb-0">
        <CardTitle>Photos</CardTitle>
      </CardHeader>
      <div className="flex flex-col gap-3 p-4 sm:p-5">
        <Skeleton className="h-9 w-40 rounded-control" />
        <Skeleton className="min-h-28 rounded-lg" />
      </div>
      <ul className="divide-y divide-border/70 border-t">
        {[0, 1].map((i) => (
          <li key={i} className="flex min-h-16 items-center gap-3 px-5 py-3">
            <Skeleton className="size-10 shrink-0 rounded-md" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-3 w-56 max-w-full" />
            </div>
            <Skeleton className="h-[22px] w-20 shrink-0 rounded-full" />
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** Three table rows at the variants table's real row height. */
function VariantRowsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading variants">
      <div className="h-[38px] bg-sunken" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex h-12 items-center gap-6 border-t border-line px-5">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-4 w-8" />
          <Skeleton className="ml-auto hidden h-3 w-14 sm:block" />
        </div>
      ))}
    </div>
  )
}

/** Skeleton for inside text (a <p>, a link): a span, so the markup stays valid. */
function InlineSkeleton({ className }: { className?: string }) {
  return <span aria-hidden className={cn('skeleton inline-block rounded-md bg-subtle align-middle', className)} />
}

/** A tab's cards while its listings load: two card-shaped placeholders. */
function TabCardsSkeleton() {
  return (
    <div className="grid gap-4 md:grid-cols-2" aria-busy="true" aria-label="Loading">
      {[0, 1].map((i) => (
        <LaCard key={i} className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-6 w-28" />
            <Skeleton className="h-[22px] w-20 rounded-full" />
          </div>
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="mt-1 h-[30px] w-28 rounded-control" />
        </LaCard>
      ))}
    </div>
  )
}

interface DetailData {
  product: ProductDetail
  parent: Product | null
  variants: Product[]
  listings: Partial<Record<Marketplace, Listing>>
  issuesByListing: Map<string, number>
  /** Fixes Kuinn made on each listing's current version. A failed read counts none (the chip is extra). */
  autoFixByListing: Map<string, number>
  /** The fix counts are still on their first read: the cards hold their placeholders. */
  autoFixPending: boolean
  listingsPending: boolean
  /** The listings read failed with nothing loaded: whether the product has one is unknown. */
  listingsFailed: boolean
  listingsError: unknown
  retryListings: () => void
  /** Open issues: counts show only when 'ready', 'Unknown' on 'error'. */
  issuesState: 'pending' | 'error' | 'ready'
  /** The listing on Amazon whose price Amazon may have; its sends tell for sure. */
  pricedListingId: string | null
  /** The prices its sizes take from it. None while the sizes are not all read. */
  sharedPrices: PriceField[]
  /** The product walk that finds variants and the parent; nothing says "no variants" before it lands. */
  variantsPending: boolean
  variantsError: unknown
  retryVariants: () => void
  isVariant: boolean
}

const NO_LISTINGS: Listing[] = []

export function ProductDetailPage({ productId, tab, edit, check, askPhoto }: { productId: string; tab: DetailTab; edit?: string; check?: string; askPhoto?: boolean }) {
  const q = useProduct(productId)
  const all = useAllProducts()
  // An archived style's variants (and a variant's style) are archived with it and leave the
  // default list: read the archived products too, so the family still shows.
  const archivedQ = useArchivedProducts(!!q.data?.archived_at)
  const withArchived = !!q.data?.archived_at
  const listingsQ = useAllListings({ productId })
  const issuesQ = useOpenIssues()
  // Fix counts per listing (current version); a listing re-read keeps the same rows array.
  const autoFix = useFixCounts(listingsQ.data?.rows ?? NO_LISTINGS)
  const refetchAll = all.refetch
  const refetchArchived = archivedQ.refetch
  const refetchListings = listingsQ.refetch

  const data = useMemo<DetailData | null>(() => {
    if (!q.data) return null
    const p = q.data
    const rows = withArchived ? mergeById(all.data?.rows ?? [], archivedQ.data?.rows ?? []) : (all.data?.rows ?? [])
    const listings: Partial<Record<Marketplace, Listing>> = {}
    for (const l of listingsQ.data?.rows ?? []) {
      const prev = listings[l.marketplace]
      if (!prev || Date.parse(l.updated_at) > Date.parse(prev.updated_at)) listings[l.marketplace] = l
    }
    const issuesByListing = new Map<string, number>()
    for (const i of issuesQ.data?.rows ?? []) issuesByListing.set(i.listing_id, (issuesByListing.get(i.listing_id) ?? 0) + 1)
    const variants = rows.filter((r) => r.parent_product_id === p.id)
    const allRead = [all.data, ...(withArchived ? [archivedQ.data] : [])].every((w) => w && !w.truncated)
    return {
      product: p,
      parent: p.parent_product_id ? (rows.find((r) => r.id === p.parent_product_id) ?? null) : null,
      variants,
      listings,
      issuesByListing,
      autoFixByListing: autoFix.counts,
      autoFixPending: autoFix.pending,
      listingsPending: listingsQ.isPending,
      listingsFailed: !listingsQ.data && !!listingsQ.error,
      listingsError: listingsQ.data ? null : listingsQ.error,
      retryListings: () => void refetchListings(),
      issuesState: issuesQ.data ? 'ready' : issuesQ.error ? 'error' : 'pending',
      pricedListingId: listings.amazon && issuesQ.data && !issuesQ.data.truncated && priceMayBeThere(listings.amazon, issuesQ.data.rows) ? listings.amazon.id : null,
      sharedPrices: allRead ? sharedPrices(variants) : [],
      variantsPending: all.isPending || (withArchived && archivedQ.isPending),
      variantsError: (all.data ? null : all.error) ?? (withArchived && !archivedQ.data ? archivedQ.error : null),
      retryVariants: () => {
        void refetchAll()
        if (withArchived) void refetchArchived()
      },
      isVariant: !!p.parent_product_id,
    }
  }, [q.data, all.data, all.isPending, all.error, refetchAll, withArchived, archivedQ.data, archivedQ.isPending, archivedQ.error, refetchArchived, listingsQ.data, listingsQ.isPending, listingsQ.error, refetchListings, issuesQ.data, issuesQ.error, autoFix])

  if (q.isPending) return <DetailSkeleton tab={tab} />
  if (q.error || !data) {
    if (isNotFound(q.error) || (q.error && q.error.status === 422))
      return (
        <Page>
          <NotFound title="Product not found" description="There is no product with this ID in this brand." backTo="/products" backLabel="Back to products" />
        </Page>
      )
    return (
      <Page>
        <LaCard pad="none">
          <ErrorState error={q.error} title="Couldn’t load this product" onRetry={() => void q.refetch()} />
        </LaCard>
      </Page>
    )
  }

  return <LoadedDetail key={data.product.id} data={data} tab={tab} edit={edit} check={check} askPhoto={askPhoto} />
}

/**
 * The page once the product is loaded. The product editor's draft lives here, above the tabs,
 * so switching tabs while editing keeps it.
 */
function LoadedDetail({
  data,
  tab,
  edit,
  check,
  askPhoto,
}: {
  data: DetailData
  tab: DetailTab
  /** `?check=`: focus goes to this detail in "From photos", once, and the editor stays closed. */
  check?: string
  /** `?ask=photo`: focus goes to the question about a photo, once it shows. */
  askPhoto?: boolean
  /**
   * `?edit=`: `barcode` opens the editor at the barcode choice; an attribute key (Review's "Add
   * on the product") or a price (`mrp`, `selling_price`) opens it on that field. `category` does too, but for a
   * product with a listing it leads to "Change" beside the category: the editor cannot change it there.
   * Each is used once, then dropped from the address.
   */
  edit?: string
}) {
  const navigate = useNavigate()
  const can = useCan()
  const canEdit = can(OP_ACTION['PATCH /products/{product_id}'])
  const productId = data.product.id
  // A variant's manufacturer may be its style's: read the style (lists carry no manufacturer).
  const parentQ = useProduct(data.product.parent_product_id)
  const source = manufacturerSource(data.product, data.isVariant ? parentQ.data : null)
  const edits = useProductEditSession(data.product, data.isVariant, source, !data.isVariant && data.variants.length > 0, data.variants)
  const editing = edits.editing
  const sends = useListingSubmissions(data.pricedListingId ?? '', editing && !!data.pricedListingId)
  const pricesOnAmazon = data.pricedListingId && priceWasSent(sends.rows) ? data.sharedPrices : []
  const session: ProductEditSession = { ...edits, save: () => edits.save(pricesOnAmazon) }
  const p = data.product
  const refreshViews = useRefreshProductViews(productId)
  const overall = overallChip(Object.values(data.listings), useChipContext())
  // The header's one primary action: the first listing a person has to look at, if any.
  const review = data.listingsPending || data.listingsFailed ? undefined : listingsIn(data).find(needsReview)
  const setTab = (t: string) =>
    void navigate({ to: '/products/$productId', params: { productId }, search: t === 'overview' ? {} : { tab: t as DetailTab }, replace: true })
  // `?edit=<key>`: open the editor once and drop the key from the URL, so Back or a reload never
  // reopens it; the field takes focus once the editor is on screen.
  const [focusField, setFocusField] = useState(edit && !isEditTarget(edit) ? edit : undefined)
  const opened = useRef(false)
  const goToChange = useRef(false)
  // Only the listings tell which of the two places changes the category.
  const waits = focusField === 'category' && canEdit && !data.isVariant && data.listingsPending
  const toChange = focusField === 'category' && canEdit && hasChangeCategory(data)
  useEffect(() => {
    if (!focusField || opened.current || waits) return
    opened.current = true
    // Dropping the key must not scroll the page back to the top, away from the field.
    void navigate({ to: '/products/$productId', params: { productId }, search: {}, replace: true, resetScroll: false })
    if (toChange) goToChange.current = true
    else if (canEdit && !session.editing) session.start()
  }, [focusField, waits, toChange, canEdit, navigate, productId, session])
  useEffect(() => {
    if (!goToChange.current || tab !== 'overview') return
    // After the page change itself has moved focus to the content (AppShell).
    const t = window.setTimeout(() => {
      goToChange.current = false
      const change = document.getElementById(CHANGE_CATEGORY_ID)
      change?.scrollIntoView({ block: 'center' })
      // With its ring also after a click: it is what to press next.
      change?.focus({ preventScroll: true, focusVisible: true })
    }, 0)
    return () => window.clearTimeout(t)
  }, [toChange, tab])
  const [checkFact, setCheckFact] = useState(edit ? undefined : check)
  useEffect(() => {
    if (check) void navigate({ to: '/products/$productId', params: { productId }, search: {}, replace: true, resetScroll: false })
  }, [check, navigate, productId])
  /** From the question about a photo: the editor opens on the field that says what the photo does not show. */
  const editField = (field: 'color' | 'title') => {
    opened.current = true
    setFocusField(field)
    setTab('overview')
    if (!session.editing) session.start()
  }

  useEditAt({ edit: edit && isEditTarget(edit) ? edit : undefined, ready: !data.variantsPending, canEdit, editing, tab, start: session.start, clear: () => setTab('overview') })

  return (
    <Page>
      {/* The actions stay on the name's row, or drop under it as one group. */}
      <header className="flex flex-wrap items-center justify-between gap-4 pb-6">
        <div className="flex min-w-0 flex-1 basis-64 items-center gap-3.5">
          <ProductThumb
            size={64}
            className="shrink-0 rounded-card"
            src={mainView(p)}
            alt={`${p.title} main photo`}
            onError={refreshViews}
          />
          <div className="min-w-0">
            {/* Long titles wrap to two lines, and the full title is the tooltip. */}
            <h1 className="line-clamp-2 font-display text-h1 break-words text-ink" title={p.title} data-testid="product-title">
              {p.title}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-body text-ink-2">
              {data.isVariant ? null : data.listingsPending ? (
                <InlineSkeleton className="mr-1 h-[22px] w-20 shrink-0 rounded-full" />
              ) : data.listingsFailed ? (
                // The listings read failed: the state is unknown, never "Draft".
                <StatusChip status="not-listed" className="mr-1 shrink-0" data-testid="product-status-unknown">
                  Unknown
                </StatusChip>
              ) : (
                <StatusChip status={overall.status} className="mr-1 shrink-0">
                  {overall.label}
                </StatusChip>
              )}
              <span data-testid="product-sku">{p.sku}</span>
              <span aria-hidden>·</span>
              <span data-testid="product-category">{productCategoryLabel(p.category, p.product_type)}</span>
              {data.isVariant ? null : data.variantsPending ? (
                <>
                  <span aria-hidden>·</span>
                  <InlineSkeleton className="h-4 w-20" />
                </>
              ) : data.variants.length ? (
                <>
                  <span aria-hidden>·</span>
                  <span>
                    {data.variants.length} {data.variants.length === 1 ? 'variant' : 'variants'}
                  </span>
                </>
              ) : null}
              {data.isVariant ? (
                <>
                  <span aria-hidden>·</span>
                  <span>
                    Variant of{' '}
                    <Link to="/products/$productId" params={{ productId: p.parent_product_id! }} className="font-semibold text-brand hover:underline">
                      {data.variantsPending ? (
                        <InlineSkeleton className="h-4 w-20" />
                      ) : (
                        (data.parent?.sku ?? 'its style')
                      )}
                    </Link>
                  </span>
                </>
              ) : null}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && !editing ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setTab('overview')
                session.start()
              }}
              data-testid="header-edit"
            >
              <IconGlyph icon={CONCEPT_ICON.edit} size={16} />
              Edit
            </Button>
          ) : null}
          {/* Once it is on Amazon its listing has a page for this, with its own item in it. */}
          {data.isVariant || p.archived_at || data.listingsPending || data.listingsFailed || data.listings.amazon?.external_id ? null : <SimilarProductsButton productId={productId} />}
          {review ? (
            <Button asChild data-testid="header-review">
              <Link to="/listings/$listingId/review" params={{ listingId: review.id }}>
                {openListingLabel(marketplaceName(review.marketplace))}
              </Link>
            </Button>
          ) : null}
          <HeaderListOn data={data} variant={review ? 'secondary' : 'primary'} />
          <ProductMoreMenu
            product={p}
            listings={Object.values(data.listings)}
            listingsReady={!data.listingsPending && !data.listingsFailed}
            variants={data.variants.length}
          />
        </div>
      </header>

      {p.archived_at ? (
        <Banner tone="neutral" icon="info" role="status" title="Archived" data-testid="product-archived">
          <span className="text-small text-ink-2">{ARCHIVED_NOTE} Unarchive it from the More menu (owners and admins).</span>
        </Banner>
      ) : null}

      <WaitingSizes product={p} variants={data.variantsPending || data.variantsError ? null : data.variants} listed={data.listingsPending || data.listingsFailed || Object.values(data.listings).some((l) => l.status !== 'created')} />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList variant="line" aria-label="Product sections">
          {DETAIL_TABS.map((t) => (
            <TabsTrigger key={t} value={t} data-testid={`tab-${t}`}>
              {TAB_LABEL[t]}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="overview">
          <OverviewTab data={data} session={session} onEdit={canEdit ? session.start : undefined} focusField={focusField} onFocused={() => setFocusField(undefined)} checkFact={checkFact} onChecked={() => setCheckFact(undefined)} />
        </TabsContent>
        <TabsContent value="variants">
          <VariantsTab data={data} />
        </TabsContent>
        <TabsContent value="media">
          <div className="max-w-4xl">
            <ProductImagesCard product={p} focusQuestion={askPhoto} onEditDetails={canEdit ? editField : undefined} removedNote={data.listings.amazon && isThere(data.listings.amazon) ? <PhotoRemovedNote listingId={data.listings.amazon.id} /> : null} />
          </div>
        </TabsContent>
        <TabsContent value="marketplaces">
          <MarketplaceCards data={data} detailed />
        </TabsContent>
        <TabsContent value="content">
          <ContentTab data={data} />
        </TabsContent>
        <TabsContent value="validation">
          <ValidationTab data={data} />
        </TabsContent>
        <TabsContent value="activity">
          <ActivityTab data={data} />
        </TabsContent>
      </Tabs>
    </Page>
  )
}

/* ---------------------------------------------------------------------------------------------- */

/** One key column for every key-value list on this page, so values line up across cards. */
const KV_GRID = 'grid grid-cols-[minmax(96px,max-content)_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2'

function KV({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className={cn('mt-3 text-small', KV_GRID)}>
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="whitespace-nowrap text-ink-2">{k}</dt>
          <dd className="min-w-0 truncate text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Card action row: pinned to the card's bottom so buttons line up across a grid row. */
const CARD_ACTIONS = 'mt-auto flex flex-wrap gap-2 pt-3'
const CARD_FRAME = 'flex h-full flex-col'

/**
 * The first supported marketplace this product has no listing on, if the user may start one.
 * Flipkart only once it is connected (marketplaces/meta `draftOpen`).
 */
function useFirstUnlisted(data: DetailData): MarketplaceInfo | 'pending' | null {
  const can = useCan()
  const { connected } = useConnectedMarketplaces()
  if (!can('listing:generate') || data.isVariant) return null
  if (data.listingsPending || connected === null) return 'pending'
  // Unknown listings are not "no listings": offering a draft could make a duplicate.
  if (data.listingsFailed) return null
  const id = firstListable(data.listings, connected)
  return id ? (MARKETPLACES.find((m) => m.id === id) ?? null) : null
}

/** A listing that waits for a person: needs review, blocked, or ready to approve. */
function needsReview(l: Listing): boolean {
  const s = cellChip(l).status
  return s === 'needs-you' || s === 'blocked' || (l.status === 'validated' && !onlyWaitsForFormat(l))
}

const SUPPORTED = MARKETPLACES.filter((m) => m.supported)
const UNSUPPORTED = MARKETPLACES.filter((m) => !m.supported)
const marketplaceName = (id: Marketplace) => MARKETPLACES.find((m) => m.id === id)?.name ?? id

function HeaderListOn({ data, variant = 'primary' }: { data: DetailData; variant?: 'primary' | 'secondary' }) {
  const first = useFirstUnlisted(data)
  const [open, setOpen] = useState(false)
  // A listing needs a category first (422 at `category`): no List action before one is chosen.
  if (data.product.category === null) return null
  if (first === 'pending') return <Skeleton className="h-9 w-32 rounded-control" />
  if (!first) return null
  if (data.product.archived_at)
    return (
      <UnavailableButton variant={variant} reason={ARCHIVED_DRAFT_REASON} data-testid="header-list-on">
        {draftLabel(first.name)}
      </UnavailableButton>
    )
  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)} title={DRAFT_HINT} data-testid="header-list-on">
        {draftLabel(first.name)}
      </Button>
      {open ? (
        <AddMarketplaceDialog
          open
          onOpenChange={setOpen}
          products={[data.product]}
          listingsOf={() => data.listings}
          initial={[first.id as Marketplace]}
        />
      ) : null}
    </>
  )
}

function MarketplaceCards({ data, detailed }: { data: DetailData; detailed?: boolean }) {
  const can = useCan()
  const { connected } = useConnectedMarketplaces()
  const [adding, setAdding] = useState<Marketplace | null>(null)
  return (
    <>
      <div className="flex flex-col gap-4">
        {data.listingsFailed ? (
          <ListingsFailed data={data} />
        ) : (
        <div className="grid gap-4 lg:grid-cols-2" data-testid="marketplace-cards">
          {SUPPORTED.map((m) => (
            <MarketplaceCard
              key={m.id}
              m={m}
              data={data}
              detailed={detailed}
              onList={can('listing:generate') && !data.isVariant && data.product.category !== null ? setAdding : null}
              connected={connected}
            />
          ))}
        </div>
        )}
        {detailed ? <MoreMarketplaces /> : null}
      </div>
      {adding ? (
        <AddMarketplaceDialog
          open
          onOpenChange={(v) => {
            if (!v) setAdding(null)
          }}
          products={[data.product]}
          listingsOf={() => data.listings}
          initial={[adding]}
        />
      ) : null}
    </>
  )
}

/** The listings read failed: one error with Retry, never "Not listed" or a "Write for" offer. */
function ListingsFailed({ data }: { data: DetailData }) {
  return (
    <LaCard pad="none" data-testid="listings-failed">
      <ErrorState compact error={data.listingsError} title="Couldn’t load this product’s listings" onRetry={data.retryListings} />
    </LaCard>
  )
}

/**
 * Marketplaces not supported yet: one closed line on the Marketplaces tab that opens to a quiet row
 * each, with its chip and its waitlist control (DESIGN p17). No data needed, so the loading frame
 * shows the same line.
 */
export function MoreMarketplaces() {
  return (
    <ul aria-label="More marketplaces" data-testid="more-marketplaces">
      <RoadmapFoldItem>
        {UNSUPPORTED.map((m) => (
          <li key={m.id} className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-4 pb-2.5 last:border-b-0">
            <MarketplaceName id={m.id} size="xs" className="gap-2 text-small" />
            {/* One wording for all four, as on the landing page (prod QA 9 Nov, item 4). On a phone
                the chip and link wrap under a long name instead of running off the card. */}
            <span className="ml-auto flex shrink-0 items-center gap-3" data-testid={`more-marketplaces-${m.id}`}>
              <RoadmapChip />
              <WaitlistButton
                variant="link"
                size="xs"
                name={m.name}
                className="h-auto px-0 text-caption font-medium text-ink-3 no-underline aria-disabled:opacity-100"
              />
            </span>
          </li>
        ))}
      </RoadmapFoldItem>
    </ul>
  )
}

/** A supported marketplace while its listing loads: the real header, then placeholders at card height. */
function PendingMarketplaceCard({ m, detailed }: { m: MarketplaceInfo; detailed?: boolean }) {
  return (
    <LaCard pad="sm" className={CARD_FRAME} aria-busy="true">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <MarketplaceName id={m.id} />
        <Skeleton className="h-[22px] w-20 rounded-full" />
      </div>
      {detailed ? (
        <div className="mt-3 flex flex-col gap-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className={cn('h-4', i % 2 ? 'w-3/4' : 'w-full')} />
          ))}
        </div>
      ) : (
        <Skeleton className="mt-3.5 h-3 w-48 max-w-full" />
      )}
      <div className={CARD_ACTIONS}>
        <Skeleton className="h-[30px] w-28 rounded-control" />
      </div>
    </LaCard>
  )
}

function MarketplaceCard({
  m,
  data,
  detailed,
  onList,
  connected,
}: {
  m: MarketplaceInfo
  data: DetailData
  detailed?: boolean
  onList: ((m: Marketplace) => void) | null
  /** Connected marketplaces; null while loading. Flipkart drafts wait for a connection. */
  connected: readonly Marketplace[] | null
}) {
  const chipCtx = useChipContext()
  const id = m.id as Marketplace
  // Chip, issues and actions land together.
  if (data.listingsPending || data.issuesState === 'pending' || data.autoFixPending) return <PendingMarketplaceCard m={m} detailed={detailed} />
  const l = data.listings[id]
  // Publishing is not open there yet (Flipkart): say so, with no List action (prod QA 9 Nov, item 3).
  if (!l && connected !== null && comingSoon(id, connected)) {
    return (
      <DashedCard pad="sm" className={CARD_FRAME} data-testid={`marketplace-card-${id}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <MarketplaceName id={m.id} />
          <ComingSoon />
        </div>
        <p className="mt-3 text-small text-ink-2" data-testid={`coming-soon-${id}`}>
          {comingSoonReason(id)}
        </p>
      </DashedCard>
    )
  }
  if (!l) {
    return (
      <DashedCard pad="sm" className={CARD_FRAME}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <MarketplaceName id={m.id} />
          <StatusChip status="not-listed" />
        </div>
        <p className="mt-3 text-small text-ink-2">
          {data.isVariant
            ? 'Variants are listed through their style.'
            : data.product.archived_at
              ? `No listing written for this product. ${ARCHIVED_DRAFT_REASON}`
              : `No listing written for this product yet. ${DRAFT_HINT}`}
        </p>
        {onList ? (
          <div className={CARD_ACTIONS}>
            {data.product.archived_at ? (
              <UnavailableButton variant="secondary" size="sm" reason={ARCHIVED_DRAFT_REASON} data-testid={`list-on-${id}`}>
                {draftLabel(m.name)}
              </UnavailableButton>
            ) : draftOpen(id, connected) ? (
              <Button variant="secondary" size="sm" onClick={() => onList(id)} title={DRAFT_HINT} data-testid={`list-on-${id}`}>
                {draftLabel(m.name)}
              </Button>
            ) : (
              // Accounts still loading: same button, held, so the card never changes size.
              <Button variant="secondary" size="sm" disabled data-testid={`list-on-${id}`}>
                {draftLabel(m.name)}
              </Button>
            )}
          </div>
        ) : null}
      </DashedCard>
    )
  }
  const chip = cellChip(l, chipCtx)
  // The blockers: the open issues, or the server's count when it is higher (its issues of the
  // current version). A block with none still says why (prod QA 9 Nov, item 23: "Blocked · 0 open
  // issues").
  const issues = Math.max(data.issuesByListing.get(l.id) ?? 0, l.needs_you_count ?? 0)
  const fixed = data.autoFixByListing.get(l.id) ?? 0
  const blockedWhy = blockedReason(l, issues)
  // The chip already carries this listing's one number ("Needs you · 4 to fix"): the line under it
  // says why, never a second count. Every open issue is counted on the Marketplaces tab.
  const waits = needsYourInfo(l) && l.status !== 'published'
  const toFix = waits ? (l.needs_you_count ?? 0) : 0
  const why = waits ? (statusReasonLabel(l.status_reason) ?? 'See what to fix in the review') : data.issuesState === 'error' ? null : blockedWhy
  const issuesText =
    data.issuesState === 'error' ? (
      <span title="Couldn’t load issues.">Unknown</span>
    ) : (
      `${issues} open${toFix ? `, ${toFix} ${toFix === 1 ? 'blocks' : 'block'} approval` : ''}`
    )
  const live = l.marketplace_state === 'live' || l.marketplace_state === 'partially_live'
  const notBuyable = isNotBuyable(l)
  const stopped = isStoppedByProblem(l)
  const link = live || notBuyable || stopped ? marketplaceLink(l) : null
  const busy = isBusy(l.status)
  const runJob = busy ? recallJob(l.id) : null
  const Frame = chip.status === 'needs-you' || chip.status === 'blocked' ? AttentionCard : LaCard
  const viewLive =
    link ? (
      <a
        href={link.href}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 font-semibold text-brand hover:underline"
        data-testid={`marketplace-link-${id}`}
      >
        {link.idLabel ?? (live ? 'View live' : `Open on ${m.name}`)}
        <span className="sr-only"> (opens in a new tab)</span>
        <Icon name="external" size={14} />
      </a>
    ) : null
  return (
    <Frame pad="sm" className={CARD_FRAME} data-testid={`marketplace-card-${id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <MarketplaceName id={m.id} />
        <span title={`Listing ${l.id}`} className="shrink-0">
          <StatusChip status={chip.status}>{chip.label}</StatusChip>
        </span>
      </div>
      <WaitingLine listings={[l]} className="mt-3 text-small" />
      {detailed ? (
        <KV
          rows={[
            // No raw listing id here (prod QA 9 Nov, items 7 and 18): the status says what it is.
            ...(busy ? [] : ([['Link', viewLive ?? 'Not yet']] as [string, ReactNode][])),
            ['Updated', <RelativeTime key="s" iso={l.status_changed_at} />],
            ['Issues', <span key="i" className="whitespace-normal tabular-nums" data-testid={`marketplace-issues-${id}`}>{issuesText}</span>],
            ...(fixed ? ([['Fixed for you', <AutoFixedChip key="f" listingId={l.id} count={fixed} />]] as [string, ReactNode][]) : []),
            ...(l.status_reason ? ([['Reason', <span key="r" className="whitespace-normal break-words"><StatusReason listing={l} /></span>]] as [string, ReactNode][]) : []),
          ]}
        />
      ) : (
        <p className="mt-3 flex flex-wrap items-center gap-x-1.5 text-caption text-ink-2">
          <span>
            Updated <RelativeTime iso={l.status_changed_at} />
          </span>
          <span aria-hidden>·</span>
          {why ? (
            <Link to="/listings/$listingId/review" params={{ listingId: l.id }} className="font-semibold text-attention-ink underline underline-offset-4" data-testid={`blocked-why-${id}`}>
              {why}
            </Link>
          ) : data.issuesState === 'error' ? (
            <span title="Couldn’t load issues.">Issues unknown</span>
          ) : (
            <span className="tabular-nums">
              {issues} open {issues === 1 ? 'issue' : 'issues'}
            </span>
          )}
          {fixed ? (
            <>
              <span aria-hidden>·</span>
              <AutoFixedChip listingId={l.id} count={fixed} />
            </>
          ) : null}
          {viewLive ? (
            <>
              <span aria-hidden>·</span>
              {viewLive}
            </>
          ) : null}
        </p>
      )}
      {/* Only when the line above does not say it already. */}
      {!detailed && !why && (chip.status === 'blocked' || chip.status === 'error') && l.status_reason ? (
        <p className="mt-2 text-small text-ink-2" data-testid={`marketplace-reason-${id}`}>
          <StatusReason listing={l} />
        </p>
      ) : null}
      {notBuyable && !busy ? (
        <p className="mt-3 text-small text-pretty text-ink-2" data-testid={`not-buyable-${id}`}>
          {notBuyableNext(id)}
        </p>
      ) : null}
      {stopped ? (
        <p className="mt-3 text-small text-pretty text-ink-2" data-testid={`stopped-${id}`}>
          {m.name} is not selling it because of an open problem. Open the problem to see what to do.
        </p>
      ) : null}
      {busy ? (
        <p className="mt-3 flex items-center gap-2 text-small text-ink-2">
          <Spinner className="size-3.5 shrink-0 text-brand" aria-hidden />
          {l.status === 'publishing' ? `Sending to ${m.name}…` : 'Kuinn is writing this listing.'}
        </p>
      ) : null}
      <div className={CARD_ACTIONS}>
        {busy ? (
          runJob ? (
            <Button variant="secondary" size="sm" asChild>
              <Link to="/runs/$runId" params={{ runId: runJob }}>
                See progress
              </Link>
            </Button>
          ) : (
            <Button variant="secondary" size="sm" asChild>
              <Link to="/listings/$listingId/review" params={{ listingId: l.id }}>
                See progress
              </Link>
            </Button>
          )
        ) : chip.status === 'needs-you' || chip.status === 'blocked' ? (
          <Button variant="warn" size="sm" asChild>
            <Link to="/listings/$listingId/review" params={{ listingId: l.id }}>
              {chip.status === 'blocked' ? 'See why' : openListingLabel(m.name)}
            </Link>
          </Button>
        ) : (
          <Button variant="secondary" size="sm" asChild>
            <Link to="/listings/$listingId/review" params={{ listingId: l.id }}>
              {openListingLabel(m.name)}
            </Link>
          </Button>
        )}
        {detailed ? (
          <>
            <Button variant="ghost" size="sm" asChild>
              <Link to="/listings/$listingId/mapping" params={{ listingId: l.id }}>
                What {m.name} receives
              </Link>
            </Button>
            {live ? (
              <Button variant="ghost" size="sm" asChild>
                <Link to="/listings/$listingId/live" params={{ listingId: l.id }}>
                  Live status
                </Link>
              </Button>
            ) : null}
          </>
        ) : (
          <Button variant="ghost" size="sm" asChild>
            <Link to="/products/$productId" params={{ productId: data.product.id }} search={{ tab: 'marketplaces' }}>
              Details
            </Link>
          </Button>
        )}
      </div>
    </Frame>
  )
}

/** SI12 "Sell on" for a saved product: the marketplaces it has a listing on, and the connected ones. */
function useSellOn(data: DetailData): Marketplace[] {
  const { connected } = useConnectedMarketplaces()
  return (['amazon', 'flipkart'] as const).filter((m) => !!data.listings[m] || !!connected?.includes(m))
}

function OverviewTab({
  data,
  session,
  onEdit,
  focusField,
  onFocused,
  checkFact,
  onChecked,
}: {
  data: DetailData
  session: ProductEditSession
  onEdit?: () => void
  /** The editor's field that takes the focus, once: `onFocused` drops it. */
  focusField?: string
  onFocused: () => void
  /** The detail in "From photos" that takes the focus, once: `onChecked` drops it. */
  checkFact?: string
  onChecked: () => void
}) {
  // Here and not on the page: after a change of tab the fields are on screen only once this is.
  useEffect(() => {
    if (!focusField || !session.editing) return
    // Attributes are `e-attr-<key>`; the name and the prices (Inbox and Review's "Add the MRP") are `e-<key>`.
    const field = document.getElementById(`e-attr-${focusField}`) ?? document.getElementById(`e-${focusField}`)
    if (!field) return
    field.scrollIntoView({ block: 'center' })
    field.focus({ preventScroll: true })
    onFocused()
  }, [focusField, onFocused, session.editing])
  const sellOn = useSellOn(data)
  if (session.editing)
    return (
      <div className="max-w-4xl">
        <ProductDetailsEditor
          session={session}
          categoryLock={data.listingsPending ? 'pending' : data.listingsFailed ? 'unknown' : listingsIn(data).length ? 'locked' : 'open'}
          onRetryCategoryLock={data.retryListings}
          sellOn={sellOn}
        />
      </div>
    )
  // One plain sentence about variants does not earn half the row.
  const single = !data.isVariant && !data.variantsPending && !data.variantsError && data.variants.length === 0
  return (
    <div className="flex flex-col gap-4">
      {/* SI14: a product saved without a category; renders nothing while the switch is off. */}
      {data.product.category === null ? <CategorySuggestionCard product={data.product} /> : null}
      <MarketplaceCards data={data} />
      <div className={cn('grid items-start gap-4', !single && 'lg:grid-cols-2')}>
        <ProductDetailsCard
          product={data.product}
          isVariant={data.isVariant}
          isStyle={session.isStyle}
          variants={data.variants}
          source={session.source}
          sellOn={sellOn}
          onEdit={onEdit}
          editInHeader
          // The cards above it have their height by then, so the line stays in view.
          checkFact={data.listingsPending || data.variantsPending ? undefined : checkFact}
          onChecked={onChecked}
          categoryAction={
            // SI9: offered only by a backend that has it (its product read carries photo_read), to
            // people who edit products, once the product has listings (before that, Edit changes it).
            onEdit && hasChangeCategory(data) ? (
              <ChangeCategoryButton productId={data.product.id} current={data.product.category ?? ''} words={data.product.product_type} state={recategorizeState(listingsIn(data))} />
            ) : null
          }
        />
        <VariantStatusCard data={data} />
      </div>
    </div>
  )
}

/** Exported for its test. */
export function VariantStatusCard({ data }: { data: Pick<DetailData, 'product' | 'parent' | 'variants' | 'isVariant' | 'variantsPending' | 'variantsError' | 'retryVariants'> }) {
  const matrix = useMemo(() => variantMatrix(data.variants), [data.variants])
  // A size-only family has no colour column: its one row holds each size's SKU (prod 16 Nov:
  // a hidden "Colour" corner over the size headers read "Colour: L M S").
  const sizeOnly = sizeOnlyMatrix(matrix)
  return (
    <LaCard data-testid="product-family">
      <CardHead title={data.isVariant ? 'Family' : 'Variants'} />
      {data.isVariant ? (
        <div className="mt-4" data-testid="parent-link">
          <p className="text-small text-ink-2">This product is a variant. Its style holds the listing for the family.</p>
          <Button variant="secondary" size="sm" className="mt-3" asChild>
            <Link to="/products/$productId" params={{ productId: data.product.parent_product_id! }}>
              Open {data.variantsPending ? <InlineSkeleton className="h-3 w-16" /> : (data.parent?.sku ?? 'the style')}
            </Link>
          </Button>
        </div>
      ) : data.variantsPending ? (
        <div className="mt-4 grid grid-cols-4 gap-1.5" aria-busy="true" aria-label="Loading variants">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-9 rounded-lg" />
          ))}
        </div>
      ) : data.variantsError ? (
        <ErrorState error={data.variantsError} title="Couldn’t load variants" compact onRetry={data.retryVariants} className="mt-2" />
      ) : data.variants.length === 0 ? (
        <p className="mt-4 text-small text-ink-2" data-testid="no-parent">
          {data.product.archived_at ? 'No variants.' : 'No variants. This product is listed as a single item.'}
        </p>
      ) : (
        <>
          {matrix.cells.size ? (
            <div
              role="grid"
              aria-label={sizeOnly ? 'Variants by size' : 'Variants by colour and size'}
              className="-mx-1 mt-3 grid items-center gap-1.5 overflow-x-auto p-1"
              style={{ gridTemplateColumns: `minmax(64px, max-content) repeat(${matrix.sizes.length}, minmax(max-content, 1fr))` }}
            >
              <div role="row" className="contents">
                <span role="columnheader">{sizeOnly ? null : <span className="sr-only">Colour</span>}</span>
                {matrix.sizes.map((s) => (
                  <b key={s} role="columnheader" className="text-center text-small text-ink">
                    {s}
                  </b>
                ))}
              </div>
              {matrix.colours.map((c) => (
                <div key={c ?? ''} role="row" className="contents">
                  <b role="rowheader" className="truncate text-small text-ink" title={c ?? undefined}>
                    {c ?? 'SKU'}
                  </b>
                  {matrix.sizes.map((s) => {
                    const v = matrix.cells.get(matrixKey(c, s))
                    return (
                      <div key={s} role="gridcell" className="min-w-11">
                        {v ? (
                          <Link
                            to="/products/$productId"
                            params={{ productId: v.id }}
                            className="focus-ring block min-w-0 rounded-lg"
                            aria-label={`${c ? `${c} ` : ''}${s}: ${v.sku}`}
                          >
                            <VariantCell className="hover:bg-subtle">{v.sku.startsWith(`${data.product.sku}-`) ? v.sku.slice(data.product.sku.length + 1) : v.sku}</VariantCell>
                          </Link>
                        ) : (
                          <VariantCell unavailable label={`${c ? `${c} ` : ''}${s}: not made`} />
                        )}
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          ) : null}
          {matrix.loose.length ? (
            <ul className="mt-4 flex flex-wrap gap-1.5" aria-label="Variants" data-testid="variant-list">
              {matrix.loose.map((v) => {
                const size = variantAxis(v, 'size')
                return (
                  <li key={v.id}>
                    <Link to="/products/$productId" params={{ productId: v.id }} className="focus-ring inline-flex rounded-lg" aria-label={`${v.sku}${size ? `, size ${size}` : ''}`}>
                      <VariantCell className="px-2.5 hover:bg-subtle">{v.sku}</VariantCell>
                    </Link>
                  </li>
                )
              })}
            </ul>
          ) : null}
          <p className="mt-3 text-caption text-ink-2" data-testid="family-note">
            {data.product.archived_at
              ? archivedFamilyNote(data.variants.length)
              : `${data.variants.length} ${data.variants.length === 1 ? 'variant' : 'variants'}. Marketplace status per variant is not available yet; each listing covers the whole family.`}
          </p>
        </>
      )}
    </LaCard>
  )
}

function VariantsTab({ data }: { data: DetailData }) {
  // SI8 sends each variant's own colour (variant_attributes); older backends only the size.
  const hasColour = data.variants.some((v) => variantAxis(v, 'color'))
  if (data.isVariant) return <VariantStatusCard data={data} />
  return (
    <LaCard pad="none" className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 p-5">
        <CardHead title="Variants" sub={variantsSubtitle(data.product, data.variants)} />
        {data.product.archived_at ? null : (
          <Can action="product:import">
            <Button variant="secondary" size="sm" asChild>
              <Link to="/add/variants" search={{ product: data.product.id }}>
                Add variants
              </Link>
            </Button>
          </Can>
        )}
      </div>
      {data.product.archived_at && data.variants.length ? (
        <p className="border-t border-line px-5 py-3 text-small text-ink-2" data-testid="variants-archived">
          {archivedFamilyNote(data.variants.length)}
        </p>
      ) : null}
      {data.variantsPending ? (
        <VariantRowsSkeleton />
      ) : data.variantsError ? (
        <ErrorState error={data.variantsError} title="Couldn’t load variants" compact onRetry={data.retryVariants} />
      ) : data.variants.length === 0 ? (
        <EmptyState
          icon="grid"
          title="No variants"
          description={data.product.archived_at ? 'This archived product has no sizes or colours.' : 'Add sizes and colours with the variants step.'}
          compact
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-small" aria-label="Variants">
            <thead>
              <tr className="h-[38px] bg-sunken text-left text-caption font-bold text-ink-2">
                <th className="px-5">SKU</th>
                {hasColour ? <th className="px-3">Colour</th> : null}
                <th className="px-3">Size</th>
                <th className="hidden px-3 sm:table-cell">Updated</th>
              </tr>
            </thead>
            <tbody>
              {data.variants.map((v) => (
                <tr key={v.id} className="h-12 border-t border-line">
                  <td className="min-w-[7rem] px-5">
                    <Link to="/products/$productId" params={{ productId: v.id }} className="font-semibold [overflow-wrap:anywhere] text-ink hover:underline">
                      {v.sku}
                    </Link>
                  </td>
                  {hasColour ? <td className="px-3">{variantAxis(v, 'color') ?? '—'}</td> : null}
                  <td className="px-3">{variantAxis(v, 'size') ?? '—'}</td>
                  <td className="hidden px-3 sm:table-cell">
                    <RelativeTime iso={v.updated_at} className="text-ink-2" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </LaCard>
  )
}

/** "Change" stands beside the category: the product has a listing, and the backend can move it (`photo_read`). */
function hasChangeCategory(data: DetailData): boolean {
  return 'photo_read' in data.product && !data.isVariant && !data.listingsPending && !data.listingsFailed && listingsIn(data).length > 0
}

function listingsIn(data: DetailData): Listing[] {
  return (['amazon', 'flipkart'] as const).flatMap((m) => (data.listings[m] ? [data.listings[m]!] : []))
}

function NoListings({ data }: { data: DetailData }) {
  return (
    <LaCard pad="none">
      <EmptyState
        icon="store"
        title={data.isVariant ? 'Listed through its style' : 'No listings yet'}
        description={data.isVariant ? 'Open the style to see its listings.' : 'Choose “Write for …” on the Overview tab.'}
        compact
      />
    </LaCard>
  )
}

function ContentTab({ data }: { data: DetailData }) {
  const chipCtx = useChipContext()
  const ls = listingsIn(data)
  if (data.listingsPending) return <TabCardsSkeleton />
  if (data.listingsFailed) return <ListingsFailed data={data} />
  if (!ls.length) return <NoListings data={data} />
  return (
    <div className="flex flex-col gap-3">
      <p className="text-small text-ink-2">Title, key features and description are written per marketplace and reviewed before anything is sent.</p>
      <div className="grid gap-4 md:grid-cols-2">
        {ls.map((l) => {
          const chip = cellChip(l, chipCtx)
          return (
            <LaCard key={l.id} className={CARD_FRAME}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <MarketplaceName id={l.marketplace} />
                <StatusChip status={chip.status}>{chip.label}</StatusChip>
              </div>
              <div className={CARD_ACTIONS}>
                <Button variant="secondary" size="sm" asChild>
                  <Link to="/listings/$listingId/review" params={{ listingId: l.id }}>
                    {openListingLabel(marketplaceName(l.marketplace))}
                  </Link>
                </Button>
              </div>
            </LaCard>
          )
        })}
      </div>
    </div>
  )
}

type ListingDetailQuery = ReturnType<typeof useListingDetails>[number]

/**
 * Every listing's detail read at once, with the same key and fetcher as useListing, so the cache
 * is shared with the review screen and the cards can land together.
 */
function useListingDetails(listings: readonly Listing[]) {
  const keys = useKeys()
  return useQueries({ queries: listings.map((l) => listingDetailQuery(keys, l.id)) })
}

/**
 * Every listing's adapter preview (what would be sent, no marketplace call), on the same cache key
 * as Review, so the tab counts the mapping problems Review's gates count. Only a listing with a
 * drafted version has one.
 */
function useListingPreviews(listings: readonly Listing[]) {
  const keys = useKeys()
  return useQueries({
    queries: listings.map((l) => ({
      ...listingPreviewQuery(keys, l.id),
      enabled: !!l.current_version_id && l.status !== 'created' && l.status !== 'generating',
    })),
  })
}

/** Listing states the rules run alone does not explain: a "Checks passed" there would mislead. */
const HELD = new Set<Listing['status']>(['blocked', 'failed'])

function ValidationCard({
  listing,
  q,
  pending,
  openIssues,
  issuesState,
  mappingErrors,
}: {
  listing: Listing
  q: ListingDetailQuery
  pending: boolean
  /** The adapter preview's mapping problems for the current version (Review counts them too); null if it could not load. */
  mappingErrors: readonly ErrorItem[] | null
  /** Open issues on this listing from every source (marketplace, photo and fact checks too). */
  openIssues: number
  issuesState: DetailData['issuesState']
}) {
  const v = q.data?.data.validation
  // The rules run is one of the checks. The server's open blocking issues also count the
  // marketplace check and its dry run, as Review does (prod QA 9 Nov: "Checks passed, 0
  // blocking" here while Review showed 6 blockers). Green also needs no open issue from any
  // other check, and a listing that is not blocked or failed.
  const detail = q.data?.data
  const { blocking, marketplace } = validationBlocking(v, detail)
  const blockers = detail && needsYourInfo(detail) ? (detail.needs_you_count ?? 0) : 0
  // A gap both the rules and the mapping report (colour missing) is one problem, as Review counts it.
  const ruled = new Set(currentFindings(v, listing.current_version_id).findings.map((f) => `${f.field}|${f.error_code}`))
  const waiting = waitsForFormat(listing)
  const mapping = dedupeFindings(withoutFormatGap(listing, mappingErrors ?? []).filter((e) => e.severity === 'error')).filter(
    (e) => !ruled.has(`${e.field}|${e.error_code}`),
  ).length
  const rulesPassed = !!v && v.passed && blocking === 0
  const sendable = rulesPassed && mappingErrors != null && mapping === 0
  const clean = sendable && issuesState === 'ready' && openIssues === 0 && !HELD.has(listing.status)
  // A draft that only waits for the marketplace's format is a draft on every tab: issues that block
  // nothing are counted below, and never turn it into "Needs you".
  const onlyWaits = sendable && onlyWaitsForFormat(listing)
  // An unloaded mapping is unknown, not a problem: no green, and no "Needs you" either.
  const held = rulesPassed && !clean && !onlyWaits && mappingErrors != null
  // The one number on the card: the listing's headline count when the server gives one.
  const toFix = blockers || blocking + mapping
  // Clean is about approval only: a health score may still ask for a fix, and it blocks nothing.
  const headline = toFix > 0 ? `${toFix} to fix before approval` : clean && !waiting ? 'Nothing blocks approval' : null
  return (
    <LaCard className={CARD_FRAME} aria-busy={pending || undefined}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <MarketplaceName id={listing.marketplace} />
        {pending ? (
          <Skeleton className="h-[22px] w-20 rounded-full" />
        ) : v ? (
          // Green only with real evidence: the checks passed and nothing blocks.
          blockers > 0 && detail ? (
            <StatusChip status="needs-you" data-testid="validation-chip">
              {needsYourInfoLabel(detail)}
            </StatusChip>
          ) : (
            <StatusChip status={clean && !waiting ? 'live' : clean ? 'draft' : held ? 'needs-you' : v.passed ? 'draft' : 'error'} data-testid="validation-chip">
              {clean ? 'Checks passed' : held ? 'Needs you' : v.passed ? 'Checks passed' : 'Checks failed'}
            </StatusChip>
          )
        ) : q.error ? null : (
          <TagChip tone="plain">Not checked</TagChip>
        )}
      </div>
      {pending ? (
        <div className="mt-3 flex flex-col gap-2">
          <Skeleton className="h-4 w-44 max-w-full" />
          <Skeleton className="h-4 w-36 max-w-full" />
        </div>
      ) : q.error ? (
        <ErrorState error={q.error} compact onRetry={() => void q.refetch()} />
      ) : v ? (
        <>
          {headline ? (
            <p className="mt-3 text-small font-semibold text-ink tabular-nums" data-testid="validation-to-fix">
              {headline}
            </p>
          ) : null}
          <WaitingLine listings={[listing]} className="mt-3 text-small" />
          {/* The three counts the line rests on. Open by itself when one could not be read, or when only warnings are left to see. */}
          <details className="mt-2 text-small" open={issuesState === 'error' || (toFix === 0 && v.warning_count > 0)} data-testid="validation-counts">
            <summary className="focus-ring w-fit cursor-pointer rounded-sm py-1 font-semibold text-ink-2 hover:text-ink">How this is counted</summary>
            <p className="mt-1 text-pretty text-ink-2">Each check counts on its own, so these numbers can differ.</p>
            <KV
              rows={[
                [
                  'Blocking problems',
                  <span key="b" className="tabular-nums" data-testid="validation-blocking">
                    {blocking + mapping}
                  </span>,
                ],
                ['Warnings', <span key="w" className="tabular-nums">{v.warning_count}</span>],
                [
                  'Open issues',
                  issuesState === 'error' ? (
                    <span key="i" title="Couldn’t load issues.">
                      Unknown
                    </span>
                  ) : (
                    <span key="i" className="tabular-nums" data-testid="validation-open-issues">
                      {openIssues}
                    </span>
                  ),
                ],
              ]}
            />
          </details>
        </>
      ) : (
        <p className="mt-3 text-small text-ink-2">No checks have run on this listing yet.</p>
      )}
      {!pending && rulesPassed && mapping > 0 ? (
        <p className="mt-2 text-small text-pretty text-ink-2" data-testid="validation-mapping-note">
          {marketplaceName(listing.marketplace)} would refuse this version. See what to fix.
        </p>
      ) : !pending && rulesPassed && mappingErrors == null ? (
        <p className="mt-2 text-small text-pretty text-ink-2" data-testid="validation-mapping-unknown">
          The rule checks passed, but Kuinn could not read what {marketplaceName(listing.marketplace)} would receive. Open the listing to check.
        </p>
      ) : !pending && marketplace ? (
        <p className="mt-2 text-small text-ink-2" data-testid="validation-marketplace-note">
          This version can’t go to {marketplaceName(listing.marketplace)} yet. See what to fix.
        </p>
      ) : !pending && held ? (
        <p className="mt-3 text-small text-pretty text-ink-2" data-testid="validation-held">
          {openIssues > 0
            ? `The rule checks passed. ${openIssues} open ${openIssues === 1 ? 'issue still needs' : 'issues still need'} you.`
            : `The rule checks passed, but the listing is ${listing.status === 'blocked' ? 'blocked' : 'failed'}. Open it to see why.`}
        </p>
      ) : null}
      <div className={CARD_ACTIONS}>
        <Button variant="secondary" size="sm" asChild>
          <Link to="/listings/$listingId/review" params={{ listingId: listing.id }}>
            {openListingLabel(marketplaceName(listing.marketplace))}
          </Link>
        </Button>
      </div>
    </LaCard>
  )
}

function ValidationTab({ data }: { data: DetailData }) {
  const ls = data.listingsPending ? [] : listingsIn(data)
  const details = useListingDetails(ls)
  const previews = useListingPreviews(ls)
  // Cards swap from placeholders to results together, never one by one.
  const pending =
    details.some((d) => d.isPending) || previews.some((p) => p.isPending && p.fetchStatus !== 'idle') || data.issuesState === 'pending'
  return (
    <div className="flex flex-col gap-4">
      <Can action="listing:edit">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-tile border border-line bg-surface px-4 py-3">
          <p className="text-small text-ink-2">Check this product against today’s marketplace rules. Nothing is written or sent.</p>
          <Button variant="secondary" size="sm" asChild>
            <Link to="/rules/check" search={{ product: data.product.id }} data-testid="check-rules">
              Check against rules
            </Link>
          </Button>
        </div>
      </Can>
      {data.listingsPending ? (
        <TabCardsSkeleton />
      ) : data.listingsFailed ? (
        <ListingsFailed data={data} />
      ) : ls.length ? (
        <div className="grid gap-4 md:grid-cols-2">
          {ls.map((l, i) => (
            <ValidationCard
              key={l.id}
              listing={l}
              q={details[i]!}
              pending={pending}
              openIssues={data.issuesByListing.get(l.id) ?? 0}
              issuesState={data.issuesState}
              mappingErrors={previews[i]?.isError ? null : (previews[i]?.data?.report.errors ?? [])}
            />
          ))}
        </div>
      ) : (
        <NoListings data={data} />
      )}
    </div>
  )
}

function HistoryList({
  listing,
  ready,
  fixed,
  onSettled,
}: {
  listing: Listing
  /** Fixes Kuinn made on the current version: a chip to the review's "Fixed for you". */
  fixed: number
  /** Every listing's history has answered; until then all cards show placeholders. */
  ready: boolean
  onSettled: (listingId: string, settled: boolean) => void
}) {
  const h = useListingHistory(listing.id)
  const versions = useListingVersions(listing.id)
  const { data: me } = useMe()
  const stopped = useStoppedSend(listing)
  const settled = !h.isPending && !versions.isPending
  useEffect(() => onSettled(listing.id, settled), [listing.id, settled, onSettled])
  const waiting = !ready || h.isPending || versions.isPending
  return (
    <LaCard aria-busy={waiting || undefined}>
      <div className="flex min-h-[22px] items-center justify-between gap-2">
        <MarketplaceName id={listing.marketplace} />
        {waiting ? null : <AutoFixedChip listingId={listing.id} count={fixed} />}
      </div>
      {waiting ? (
        <ol className="mt-3 flex flex-col" aria-hidden>
          {[0, 1, 2, 3].map((i) => (
            <li key={i} className="flex items-center justify-between gap-3 border-b border-line py-2.5 text-small last:border-b-0">
              <Skeleton className={cn('my-0.5 h-4', i % 2 ? 'w-1/2' : 'w-2/3')} />
              <Skeleton className="h-3 w-12 shrink-0" />
            </li>
          ))}
        </ol>
      ) : (
        <VersionList listingId={listing.id} versions={versions} meId={me?.user_id} />
      )}
      {waiting ? null : <h3 className="mt-4 text-caption font-semibold text-ink-2">Activity</h3>}
      {waiting ? null : h.error && !h.data ? (
        <ErrorState error={h.error} compact onRetry={() => void h.refetch()} />
      ) : h.rows.length === 0 && !stopped ? (
        // This list records people's reviews and edits, and Kuinn's fixes; drafting is on the card above.
        <p className="mt-1 text-small text-ink-2">
          No reviews or edits yet. Started <RelativeTime iso={listing.created_at} />.
        </p>
      ) : (
        <ol className="mt-1 flex flex-col">
          {/* The listing still stands where this run left it, so it is the newest entry. */}
          {stopped ? (
            <li className="flex items-start justify-between gap-3 border-b border-line py-2.5 text-small last:border-b-0" data-testid="history-stopped">
              <span className="min-w-0 text-ink">
                <span className="block">
                  {stopped.title}
                  <span className="text-ink-2"> · Kuinn</span>
                </span>
                <span className="block text-[15px] leading-[22px] break-words text-ink-2">{[stopped.message, stopped.note].filter(Boolean).join(' ')}</span>
              </span>
              <RelativeTime iso={stopped.at} className="shrink-0 text-caption text-ink-2" />
            </li>
          ) : null}
          {h.rows.map((e) => {
            const reason = historyReason(e)
            return (
              <li key={e.id} className="flex items-start justify-between gap-3 border-b border-line py-2.5 text-small last:border-b-0" data-testid="history-row">
                <span className="min-w-0 text-ink">
                  <span className="block truncate">
                    {historyLabel(e.action, e.review)}
                    <span className="text-ink-2"> · {auditActorLabel(e, me?.user_id)}</span>
                  </span>
                  {reason ? (
                    <span className="line-clamp-2 text-caption break-words text-ink-2" data-testid="history-review">
                      {reason}
                    </span>
                  ) : null}
                </span>
                <RelativeTime iso={e.occurred_at} className="shrink-0 text-caption text-ink-2" />
              </li>
            )
          })}
        </ol>
      )}
      {!waiting && h.hasNextPage ? (
        <Button variant="ghost" size="sm" className="mt-2" onClick={() => void h.fetchNextPage()} disabled={h.isFetchingNextPage}>
          {h.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </Button>
      ) : null}
    </LaCard>
  )
}

/**
 * Item 17: who started, edited and approved each version, by name (members of this brand only;
 * the server names them), with Kuinn as the writer of its drafts and a "Self-approved" mark.
 */
function VersionList({
  listingId,
  versions,
  meId,
}: {
  listingId: string
  versions: ReturnType<typeof useListingVersions>
  meId: string | null | undefined
}) {
  if (versions.error && !versions.data) return <ErrorState error={versions.error} compact onRetry={() => void versions.refetch()} />
  if (versions.rows.length === 0) return null
  return (
    <>
      <h3 className="mt-3 text-caption font-semibold text-ink-2">Versions</h3>
      <ol className="mt-1 flex flex-col" data-testid="version-list" data-listing-id={listingId}>
        {versions.rows.map((v) => {
          const row = versionRow(v, meId)
          return (
            <li key={row.id} className="flex items-start justify-between gap-3 border-b border-line py-2.5 text-small last:border-b-0" data-testid="version-row">
              <span className="min-w-0 text-ink">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate">{row.title}</span>
                  {row.selfApproved ? (
                    <Badge variant="muted" data-testid="version-self-approved">
                      Self-approved
                    </Badge>
                  ) : null}
                </span>
                {row.detail ? <span className="block text-caption break-words text-ink-2">{row.detail}</span> : null}
              </span>
              <RelativeTime iso={row.at} className="shrink-0 text-caption text-ink-2" />
            </li>
          )
        })}
      </ol>
      {versions.hasNextPage ? (
        <Button variant="ghost" size="sm" className="mt-2" onClick={() => void versions.fetchNextPage()} disabled={versions.isFetchingNextPage}>
          {versions.isFetchingNextPage ? 'Loading…' : 'More versions'}
        </Button>
      ) : null}
    </>
  )
}

function ActivityTab({ data }: { data: DetailData }) {
  const ls = listingsIn(data)
  const p = data.product
  const [settled, setSettled] = useState<Record<string, boolean>>({})
  const onSettled = useCallback(
    (id: string, v: boolean) => setSettled((prev) => (prev[id] === v ? prev : { ...prev, [id]: v })),
    [],
  )
  const ready = ls.every((l) => settled[l.id]) && !data.autoFixPending
  return (
    <div className="flex flex-col gap-4">
      <LaCard>
        <CardHead title="Product" />
        <KV
          rows={[
            ['Created', <RelativeTime key="c" iso={p.created_at} />],
            ['Updated', <RelativeTime key="u" iso={p.updated_at} />],
          ]}
        />
      </LaCard>
      {data.listingsPending ? (
        <TabCardsSkeleton />
      ) : data.listingsFailed ? (
        <ListingsFailed data={data} />
      ) : ls.length ? (
        <div className={cn('grid gap-4', ls.length > 1 && 'md:grid-cols-2')}>
          {ls.map((l) => (
            <HistoryList key={l.id} listing={l} ready={ready} fixed={data.autoFixByListing.get(l.id) ?? 0} onSettled={onSettled} />
          ))}
        </div>
      ) : null}
    </div>
  )
}
