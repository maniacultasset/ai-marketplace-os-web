/**
 * Keywords (V2 Week 2) screen logic, pure. Draft pending the team's flow review.
 *
 * The server finds the clusters, rates each term's relevance, orders the clusters and terms and
 * builds the coverage map; this file only words them and decides which terms a person may pick.
 * Search volumes, trends and the data provider are in the contract but never shown (the owner's
 * call: relevance and source only).
 */
import { isApiError, type ApiError } from '@/api/errors'
import type { Schema } from '@/api/types'
import { lookup } from '@/components/la/health-model'
import { keywordKey, utf8Bytes } from '@/features/listing-flow/sections-model'

export { keywordKey }

export type KeywordsRead = Schema<'KeywordsOut'>
export type KeywordSet = Schema<'KeywordSetOut'>
export type KeywordCluster = Schema<'KeywordCluster'>
export type KeywordTerm = Schema<'KeywordIntelTerm'>
export type ClusterCoverage = Schema<'ClusterCoverage'>
export type KeywordApplyOut = Schema<'KeywordApplyOut'>
export type KeywordSkip = Schema<'KeywordSkipOut'>
export type SearchTermsSpace = Schema<'SearchTermsSpaceOut'>
export type ListingStatus = Schema<'ListingStatus'>
export type ClusterKind = KeywordCluster['kind']
export type Relevance = KeywordTerm['relevance']
export type TermSource = KeywordTerm['source']
export type Placement = NonNullable<ClusterCoverage['covered_in']>[number]

/** The server takes at most this many terms per apply (KeywordApplyIn.terms maxItems). */
export const MAX_APPLY_TERMS = 20

export const CLUSTER_NAME: Record<ClusterKind, string> = {
  primary: 'Main terms',
  material: 'Material',
  fit: 'Fit',
  style: 'Style',
  wrong_intent: 'Not for this product',
}

export const clusterName = (kind: string) => lookup<string>(CLUSTER_NAME, kind, 'Other terms')

/** One line under a cluster, only where the kind needs saying. */
export const CLUSTER_NOTE: Partial<Record<ClusterKind, string>> = {
  wrong_intent: 'Shoppers who search these want something else. Kuinn never adds them.',
}

/** Relevance in words, with a glyph so it never rests on colour alone. */
export const RELEVANCE_META: Record<Relevance, { label: string; glyph: string; tone: 'success' | 'brand' | 'neutral' | 'attention' }> = {
  high: { label: 'Strong match', glyph: '●', tone: 'success' },
  medium: { label: 'Good match', glyph: '◐', tone: 'brand' },
  low: { label: 'Weak match', glyph: '○', tone: 'neutral' },
  wrong: { label: 'Not for this product', glyph: '✕', tone: 'attention' },
}

export const relevanceMeta = (r: string) => lookup<(typeof RELEVANCE_META)[Relevance]>(RELEVANCE_META, r, { label: 'Not rated', glyph: '–', tone: 'neutral' })

export const SOURCE_LABEL: Record<TermSource, string> = {
  facts: 'From your product facts',
  category_seed: 'Common for this category',
  keyword_writer: 'Suggested by Kuinn',
  seller_terms: 'From your search terms',
  external_demand: 'How shoppers search',
}

export const sourceLabel = (s: string) => lookup<string>(SOURCE_LABEL, s, 'Other source')

export const PLACEMENTS: readonly Placement[] = ['title', 'bullets', 'description', 'backend']

export const PLACEMENT_NAME: Record<Placement, string> = {
  title: 'Title',
  bullets: 'Key features',
  description: 'Description',
  backend: 'Search terms',
}

/**
 * Whether a person may pick this term to add: only high and medium terms outside the wrong
 * intent cluster (the server skips every other term as `low_relevance`).
 */
export function isSelectable(kind: string, term: Pick<KeywordTerm, 'relevance'>): boolean {
  return kind !== 'wrong_intent' && (term.relevance === 'high' || term.relevance === 'medium')
}

/** One term a person may pick: its key, the spelling sent, and where its checkbox sits. */
export type PickableTerm = { key: string; term: string; at: string }

/** Where a term sits on the page: cluster index and term index. */
export const termAt = (clusterIndex: number, termIndex: number) => `${clusterIndex}:${termIndex}`

/**
 * The terms a person may pick, in the server's order, one per key. Mirrors the backend's
 * `set_terms`: a term in two clusters keeps its first spelling, and any copy that can't be added
 * (in the wrong intent cluster, or rated low or wrong) blocks every copy, since the server would
 * skip them all. The checkbox sits on the first copy only.
 */
export function pickableTerms(clusters: readonly Pick<KeywordCluster, 'kind' | 'terms'>[]): PickableTerm[] {
  const first = new Map<string, PickableTerm>()
  const blocked = new Set<string>()
  clusters.forEach((c, ci) =>
    (c.terms ?? []).forEach((t, ti) => {
      const key = keywordKey(t.term)
      if (!first.has(key)) first.set(key, { key, term: t.term, at: termAt(ci, ti) })
      if (!isSelectable(c.kind, t)) blocked.add(key)
    }),
  )
  return [...first.values()].filter((p) => !blocked.has(p.key))
}

