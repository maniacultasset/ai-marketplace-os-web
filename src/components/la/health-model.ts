/**
 * Words and tones for the V2 Health Report (contract 3.0.0 `HealthReportOut`). The server computes
 * every number, band, state, coverage, confidence and the fix order; this file only turns them
 * into plain words, glyphs and tones. Nothing here scores, ranks or re-sorts.
 *
 * Scoring rules the words follow (tech lead plan 2.4): bands Healthy >= 80, Needs work 60-79,
 * At risk < 60, Critical on any hard gate; the marketplace status and rules apart (Clear, Issues, Serious problem); a
 * score is never shown without its coverage and confidence; Low confidence shows it as a Rough score.
 * Missing data is unknown, never zero and never a pass (owner-approved 10 Dec): low coverage reads
 * "Not enough data" and a compliance state with no check run reads "Not measured yet", both neutral.
 * A value this build does not know yet reads neutrally through `lookup`, so no screen crashes on it.
 */
import type { Schema } from '@/api/types'
import { withAcronyms } from '@/lib/seller-text'

export type HealthReport = Schema<'HealthReportOut'>
export type ContentQuality = Schema<'ContentQuality'>
export type ComplianceStatus = Schema<'ComplianceStatus'>
export type DimensionResult = Schema<'DimensionResult'>
export type HealthIssue = Schema<'HealthIssue'>
export type CoverageNote = Schema<'CoverageNote'>
export type CheckResult = Schema<'CheckResult'>
export type EvidenceItem = Schema<'EvidenceItem'>
/**
 * The low-coverage band (owner-approved 10 Dec): a scan that could check too little of the listing
 * reads "Not enough data", never a score band. The contract sends it on the report's `overall`
 * and on a scan summary's `band`; `content_quality.band` is read the same way, to be safe.
 * TODO(contract 3.0.0): drop the local widening below once the backend contract lands and
 * `pnpm gen:api` regenerates schema.d.ts with this value (the union then collapses to the schema's).
 */
export const LOW_COVERAGE_BAND = 'insufficient_data' as const
/** The status and rules state when no C check could run (owner-approved 10 Dec). Same TODO as above. */
export const COMPLIANCE_UNKNOWN = 'unknown' as const

// The overall band is the wider one (the contract adds the value there); the content band is a subset.
export type Band = HealthReport['overall'] | ContentQuality['band'] | typeof LOW_COVERAGE_BAND
export type ComplianceState = ComplianceStatus['state'] | typeof COMPLIANCE_UNKNOWN
export type Confidence = ContentQuality['confidence']
export type Severity = HealthIssue['severity']

/**
 * A server enum value to its words, never throwing on a value this build does not know yet (the
 * frontend ships before the backend, and a newer server may add values): the fallback then.
 */
export function lookup<T>(map: Readonly<Record<string, T>>, key: string | null | undefined, fallback: T): T {
  return key != null && Object.hasOwn(map, key) ? map[key]! : fallback
}

/** A value this build has no words for: a neutral status, never a score colour or a pass. */
export const UNKNOWN_META: Meta = { label: 'Not known yet', glyph: '–', tone: 'neutral' }

