/**
 * G1 "Answer once for all products": the Inbox grouped (GET /inbox/groups) and one answer for
 * many products (POST /inbox/groups/answer). Pure: no React, no network, unit tested.
 *
 * Contract (backend `services/inbox_groups.py`, `services/inbox_groups_model.py`):
 *   - a group is identical open items across the brand's products: the same question kind,
 *     field family and answer spec, or the same issue code, field family, marketplace and severity;
 *   - `scope` says how a group is answered: `product_fact` and `exemption` take one answer for
 *     many tasks; `brand` is set once on the brand profile; `per_item` is opened item by item;
 *   - `total_items` is the summary's `inbox` count for the view (B16): the groups never change
 *     what the header, the tabs or the sidebar badge count. `count` is a group's items, `members`
 *     its rows: one per question, one per listing for an issue group (`items` the issues on it).
 */
import { PHOTO_CLASH_TEXT } from '@/api/errors'
import type { Schema } from '@/api/types'
import { MARKETPLACE_LABEL } from '@/features/inbox/model'
import { fieldLabel } from '@/features/listing-flow/format'
import { factLabel } from '@/features/photo-facts/model'
import type { InboxItem, InboxView } from '@/features/home-inbox/model'
import { fieldBesideTitle, issueStake, issueTitle, kuinnLane, ROW_RANK, type RowKind, type Stake } from '@/features/home-inbox/model'

type RawGroups = Schema<'InboxGroupsOut'>
type RawGroup = Schema<'InboxGroupOut'>
type RawMember = Schema<'InboxGroupMemberOut'>
/**
 * One row of a group, its defaulted fields filled in: a question, or for an issue group one
 * listing with `items` issues of the group on it (`issue_id` the newest, `issue_ids` all).
 */
export type GroupMember = Omit<RawMember, 'listing_ids' | 'issue_ids' | 'items'> & { listing_ids: string[]; issue_ids: string[]; items: number }
/** A group with its defaulted lists filled in (`normalizeGroups`). */
export type InboxGroup = Omit<RawGroup, 'members' | 'categories'> & { members: GroupMember[]; categories: string[] }
export type InboxGroups = Omit<RawGroups, 'groups'> & { groups: InboxGroup[] }
export type GroupSkipped = Schema<'SkippedOut'>
export type SkipReason = GroupSkipped['reason']
export type RedraftSection = NonNullable<Schema<'RegenerateRequest'>['sections']>[number]
/**
 * Why a listing is not redrafted now (contract `AffectedListingOut.redraft_blocked`): `busy` is
 * being written now, `paused` the AI pause, `other_questions_open` other seller questions still
 * stand, `nothing_to_redraft` the answered fact feeds no unlocked section, `not_written` never
 * generated. The last two are left out of the step after an answer.
 */
export type RedraftBlocked = NonNullable<Schema<'AffectedListingOut'>['redraft_blocked']>
/** The blocks the step after an answer shows, with a reason. */
export type HeldBlock = Extract<RedraftBlocked, 'busy' | 'paused' | 'other_questions_open'>
/**
 * One affected listing (POST /inbox/groups/answer `listings`, PATCH /brand-profile
 * `affected_listings`). `redraft` is true only when it can be written again now and `sections` is
 * non-empty; `open_questions` counts the other live questions when `other_questions_open`.
 */
export type AffectedListing = Schema<'AffectedListingOut'>
export type GroupAnswerOut = Schema<'InboxGroupAnswerOut'>
export type GroupScope = InboxGroup['scope']
export type AnswerScalar = Schema<'InboxGroupAnswerIn'>['value']
type InboxCounts = Schema<'HomeSummaryOut'>['inbox']

/** Task ids one POST /inbox/groups/answer takes (backend ANSWER_IDS_MAX). */
export const ANSWER_CHUNK = 100

