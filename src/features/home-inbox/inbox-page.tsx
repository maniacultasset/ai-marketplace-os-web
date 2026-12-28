/**
 * /inbox (hi-fi 15 Inbox, 15b mobile): two panes. Left, the list of open questions (GET /tasks)
 * and issues (GET /issues); right, the selected item. Below 1024px one pane at a time: the list,
 * or the item with a back link (15b).
 *
 * Fact questions (missing or conflicting facts, e.g. from the photo check) are answered here with
 * POST /tasks/{id}/answer; other question kinds keep their answer controls disabled with the reason.
 * Issue dismiss is real (POST /issues/{id}/dismiss with an Idempotency-Key).
 *
 * G1: while the open items are shown and the backend has the groups switched on, the list reads
 * GET /inbox/groups: identical items across products are one card (`?item=group:<key>`), a group
 * of one is its item as before. The counts stay the summary's (B16, B28), never the cards.
 */
import { Link } from '@tanstack/react-router'
import { formatDistanceToNowStrict } from 'date-fns'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ScrollPane, SplitLayout } from '@/components/app/split-layout'
import { Banner } from '@/components/la/banner'
import { IconTile } from '@/components/la/icons'
import { Segmented } from '@/components/la/tabs'
import { ErrorState } from '@/components/states'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useIssuesList, useTasksList } from '@/features/inbox/api'
import { coveredLine, inboxCaption, inboxCounts, ISSUE_STATUS_LABEL, listsNewerThanSummary, MARKETPLACE_LABEL, TASK_KIND_LABEL, TASK_STATUS_LABEL, type Issue } from '@/features/inbox/model'
import type { AnswerOutcome } from '@/features/photo-facts/answer-card'
import { useSession } from '@/lib/auth'
import { useMediaQuery } from '@/lib/use-media-query'
import { cn } from '@/lib/utils'
import { useGroupNames, useInboxGroups } from '@/features/inbox-groups/api'
import { GroupCard } from '@/features/inbox-groups/group-card'
import { groupItemKey, groupKind, memberIndex, orderGroups, singleItem, type GroupMember, type InboxGroup } from '@/features/inbox-groups/model'
import { useHomeSummary, useListingProductIds, useProductsById } from './api'
import { InboxDetail } from './inbox-detail'
import {
  blockingComeFirst,
  taskQuestion,
  fieldBesideTitle,
  fmtCount,
  inboxStatuses,
  issueChip,
  issueTitle,
  itemKey,
  itemKind,
  itemLead,
  mergeInbox,
  nextOpenItem,
  rowHeadings,
  visibleItems,
  withAiRewrites,
  type InboxItem,
  type InboxSearch,
  type InboxView,
  type RowKind,
} from './model'
import { ItemTile } from './parts'

export type OnInboxSearch = (patch: Partial<InboxSearch>, opts?: { replace?: boolean }) => void

type InboxPageProps = { search: InboxSearch; onSearch: OnInboxSearch }

/**
 * One Inbox per brand and person. What was answered here stays on screen as page state, so a switch
 * while the page is open starts a new page: nothing answered in one brand shows in the next.
 */
export function InboxPage(props: InboxPageProps) {
  const { tenantId, userId } = useSession()
  return <BrandInbox key={`${tenantId}/${userId}`} {...props} />
}

