/**
 * Words and tones for the V2 Health Report (contract 3.0.0 `HealthReportOut`). The server computes
 * every number, band, state, coverage, confidence and the fix order; this file only turns them
 * into plain words, glyphs and tones. Nothing here scores, ranks or re-sorts.
 *
 * Scoring rules the words follow (tech lead plan 2.4): bands Healthy >= 80, Needs work 60-79,
 * At risk < 60, Critical on any hard gate; Compliance & Status apart (Clear, Issues, Blocked); a
 * score is never shown without its coverage and confidence; Low confidence shows it as Provisional.
 * Missing data is unknown, never zero and never a pass (owner-approved 10 Dec): low coverage reads
 * "Not enough data" and a compliance state with no check run reads "Not measured yet", both neutral.
 * A value this build does not know yet reads neutrally through `lookup`, so no screen crashes on it.
 */
import type { Schema } from '@/api/types'

export type HealthReport = Schema<'HealthReportOut'>
export type ContentQuality = Schema<'ContentQuality'>
export type ComplianceStatus = Schema<'ComplianceStatus'>
export type DimensionResult = Schema<'DimensionResult'>
export type HealthIssue = Schema<'HealthIssue'>
export type CoverageNote = Schema<'CoverageNote'>
export type CheckResult = Schema<'CheckResult'>
/**
 * The low-coverage band (owner-approved 10 Dec): a scan that could check too little of the listing
 * reads "Not enough data", never a score band. The contract sends it on the report's `overall`
 * and on a scan summary's `band`; `content_quality.band` is read the same way, to be safe.
 * TODO(contract 3.0.0): drop the local widening below once the backend contract lands and
 * `pnpm gen:api` regenerates schema.d.ts with this value (the union then collapses to the schema's).
 */
export const LOW_COVERAGE_BAND = 'insufficient_data' as const
/** Compliance & Status when no C check could run (owner-approved 10 Dec). Same TODO as above. */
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
 * - `compliance`: the content was scored on enough checks, but Compliance & Status could not be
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
 * When only Compliance & Status is unmeasured, the content score was measured on enough checks, so
 * its number stays on the ring (in a neutral tone, never a band colour). Open for the owner: set
 * false to hide it as for a thin scan.
 */
export const SHOW_SCORE_WHEN_COMPLIANCE_UNMEASURED = true

/** The ring may show its number: a real score band, or a measured content score with only compliance unmeasured. */
export function scoreShown(band: Band, reason?: UngradedReason | null): boolean {
  return !isUngraded(band) || (reason === 'compliance' && SHOW_SCORE_WHEN_COMPLIANCE_UNMEASURED)
}

export const COMPLIANCE_UNGRADED_LINE =
  'Compliance & Status could not be measured, so Kuinn does not grade this listing yet. The content score is measured; scan again once marketplace data is in.'

/** `lineNoChecks` replaces `line` when the report lists no checks, so the text never points at an empty list. */
export const COMPLIANCE_META: Record<ComplianceState, Meta & { line: string; lineNoChecks?: string }> = {
  clear: { label: 'Clear', glyph: '●', tone: 'success', line: 'No open compliance or status issue.' },
  // "Issues" can still sit beside a listing that is blocked elsewhere (a V1 gate such as a missing
  // barcode), so this line never says the listing is not blocked; the Review screen owns that answer.
  issues: {
    label: 'Issues',
    glyph: '▲',
    tone: 'attention',
    line: 'Compliance problems found. See each check below; the Review screen shows whether the listing is blocked.',
    lineNoChecks: 'Compliance problems found. The Review screen shows whether the listing is blocked.',
  },
  // The same "■ Blocked" as StatusChip (attention tone), so one word never has two colours; the
  // Critical band and banner carry the danger tone.
  blocked: { label: 'Blocked', glyph: '■', tone: 'attention', line: 'A verified problem blocks this listing until it is fixed.' },
  // No C check could run (no marketplace data yet, or every check is not applicable). Never green:
  // "nothing found" is not "nothing wrong".
  unknown: {
    label: 'Not measured yet',
    glyph: '○',
    tone: 'neutral',
    line: 'No compliance or status check could run on this scan, so this is not a pass.',
  },
}

const COMPLIANCE_FALLBACK = { ...UNKNOWN_META, line: 'Kuinn could not read this compliance state, so this is not a pass.' }

export const complianceMeta = (state: string | null | undefined): Meta & { line: string; lineNoChecks?: string } =>
  lookup(COMPLIANCE_META, state, COMPLIANCE_FALLBACK)

/** Compliance & Status could not be measured (state `unknown`, or one this build does not know). */
export const complianceUnmeasured = (state: string | null | undefined) =>
  state === COMPLIANCE_UNKNOWN || !Object.hasOwn(COMPLIANCE_META, state ?? '')

export const CONFIDENCE_WORD: Record<Confidence, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
}

export const confidenceWord = (c: string | null | undefined) => lookup<string>(CONFIDENCE_WORD, c, 'Unknown')

/** Low confidence: the score is shown as Provisional and the page asks for a re-scan (2.4). */
export const isProvisional = (confidence: Confidence | null | undefined) => confidence === 'low'