/** The read with the lists the contract defaults to `[]` filled in. */
export function normalizeGroups(raw: RawGroups): InboxGroups {
  return {
    ...raw,
    groups: (raw.groups ?? []).map((g) => ({
      ...g,
      categories: g.categories ?? [],
      members: (g.members ?? []).map((m) => ({
        ...m,
        listing_ids: m.listing_ids ?? [],
        issue_ids: m.issue_ids?.length ? m.issue_ids : m.issue_id ? [m.issue_id] : [],
        items: Math.max(m.items ?? 1, 1),
      })),
    })),
  }
}

/* ------------------------------------------------------------------------------ Keys */

export const groupItemKey = (key: string) => `group:${key}`

/** The open item one member stands for, as the Inbox addresses it (`task:<id>`, `issue:<id>`). */
export function memberItemKey(m: Pick<GroupMember, 'task_id' | 'issue_id'>): string | null {
  if (m.task_id) return `task:${m.task_id}`
  if (m.issue_id) return `issue:${m.issue_id}`
  return null
}

/** A group of one shows as the item itself, exactly as the ungrouped list shows it. */
export function singleItem(g: InboxGroup): InboxItem | null {
  if (g.count !== 1) return null
  if (g.item_kind === 'task' && g.sample_task) return { kind: 'task', id: g.sample_task.id, at: g.sample_task.created_at, task: g.sample_task }
  if (g.item_kind === 'issue' && g.sample_issue) return { kind: 'issue', id: g.sample_issue.id, at: g.sample_issue.last_seen_at, issue: g.sample_issue }
  return null
}

/**
 * Each member's item key to its group and member row, for drill-down and selection. A listing row
 * of an issue group indexes every issue it stands for, so any of them finds its way back.
 */
export function memberIndex(groups: readonly InboxGroup[]): Map<string, { group: InboxGroup; member: GroupMember }> {
  const out = new Map<string, { group: InboxGroup; member: GroupMember }>()
  for (const group of groups)
    for (const member of group.members) {
      const keys = [memberItemKey(member), ...member.issue_ids.map((id) => `issue:${id}`)]
      for (const k of keys) if (k && !out.has(k)) out.set(k, { group, member })
    }
  return out
}

/* ------------------------------------------------------------------------------ Counts */

/** The summary count a view's groups add up to (B16: one definition). */
export function viewCount(inbox: InboxCounts, view: InboxView): number {
  if (view === 'questions') return inbox.questions
  if (view === 'issues') return inbox.issues
  return inbox.open_items
}

/** Items in the listed groups. Equals `total_items` unless `more` cut the list. */
export const groupsTotal = (groups: readonly Pick<InboxGroup, 'count'>[]) => groups.reduce((n, g) => n + g.count, 0)

/**
 * Whether the groups and the summary count the same items: Σ count = total_items (unless the list
 * was cut) and total_items = the summary's count for the view. False means one of the two reads
 * is older than the other; the next re-read settles it. The header always shows the summary.
 */
export function countsAgree(data: Pick<InboxGroups, 'groups' | 'total_items' | 'more'>, inbox: InboxCounts | undefined, view: InboxView): boolean {
  if (!data.more && groupsTotal(data.groups) !== data.total_items) return false
  return !inbox || viewCount(inbox, view) === data.total_items
}

/* ------------------------------------------------------------------------------ Copy */

const n = (x: number) => x.toLocaleString('en-IN')
const products = (x: number) => `${n(x)} ${x === 1 ? 'product needs' : 'products need'}`

/** What the group asks about, in words, lower case after the first word ("the gender"). */
function fieldWords(g: Pick<InboxGroup, 'field'>): string {
  return g.field ? factLabel(g.field).replace(/^([A-Z])(?=[a-z])/, (c) => c.toLocaleLowerCase('en')) : 'an answer'
}

/** An issue group as `issueTitle` reads one issue: its class comes with its first issue. */
const issueFields = (g: Partial<Pick<InboxGroup, 'field' | 'sample_issue'>>, code: NonNullable<InboxGroup['error_code']>) => ({
  error_code: code,
  error_class: g.sample_issue?.error_class,
  source: g.sample_issue?.source,
  field_path: g.field ?? undefined,
})

