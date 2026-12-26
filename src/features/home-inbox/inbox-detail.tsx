/**
 * Inbox right pane (hi-fi 15) and the mobile task screen (15b): the selected question or issue.
 */
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { Banner } from '@/components/la/banner'
import { LaCard } from '@/components/la/cards'
import { Icon, IconTile } from '@/components/la/icons'
import { StatusChip } from '@/components/la/status-chip'
import { UnavailableButton } from '@/components/la/unavailable'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorState } from '@/components/states/error-state'
import { CategorySuggestionCard } from '@/features/assist/category-suggestion-card'
import { DismissIssueButton } from '@/features/inbox/dismiss-issue'
import { useProduct } from '@/features/products/api'
import { priceEditLink, priceGiven, priceQuestion, type PriceQuestion } from '@/features/products/price-question'
import { RegenerateListings } from '@/features/listings/regenerate-action'
import { useListing } from '@/features/listings/api'
import { useListingResolution } from '@/features/listing-flow/api'
import { AnswerCard, AnswerResult, type AnswerOutcome } from '@/features/photo-facts/answer-card'
import { factKey, isBlockingTask, isPhotoQuestion, taskImageId } from '@/features/photo-facts/answer-spec'
import { fieldLabel } from '@/features/listing-flow/format'
import { HealthLink } from '@/features/listing-health/health-link'
import { useMonitoringEnabled } from '@/features/monitoring/api'
import { usePublishGate } from '@/features/listing-flow/publishing'
import { SavedPhoto } from '@/components/la/saved-photo'
import { useRefreshProductViews } from '@/features/products/image-views'
import { factLabel } from '@/features/photo-facts/model'
import {
  canDismiss,
  isAccountReviewTask,
  issueHeadline,
  MARKETPLACE_LABEL,
  suggestionTexts,
  TASK_STATUS_LABEL,
  type Issue,
  type Task,
} from '@/features/inbox/model'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useFindOpenTask } from '@/features/inbox-groups/api'
import { GroupDetail } from '@/features/inbox-groups/group-detail'
import { groupItemKey, groupTitle, type GroupMember, type InboxGroup } from '@/features/inbox-groups/model'
import { cn } from '@/lib/utils'
import {
  issueAffects,
  fixContext,
  issueChip,
  issueClassLine,
  issueFixTrail,
  issueCause,
  issueNextStep,
  issuePlainLabel,
  issueTitle,
  itemKey,
  parseItemKey,
  isIdentifierTask,
  isHealthIssue,
  isMarketplaceResponse,
  rawMarketplaceText,
  sentenceCase,
  taskReason,
  showSuggestion,
  positionLabel,
  type InboxItem,
  type InboxSearch,
} from './model'
import { answerApprovalLine, useOwnerMayApproveOwn } from '@/features/team-account/approver'
import { AccountTask } from './account-task'
import { useListingIssues, useProductsById, type ProductsById, type ProductSummary } from './api'
import { Ago, CodeBlock, FixTrail, KeyValues } from './parts'
import { withAcronyms, withoutApiText } from '@/lib/seller-text'

/** The sentence the brief asks for, shown next to the disabled answer controls. */
export const ANSWER_SOON = 'Answering from here is coming soon.'

