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

export type KeywordsRead = Schema<'KeywordsOut'>
export type KeywordSet = Schema<'KeywordSetOut'>
export type KeywordCluster = Schema<'KeywordCluster'>
export type KeywordTerm = Schema<'KeywordIntelTerm'>
export type ClusterCoverage = Schema<'ClusterCoverage'>
export type KeywordApplyOut = Schema<'KeywordApplyOut'>
export type KeywordSkip = Schema<'KeywordSkipOut'>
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

/**
 * The form the server compares two terms by (backend `keyword_key`: NFKC, trimmed, case folded),
 * so `Linen` and ` linen ` are one term.
 */
export const keywordKey = (term: string) => term.normalize('NFKC').trim().toLowerCase()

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

/**
 * A refused apply in plain words (backend services/market_data/keywords.py): 409 for a stale
 * read, a busy, paused or archived listing, or one with no draft yet; 422 at the search terms when
 * the rules or the marketplace check refuse them (nothing saved). Null for anything else, which
 * reads as an error with its reference.
 */
export function applyRefusal(err: unknown): { title: string; line: string; testId: string } | null {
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
  if (e.type === 'INVALID_STATUS_TRANSITION')
    return { title: 'Not now', line: 'The listing has no text to add terms to yet. Try again once Kuinn has written it.', testId: 'apply-listing-state' }
  if (searchTermsRefused(e))
    return {
      title: 'These terms were refused',
      line: 'Adding them would break a marketplace rule or a check on the search terms. Nothing was saved. Pick fewer terms or other ones.',
      testId: 'apply-refused',
    }
  return null
}