/**
 * The card title: "34 products need a manufacturer", "34 products need a barcode", "12 products
 * need the gender", "34 photos need replacing", else "5 listings · Missing: Sleeve length".
 */
export function groupTitle(g: Pick<InboxGroup, 'item_kind' | 'scope' | 'field' | 'task_kind' | 'error_code' | 'products' | 'listings' | 'count'> & Partial<Pick<InboxGroup, 'sample_issue'>>): string {
  if (g.item_kind === 'issue') {
    const listings = Math.max(g.listings, 1)
    return `${n(listings)} ${listings === 1 ? 'listing' : 'listings'} · ${g.error_code ? issueTitle(issueFields(g, g.error_code)) : 'Something to fix'}`
  }
  const p = Math.max(g.products, 1)
  if (g.task_kind === 'image_replacement') return `${n(g.count)} ${g.count === 1 ? 'photo needs' : 'photos need'} replacing`
  if (g.scope === 'brand' || g.field === 'manufacturer') return `${products(p)} ${aRole(brandRole(g.field))}`
  if (g.scope === 'exemption' || g.field === 'identifier') return `${products(p)} a barcode`
  if (g.field) return `${products(p)} the ${fieldWords(g)}`
  return `${products(p)} an answer`
}

/** What the group holds back: the server's `blocking`, and its first issue for a serious advisory one. */
export function groupStake(g: Pick<InboxGroup, 'blocking'> & Partial<Pick<InboxGroup, 'sample_issue'>>): Stake {
  if (g.blocking) return 'blocks'
  return g.sample_issue && issueStake(g.sample_issue) === 'live' ? 'live' : 'improves'
}

/**
 * Who has the group, when that is Kuinn. The read carries the lane of the newest issue
 * only, so a group speaks for its newest issue.
 */
const groupLane = (g: Partial<Pick<InboxGroup, 'sample_issue'>>) => (g.sample_issue ? kuinnLane(g.sample_issue) : null)

/** What the group is to the seller, as `itemKind` says for one item. */
export const groupKind = (g: Parameters<typeof groupStake>[0]): RowKind => (groupLane(g) ? 'kuinn' : groupStake(g))

/** The groups in the open list's order. The server sorts only blocking first; its order stays inside each kind. */
export const orderGroups = (groups: readonly InboxGroup[]): InboxGroup[] => [...groups].sort((a, b) => ROW_RANK[groupKind(a)] - ROW_RANK[groupKind(b)])

const STAKE_VERB: Record<Stake, string> = { blocks: 'Blocks', live: 'Affects', improves: 'Improves' }

/**
 * The card meta: "Blocks 68 listings" or "Improves 12 listings", and the marketplace for issues. A
 * group Kuinn has starts with that: "Kuinn is fixing · 2 listings".
 */
export function groupMeta(g: Pick<InboxGroup, 'blocking' | 'listings' | 'marketplace' | 'item_kind' | 'field'> & Partial<Pick<InboxGroup, 'sample_issue' | 'error_code'>>): string {
  const listings = `${n(g.listings)} ${g.listings === 1 ? 'listing' : 'listings'}`
  const lane = groupLane(g)
  const parts = lane ? [lane.chip.label, g.listings > 0 ? listings : null] : [g.listings > 0 ? `${STAKE_VERB[groupStake(g)]} ${listings}` : null]
  if (g.item_kind === 'issue') {
    if (g.marketplace) parts.push(MARKETPLACE_LABEL[g.marketplace])
    if (g.error_code) parts.push(fieldBesideTitle(issueFields(g, g.error_code)))
    else if (g.field) parts.push(fieldLabel(g.field.replace(/\[\]/g, '')))
  }
  return parts.filter(Boolean).join(' · ')
}

/**
 * An issue group about photos: on the photos themselves (`images[]`), or a photo issue raised on
 * the listing (IMAGE_NON_COMPLIANT at `listing` for each required view that is missing, such as
 * the front and the size chart). The same test as the Inbox photo glyph (home-inbox/issue-icon).
 */