export function InboxDetail({
  selectedKey,
  items,
  pending,
  error = false,
  search,
  products,
  issueProducts,
  openIssues = [],
  outcomes = {},
  onOutcome,
  grouped,
}: {
  selectedKey: string | undefined
  items: readonly InboxItem[]
  pending: boolean
  /** The list failed: the list pane says so once, and this pane stays blank (never "Nothing needs you"). */
  error?: boolean
  search: InboxSearch
  products: ProductsById
  /** Listing id to product id, for issues (IssueOut has listing_id only). */
  issueProducts?: ReadonlyMap<string, string>
  /** Open issues, to tell whether a question holds a listing back. */
  openIssues?: readonly Issue[]
  /** Questions answered (or found closed) on this screen, by task id: kept on screen. */
  outcomes?: Readonly<Record<string, AnswerOutcome>>
  onOutcome?: (o: AnswerOutcome) => void
  /** G1: the list shows groups. A group opens its own pane; a member of one opens from it. */
  grouped?: GroupedDetail
}) {
  const item = selectedKey ? items.find((i) => itemKey(i) === selectedKey) : undefined
  const parsed = parseItemKey(selectedKey)
  const group = grouped && parsed?.kind === 'group' ? grouped.groups.find((g) => g.key === parsed.id) : undefined
  const idx = item ? items.indexOf(item) : -1
  const backSearch = { ...search, item: undefined }

  return (
    <div className="flex flex-col">
      {/* 15b: mobile header with back link and position. */}
      <div className="flex h-[52px] items-center justify-between border-b border-line bg-surface px-4 lg:hidden">
        <Link to="/inbox" search={backSearch} className="focus-ring -ml-2 inline-flex h-11 items-center gap-1.5 rounded-control px-2 font-bold text-ink">
          <Icon name="chev" size={18} className="rotate-90" />
          Inbox
        </Link>
        {idx >= 0 ? (
          <span className="text-small text-ink-3">
            {idx + 1} of {items.length}
          </span>
        ) : null}
      </div>
      <div className="px-4 py-5 lg:px-12 lg:py-8">
        {pending ? (
          <DetailSkeleton />
        ) : error ? null : group && grouped ? (
          <GroupDetail key={group.key} group={group} search={search} onDone={grouped.onDone} />
        ) : !item && grouped && parsed && parsed.kind !== 'group' ? (
          <MemberDetail
            key={selectedKey}
            itemKey={selectedKey!}
            grouped={grouped}
            search={search}
            openIssues={openIssues}
            outcomes={outcomes}
            onOutcome={onOutcome}
          />
        ) : !item ? (
          <Missing selectedKey={selectedKey} hasItems={items.length > 0 || !!grouped?.groups.length} />
        ) : item.kind === 'task' ? (
          <TaskDetail
            key={item.id}
            task={item.task}
            position={positionLabel(items, itemKey(item))}
            product={item.task.product_id ? products.map.get(item.task.product_id) : undefined}
            productPending={!!item.task.product_id && products.pending}
            remaining={items.length - idx - 1}
            linked={openIssues.filter((i) => i.human_task_id === item.task.id)}
            outcome={outcomes[item.task.id]}
            onOutcome={onOutcome}
            next={nextLink(items, idx, search, outcomes)}
          />
        ) : (
          <IssuePane
            key={item.id}
            issue={item.issue}
            position={positionLabel(items, itemKey(item))}
            product={productFor(products, item.issue.product_id ?? issueProducts?.get(item.issue.listing_id))}
          />
        )}
      </div>
    </div>
  )
}

function productFor(products: ProductsById, productId: string | null | undefined) {
  if (!productId) return undefined
  const p = products.map.get(productId)
  return p ? { ...p, id: productId } : undefined
}

const ADAPTER_SOURCES = new Set(['amazon_adapter', 'flipkart_adapter'])

/** "Next question" once a question is answered: the next item in the list that is still open. */
function nextLink(items: readonly InboxItem[], idx: number, search: InboxSearch, done: Readonly<Record<string, AnswerOutcome>>) {
  const next = items.slice(idx + 1).find((i) => i.kind === 'issue' || (i.task.status === 'open' && !done[i.task.id]))
  if (!next) return undefined
  return (
    <Button asChild data-testid="inbox-next">
      <Link to="/inbox" search={{ ...search, item: itemKey(next) }} replace>
        {next.kind === 'task' ? 'Next question' : 'Next item'}
        <Icon name="arrow" size={16} />
      </Link>
    </Button>
  )
}

export type GroupedDetail = {
  /** The listed groups, and the ones answered on this screen (kept with their result). */
  groups: readonly InboxGroup[]
  /** Each member's item key to its group and row. */
  members: ReadonlyMap<string, { group: InboxGroup; member: GroupMember }>
  /** The loaded open lists: a member found there opens at once. */
  loaded: readonly InboxItem[]
  onDone?: (group: InboxGroup, line: string) => void
}

/**
 * One member of a group, opened from it: the same question or issue pane as ever, with a way back
 * to the group. Found among the loaded lists, else read: a question from the open questions
 * (walked by page; the API has no GET /tasks/{id}), an issue among its listing's issues.
 */