function BrandInbox({ search, onSearch }: InboxPageProps) {
  const view: InboxView = search.view ?? 'all'
  const statuses = inboxStatuses(search)
  // Open lists always load: they list the items, and count them until the summary answers.
  const openTasks = useTasksList('open')
  const openIssues = useIssuesList({})
  const tasks = useTasksList(statuses.task, { enabled: statuses.task !== 'open' })
  const issues = useIssuesList({ status: statuses.issue }, { enabled: statuses.issue !== 'open' })
  // "Auto-fixed" also lists AI rewrites: they can only close as resolved (ai_correction), and the
  // API has no resolution filter, so they are picked from the resolved list.
  const withRewrites = statuses.issue === 'auto_fixed'
  const rewrites = useIssuesList({ status: 'resolved' }, { enabled: withRewrites })
  const taskList = statuses.task === 'open' ? openTasks : tasks
  const issueList = statuses.issue === 'open' ? openIssues : issues
  const issueRows = withRewrites ? withAiRewrites(issueList.rows, rewrites.rows) : issueList.rows

  const showsTasks = view !== 'issues'
  const showsIssues = view !== 'questions'
  const lists = [showsTasks && taskList, showsIssues && issueList, showsIssues && withRewrites && rewrites].filter((x) => !!x)
  const listsPending = lists.some((l) => l.isPending)
  const listsRead = lists.every((l) => l.data)
  const error = lists.find((l) => l.error)?.error
  // A question answered here stays on screen with its result after the open list refreshes
  // without it, so the seller sees what was saved and can move on.
  const [outcomes, setOutcomes] = useState<Record<string, AnswerOutcome>>({})
  const onOutcome = useCallback((o: AnswerOutcome) => setOutcomes((m) => ({ ...m, [o.task.id]: o })), [])
  const kept = statuses.task === 'open' ? Object.values(outcomes).filter((o) => !taskList.rows.some((t) => t.id === o.task.id)) : []
  const taskRows = [...taskList.rows, ...kept.map((o) => o.task)]
  const listItems = visibleItems(view, mergeInbox(showsTasks ? taskRows : [], showsIssues ? issueRows : [], openIssues.rows))

  // G1: while the open items are shown, identical ones across products list as one group. A
  // group of one is the item itself; the old lists stay for closed statuses, a switched-off
  // backend, or a failed groups read (once they are read: until then the last good groups stay). A
  // tab's groups hold the list only on their first read, not when a failed one is tried again.
  const openShown = view === 'all' || (view === 'questions' && statuses.task === 'open') || (view === 'issues' && statuses.issue === 'open')
  const groupsRead = useInboxGroups(view, { enabled: openShown })
  const noGroupsYet = groupsRead.isPending || groupsRead.isPlaceholderData
  const groupsOn =
    openShown &&
    (noGroupsYet
      ? !groupsRead.isFetchedAfterMount && groupsRead.data?.enabled !== false
      : groupsRead.data?.enabled === true && (!groupsRead.error || !listsRead))
  const [doneGroups, setDoneGroups] = useState<Record<string, { group: InboxGroup; line: string }>>({})
  const onGroupDone = useCallback((group: InboxGroup, line: string) => setDoneGroups((m) => ({ ...m, [group.key]: { group, line } })), [])
  const grouped = useMemo(
    () => (groupsOn && groupsRead.data?.enabled ? groupedRows(groupsRead.data.groups, outcomes, doneGroups) : null),
    [groupsOn, groupsRead.data, outcomes, doneGroups],
  )
  const items = grouped ? grouped.items : listItems
  // Grouped, the list is the groups read: a failed page of the open lists does not hide it. A read
  // that fails after a good one never hides the rows: they stay, and the page says so.
  const lastError = grouped ? groupsRead.error : error
  const hasRows = (grouped ? grouped.rows : listsRead ? items : []).length > 0
  const shownError = hasRows ? undefined : lastError
  const firstKey = grouped ? grouped.rows[0]?.key : items[0] ? itemKey(items[0]) : undefined
  const selectedKey = search.item ?? firstKey

  // B16, B28: the sidebar badge's numbers (`inboxCounts`), from the same summary entry the badge
  // reads, at any volume. An issue linked to an open question is the same thing to do: All counts
  // it once. The loaded lists count instead while both are complete and one was read after the
  // summary (before it answers, and right after a mutation until it re-reads).
  const summary = useHomeSummary()
  // The groups re-read when the summary's counts move and the groups are older than that read
  // (an issue dismissed or fixed elsewhere; an answer here refreshes both already).
  const countsPrint = summary.data ? JSON.stringify(summary.data.inbox) : null
  const lastPrint = useRef(countsPrint)
  const refetchGroups = groupsRead.refetch
  const groupsAt = groupsRead.dataUpdatedAt
  const summaryAt = summary.dataUpdatedAt
  useEffect(() => {
    const moved = lastPrint.current !== null && countsPrint !== null && lastPrint.current !== countsPrint
    if (moved && groupsOn && groupsAt < summaryAt) void refetchGroups()
    lastPrint.current = countsPrint
  }, [countsPrint, groupsOn, groupsAt, summaryAt, refetchGroups])
  const listsFirst = listsNewerThanSummary(
    summary.data ? summary.dataUpdatedAt : 0,
    { complete: !!openTasks.data && !openTasks.hasNextPage, at: openTasks.dataUpdatedAt },
    { complete: !!openIssues.data && !openIssues.hasNextPage, at: openIssues.dataUpdatedAt },
  )
  const exact = listsFirst ? null : summary.data?.inbox
  const counts = inboxCounts(
    openTasks.data ? openTasks.rows : null,
    !!openTasks.hasNextPage,
    openIssues.data ? openIssues.rows : null,
    !!openIssues.hasNextPage,
    exact,
  )
  const covered = view === 'issues' && openShown ? coveredLine(counts) : null
  // What blocks and what is optional, between the rows as they come. Only the open list says so.
  const kinds = !openShown ? [] : grouped ? grouped.rows.map((r) => r.is) : items.map((i) => itemKind(i, openIssues.rows))
  const headings = rowHeadings(kinds)
  const caption = inboxCaption(counts, blockingComeFirst(kinds))
  // An issue names its product itself. One that does not (an older backend) is found through its
  // listing, but never while the groups load or show: a listing read makes the server check it again.
  const issueProducts = useListingProductIds(groupsOn ? [] : items.map((i) => (i.kind === 'issue' && !i.issue.product_id ? i.issue.listing_id : null)))
  const productOf = (i: InboxItem) => (i.kind === 'task' ? i.task.product_id : (i.issue.product_id ?? issueProducts.map.get(i.issue.listing_id)))
  // The groups bring each row's SKU and title, and the rows keep them when a later groups read fails:
  // only the open item, the next one (its photo is there when the seller gets to it) and a row
  // without a SKU still need their product. While the groups load the rows are not shown, so only a
  // linked item is read.
  const names = useGroupNames()
  const rowsNamed = !!grouped || (openShown && !groupsOn && Object.keys(names).length > 0)
  const openAt = items.findIndex((i) => itemKey(i) === (rowsNamed ? selectedKey : search.item))
  const openItem = items[openAt]
  const nextItem = rowsNamed && openItem ? nextOpenItem(items, openAt, outcomes) : undefined
  const unnamed = groupsOn && !grouped ? [] : items.filter((i) => !names[productOf(i) ?? ''])
  const needed = groupsOn || rowsNamed ? [openItem, nextItem, ...unnamed].filter((i) => !!i) : items
  const products = useProductsById(needed.map(productOf))
  // A row's name while its product is not read: the group already said it.
  const named = new Map(products.map)
  for (const i of items) {
    const id = productOf(i)
    if (id && names[id] && !named.has(id)) named.set(id, names[id])
  }
  // A card paints once, title and meta together: its product (SKU) is part of the meta. Grouped,
  // the SKU comes with the group, so only the groups read holds the list. Nor does a product hold it
  // when the groups fail later: the rows were on screen, and one without a name gets it when read. Nor
  // when the groups just answered "off" or failed: the products are read only from then on, and the rows
  // have waited for the groups already.
  const waitedForGroups = openShown && groupsRead.isFetchedAfterMount
  const pending = groupsOn ? groupsRead.isPending : listsPending || (!rowsNamed && !waitedForGroups && (issueProducts.pending || products.pending))
  const retry = () => {
    lists.forEach((l) => void l.refetch())
    if (openShown && groupsRead.error) void groupsRead.refetch()
  }
  const filteredStatus = (view === 'questions' && statuses.task !== 'open') || (view === 'issues' && statuses.issue !== 'open')

  return (
    // Each side scrolls on its own: picking a row keeps the list where it is, and the detail starts
    // at its top for each new item.
    <SplitLayout className="min-h-[calc(100svh-var(--topbar-h))] lg:min-h-0 lg:grid-cols-[340px_minmax(0,1fr)]">
      <ScrollPane
        as="section"
        scrollId="inbox-list"
        aria-label="Inbox items"
        className={cn('flex min-w-0 flex-col gap-3 border-line bg-canvas px-4 py-5 lg:border-r', search.item && 'max-lg:hidden')}
        data-testid="inbox-list"
      >
        <h1 className="font-display text-h2 text-ink">
          Inbox
          {/* The count shows once, on the All segment; this copy is for screen readers only. */}
          <span className="sr-only" data-testid="inbox-open-count">
            {counts ? `${fmtCount(counts.open)} open` : null}
          </span>
        </h1>
        {/* What All counts, in words, so it never reads as the All issues tab's number (B16). */}
        {caption ? (
          <p className="-mt-2 text-small text-ink-3 tabular-nums" data-testid="inbox-counts-caption">
            {caption}
          </p>
        ) : null}
        <Segmented<InboxView>
          label="Show"
          fill
          value={view}
          onChange={(v) => onSearch({ view: v === 'all' ? undefined : v, item: undefined }, { replace: true })}
          options={[
            { value: 'all', label: 'All', count: counts ? fmtCount(counts.open) : undefined },
            // All three counts appear together, from the summary (or both complete open lists).
            { value: 'questions', label: 'Questions', count: counts ? fmtCount(counts.questions) : undefined },
            { value: 'issues', label: 'All issues', count: counts ? fmtCount(counts.issues) : undefined },
          ]}
        />
        {view !== 'all' ? <StatusPicker view={view} search={search} onSearch={onSearch} /> : null}
        {covered ? (
          <p className="text-small text-ink-3 tabular-nums" data-testid="inbox-covered">
            {covered}
          </p>
        ) : null}

        {lastError && hasRows && !pending ? (
          <Banner
            tone="attention"
            role="status"
            className="py-2"
            data-testid="inbox-not-refreshed"
            action={
              <Button variant="secondary" size="sm" onClick={retry}>
                Try again
              </Button>
            }
          >
            <span className="text-small">The last load failed, so this list may be incomplete or out of date.</span>
          </Banner>
        ) : null}
        <ul className="flex flex-col gap-2.5" aria-busy={pending || undefined}>
          {shownError ? (
            <li>
              <ErrorState compact error={shownError} title="Couldn't load your Inbox" onRetry={retry} />
            </li>
          ) : pending ? (
            Array.from({ length: 4 }, (_, i) => (
              <li key={i} className="flex items-center gap-3 rounded-card border border-line bg-surface p-4 shadow-raised-sm">
                <Skeleton className="size-9 shrink-0 rounded-tile" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-3/4" />
                  <div className="flex justify-between gap-2">
                    <Skeleton className="h-3 w-1/2" />
                    <Skeleton className="h-3 w-12" />
                  </div>
                </div>
              </li>
            ))
          ) : grouped && grouped.rows.length ? (
            grouped.rows.map((row, n) => (
              <li key={row.key}>
                <StakeHeading text={headings[n]} first={n === 0} />
                {row.kind === 'group' ? (
                  <GroupCard
                    group={row.group}
                    selected={row.key === selectedKey || grouped.members.get(selectedKey ?? '')?.group.key === row.group.key}
                    search={search}
                    done={row.done}
                  />
                ) : (
                  <ItemCard
                    item={row.item}
                    selected={row.key === selectedKey}
                    search={search}
                    product={row.product ?? named.get(productOf(row.item) ?? '')}
                    linked={openIssues.rows}
                    answered={row.item.kind === 'task' && outcomes[row.item.task.id] ? outcomes[row.item.task.id]!.kind : undefined}
                  />
                )}
              </li>
            ))
          ) : (grouped ? grouped.rows.length : items.length) === 0 ? (
            <li className="flex flex-col items-center rounded-card border border-dashed border-line-strong px-4 py-8 text-center" data-testid="inbox-empty">
              <IconTile icon={filteredStatus ? 'filter' : 'check'} tone={filteredStatus ? 'neutral' : 'ok'} size="lg" className="mb-3" />
              <p className="font-semibold text-ink">{filteredStatus ? 'Nothing here' : 'Nothing needs you'}</p>
              <p className="mt-1 text-small text-ink-2">
                {filteredStatus
                  ? 'No items with this status.'
                  : 'When Kuinn needs a fact or a marketplace refuses something, it appears here.'}
              </p>
              <Button variant="secondary" size="sm" className="mt-4" asChild>
                {filteredStatus ? (
                  <Link to="/inbox" search={{ view: search.view }} data-testid="inbox-empty-action">
                    Show open items
                  </Link>
                ) : (
                  <Link to="/products" data-testid="inbox-empty-action">
                    See your products
                  </Link>
                )}
              </Button>
            </li>
          ) : (
            items.map((it, n) => (
              <li key={itemKey(it)}>
                <StakeHeading text={headings[n]} first={n === 0} />
                <ItemCard
                  item={it}
                  selected={itemKey(it) === selectedKey}
                  search={search}
                  product={named.get(productOf(it) ?? '')}
                  linked={openIssues.rows}
                  answered={it.kind === 'task' && outcomes[it.task.id] ? outcomes[it.task.id]!.kind : undefined}
                />
              </li>
            ))
          )}
        </ul>
        {grouped && groupsRead.data?.more ? (
          <p className="text-caption text-ink-2" data-testid="inbox-groups-more">
            Showing the biggest groups first. Answer some, and the rest appear here.
          </p>
        ) : null}
        {!grouped && lists.some((l) => l.hasNextPage) ? (
          <Button
            variant="secondary"
            size="sm"
            className="self-start"
            disabled={lists.some((l) => l.isFetchingNextPage)}
            onClick={() => lists.forEach((l) => l.hasNextPage && void l.fetchNextPage())}
          >
            {lists.some((l) => l.isFetchingNextPage) ? 'Loading…' : 'Load more'}
          </Button>
        ) : null}
      </ScrollPane>

      <ScrollPane
        as="section"
        scrollId="inbox-detail"
        resetOnNavigate
        aria-label="Selected item"
        className={cn('bg-canvas', !search.item && 'max-lg:hidden')}
        data-testid="inbox-detail"
      >
        <InboxDetail
          selectedKey={selectedKey}
          items={items}
          pending={groupsOn ? groupsRead.isPending : listsPending}
          error={!!shownError}
          search={search}
          products={{ ...products, map: named }}
          issueProducts={issueProducts.map}
          openIssues={openIssues.rows}
          outcomes={outcomes}
          onOutcome={onOutcome}
          grouped={grouped ? { groups: grouped.groups, members: grouped.members, loaded: listItems, onDone: onGroupDone } : undefined}
        />
      </ScrollPane>
    </SplitLayout>
  )
}