const photoGroup = (g: Pick<InboxGroup, 'field' | 'error_code'>) => g.error_code === 'IMAGE_NON_COMPLIANT' || !!g.field?.startsWith('images')

/**
 * What a row stands for past one item, or null: "2 photos needed" when one listing has two photo
 * issues of the group (two required views missing, or two photos to fix), else "2 issues".
 */
export function memberItems(g: Pick<InboxGroup, 'item_kind' | 'field' | 'error_code'>, m: Pick<GroupMember, 'items'>): string | null {
  if (g.item_kind !== 'issue' || m.items <= 1) return null
  return `${n(m.items)} ${photoGroup(g) ? 'photos needed' : 'issues'}`
}

export const SKIP_COPY: Record<SkipReason, string> = {
  has_value: 'Has its own value. Kept as it is.',
  closed: 'Already answered or closed.',
  not_allowed: 'Not accepted for this product’s category.',
  wrong_level: 'Set on the style or on each size instead. Open the product to set it.',
  gone: 'No longer in your Inbox.',
}

/** The kept-row label: a barcode for the exemption, else the product's own value. */
export const keptLabel = (scope: GroupScope) => (scope === 'exemption' ? 'Has a barcode. Kept.' : 'Has its own value. Kept as it is.')

/* ------------------------------------------------------------------------------ Answer */

/**
 * Product facts that are usually the same across a brand's products (the backend's product
 * columns): one answer for all of them is a safe default. Any other fact (colour, pattern,
 * neckline, an unknown attribute) can differ from product to product.
 */
export const SHARED_FACTS: readonly string[] = ['gender', 'brand_name', 'hsn_code', 'country_of_origin']

/** A product_fact group whose answer can differ by product, such as the colour. */
export function perProductFact(g: Pick<InboxGroup, 'scope' | 'field'>): boolean {
  return g.scope === 'product_fact' && !SHARED_FACTS.includes(g.field ?? '')
}

/**
 * Which products the answer starts on: all of them for a shared fact or the barcode exemption;
 * none ticked for a fact that can differ by product, so one click never gives twenty products
 * one colour. A group with one open product starts on it.
 */
export function defaultAnswerMode(g: Pick<InboxGroup, 'scope' | 'field' | 'members'>): 'all' | 'pick' {
  if (!perProductFact(g)) return 'all'
  return distinctProducts(answerable(g.members)) > 1 ? 'pick' : 'all'
}

/** Members one answer can go to: an open question without a value of its own. */
export function answerable(members: readonly GroupMember[]): GroupMember[] {
  return members.filter((m) => !!m.task_id && !m.has_value)
}

export const distinctProducts = (members: readonly Pick<GroupMember, 'product_id' | 'task_id' | 'issue_id'>[]) =>
  new Set(members.map((m) => m.product_id ?? m.task_id ?? m.issue_id)).size

/** Distinct listings of the members (each lists at most 4 of its product's listings). */
export const distinctListings = (members: readonly Pick<GroupMember, 'listing_ids'>[]) => new Set(members.flatMap((m) => m.listing_ids)).size

/** `ids` in chunks of `size`, sorted so the same selection always makes the same chunks. */
export function chunks(ids: readonly string[], size = ANSWER_CHUNK): string[][] {
  const sorted = [...new Set(ids)].sort()
  const out: string[][] = []
  for (let i = 0; i < sorted.length; i += size) out.push(sorted.slice(i, i + size))
  return out
}

/** Several chunk answers as one. A listing named twice is kept once. */
export function mergeAnswers(parts: readonly GroupAnswerOut[]): GroupAnswerOut {
  const listings = new Map<string, AffectedListing>()
  for (const p of parts) for (const l of p.listings) listings.set(l.listing_id, l)
  return { applied: parts.flatMap((p) => p.applied), skipped: parts.flatMap((p) => p.skipped), listings: [...listings.values()] }
}