/** The contract sends decimals as a number or a decimal string ("72.5"). Null when absent or unreadable. */
export function toNumber(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

/** A 0-100 score as people read it: a whole number ("73"). Display rounding only. */
export function scoreText(v: number | string | null | undefined): string | null {
  const n = toNumber(v)
  return n === null ? null : String(Math.round(n))
}

/** A 0-1 fraction as a whole percent ("88%"). */
export function percentText(v: number | string | null | undefined): string | null {
  const n = toNumber(v)
  return n === null ? null : `${Math.round(Math.max(0, Math.min(1, n)) * 100)}%`
}

/** "Based on 88% of the checks." (2.4, coverage in plain words). */
export function coverageText(v: number | string | null | undefined): string {
  const p = percentText(v)
  return p === null ? 'Coverage not known.' : `Based on ${p} of the checks.`
}

export type Tone = 'success' | 'attention' | 'risk' | 'danger' | 'neutral' | 'brand'

export interface Meta {
  label: string
  /** A typographic glyph so the status never rests on colour alone (one shape per meaning). */
  glyph: string
  tone: Tone
}

export const BAND_META: Record<Band, Meta> = {
  healthy: { label: 'Healthy', glyph: '●', tone: 'success' },
  needs_work: { label: 'Needs work', glyph: '◐', tone: 'attention' },
  at_risk: { label: 'At risk', glyph: '▲', tone: 'risk' },
  critical: { label: 'Critical', glyph: '■', tone: 'danger' },
  // Too little could be checked to grade the listing: neutral, so thin data never reads as good or bad.
  insufficient_data: { label: 'Not enough data', glyph: '○', tone: 'neutral' },
}

export const bandMeta = (band: string | null | undefined): Meta => lookup(BAND_META, band, UNKNOWN_META)

/** The scan checked too little to grade the listing (the low-coverage band). */
export const isLowCoverage = (band: string | null | undefined) => band === LOW_COVERAGE_BAND

/** Not a known score band (low coverage, or a value this build does not know): no score colour, no number. */
export const isUngraded = (band: string | null | undefined) => isLowCoverage(band) || !Object.hasOwn(BAND_META, band ?? '')

export const LOW_COVERAGE_LINE = 'Not enough data: Kuinn could check too little of this listing to grade it. Scan again later or add the missing facts.'

/**
 * The band the score summary shows: an ungraded overall band (low coverage, or one this build does
 * not know) wins over the content band, so a thin scan never sits under a green chip.
 */
export function shownBand(contentBand: Band, overall?: Band | null): Band {
  return overall != null && isUngraded(overall) ? overall : contentBand
}

/**
 * The report checked too little to call the listing good: the content band is low coverage, or
 * the overall band is ungraded (low coverage, or a value this build does not know).
 */
export function notEnoughData(report: { overall?: Band | null; content_quality: { band: Band } } | null | undefined): boolean {
  return !!report && ((report.overall != null && isUngraded(report.overall)) || isLowCoverage(report.content_quality.band))
}

/** The engine's `config.LOW_COVERAGE`: under this shown content coverage the overall band is Not enough data. */
export const LOW_COVERAGE = 0.6

/**
 * Why a report is ungraded, read in the engine's order (`scoring.overall`), so the words say the
 * real cause:
 * - `coverage`: no content check was scored, or the content coverage is under `LOW_COVERAGE`.
 * - `compliance`: the content was scored on enough checks, but the status and rules could not be
 *   measured, so the listing is not graded yet (the engine never calls it Healthy then).
 * - `unknown_band`: an overall band this build does not know.
 * Null when the report has a real score band.
 */
export type UngradedReason = 'coverage' | 'compliance' | 'unknown_band'

type GradeInput = {
  overall?: Band | null
  content_quality: { band: Band; score?: number | string | null; coverage?: number | string | null }
  compliance_status?: { state: ComplianceState } | null
}

export function ungradedReason(report: GradeInput | null | undefined): UngradedReason | null {
  if (!report) return null
  const q = report.content_quality
  if (isLowCoverage(q.band)) return 'coverage'
  const overall = report.overall
  if (overall == null || !isUngraded(overall)) return null
  if (!isLowCoverage(overall)) return 'unknown_band'
  const coverage = toNumber(q.coverage)
  if (toNumber(q.score) === null || coverage === null || coverage < LOW_COVERAGE) return 'coverage'
  if (report.compliance_status && complianceUnmeasured(report.compliance_status.state)) return 'compliance'
  // Not enough data for a reason this build cannot see: say the plain thing.
  return 'coverage'
}

/**
 * When only the status and rules are unmeasured, the content score was measured on enough checks, so
 * its number stays on the ring (in a neutral tone, never a band colour). Open for the owner: set
 * false to hide it as for a thin scan.
 */
export const SHOW_SCORE_WHEN_COMPLIANCE_UNMEASURED = true

/** The ring may show its number: a real score band, or a measured content score with only compliance unmeasured. */
export function scoreShown(band: Band, reason?: UngradedReason | null): boolean {
  return !isUngraded(band) || (reason === 'compliance' && SHOW_SCORE_WHEN_COMPLIANCE_UNMEASURED)
}

export const COMPLIANCE_UNGRADED_LINE =
  'Kuinn could not check the marketplace status and rules, so it does not grade this listing yet. The health score is measured; scan again once marketplace data is in.'

/** `lineNoChecks` replaces `line` when the report lists no checks, so the text never points at an empty list. */
export const COMPLIANCE_META: Record<ComplianceState, Meta & { line: string; lineNoChecks?: string }> = {
  clear: { label: 'Clear', glyph: '●', tone: 'success', line: 'No open problem with its status or the marketplace rules.' },
  // "Issues" can still sit beside a listing that is blocked elsewhere (a V1 gate such as a missing
  // barcode), so this line never says the listing is not blocked; the Review screen owns that answer.
  // Under the Critical banner, which already says what to fix first, `complianceLine` drops it.
  issues: {
    label: 'Issues',
    glyph: '▲',
    tone: 'attention',
    line: 'Status or rule problems found. See each check below; the Review screen shows whether the listing is blocked.',
    lineNoChecks: 'Status or rule problems found. The Review screen shows whether the listing is blocked.',
  },
  // The server's `blocked` means that a compliance check failed as a hard gate. The score stops no
  // approval, so the words say what was found, never "Blocked" (StatusChip's word for a listing that
  // is). Attention tone, like a failed check; the Critical band and banner carry the danger tone.
  blocked: {
    label: 'Serious problem',
    glyph: '■',
    tone: 'attention',
    line: 'Kuinn found a serious problem. See each check below.',
    lineNoChecks: 'Kuinn found a serious problem.',
  },
  // No C check could run (no marketplace data yet, or every check is not applicable). Never green:
  // "nothing found" is not "nothing wrong".
  unknown: {
    label: 'Not measured yet',
    glyph: '○',
    tone: 'neutral',
    line: 'No status or rule check could run on this scan, so this is not a pass.',
  },
}

/**
 * The compliance card's sentence. `hasChecks`: the report lists its checks; `critical`: the banner above
 * says what to fix first; `noStatus`: the scan read a draft, so its status checks did not apply. That is
 * the report's own fact, so it stays true for a listing sent since.
 */
export function complianceLine(state: ComplianceState, { hasChecks, critical, noStatus = false }: { hasChecks: boolean; critical: boolean; noStatus?: boolean }): string {
  if (state === 'clear' && noStatus) return 'No problem found with the marketplace rules. This scan read the draft, so there is no marketplace status in it.'
  if (critical && state === 'issues') return hasChecks ? 'Status or rule problems found. See each check below.' : 'Status or rule problems found.'
  const meta = complianceMeta(state)
  return !hasChecks && meta.lineNoChecks ? meta.lineNoChecks : meta.line
}

const COMPLIANCE_FALLBACK = { ...UNKNOWN_META, line: 'Kuinn could not read this state, so this is not a pass.' }

export const complianceMeta = (state: string | null | undefined): Meta & { line: string; lineNoChecks?: string } =>
  lookup(COMPLIANCE_META, state, COMPLIANCE_FALLBACK)

/** The status and rules could not be measured (state `unknown`, or one this build does not know). */
export const complianceUnmeasured = (state: string | null | undefined) =>
  state === COMPLIANCE_UNKNOWN || !Object.hasOwn(COMPLIANCE_META, state ?? '')

export const CONFIDENCE_WORD: Record<Confidence, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
}