/**
 * The bytes these terms add to the one value the marketplace gets: each term's UTF-8 bytes and one
 * space before it (none before the very first). A term the listing already has, as a search term or
 * a hidden one, adds nothing: the server skips it or sends it once. `present`: the listing's terms.
 */
export function addedBytes(terms: readonly string[], present: readonly string[], usedBytes: number): number {
  const has = new Set(present.map(keywordKey))
  const fresh = terms.filter((t) => !has.has(keywordKey(t)))
  if (!fresh.length) return 0
  return fresh.reduce((n, t) => n + utf8Bytes(t.trim()) + 1, 0) - (usedBytes === 0 ? 1 : 0)
}

const REMOVE_FIRST = 'Remove some search terms on Review first, then add terms here.'

/** `blocks`: the picked terms are the ones that do not fit, so adding them would be refused. */
export type SpaceProblem = { title: string; line: string; blocks: boolean }

export interface SearchSpaceView {
  used: number
  limit: number
  chip: { glyph: string; label: string; tone: 'success' | 'attention' }
  /** The bytes in use once the picked terms are added; null when they add none. */
  withChosen: number | null
  problem: SpaceProblem | null
}

/**
 * How full the marketplace's search terms are and whether the picked terms fit, by the count the
 * server refuses on (`search_terms_space`). Null while no limit is known (no field from an older
 * backend, or a marketplace without one): then nothing is said and the server decides.
 */
export function searchSpace({
  space,
  mp,
  chosen,
  pickable,
  present,
}: {
  space: SearchTermsSpace | null | undefined
  /** The marketplace's name. */
  mp: string
  chosen: readonly string[]
  /** Every term a person may pick on this page. */
  pickable: readonly string[]
  /** The listing's own search and hidden terms. */
  present: readonly string[]
}): SearchSpaceView | null {
  if (!space) return null
  const { used_bytes: used, limit_bytes: limit } = space
  const left = limit - used
  const cost = (terms: readonly string[]) => addedBytes(terms, present, used)
  const fits = (t: string) => cost([t]) > 0 && cost([t]) <= left
  const added = cost(chosen)
  const misfit = added > 0 && added > left
  const over = used > limit
  // The shortest new term is one letter and the space before it.
  const full = left < (used === 0 ? 1 : 2)
  const noneFits = full || (pickable.some((t) => cost([t]) > 0) && !pickable.some(fits))

  const chip: SearchSpaceView['chip'] = over
    ? { glyph: '■', label: 'Over the limit', tone: 'attention' }
    : full
      ? { glyph: '■', label: 'Full', tone: 'attention' }
      : noneFits
        ? { glyph: '▲', label: 'Almost full', tone: 'attention' }
        : misfit
          ? { glyph: '▲', label: 'Not enough room', tone: 'attention' }
          : { glyph: '●', label: 'Has room', tone: 'success' }

  let problem: SpaceProblem | null = null
  if (misfit)
    problem = {
      title: chosen.length === 1 ? 'This term does not fit' : 'These terms do not fit',
      line: chosen.some(fits)
        ? 'Pick fewer, or remove some search terms on Review first.'
        : pickable.some(fits)
          ? 'Pick a shorter one, or remove some search terms on Review first.'
          : REMOVE_FIRST,
      blocks: true,
    }
  else if (over)
    problem = { title: `Over what ${mp} takes`, line: `The search terms are ${-left} ${left === -1 ? 'byte' : 'bytes'} too long. Remove some on Review first.`, blocks: false }
  else if (noneFits) problem = { title: 'No room for more terms', line: REMOVE_FIRST, blocks: false }

  return { used, limit, chip, withChosen: added > 0 ? used + added : null, problem }
}

/**
 * A blocked listing whose edit is refused if it stays blocked (the backend moves it only out of the
 * block). One blocked by failed checks is the exception: an edit of it is saved either way.
 */
export const mayRefuseEdit = (l: { status: ListingStatus; status_reason?: string | null }) => l.status === 'blocked' && l.status_reason !== 'validation_errors'

/** What the coverage map says for a group no copy should use, when none does. */
export const NOT_USED = 'Not used, as it should be'

/**
 * The coverage map rows: one per kind the server reports, in its order, each placement yes/no.
 * `unused`: the words of a group that is not for this product, found nowhere, which is right.
 */
export function coverageRows(coverage: readonly ClusterCoverage[]): { kind: string; name: string; unused: boolean; cells: { placement: Placement; covered: boolean }[] }[] {
  return coverage.map((c) => {
    const inSet = new Set(c.covered_in ?? [])
    return { kind: c.kind, name: clusterName(c.kind), unused: c.kind === 'wrong_intent' && !inSet.size, cells: PLACEMENTS.map((placement) => ({ placement, covered: inSet.has(placement) })) }
  })
}