/** The listings to redraft after an answer: the ones the backend says can be written again now, with sections. */
export function redraftTargets(listings: readonly AffectedListing[]): string[] {
  return redraftPlan(listings)
    .filter((p) => p.redraft)
    .map((p) => p.listingId)
}

/**
 * One listing in the step after an answer: redrafted now (`redraft`, only `sections`), or held
 * with a reason. `full` is a whole-listing regenerate, only from the manual "brand already set"
 * button; any other item with no sections is never redrafted.
 */
export type RedraftPlanItem = {
  listingId: string
  productId: string | null
  redraft: boolean
  blocked: HeldBlock | null
  openQuestions: number | null
  sections: RedraftSection[]
  full: boolean
}

/** Whether a plan item is redrafted: ready, and either its sections or a manual full regenerate. */
export const canRedraftItem = (p: Pick<RedraftPlanItem, 'redraft' | 'sections' | 'full'>) => p.redraft && (p.full || p.sections.length > 0)

/**
 * The step after an answer, from the backend's verdicts: redraft only where `redraft` is true and
 * sections are given; a held one shows its reason (busy, paused, other questions open); a listing
 * never written, one the fact feeds nothing in, or one with no reason is left out.
 */
export function redraftPlan(listings: readonly AffectedListing[]): RedraftPlanItem[] {
  const out = new Map<string, RedraftPlanItem>()
  for (const l of listings) {
    const sections = l.sections ?? []
    const ready = l.redraft && sections.length > 0
    const block = l.redraft_blocked ?? null
    const held: HeldBlock | null = block === 'busy' || block === 'paused' || block === 'other_questions_open' ? block : null
    if (!ready && !held) continue
    out.set(l.listing_id, {
      listingId: l.listing_id,
      productId: l.product_id,
      redraft: ready,
      blocked: ready ? null : held,
      openQuestions: held === 'other_questions_open' ? (l.open_questions ?? null) : null,
      sections,
      full: false,
    })
  }
  return [...out.values()]
}

/** The manual "brand already set" redraft: the whole of each listing (a full regenerate). */
export const fullPlan = (listingIds: readonly string[]): RedraftPlanItem[] =>
  [...new Set(listingIds)].map((listingId) => ({ listingId, productId: null, redraft: true, blocked: null, openQuestions: null, sections: [], full: true }))

/** Listings to check again only (no redraft): every product already has its own value. */
export const checkOnlyPlan = (listingIds: readonly string[]): RedraftPlanItem[] =>
  [...new Set(listingIds)].map((listingId) => ({ listingId, productId: null, redraft: false, blocked: null, openQuestions: null, sections: [], full: false }))

/** Why a listing waits, in words. */
export function heldReason(item: Pick<RedraftPlanItem, 'blocked' | 'openQuestions'>): string {
  if (item.blocked === 'busy') return 'Kuinn is already writing it.'
  if (item.blocked === 'paused') return 'AI is paused.'
  const q = item.openQuestions
  const open = q && q > 0 ? `${n(q)} ${q === 1 ? 'question' : 'questions'}` : 'questions'
  return `Still has ${open} open. Kuinn writes it again when they’re answered.`
}

/* ------------------------------------------------------------------------------ Brand parties */

export type BrandRole = 'manufacturer' | 'marketer' | 'packer' | 'importer'
export const BRAND_ROLES: readonly BrandRole[] = ['manufacturer', 'marketer', 'packer', 'importer']

/** The brand party a brand group asks for (`group.field`), manufacturer when unknown. */
export function brandRole(field: string | null | undefined): BrandRole {
  const f = (field ?? '').replace(/^facts\./, '')
  return (BRAND_ROLES as readonly string[]).includes(f) ? (f as BrandRole) : 'manufacturer'
}

/** "a manufacturer", "an importer". */
export const aRole = (role: BrandRole) => `${role === 'importer' ? 'an' : 'a'} ${role}`