export const confidenceWord = (c: string | null | undefined) => lookup<string>(CONFIDENCE_WORD, c, 'Unknown')

/** The word for a low-confidence score. */
export const ROUGH_SCORE = 'Rough score'

/** Low confidence: the score is shown as a Rough score and the page asks for a re-scan (2.4). */
export const isProvisional = (confidence: Confidence | null | undefined) => confidence === 'low'

export const PROVISIONAL_LINE = `${ROUGH_SCORE}: scan again or add the missing facts for a firm one.`

export const COVERAGE_REASON: Record<CoverageNote['reason'], string> = {
  no_data: 'No data yet',
  stale: 'Data older than 24 hours',
  // A capability Kuinn cannot read there yet (a staged marketplace or an unsupported cell, MKT-11):
  // not measured, so it never reads as the marketplace refusing or as a failed check.
  not_supported: 'Not measured yet: Kuinn cannot read this on this marketplace',
  not_applicable: 'Not applicable to this category',
}

export const coverageReason = (r: string | null | undefined) => lookup<string>(COVERAGE_REASON, r, 'Not counted')

/** The dimension names the seller reads (2.5). C is the marketplace status and rules, shown in its own panel. */
export const DIMENSION_NAME: Record<DimensionResult['dimension'], string> = {
  T: 'Title',
  S: 'Description',
  A: 'Attributes and catalog',
  K: 'Search relevance',
  C: 'Marketplace status and rules',
}