export const SKIP_REASON: Record<KeywordSkip['reason'], string> = {
  not_in_set: 'Not in this keyword set any more',
  low_relevance: 'Too weak a match to add',
  competitor_brand: 'It names another brand',
  already_present: 'Already in the search terms',
  cap: 'The listing already has 50 search terms',
}

export const skipReason = (r: string) => lookup<string>(SKIP_REASON, r, 'Not added')

/** Who approves the new version, before it is saved. `ownApproval`: useOwnerMayApproveOwn. */
export const applyNote = (ownApproval: boolean) =>
  ownApproval ? 'Saves a new version. You can approve it yourself. This is recorded.' : 'Saves a new version. Someone else must approve it before it is sent.'

/** The apply's answer in words. Only a real addition makes a new version to approve. */
export function applyResult(out: Pick<KeywordApplyOut, 'added' | 'skipped'>, ownApproval: boolean): { title: string; line: string; added: string[]; skipped: KeywordSkip[] } {
  const added = out.added ?? []
  const skipped = out.skipped ?? []
  if (!added.length)
    return { title: 'Nothing was added', line: 'None of the chosen terms could be added, so the listing did not change.', added, skipped }
  return {
    title: `${added.length} ${added.length === 1 ? 'term' : 'terms'} added`,
    line: ownApproval ? 'Saved as a new version. Open Review to approve it.' : 'Saved as a new version. Someone else must approve it on Review.',
    added,
    skipped,
  }
}

/**
 * The 422 of the rules or the marketplace check on the new search terms (`refuse_blocking`, at
 * `keywords.search_terms`). A 422 elsewhere (an unknown `keyword_set_id`, a bad body) is a fault.
 */
function searchTermsRefused(e: ApiError): boolean {
  if (e.status !== 422 || e.type !== 'VALIDATION_FAILED') return false
  return e.details.some((d) => d.loc.some((part) => typeof part === 'string' && (part === 'keywords' || part.startsWith('search_terms'))))
}

/** The refusal is about room: a check in the report says the terms are over the byte limit. */
const noRoom = (e: ApiError) => !!e.errorReport?.errors?.some((i) => i.error_code === 'BYTE_BUDGET_EXCEEDED')

/**
 * A refused apply in plain words (backend services/market_data/keywords.py): 409 for a stale
 * read, a busy, paused or archived listing, one being sent, or a blocked one that stays blocked;
 * 422 at the search terms when the rules or the marketplace check refuse them (nothing saved),
 * told apart by the code in the report. Null for anything else, which reads as an error with its
 * reference. `status`: the listing's, which tells one being sent from a blocked one. `review`: the
 * next step is on the Review screen, at its search terms or anywhere on it.
 */
export function applyRefusal(err: unknown, status?: ListingStatus): { title: string; line: string; testId: string; review?: 'terms' | 'page' } | null {
  if (!isApiError(err)) return null
  const e: ApiError = err
  if (e.type === 'STALE_VERSION')
    return {
      title: 'The listing changed',
      line: 'The listing or its keywords changed since this page loaded. The page has been refreshed: check your choice and add again.',
      testId: 'apply-stale',
    }
  if (e.type === 'LISTING_BUSY')
    return { title: 'Already working on this listing', line: 'Kuinn is writing or fixing it. Try again once it is done.', testId: 'apply-busy' }
  if (e.type === 'LISTING_PAUSED' || e.type === 'LISTING_ARCHIVED')
    return {
      title: e.type === 'LISTING_PAUSED' ? 'The listing is paused' : 'The listing is archived',
      line: 'Kuinn doesn’t change a listing in this state. Nothing was changed.',
      testId: 'apply-listing-state',
    }
  if (e.type === 'INVALID_STATUS_TRANSITION') {
    const testId = 'apply-listing-state'
    if (status === 'publishing')
      return { title: 'This listing is being sent', line: 'It is on its way to the marketplace. Nothing was saved. Try again when that is done.', testId }
    const title = 'This listing can’t take new terms yet'
    if (status === 'blocked')
      return { title, line: 'Nothing was saved. Fix what holds the listing back on Review first, then add terms here.', testId, review: 'page' }
    return { title, line: 'Nothing was saved. The listing is changing. Try again in a moment.', testId }
  }
  if (searchTermsRefused(e) && noRoom(e))
    return { title: 'No room for these terms', line: `Nothing was saved. ${REMOVE_FIRST}`, testId: 'apply-no-room', review: 'terms' }
  if (searchTermsRefused(e))
    return {
      title: 'These terms were refused',
      line: 'Adding them would break a marketplace rule or a check on the search terms. Nothing was saved. Pick fewer terms or other ones.',
      testId: 'apply-refused',
    }
  return null
}