/** A brand-wide value reaches the products without their own: their listings, deduplicated. */
export function brandListings(members: readonly GroupMember[]): string[] {
  return [...new Set(members.filter((m) => !m.has_value).flatMap((m) => m.listing_ids))]
}

/**
 * The result in words: "Saved for 31 products. 3 already had a value and were kept." `keptBefore`
 * counts the products the screen already showed as kept (not sent).
 */
export function answerSummary(r: GroupAnswerOut, keptBefore = 0, scope: GroupScope = 'product_fact'): string {
  const saved = new Set(r.applied.map((a) => a.product_id)).size
  const kept = keptBefore + new Set(r.skipped.filter((s) => s.reason === 'has_value').map((s) => s.product_id ?? s.task_id)).size
  const verb = scope === 'exemption' ? 'Marked as exempt for' : 'Saved for'
  const head = saved ? `${verb} ${n(saved)} ${saved === 1 ? 'product' : 'products'}.` : 'Nothing was saved.'
  const tail = kept
    ? scope === 'exemption'
      ? ` ${n(kept)} ${kept === 1 ? 'has a barcode and was' : 'have a barcode and were'} kept.`
      : ` ${n(kept)} already had a value and ${kept === 1 ? 'was' : 'were'} kept.`
    : ''
  return head + tail
}

/** Skipped rows other than kept ones (those are counted in the summary line), by reason. */
export function otherSkips(r: Pick<GroupAnswerOut, 'skipped'>): GroupSkipped[] {
  return r.skipped.filter((s) => s.reason !== 'has_value')
}

/* ------------------------------------------------------------------------------ Redraft */

/** `photo`: the front photo and the details do not agree, so the seller answers on the photo first. */
export type RedraftOutcome = 'accepted' | 'waiting' | 'busy' | 'limited' | 'photo' | 'failed'
export type RedraftResult = { listingId: string; outcome: RedraftOutcome }

/** Lines for the redraft result: started, waiting, busy, and what could not start. */
export function redraftSummary(results: readonly RedraftResult[]): { started: string | null; busy: string | null; photo: string | null; photos: string[]; failed: string | null; retry: string[] } {
  const count = (o: RedraftOutcome) => results.filter((r) => r.outcome === o).length
  const accepted = count('accepted')
  const waiting = count('waiting')
  const busy = count('busy')
  const retry = results.filter((r) => r.outcome === 'limited' || r.outcome === 'failed').map((r) => r.listingId)
  const photos = results.filter((r) => r.outcome === 'photo').map((r) => r.listingId)
  const started = accepted + waiting
  return {
    started: started
      ? `Writing ${n(started)} ${started === 1 ? 'listing' : 'listings'} again.${waiting ? ` ${n(waiting)} ${waiting === 1 ? 'is' : 'are'} waiting for a free slot.` : ''}`
      : null,
    busy: busy ? `${busy === 1 ? 'One is' : `${n(busy)} are`} already being written.` : null,
    // Trying again changes nothing here, so these are not in `retry`.
    photo: photos.length ? `${n(photos.length)} ${photos.length === 1 ? 'listing is' : 'listings are'} not written again. ${PHOTO_CLASH_TEXT}` : null,
    photos,
    failed: retry.length ? `Couldn’t start writing ${n(retry.length)} ${retry.length === 1 ? 'listing' : 'listings'} again. Try again in a few minutes.` : null,
    retry,
  }
}

/**
 * After a re-check: `closed` is how many Inbox items the checks closed (the summary's open items
 * before less after), or null when that is unknown. `redrafting`: the redrafts start next, so no
 * prompt to redraft.
 */
export function recheckSummary(closed: number | null, redrafting = false): string {
  if (closed === null) return 'Checked again.'
  if (closed <= 0) return redrafting ? 'Checked again.' : 'Checked again. Nothing closed yet. Write the listings again to use your answer.'
  const done = `Checked again. ${n(closed)} ${closed === 1 ? 'item is' : 'items are'} done.`
  return redrafting ? done : `${done} Write the rest again to use your answer.`
}