export const dimensionName = (d: string) => lookup<string>(DIMENSION_NAME, d, d)

/** The content dimensions the health score is made of, in the plan's order. */
export const CONTENT_DIMENSIONS = ['T', 'S', 'A', 'K'] as const

/** The content dimensions in the report, in the plan's fixed order (a display order, not a ranking). */
export function contentDimensions(dims: readonly DimensionResult[] | null | undefined): DimensionResult[] {
  const by = new Map((dims ?? []).map((d) => [d.dimension, d]))
  return CONTENT_DIMENSIONS.flatMap((id) => (by.has(id) ? [by.get(id)!] : []))
}

const PART_COUNT = ['no', 'one', 'two', 'three', 'four'] as const

/** "See the four parts": the closed line over `DimensionBars`, counting the parts the report has. */
export function partsLabel(dimensions: readonly DimensionResult[] | null | undefined): string {
  const n = contentDimensions(dimensions).length
  return n === 1 ? 'See the one part' : `See the ${PART_COUNT[n] ?? n} parts`
}

/**
 * The one map from a check id to its short name (2.5), used wherever a check is named: the evidence
 * lists, the issue cards, the Critical banner, the coverage notes and the compliance panel.
 */
// Topics, not outcomes: a name like "No rule violations" read as a pass next to a failed C03.
// The outcome is a separate word (`checkOutcomeMeta`).
export const HEALTH_CHECK_NAME: Record<string, string> = {
  T01: 'Product type in the title',
  T02: 'Main keyword in the title',
  T03: 'Key details in the title',
  T04: 'Shopper search words in the title',
  T05: 'How the title reads',
  T06: 'Title claims',
  T07: 'Title length',
  T08: 'Repeated words and selling point in the title',
  S01: 'What the product is and who it is for',
  S02: 'Key details in the description',
  S03: 'Benefits in the description',
  S04: 'Uses and buying questions',
  S05: 'How the description reads',
  S06: 'Keyword use in the description',
  S07: 'Description accuracy',
  A01: 'Required attributes',
  A02: 'Recommended attributes',
  A03: 'Attribute values and format',
  A04: 'Attributes against your product facts',
  A05: 'Title, description and attributes compared',
  A06: 'Category and product type',
  A07: 'Size and colour variants',
  A08: 'Barcode or exemption',
  K01: 'Main keywords in the title and bullets',
  K02: 'Material, fit and style keywords',
  K03: 'Words shoppers search with',
  K04: 'Keywords for the wrong product',
  K05: 'Keyword repetition',
  K06: 'Backend search terms',
  C01: 'Live and buyable',
  C02: 'Marketplace errors',
  C03: 'Rule violations',
  C04: 'Category and brand approval',
  C05: 'Marketplace format',
}

/** A check id in words ("C03" → "Rule violations"); an id this build does not know stays as it is. */
export const healthCheckName = (id: string) => lookup<string>(HEALTH_CHECK_NAME, id, id)

/**
 * The health engine's root-cause sentences were written for a developer. Stored reports keep them, so
 * each one is matched whole and said to the seller; any other text is left as it is.
 */
const ENGINE_SENTENCE: Record<string, string> = {
  'Fill the missing required attributes (a code fix or one seller question).': 'Add the missing details the marketplace needs.',
  'Ask the seller the missing facts once (Inbox), then regenerate.': 'Add the missing product facts, then write the listing again.',
  'Confirm the fact with the seller, then fix every field that states it.': 'One product fact does not match across the listing. Check it and correct it.',
  // A listing already sent keeps its category, so this asks to look at it, never to choose another.
  'Re-classify the product into the right category and product type, then regenerate.': 'The category may be wrong. Check it on the product.',
  'Move the product to the right category and product type, then write the listing again.': 'The category may be wrong. Check it on the product.',
  'Re-run keywords, then rewrite the title and bullets with them.': 'Use the main search words in the title and key features.',
}

/**
 * An issue's recommendation as the seller reads it. A leading "Fix what fails A01:" goes when the
 * code is a check this build names (the card and the banner already say which check it is); any other
 * code stays, so nothing is hidden by a guess. Field keys lose their underscores, MRP is in capitals.
 * A field the category's template asks for reads as what to add, never as a "mapping".
 */