function MemberDetail({
  itemKey: key,
  grouped,
  search,
  openIssues,
  outcomes,
  onOutcome,
}: {
  itemKey: string
  grouped: GroupedDetail
  search: InboxSearch
  openIssues: readonly Issue[]
  outcomes: Readonly<Record<string, AnswerOutcome>>
  onOutcome?: (o: AnswerOutcome) => void
}) {
  const parsed = parseItemKey(key)
  const at = grouped.members.get(key)
  const loaded = grouped.loaded.find((i) => itemKey(i) === key)
  const outcome = parsed?.kind === 'task' ? outcomes[parsed.id] : undefined
  const needTask = parsed?.kind === 'task' && !loaded && !outcome
  const found = useFindOpenTask(needTask ? parsed.id : null)
  const listingId = parsed?.kind === 'issue' && !loaded ? (at?.member.listing_ids[0] ?? null) : null
  const listingIssues = useListingIssues(listingId ?? undefined)
  const task = loaded?.kind === 'task' ? loaded.task : (outcome?.task ?? (needTask ? found.data : null) ?? null)
  const issue = loaded?.kind === 'issue' ? loaded.issue : (listingIssues.data?.find((i) => i.id === parsed?.id) ?? null)
  const productId = task?.product_id ?? issue?.product_id ?? at?.member.product_id ?? null
  const products = useProductsById([productId])
  const fallback = at?.member.sku ? { sku: at.member.sku, title: at.member.title ?? '' } : undefined
  const product = (productId ? products.map.get(productId) : undefined) ?? fallback
  const back = at ? (
    <Link
      to="/inbox"
      search={{ ...search, item: groupItemKey(at.group.key) }}
      replace
      className="focus-ring -ml-1 inline-flex items-center gap-1 self-start rounded-control px-1 text-small font-semibold text-brand"
      data-testid="member-back"
    >
      <Icon name="chev" size={14} className="rotate-90" />
      {groupTitle(at.group)}
    </Link>
  ) : null
  const loading = (needTask && found.isPending) || (!!listingId && listingIssues.isPending)
  return (
    <div className="flex flex-col gap-3" data-testid="member-detail">
      {back}
      {loading ? (
        <DetailSkeleton />
      ) : task ? (
        <TaskDetail
          task={task}
          position={null}
          product={product}
          productPending={!!task.product_id && products.pending && !product}
          remaining={0}
          linked={openIssues.filter((i) => i.human_task_id === task.id)}
          outcome={outcome}
          onOutcome={onOutcome}
        />
      ) : issue ? (
        <IssuePane issue={issue} position={null} product={productId && product ? { ...product, id: productId } : undefined} />
      ) : (
        <Missing selectedKey={key} hasItems />
      )}
    </div>
  )
}

function Missing({ selectedKey, hasItems }: { selectedKey: string | undefined; hasItems: boolean }) {
  const parsed = parseItemKey(selectedKey)
  // An empty Inbox is said once, in the list pane with its next step; this pane stays quiet.
  if (!parsed && !hasItems) return null
  if (!parsed)
    return (
      <div className="flex flex-col items-center py-16 text-center" data-testid="inbox-detail-empty">
        <IconTile icon="inbox" tone="brand" size="lg" className="mb-4" />
        <p className="font-display text-h2 text-ink">Pick an item</p>
        <p className="mt-1 text-body text-ink-2">Choose a question or an issue on the left.</p>
      </div>
    )
  if (parsed.kind === 'group')
    return (
      <div className="mx-auto flex max-w-lg flex-col items-center py-12 text-center" data-testid="inbox-detail-missing">
        <IconTile icon="check" tone="ok" size="lg" className="mb-4" />
        <p className="font-display text-h2 text-ink">Nothing left in this group</p>
        <p className="mt-1 text-body text-ink-2">Its items are answered or closed. Pick another item from the Inbox list.</p>
      </div>
    )
  return (
    <div className="mx-auto flex max-w-lg flex-col items-center py-12 text-center" data-testid="inbox-detail-missing">
      <IconTile icon="search" size="lg" className="mb-4" />
      <p className="font-display text-h2 text-ink">This item is not in the list</p>
      <p className="mt-1 text-body text-ink-2">
        It may be closed already, or further down the Inbox list. Change the filter or load more there.
      </p>
      {parsed.kind === 'issue' ? (
        <Button asChild variant="secondary" className="mt-4">
          <Link to="/issues/$issueId" params={{ issueId: parsed.id }}>
            Look up this issue
          </Link>
        </Button>
      ) : null}
    </div>
  )
}