function StatusPicker({ view, search, onSearch }: { view: 'questions' | 'issues'; search: InboxSearch; onSearch: OnInboxSearch }) {
  if (view === 'questions')
    return (
      <Select value={search.tasks ?? 'open'} onValueChange={(v) => onSearch({ tasks: v === 'open' ? undefined : (v as InboxSearch['tasks']), item: undefined }, { replace: true })}>
        <SelectTrigger size="sm" aria-label="Question status" data-testid="inbox-task-status" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(TASK_STATUS_LABEL) as (keyof typeof TASK_STATUS_LABEL)[]).map((s) => (
            <SelectItem key={s} value={s}>
              {TASK_STATUS_LABEL[s]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  return (
    <Select value={search.status ?? 'open'} onValueChange={(v) => onSearch({ status: v === 'open' ? undefined : (v as InboxSearch['status']), item: undefined }, { replace: true })}>
      <SelectTrigger size="sm" aria-label="Issue status" data-testid="inbox-issue-status" className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(Object.keys(ISSUE_STATUS_LABEL) as (keyof typeof ISSUE_STATUS_LABEL)[]).map((s) => (
          <SelectItem key={s} value={s}>
            {ISSUE_STATUS_LABEL[s]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** "Do these first: they block a listing", inside the row it opens, so the list keeps its rows. */
function StakeHeading({ text, first }: { text: string | null | undefined; first: boolean }) {
  if (!text) return null
  return (
    <h2 className={cn('mb-2.5 text-small font-semibold text-ink-2', !first && 'mt-2.5')} data-testid="inbox-heading">
      {text}
    </h2>
  )
}

function ItemCard({
  item,
  selected,
  search,
  product,
  linked,
  answered,
}: {
  item: InboxItem
  selected: boolean
  search: InboxSearch
  product?: { sku: string; title: string }
  /** Open issues: a photo question with an open error behind it holds a listing back. */
  linked: readonly Issue[]
  /** Answered (or found closed) on this screen. */
  answered?: AnswerOutcome['kind']
}) {
  const title = item.kind === 'task' ? taskQuestion(item.task) : issueTitle(item.issue)
  // What it holds back comes first, so the line's truncation never hides it. An answered question
  // or a closed issue holds nothing back: it says what became of it.
  const meta = (
    item.kind === 'task'
      ? [
          answered === 'answered' ? 'Answered' : answered === 'closed' ? 'Closed' : item.task.status === 'open' ? itemLead(item, linked) : null,
          product?.sku,
          answered ? null : TASK_KIND_LABEL[item.task.kind],
        ]
      : [
          item.issue.status === 'open' ? itemLead(item, linked) : issueChip(item.issue).label,
          product?.sku,
          MARKETPLACE_LABEL[item.issue.marketplace],
          fieldBesideTitle(item.issue),
        ]
  )
    .filter(Boolean)
    .join(' · ')
  // Two panes (lg+): a click only changes the selection. One pane: opening an item is a new
  // screen, so Back returns to the list.
  const twoPane = useMediaQuery('(min-width: 1024px)')
  return (
    <Link
      to="/inbox"
      search={{ ...search, item: itemKey(item) }}
      replace={twoPane}
      aria-current={selected ? 'true' : undefined}
      data-testid="inbox-item"
      data-item={itemKey(item)}
      className={cn(
        'focus-ring tactile block rounded-card border p-4',
        selected
          ? 'border-brand bg-brand-bg shadow-selected-inset'
          : 'lift border-line bg-surface shadow-raised-sm hover:border-line-strong active:shadow-pressed',
      )}
    >
      <div className="flex items-center gap-3">
        <ItemTile item={item} />
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 font-bold text-ink">{title}</p>
          {/* Time on every card, so a card keeps its height when it is selected. */}
          <div className="flex items-baseline justify-between gap-2">
            <p className="min-w-0 truncate text-caption text-ink-2" title={typeof meta === 'string' ? meta : undefined}>{meta}</p>
            <time dateTime={item.at} className="shrink-0 text-caption text-ink-3 tabular-nums">
              {formatDistanceToNowStrict(new Date(item.at), { addSuffix: true })}
            </time>
          </div>
        </div>
      </div>
    </Link>
  )
}


/** `is`: what the row is to the seller, from the group itself; `done` once it has left the read. */
type GroupedRow = { is: RowKind | 'done' } & (
  | { kind: 'group'; key: string; group: InboxGroup; done?: string }
  | { kind: 'item'; key: string; item: InboxItem; product?: { sku: string; title: string } }
)

/**
 * The grouped list (G1): each group of two or more as one card, a group of one as its item, then
 * what was answered on this screen and has left the read (kept with its result, as the ungrouped
 * list keeps an answered question). `items` are the singles the detail pane can open directly.
 */
function groupedRows(
  read: readonly InboxGroup[],
  outcomes: Readonly<Record<string, AnswerOutcome>>,
  done: Readonly<Record<string, { group: InboxGroup; line: string }>>,
) {
  const groups = orderGroups(read)
  const rows: GroupedRow[] = []
  const items: InboxItem[] = []
  const listed = new Set<string>()
  for (const g of groups) {
    const single = singleItem(g)
    if (single) {
      const key = itemKey(single)
      const m: GroupMember | undefined = g.members[0]
      rows.push({ is: groupKind(g), kind: 'item', key, item: single, product: m?.sku ? { sku: m.sku, title: m.title ?? '' } : undefined })
      items.push(single)
      listed.add(key)
    } else {
      const key = groupItemKey(g.key)
      rows.push({ is: groupKind(g), kind: 'group', key, group: g, done: done[g.key]?.line })
      listed.add(key)
    }
  }
  const members = memberIndex(groups)
  for (const o of Object.values(outcomes)) {
    const key = itemKey({ kind: 'task', id: o.task.id })
    if (listed.has(key) || members.has(key)) continue
    const item: InboxItem = { kind: 'task', id: o.task.id, at: o.task.created_at, task: o.task }
    rows.push({ is: 'done', kind: 'item', key, item })
    items.push(item)
    listed.add(key)
  }
  const kept: InboxGroup[] = []
  for (const d of Object.values(done)) {
    const key = groupItemKey(d.group.key)
    if (listed.has(key)) continue
    rows.push({ is: 'done', kind: 'group', key, group: d.group, done: d.line })
    kept.push(d.group)
  }
  // A member answered or opened on its own keeps its group findable for the way back.
  for (const g of kept) for (const [k, v] of memberIndex([g])) if (!members.has(k)) members.set(k, v)
  return { rows, items, groups: [...groups, ...kept], members }
}