export function recommendationText(text: string): string {
  const own = lookup<string | null>(ENGINE_SENTENCE, text.trim(), null)
  if (own) return own
  const m = /^Fix what fails ([A-Z]\d{2}):\s*(\S[\s\S]*)$/.exec(text)
  const said = m && Object.hasOwn(HEALTH_CHECK_NAME, m[1]!) ? m[2]! : text
  const plain = withAcronyms(said.replace(/\b[a-z]+(?:_[a-z]+)+\b/g, (key) => key.replace(/_/g, ' ')))
  const asked = /^(.+) is required by the (Amazon|Flipkart) category mapping\.$/.exec(plain)
  if (asked) return `Add the ${asked[1]!.replace(/\b[A-Z](?=[a-z])/g, (c) => c.toLowerCase())}. ${asked[2]} needs it for this category.`
  return plain ? plain[0]!.toUpperCase() + plain.slice(1) : text
}

/**
 * One check's outcome as a glyph and a word, from the report's dimensions. A check
 * the server did not run (`not_applicable`, e.g. live status on a draft, or `no_data`) says so,
 * so its name never reads as a pass. `undefined` when the report has no result for the id.
 */
export function checkOutcomeMeta(check: CheckResult | undefined): Meta | undefined {
  if (!check) return undefined
  if (check.result === 'not_applicable') return { label: 'Not applicable', glyph: '–', tone: 'neutral' }
  if (check.result === 'no_data') return { label: 'Not checked', glyph: '○', tone: 'neutral' }
  if (check.status === 'fail') return { label: CHECK_STATUS_WORD.fail, glyph: '■', tone: 'attention' }
  if (check.status === 'warn') return { label: CHECK_STATUS_WORD.warn, glyph: '▲', tone: 'attention' }
  if (check.status === 'pass') return { label: CHECK_STATUS_WORD.pass, glyph: '●', tone: 'success' }
  // A result or status this build does not know: say so, never a pass.
  if (check.result !== 'score' || check.status != null) return UNKNOWN_META
  return undefined
}

/** Where a piece of evidence comes from. `unavailable` has no source: its text says why there is no data. */
export const EVIDENCE_SOURCE: Record<EvidenceItem['source_type'], string | null> = {
  marketplace_observed: 'Seen on the marketplace',
  kuinn_draft: 'Your draft',
  seller_entered: 'You entered',
  kuinn_inferred: 'Kuinn’s reading',
  unavailable: null,
}

/** "Fabric type · Your draft", "Seen on the marketplace · 9 Dec, 15:30": the field, the source and when it was read. */
export function evidenceSource(e: EvidenceItem): string {
  const read = e.fetched_at ? new Date(e.fetched_at) : null
  const at =
    read && !Number.isNaN(read.getTime())
      ? `${read.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${read.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })}`
      : null
  return [e.field_path ? fieldLabel(e.field_path) : null, lookup<string | null>(EVIDENCE_SOURCE, e.source_type, null), at].filter(Boolean).join(' · ')
}

/** The evidence in the server's words, with only its own field key made readable ("fabric_type" → "fabric type"). */
export function evidenceText(e: EvidenceItem): string {
  const key = e.field_path?.split('.').pop()?.replace(/\[\d+\]$/, '')
  return key?.includes('_') ? e.text.replaceAll(key, key.replace(/_/g, ' ')) : e.text
}

/** What cost the check points; everything it holds when nothing is marked (a check with no data). */
export function whyEvidence(check: CheckResult): EvidenceItem[] {
  const all = check.evidence ?? []
  const cost = all.filter((e) => e.penalised !== false)
  return cost.length ? cost : all
}

export const SEVERITY_META: Record<Severity, Meta> = {
  critical: { label: 'Critical', glyph: '■', tone: 'danger' },
  high: { label: 'High', glyph: '▲', tone: 'risk' },
  medium: { label: 'Medium', glyph: '◐', tone: 'attention' },
  low: { label: 'Low', glyph: '○', tone: 'neutral' },
}

export const severityMeta = (s: string | null | undefined): Meta => lookup(SEVERITY_META, s, UNKNOWN_META)