export const PROVISIONAL_LINE = 'Provisional: scan again or add the missing facts for a firm score. Kuinn never fills a gap with a guess.'

export const COVERAGE_REASON: Record<CoverageNote['reason'], string> = {
  no_data: 'No data yet',
  stale: 'Data older than 24 hours',
  // A capability Kuinn cannot read there yet (a staged marketplace or an unsupported cell, MKT-11):
  // not measured, so it never reads as the marketplace refusing or as a failed check.
  not_supported: 'Not measured yet: Kuinn cannot read this on this marketplace',
  not_applicable: 'Not applicable to this category',
}

export const coverageReason = (r: string | null | undefined) => lookup<string>(COVERAGE_REASON, r, 'Not counted')

/** The dimension names the seller reads (2.5). C is Compliance & Status, shown in its own panel. */
export const DIMENSION_NAME: Record<DimensionResult['dimension'], string> = {
  T: 'Title',
  S: 'Description',
  A: 'Attributes and catalog',
  K: 'Search relevance',
  C: 'Compliance and status',
}

export const dimensionName = (d: string) => lookup<string>(DIMENSION_NAME, d, d)

/** The Content Quality dimensions, in the plan's order. */
export const CONTENT_DIMENSIONS = ['T', 'S', 'A', 'K'] as const

/** The content dimensions in the report, in the plan's fixed order (a display order, not a ranking). */
export function contentDimensions(dims: readonly DimensionResult[] | null | undefined): DimensionResult[] {
  const by = new Map((dims ?? []).map((d) => [d.dimension, d]))
  return CONTENT_DIMENSIONS.flatMap((id) => (by.has(id) ? [by.get(id)!] : []))
}

/** Compliance check names (2.5 C01-C05). */
// Topics, not outcomes: a name like "No rule violations" read as a pass next to a blocking C03.
// The outcome is a separate word (`complianceCheckMeta`).
export const COMPLIANCE_CHECK_NAME: Record<string, string> = {
  C01: 'Live and buyable',
  C02: 'Marketplace errors',
  C03: 'Rule violations',
  C04: 'Category and brand approval',
  C05: 'Marketplace schema',
}

/**
 * One compliance check's outcome as a glyph and a word, from the report's C dimension. A check
 * the server did not run (`not_applicable`, e.g. live status on a draft, or `no_data`) says so,
 * so its name never reads as a pass. `undefined` when the report has no result for the id.
 */
export function complianceCheckMeta(check: CheckResult | undefined): Meta | undefined {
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

export const SEVERITY_META: Record<Severity, Meta> = {
  critical: { label: 'Critical', glyph: '■', tone: 'danger' },
  high: { label: 'High', glyph: '▲', tone: 'risk' },
  medium: { label: 'Medium', glyph: '◐', tone: 'attention' },
  low: { label: 'Low', glyph: '○', tone: 'neutral' },
}

export const severityMeta = (s: string | null | undefined): Meta => lookup(SEVERITY_META, s, UNKNOWN_META)

/** Each label leads to a different action (2.5 C findings). */
export const ISSUE_LABEL: Record<HealthIssue['label'], string> = {
  confirmed_violation: 'Confirmed violation',
  suspected_policy: 'Suspected policy issue',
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

/** A gate id in words ("C03" → "Rule violations"); an unknown id stays as it is. */
export const gateName = (id: string) => COMPLIANCE_CHECK_NAME[id] ?? id

/** A "not measured" item as a sentence-case line ("images (V3)" → "Images: not scored in V2"). */
export function notMeasuredText(item: string): string {
  const t = item.trim()
  if (/^images?\b/i.test(t)) return 'Images: not scored in V2'
  return t ? t[0]!.toUpperCase() + t.slice(1) : t
}

/** Effort 1-3 (2.6): who does the work. */
export function effortText(effort: number): string {
  if (effort <= 1) return 'Kuinn can fix this now'
  if (effort === 2) return 'Needs an answer from you'
  return 'Needs new photos or documents'
}

/** "No change needed" (2.6): no issue reaches Medium. A filter on the server's severities, never a score. */
export function noChangeNeeded(issues: readonly Pick<HealthIssue, 'severity'>[] | null | undefined): boolean {
  return !(issues ?? []).some((i) => i.severity === 'critical' || i.severity === 'high' || i.severity === 'medium')
}

/** The Critical banner shows when the overall band is Critical or any hard gate fails. */
export function isCritical(report: Pick<HealthReport, 'overall' | 'hard_gates'> | null | undefined): boolean {
  return !!report && (report.overall === 'critical' || (report.hard_gates?.length ?? 0) > 0)
}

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
      ? 'Content Quality not scored'
      : `Content Quality ${s} out of 100${isProvisional(q.confidence) ? ', provisional' : ''}`
  return `${head}. ${bandMeta(q.band).label}. ${coverageText(q.coverage)} ${confidenceWord(q.confidence)} confidence.`
}

const FIELD_LABEL: Record<string, string> = {
  'content.title': 'Title',
  'content.bullets': 'Bullet points',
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