function TaskDetail({
  task,
  position,
  product,
  productPending,
  remaining,
  linked = [],
  outcome,
  onOutcome,
  next,
}: {
  task: Task
  position: string | null
  product?: ProductSummary
  /** The product is still on its first read: hold its line with a skeleton, never "One product". */
  productPending: boolean
  remaining: number
  /** Open issues linked to this question (human_task_id). */
  linked?: readonly Issue[]
  outcome?: AnswerOutcome
  onOutcome?: (o: AnswerOutcome) => void
  next?: ReactNode
}) {
  const suggestions = suggestionTexts(task.suggestions, 6)
  const shown = outcome?.task ?? task
  const open = shown.status === 'open' && outcome?.kind !== 'closed'
  const fact = factKey(task)
  const photo = isPhotoQuestion(task)
  const blocking = isBlockingTask(task, linked)
  const account = isAccountReviewTask(task)
  const identifier = isIdentifierTask(task)
  const price = priceQuestion(task)
  // An answer to a question behind a marketplace refusal goes into a new version by itself.
  const refusal = linked.find((i) => ADAPTER_SOURCES.has(i.source))
  // Amazon publishing switched off: the new version is approved, never resent.
  const { paused: publishingPaused } = usePublishGate(refusal?.marketplace ?? '')
  // The photo the question is about. Its frame is held from the first paint (the id is on the task),
  // so the picture fades in once the product read lands, with nothing moving.
  const imageId = task.product_id ? taskImageId(task) : null
  return (
    <article className="flex max-w-[760px] flex-col gap-4" data-testid="task-detail" data-task-id={task.id}>
      <div>
        {position ? <span className="text-caption text-ink-3">{position}</span> : null}
        <div className="mt-0.5 flex flex-wrap items-start gap-x-3 gap-y-1">
          <h2 className="font-display text-[22px] leading-7 font-bold text-ink lg:text-[28px] lg:leading-[34px]" data-testid="task-question">
            {withAcronyms(task.question)}
          </h2>
          {!open && outcome?.kind !== 'closed' ? (
            <StatusChip status={shown.status === 'cancelled' ? 'not-listed' : 'live'}>{outcome ? 'Answered' : TASK_STATUS_LABEL[shown.status]}</StatusChip>
          ) : null}
        </div>
      </div>

      <LaCard emphasis="tint" pad="sm">
        <h3 className="text-[15px] font-bold text-ink">Why Kuinn asks</h3>
        {imageId ? (
          <div className="mt-1 flex items-start gap-3">
            <TaskPhoto productId={task.product_id} src={product?.views?.get(imageId)} />
            <p className="min-w-0 flex-1 text-small text-ink" data-testid="task-reason">
              {taskReason(task)}
            </p>
          </div>
        ) : (
          <p className="mt-1 text-small text-ink" data-testid="task-reason">
            {taskReason(task)}
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2 text-small text-ink">
          <span className="rounded-md border border-line-strong bg-surface px-2 py-px text-caption font-semibold text-ink-2">Affects</span>
          {productPending && !product ? (
            <Skeleton className="h-4 w-48" data-testid="task-affects-loading" />
          ) : (
            <span>
              {/* "One product" only when the product read failed: the SKU and title are unknown. */}
              {[
                product ? `${product.sku} · ${product.title}` : task.product_id ? 'One product' : null,
                // An account task's target is an internal path (account.error_review): not shown.
                fact ? factLabel(fact) : account ? 'Your marketplace account' : fieldLabel(task.target_path),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
        </div>
        <p className="mt-2 text-caption text-ink-2" data-testid="task-resume">
          Asked <Ago iso={task.created_at} />.{' '}
          {photo && !blocking
            ? 'This doesn’t block your listing. Answer to improve it.'
            : task.kind === 'image_replacement'
              ? blocking
                ? 'This holds your listing back until the photo is fixed.'
                : 'Fix the photo to improve your listing.'
              : account
              ? ''
              : task.kind === 'category_review'
                ? 'Kuinn can write the listing once the category is chosen.'
                : identifier
                ? 'This holds your listing back. Write the listing again after you add it.'
                : price
                ? open ? <PriceResume task={task} price={price} blocking={blocking} /> : ''
                : task.kind === 'reconnect_account'
                ? ''
                : fact && refusal
                  ? publishingPaused
                    ? <>Kuinn adds your answer to a new version and checks it. <AnswerApproval resend={false} /> Sending to Amazon is paused for now.</>
                    : <>Kuinn adds your answer to a new version and checks it. <AnswerApproval resend /></>
                  : fact
                    ? `${photo ? 'This holds your listing back. ' : ''}Write the listing again after you answer to use it.`
                    : 'Write the listing again once this is done.'}
        </p>
      </LaCard>

      {outcome ? (
        <AnswerResult
          outcome={outcome}
          next={next}
          auto={!!fact && !!refusal}
          regenerate={task.product_id ? <RegenerateListings productId={task.product_id} /> : undefined}
        />
      ) : open && fact && onOutcome ? (
        <>
          <AnswerCard task={task} onOutcome={onOutcome} />
          {remaining > 0 ? <p className="text-center text-small text-ink-3 lg:hidden">{remaining} more after this</p> : null}
        </>
      ) : open && task.kind === 'reconnect_account' ? (
        <ReconnectTask task={task} remaining={remaining} />
      ) : open && isAccountReviewTask(task) ? (
        <AccountTask task={task} kind={task.kind} remaining={remaining} />
      ) : open && task.kind === 'category_review' ? (
        <CategoryReviewTask task={task} remaining={remaining} />
      ) : open && identifier ? (
        <IdentifierTask task={task} remaining={remaining} />
      ) : open && price ? (
        <PriceTask task={task} price={price} remaining={remaining} />
      ) : open && task.kind === 'image_replacement' && task.product_id ? (
        <ImageTask productId={task.product_id} photoFixes={product?.photoFixes === true} remaining={remaining} />
      ) : open ? (
        <>
          <fieldset disabled className="flex flex-col gap-2" aria-describedby={`answer-soon-${task.id}`}>
            <legend className="sr-only">Suggested answers</legend>
            {suggestions.map((s) => (
              <label key={s} className="flex min-h-[52px] cursor-not-allowed items-center gap-3 rounded-tile border border-line-strong bg-surface px-3.5 py-3 text-body text-ink lg:min-h-[46px]">
                <input type="radio" name={`answer-${task.id}`} className="size-[18px] accent-[var(--brand)]" disabled />
                {s}
              </label>
            ))}
            <label className="flex min-h-[52px] cursor-not-allowed items-center gap-3 rounded-tile border border-line-strong bg-surface px-3.5 py-3 text-body text-ink-3 lg:min-h-[46px]">
              <input type="radio" name={`answer-${task.id}`} className="size-[18px]" disabled />
              {suggestions.length ? 'Something else: type the answer' : 'Type the answer'}
            </label>
          </fieldset>
          <Banner tone="neutral" icon="clock">
            <span id={`answer-soon-${task.id}`} data-testid="answer-soon">
              <b>{ANSWER_SOON}</b> Until then, open the product to fill this in.
            </span>
          </Banner>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <UnavailableButton reason={ANSWER_SOON} size="lg" className="max-sm:h-[52px] max-sm:w-full" data-testid="task-confirm">
              Confirm and continue
            </UnavailableButton>
          </div>
          <TaskLinks task={task} photoFixes={product?.photoFixes === true} />
          {remaining > 0 ? <p className="text-center text-small text-ink-3 lg:hidden">{remaining} more after this</p> : null}
        </>
      ) : (
        <>
          {suggestions.length ? (
            <p className="text-small text-ink-2">Suggested answers were: {suggestions.join(', ')}.</p>
          ) : null}
          {task.cancelled_reason ? <p className="text-small text-ink-2">Cancelled: {task.cancelled_reason}</p> : null}
          {task.answered_at ? (
            <p className="text-small text-ink-2">
              Answered <Ago iso={task.answered_at} />.
            </p>
          ) : null}
          <TaskLinks task={task} photoFixes={product?.photoFixes === true} />
        </>
      )}
    </article>
  )
}

/**
 * A photo the marketplace checks refused (`image_replacement`). The tasks API takes no answer for
 * it: the seller replaces or fixes the photo on the product's Photos tab (where "Make white
 * background" lives when the backend offers photo fixes), then regenerates so the listing uses the
 * new photo. Only those actions: no answer choices and no "Confirm" (prod demo 9 Nov).
 */
function ImageTask({ productId, photoFixes, remaining }: { productId: string; photoFixes: boolean; remaining: number }) {
  const can = useCan()
  return (
    <>
      <Banner tone="attention" icon="image">
        <span data-testid="image-task-how">
          <b>{photoFixes ? 'Fix or replace the photo on the product’s Photos tab.' : 'Replace the photo on the product’s Photos tab.'}</b>{' '}
          {photoFixes ? 'Make white background can fix the background for you. ' : ''}Then write the listing again so it uses the new
          photo. This question closes once the new version passes the photo checks.
        </span>
      </Banner>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {can('product:import') ? (
          <Button asChild size="lg" className="max-sm:h-[52px] max-sm:w-full" data-testid="task-open-photos">
            <Link to="/products/$productId" params={{ productId }} search={{ tab: 'media' }}>
              <Icon name="image" size={16} />
              Fix the photo
            </Link>
          </Button>
        ) : (
          <UnavailableButton
            size="lg"
            className="max-sm:h-[52px] max-sm:w-full"
            reason="An operator or owner changes the product photos."
            data-testid="task-open-photos"
          >
            Fix the photo
          </UnavailableButton>
        )}
        <RegenerateListings productId={productId} variant="secondary" />
      </div>
      {remaining > 0 ? <p className="text-center text-small text-ink-3 lg:hidden">{remaining} more after this</p> : null}
    </>
  )
}

/**
 * A missing barcode (facts.identifier). The tasks API cannot take this answer: the seller adds the
 * barcode, or marks it exempt, on the product, and the question closes once the listing is checked
 * again (backend human_tasks.cancel_if_closed).
 */
function IdentifierTask({ task, remaining }: { task: Task; remaining: number }) {
  const can = useCan()
  const variant = (task.target_path ?? '').startsWith('variants[')
  return (
    <>
      <Banner tone="attention" icon="info">
        <span data-testid="identifier-how">
          <b>Add the barcode (EAN, UPC or GTIN) on the product, or mark it GTIN exempt.</b> Amazon needs one to identify the
          product. This closes on its own once the listing is checked again.
        </span>
      </Banner>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {can('product:import') ? (
          <Button asChild size="lg" className="max-sm:h-[52px] max-sm:w-full" data-testid="task-add-barcode">
            <Link to="/products/$productId" params={{ productId: task.product_id! }} search={variant ? { tab: 'variants' } : undefined}>
              Add the barcode
              <Icon name="arrow" size={16} />
            </Link>
          </Button>
        ) : (
          <UnavailableButton
            size="lg"
            className="max-sm:h-[52px] max-sm:w-full"
            reason="An operator or owner adds the barcode on the product."
            data-testid="task-add-barcode"
          >
            Add the barcode
          </UnavailableButton>
        )}
      </div>
      {remaining > 0 ? <p className="text-center text-small text-ink-3 lg:hidden">{remaining} more after this</p> : null}
    </>
  )
}

/**
 * Whether the price a question asks for is on the product by now. Saving it leaves the question open
 * until the listing is generated again, so the pane reads the product (the page's cache entry).
 */
function usePriceGiven(task: Task) {
  const product = useProduct(task.product_id)
  return { pending: product.isPending, given: priceGiven(task, product.data) }
}

/** The line under a price question: what it holds back, and what is left to do. */
function PriceResume({ task, price, blocking }: { task: Task; price: PriceQuestion; blocking: boolean }) {
  const { pending, given } = usePriceGiven(task)
  const canEdit = useCan()(OP_ACTION['PATCH /products/{product_id}'])
  if (given) return blocking ? 'This holds your listing back until it is written again.' : null
  const held = blocking ? 'This holds your listing back. ' : ''
  // Someone who can't set the price has nothing to regenerate yet.
  if (pending || !canEdit) return held
  return `${held}Write the listing again after you ${price.verb === 'Add' ? 'add' : 'check'} it.`
}

/**
 * A missing or refused MRP or selling price. The tasks API cannot take this answer: the seller sets
 * the price on the product, then regenerates, and the question closes once the listing is checked
 * again. One working button for the step that is left, and no answer box: the price field first,
 * then Regenerate once the price is saved. A role that can't edit products reads who sets the price.
 */
function PriceTask({ task, price, remaining }: { task: Task; price: PriceQuestion; remaining: number }) {
  const can = useCan()
  const canEdit = can(OP_ACTION['PATCH /products/{product_id}'])
  const { pending, given } = usePriceGiven(task)
  if (pending) return <Skeleton className="h-32 rounded-card" data-testid="price-task-loading" />
  const big = 'max-sm:h-[52px] max-sm:w-full'
  return (
    <>
      <Banner tone="attention" icon="info">
        <span data-testid="price-how">
          {given ? (
            <>
              <b>{price.name.replace(/^the/, 'The')} is saved.</b>{' '}
              {can('listing:regenerate')
                ? 'Write the listing again to use it.'
                : 'An owner, operator or reviewer asks Kuinn to write the listing again to use it.'}
            </>
          ) : (
            <>
              <b>{canEdit ? `${price.label} on the product.` : 'An operator or owner sets the price on the product.'}</b> This closes on
              its own once the listing is checked again.
            </>
          )}
        </span>
      </Banner>
      {given || canEdit ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          {given ? <RegenerateListings productId={price.productId} size="lg" className={big} /> : null}
          {canEdit ? (
            <Button asChild size="lg" variant={given ? 'secondary' : 'primary'} className={big} data-testid="task-add-price">
              <Link {...priceEditLink(price)}>
                {given ? `Change ${price.name}` : price.label}
                <Icon name="arrow" size={16} />
              </Link>
            </Button>
          ) : null}
          {given ? null : <RegenerateListings productId={price.productId} variant="secondary" />}
        </div>
      ) : null}
      {canEdit ? null : <TaskLinks task={task} photoFixes={false} />}
      {remaining > 0 ? <p className="text-center text-small text-ink-3 lg:hidden">{remaining} more after this</p> : null}
    </>
  )
}

/**
 * The only task the backend creates today (repositories/human_tasks.py): reconnect a marketplace
 * account. It closes by itself when the same seller reconnects on Marketplaces, or is cancelled
 * when the account is revoked. Answering in the Inbox does nothing for it, so no answer controls.
 */
/**
 * SI14 `category_review`: Kuinn was not confident about a product's category. The seller confirms a
 * candidate or picks another right here; saving the category closes the task on the server.
 */
function CategoryReviewTask({ task, remaining }: { task: Task; remaining: number }) {
  const product = useProduct(task.product_id)
  return (
    <>
      {product.isPending ? (
        <Skeleton className="h-48 rounded-card" data-testid="category-review-loading" />
      ) : product.data && product.data.category === null && product.data.category_suggest_enabled ? (
        <CategorySuggestionCard product={product.data} />
      ) : product.data ? (
        <Banner tone="neutral" role="status">
          {product.data.category
            ? 'This product has a category now. Nothing else is needed here.'
            : 'Choose the category on the product page.'}
        </Banner>
      ) : product.error ? (
        <ErrorState error={product.error} compact onRetry={() => void product.refetch()} />
      ) : null}
      <TaskLinks task={task} photoFixes={false} />
      {remaining > 0 ? <p className="text-center text-small text-ink-3 lg:hidden">{remaining} more after this</p> : null}
    </>
  )
}

function ReconnectTask({ task, remaining }: { task: Task; remaining: number }) {
  const can = useCan()
  const allowed = can('marketplace:connect')
  return (
    <>
      <Banner tone="attention" icon="link">
        <span data-testid="reconnect-how">
          <b>Reconnect the account to close this.</b> Sending to this marketplace waits until you do. The task closes on its
          own once the same seller account is connected again.
        </span>
      </Banner>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {allowed ? (
          <Button asChild size="lg" className="max-sm:h-[52px] max-sm:w-full" data-testid="task-reconnect">
            <Link to="/marketplaces">
              <Icon name="link" size={16} />
              Reconnect on Marketplaces
            </Link>
          </Button>
        ) : (
          <UnavailableButton
            size="lg"
            className="max-sm:h-[52px] max-sm:w-full"
            reason="Only an owner or admin can reconnect a marketplace account. Ask one of them."
            data-testid="task-reconnect"
          >
            Reconnect on Marketplaces
          </UnavailableButton>
        )}
        {task.product_id ? (
          <Button asChild variant="secondary" size="lg" data-testid="task-open-product">
            <Link to="/products/$productId" params={{ productId: task.product_id }}>
              Open product
            </Link>
          </Button>
        ) : null}
      </div>
      {remaining > 0 ? <p className="text-center text-small text-ink-3 lg:hidden">{remaining} more after this</p> : null}
    </>
  )
}

/** The photo a question is about, from the product read's signed link (a failed link reads it again). */
function TaskPhoto({ productId, src }: { productId: string | null | undefined; src: string | undefined }) {
  const refresh = useRefreshProductViews(productId)
  return (
    <SavedPhoto
      src={src}
      alt="The product photo this question is about"
      onError={refresh}
      iconSize={20}
      testId="task-photo"
      className="size-[72px] rounded-tile border border-line bg-field text-ink-3 shadow-inset-sm"
    />
  )
}

function TaskLinks({ task, photoFixes }: { task: Task; photoFixes: boolean }) {
  if (!task.product_id && !task.marketplace_account_id) return null
  return (
    <div className="flex flex-wrap gap-2">
      {task.kind === 'reconnect_account' || task.marketplace_account_id ? (
        <Button asChild variant="secondary" data-testid="task-open-marketplaces">
          <Link to="/marketplaces">
            <Icon name={task.kind === 'reconnect_account' ? 'link' : 'store'} size={16} />
            {task.kind === 'reconnect_account' ? 'Reconnect on Marketplaces' : 'Open Marketplaces'}
          </Link>
        </Button>
      ) : null}
      {task.product_id && task.kind === 'image_replacement' && photoFixes ? (
        // The product's Media tab holds the photo fixes (white background, framing).
        <Button asChild variant="secondary" data-testid="task-open-photos">
          <Link to="/products/$productId" params={{ productId: task.product_id }} search={{ tab: 'media' }}>
            <Icon name="image" size={16} />
            Fix the photo
          </Link>
        </Button>
      ) : task.product_id ? (
        <Button asChild variant="secondary" data-testid="task-open-product">
          <Link to="/products/$productId" params={{ productId: task.product_id }}>
            Open product
          </Link>
        </Button>
      ) : null}
    </div>
  )
}

/** Item 17: who approves the new version an answer makes; an owner under owner approval does it. */
function AnswerApproval({ resend }: { resend: boolean }) {
  return answerApprovalLine({ ownApproval: useOwnerMayApproveOwn(), resend })
}

function IssuePane({ issue, position, product }: { issue: Issue; position: string | null; product?: ProductSummary & { id: string } }) {
  const can = useCan()
  const ownApproval = useOwnerMayApproveOwn()
  // A closed Kuinn fix needs the listing's attempts to say "Fixed for you" (SI11 lanes).
  const closedFix = issue.status !== 'open' && !!issue.lane
  const listing = useListing(issue.listing_id, { enabled: closedFix })
  const resolution = useListingResolution(issue.listing_id, { enabled: closedFix && issue.marketplace === 'amazon' })
  const fix = fixContext(resolution.data, listing.data?.data, ownApproval)
  const chip = issueChip(issue, fix)
  const marketplace = MARKETPLACE_LABEL[issue.marketplace]
  // B13 review: only a real marketplace response (it carries the marketplace's code) is shown as
  // its words; Kuinn's own preflight check of the same adapter speaks in plain language.
  const fromMarketplace = isMarketplaceResponse(issue)
  const plain = issue.plain_message?.trim()
  const trail = issueFixTrail(issue)
  return (
    <article className="flex max-w-[760px] flex-col gap-4" data-testid="issue-pane" data-issue-id={issue.id}>
      <div>
        {position ? <span className="text-caption text-ink-3">{position}</span> : null}
        <div className="mt-0.5 flex flex-wrap items-start justify-between gap-3">
          <h2 className="font-display text-[22px] leading-7 font-bold text-ink lg:text-[28px] lg:leading-[34px]">{issueTitle(issue)}</h2>
          <StatusChip status={chip.status}>{chip.label}</StatusChip>
        </div>
      </div>
      {trail ? <FixTrail trail={trail} /> : null}
      <LaCard className="flex flex-col gap-3">
        {/* The marketplace's own words stay verbatim; Kuinn's checks speak in plain language only. */}
        {fromMarketplace ? (
          <div>
            <div className="text-caption text-ink-3">What {marketplace} said (unchanged)</div>
            <CodeBlock>{rawMarketplaceText(issue)}</CodeBlock>
          </div>
        ) : !plain ? (
          <p className="text-body text-ink">{sentenceCase(issue.message)}</p>
        ) : null}
        {plain ? (
          <div>
            <div className="text-caption text-ink-3">{issuePlainLabel(issue)}</div>
            <p className="mt-1 text-body text-ink">{issueHeadline(issue)}</p>
          </div>
        ) : null}
        {/* A suggestion is work for a person: only while the issue is open. */}
        {showSuggestion(issue) ? (
          <div>
            <div className="text-caption text-ink-3">Suggested fix</div>
            <p className="mt-1 text-body text-ink">{withoutApiText(issue.suggestion ?? '')}</p>
          </div>
        ) : null}
        <KeyValues
          rows={[
            ['Affects', issueAffects(issue, product)],
            ['Kind', issueClassLine(issue)],
            ['Next step', issueNextStep(issue, fix)],
            ...(issueCause(issue) ? ([['Cause', issueCause(issue)]] as [string, ReactNode][]) : []),
            ['Seen', <span key="seen">{issue.occurrences > 1 ? `${issue.occurrences} times, last ` : ''}<Ago iso={issue.last_seen_at} /></span>],
          ]}
        />
        <div className={cn('flex flex-wrap items-center gap-2 pt-1')}>
          <Button asChild data-testid="issue-open-detail">
            <Link to="/issues/$issueId" params={{ issueId: issue.id }} search={{ listing: issue.listing_id }}>
              Open issue details
            </Link>
          </Button>
          {isHealthIssue(issue) ? <HealthLink listingId={issue.listing_id} label="Open health" variant="secondary" /> : null}
          {issue.source === 'monitor' ? <MonitoringLink issue={issue} /> : null}
          {product ? (
            <Button asChild variant="secondary" data-testid="issue-open-product">
              <Link to="/products/$productId" params={{ productId: product.id }}>
                Open product
              </Link>
            </Button>
          ) : null}
          {canDismiss(issue, can('listing:approve')) ? <DismissIssueButton issue={issue} /> : null}
        </div>
      </LaCard>
    </article>
  )
}

function DetailSkeleton() {
  return (
    <div className="flex max-w-[760px] flex-col gap-4" aria-hidden>
      <Skeleton className="h-3 w-24" />
      <Skeleton className="h-8 w-2/3" />
      <Skeleton className="h-28 w-full rounded-card" />
      <Skeleton className="h-12 w-full rounded-tile" />
      <Skeleton className="h-12 w-full rounded-tile" />
    </div>
  )
}

/** This listing's alerts, for an issue the monitor raised. A closed issue asks for the fixed alerts too. */
function MonitoringLink({ issue }: { issue: Issue }) {
  const on = useMonitoringEnabled()
  if (!on) return null
  return (
    <Button asChild variant="ghost">
      <Link to="/monitoring" search={{ listing: issue.listing_id, ...(issue.status === 'open' ? {} : { state: 'all' as const }) }} data-testid="open-monitoring">
        See what changed
      </Link>
    </Button>
  )
}