/** Each label leads to a different action (2.5 C findings). */
export const ISSUE_LABEL: Record<HealthIssue['label'], string> = {
  confirmed_violation: 'Breaks a marketplace rule',
  suspected_policy: 'May break a marketplace rule',
  content_quality: 'Content quality',
  technical: 'Technical issue',
  unknown: 'Unknown: no data',
}

export const ROOT_CAUSE: Record<NonNullable<HealthIssue['root_cause']>, string> = {
  keyword_mapping_incomplete: 'Keywords are not mapped fully',
  facts_incomplete: 'Some product facts are missing',
  wrong_fact: 'A fact looks wrong',
  required_attribute_missing: 'A required attribute is missing',
  wrong_product_type: 'The product type looks wrong',
}

export const issueLabel = (l: string | null | undefined) => lookup<string>(ISSUE_LABEL, l, 'Issue')
export const rootCauseText = (r: string | null | undefined) => lookup<string | null>(ROOT_CAUSE, r, null)

/** Photos are out of scope in this version. */
export const NOT_SCORED_YET = 'Not scored yet'

/** A "not measured" item as a sentence-case line ("images (V3)" → "Photos: not scored yet"). */
export function notMeasuredText(item: string): string {
  const t = item.trim()
  if (/^images?\b/i.test(t)) return `Photos: ${NOT_SCORED_YET.toLowerCase()}`
  return t ? t[0]!.toUpperCase() + t.slice(1) : t
}

/**
 * Whether Fix with Kuinn rewrites this issue: every check on it is about the title, the description
 * and bullets, or the search words (backend listing_health/fix_routes.py `FIX_ROUTES`). An attribute
 * is asked of the seller, or changed by them, and a compliance check is never rewritten, whatever
 * the issue's `fix` says. An issue without a `fix` can still be one Kuinn rewrites. The effort is read
 * for a wrong fact only: above 1 the report leaves it to the seller (`route_issue`).
 */
export const kuinnCanFix = (issue: Pick<HealthIssue, 'check_ids' | 'effort' | 'root_cause'>) =>
  issue.check_ids.length > 0 && issue.check_ids.every((id) => /^[TSK]\d/.test(id)) && !(issue.root_cause === 'wrong_fact' && issue.effort > 1)

/** The checks a missing or unclear product fact fails: Kuinn asks the seller for it (`FIX_ROUTES`). */
const FACT_CHECKS: ReadonlySet<string> = new Set(['A01', 'A02', 'A04'])

/**
 * Whether Fix with Kuinn opens a question in the Inbox for this issue (backend `route_issue` and
 * `deliver_asks`). The strictest check decides: one Kuinn leaves alone (A03, a C check, an unknown one)
 * stops the question. Then the first attribute check has to be about a fact, and the issue's fix has to
 * name that fact: A05 to A08 count as asked there, but open nothing the seller can answer.
 */
export function kuinnAsks(issue: Pick<HealthIssue, 'check_ids' | 'fix'>): boolean {
  const first = issue.check_ids.find((id) => id.startsWith('A'))
  return (
    issue.check_ids.every((id) => /^(?:[TSK]\d|A0[124-8]$)/.test(id)) &&
    first !== undefined &&
    FACT_CHECKS.has(first) &&
    /^(?:attributes|facts|variants\[.+\]\.facts)\./.test(issue.fix?.target ?? '')
  )
}

/** The two causes that read differently when Kuinn can settle them: the facts are there, the text is not right. */
const TEXT_CAUSE: Readonly<Record<string, string>> = {
  facts_incomplete: 'Your product details are not used in the text',
  wrong_fact: 'The text says something your product details do not',
}

/** Why an issue is there, in words that agree with who has to act (`whoText`). */
export const causeText = (issue: Pick<HealthIssue, 'effort' | 'check_ids' | 'root_cause'>): string | null =>
  (issue.effort <= 1 && kuinnCanFix(issue) && issue.root_cause ? TEXT_CAUSE[issue.root_cause] : undefined) ?? rootCauseText(issue.root_cause)

/**
 * Who does the work. Effort 1-3 is the server's (2.6), but effort 1 also comes with problems Kuinn
 * never rewrites, such as a missing MRP: those say they need the seller.
 */
export function whoText(issue: Pick<HealthIssue, 'effort' | 'check_ids' | 'root_cause'>): string {
  if (issue.effort > 2) return 'Needs new photos or documents'
  if (issue.effort === 2) return 'Needs an answer from you'
  if (kuinnCanFix(issue)) return 'Kuinn can fix this now'
  return needsFact(issue) ? 'Needs an answer from you' : 'Needs you'
}

const needsFact = (issue: Pick<HealthIssue, 'check_ids' | 'root_cause'>) =>
  issue.root_cause === 'facts_incomplete' || issue.root_cause === 'required_attribute_missing' || issue.check_ids.some((id) => FACT_CHECKS.has(id))

/**
 * Whether the scan put the issue in the Inbox (backend listing_health/mirror.py): only the Critical
 * and High issues of a scan someone asked for, and never the marketplace status (C01). A scan made
 * while the draft was written, by the monitor or after a fix adds nothing there.
 */
export function waitsInInbox(issue: Pick<HealthIssue, 'severity' | 'check_ids'>, scanReason: string): boolean {
  if (scanReason !== 'manual' && scanReason !== 'bulk') return false
  return (issue.severity === 'critical' || issue.severity === 'high') && [...issue.check_ids].sort()[0] !== 'C01'
}

/**
 * Where the seller acts on an issue Kuinn does not rewrite: the Inbox when the scan put it there, the
 * product for a missing or unclear fact, else Review. Null when Fix with Kuinn is the way.
 */
export function sellerPlace(issue: Pick<HealthIssue, 'severity' | 'effort' | 'check_ids' | 'root_cause'>, scanReason: string): 'inbox' | 'product' | 'review' | null {
  if (issue.effort <= 1 && kuinnCanFix(issue)) return null
  if (waitsInInbox(issue, scanReason)) return 'inbox'
  return needsFact(issue) ? 'product' : 'review'
}

/** "No change needed" (2.6): no issue reaches Medium. A filter on the server's severities, never a score. */
export function noChangeNeeded(issues: readonly Pick<HealthIssue, 'severity'>[] | null | undefined): boolean {
  return !(issues ?? []).some((i) => i.severity === 'critical' || i.severity === 'high' || i.severity === 'medium')
}

/** The Critical banner shows when the overall band is Critical or any hard gate fails. */
export function isCritical(report: Pick<HealthReport, 'overall' | 'hard_gates'> | null | undefined): boolean {
  return !!report && (report.overall === 'critical' || (report.hard_gates?.length ?? 0) > 0)
}

/**
 * Why a high score can read Critical. Only beside a score card whose own chip says so: that chip shows
 * the content band, so with only a status or rule check failed it can read Healthy.
 */
export const CRITICAL_REASON = 'A serious problem makes a listing Critical, whatever its score.'

export const showsCriticalChip = (report: { overall?: Band | null; content_quality: { band: Band } }): boolean =>
  shownBand(report.content_quality.band, report.overall) === 'critical'

export const CHECK_STATUS_WORD: Record<NonNullable<CheckResult['status']>, string> = {
  pass: 'Passed',
  warn: 'Warning',
  fail: 'Failed',
}

/** One sentence that names the score and its context, for an accessible name. */
export function scoreSentence(q: Pick<ContentQuality, 'score' | 'coverage' | 'confidence'> & { band: Band }, reason?: UngradedReason | null): string {
  const s = scoreText(q.score)
  const head =
    s === null || !scoreShown(q.band, reason)
      ? 'No health score'
      : `Health score ${s} out of 100${isProvisional(q.confidence) ? ', a rough score' : ''}`
  return `${head}. ${bandMeta(q.band).label}. ${coverageText(q.coverage)} ${confidenceWord(q.confidence)} confidence.`
}

const FIELD_LABEL: Record<string, string> = {
  'content.title': 'Title',
  'content.bullets': 'Key features',
  'content.description': 'Description',
  'keywords.search_terms': 'Search terms',
}

/** A field path in plain words: "content.title" → "Title", "attributes.material" → "Material". */
export function fieldLabel(path: string): string {
  const known = FIELD_LABEL[path] ?? FIELD_LABEL[path.replace(/\[\d+\]$/, '')]
  if (known) return known
  const leaf = path.split('.').pop()?.replace(/\[\d+\]$/, '') ?? path
  const words = leaf.replace(/_/g, ' ').trim()
  return words ? words[0]!.toUpperCase() + words.slice(1) : path
}
