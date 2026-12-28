/**
 * Health UI kit (V2 Week 1, FE-W1-04). Built on the hi-fi tokens: matte cards, glyph plus word for
 * every status, never colour alone. "At risk" has its own orange token (`--risk`), between the
 * attention amber of Needs work and the danger red of Critical.
 *
 * - `ScoreSummary`: the Health score as a ring with its band word, ALWAYS with coverage and
 *   confidence in plain words (the ring is not exported on its own, so a score can never appear
 *   without them). Low confidence shows it as a "Rough score".
 * - `CompliancePanel`: the marketplace status and rules apart from the score (Clear / Issues / Serious
 *   problem / Not measured yet). Checks with a problem in view, the rest closed.
 * - `DimensionBars`: the four content dimensions as labelled meters, plus "Photos: Not scored yet".
 * - `IssueCard`: one fix-list item, in the server's order (the caller keeps the array order).
 * - Evidence (2.5): "See the checks" under each dimension, "See the evidence" on the compliance panel
 *   and "More about this fix" on an issue card, each closed until asked for, with where every line comes from.
 * - `BandChip`, `ComplianceChip`, `SeverityChip`: the chips, same shape as StatusChip.
 *
 * Every value comes from the server's report; see health-model.ts for the words.
 */
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { LaCard } from './cards'
import { Icon } from './icons'
import { TagChip } from './status-chip'
import {
  bandMeta,
  checkOutcomeMeta,
  COMPLIANCE_META,
  complianceLine,
  complianceMeta,
  COMPLIANCE_UNGRADED_LINE,
  confidenceWord,
  contentDimensions,
  coverageReason,
  coverageText,
  dimensionName,
  evidenceSource,
  evidenceText,
  fieldLabel,
  healthCheckName,
  isLowCoverage,
  isProvisional,
  isUngraded,
  issueLabel,
  LOW_COVERAGE_LINE,
  percentText,
  NOT_SCORED_YET,
  PROVISIONAL_LINE,
  recommendationText,
  ROUGH_SCORE,
  causeText,
  scoreSentence,
  scoreShown,
  scoreText,
  severityMeta,
  shownBand,
  toNumber,
  ungradedReason,
  whoText,
  whyEvidence,
  type Band,
  type CheckResult,
  type ComplianceState,
  type ComplianceStatus,
  type Confidence,
  type ContentQuality,
  type DimensionResult,
  type EvidenceItem,
  type HealthIssue,
  type Meta,
  type Severity,
  type UngradedReason,
  type Tone,
} from './health-model'

const TONE_CHIP: Record<Tone, string> = {
  success: 'bg-success-bg text-success border-success-line',
  attention: 'bg-attention-bg text-attention border-attention-line',
  risk: 'bg-risk-bg text-risk border-risk-line',
  danger: 'bg-danger-bg text-danger border-danger-line',
  neutral: 'bg-subtle text-ink-2 border-line-strong',
  brand: 'bg-brand-bg text-brand border-brand-line',
}

const TONE_STROKE: Record<Tone, string> = {
  success: 'var(--success)',
  attention: 'var(--attention)',
  risk: 'var(--risk)',
  danger: 'var(--danger)',
  neutral: 'var(--ink-3)',
  brand: 'var(--brand)',
}

const CHIP_BASE =
  'inline-flex h-[22px] shrink-0 items-center gap-[5px] rounded-full border px-[9px] text-caption font-semibold whitespace-nowrap'

function MetaChip({ meta, children, className, testId }: { meta: Meta; children?: ReactNode; className?: string; testId?: string }) {
  return (
    <span data-tone={meta.tone} data-testid={testId} className={cn(CHIP_BASE, TONE_CHIP[meta.tone], className)}>
      <span aria-hidden className="text-[10px] leading-none">
        {meta.glyph}
      </span>
      {children ?? meta.label}
    </span>
  )
}

/** "● Healthy", "◐ Needs work", "▲ At risk" (the orange token), "■ Critical", "○ Not enough data" (neutral). */
export function BandChip({ band, className }: { band: Band; className?: string }) {
  return <MetaChip meta={bandMeta(band)} className={className} testId="band-chip" />
}

/** "● Clear", "▲ Issues", "■ Serious problem", "○ Not measured yet" (neutral). */
export function ComplianceChip({ state, className }: { state: ComplianceState; className?: string }) {
  return <MetaChip meta={complianceMeta(state)} className={className} testId="compliance-chip" />
}

export function SeverityChip({ severity, className }: { severity: Severity; className?: string }) {
  return <MetaChip meta={severityMeta(severity)} className={className} />
}

/** "Rough score": a low-confidence score (2.4). */
export function ProvisionalTag({ className }: { className?: string }) {
  return (
    <TagChip tone="plain" className={cn('border-dashed', className)}>
      {ROUGH_SCORE}
    </TagChip>
  )
}

type Quality = Pick<ContentQuality, 'score' | 'coverage' | 'confidence'> & { band: Band } &
  Partial<Pick<ContentQuality, 'coverage_notes' | 'confidence_reasons'>>

/** The ring. Private: use ScoreSummary, which always carries coverage and confidence. */
function ScoreRing({ quality, reason, size }: { quality: Quality; reason?: UngradedReason | null; size: number }) {
  const stroke = size >= 72 ? 7 : 6
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  // A thin scan (or a band this build does not know): no number and no arc, so it never shows a
  // score that looks earned. Only compliance unmeasured: the measured content number stays, neutral.
  const shown = scoreShown(quality.band, reason)
  const score = shown ? toNumber(quality.score) : null
  const frac = score === null ? 0 : Math.max(0, Math.min(1, score / 100))
  // A provisional or ungraded score is drawn in the neutral ink-3 tone at full strength (4.7:1 on
  // the track, 5.9:1 on the surface); the word beside the ring carries the meaning.
  const tone = isProvisional(quality.confidence) || isUngraded(quality.band) ? 'neutral' : bandMeta(quality.band).tone
  return (
    <div
      role="img"
      aria-label={scoreSentence(quality, reason)}
      data-testid="score-ring"
      className="relative inline-flex shrink-0 items-center justify-center rounded-full bg-surface shadow-raised-sm"
      style={{ width: size, height: size }}
    >
      <span aria-hidden className="absolute inset-[10px] rounded-full bg-field shadow-inset-sm" />
      <svg width={size} height={size} className="relative -rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
        {frac > 0 ? (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={TONE_STROKE[tone]}
            strokeWidth={stroke}
            strokeDasharray={c}
            strokeDashoffset={c * (1 - frac)}
            strokeLinecap={frac < 1 ? 'round' : 'butt'}
          />
        ) : null}
      </svg>
      <span aria-hidden className="absolute flex flex-col items-center leading-none">
        <b className={cn('font-display font-bold text-ink tabular-nums', size >= 72 ? 'text-h2' : 'text-h3')}>{scoreText(score) ?? '–'}</b>
        {size >= 72 && score !== null ? <span className="mt-0.5 text-caption text-ink-3">of 100</span> : null}
      </span>
    </div>
  )
}

/** Coverage and confidence in plain words, with their reasons (2.4). */
export function CoverageConfidence({
  quality,
  reason,
  compact,
  className,
}: {
  quality: Quality
  /** Why the report is ungraded (`ungradedReason`); without it a low-coverage band still reads so. */
  reason?: UngradedReason | null
  compact?: boolean
  className?: string
}) {
  const notes = quality.coverage_notes ?? []
  const reasons = quality.confidence_reasons ?? []
  const why = reason ?? (isLowCoverage(quality.band) ? 'coverage' : null)
  return (
    <div className={cn('flex flex-col gap-1 text-small text-ink-2', className)} data-testid="coverage-confidence">
      <p>{coverageText(quality.coverage)}</p>
      <p>
        <span className="font-semibold text-ink">{confidenceWord(quality.confidence)} confidence</span>
        {reasons.length ? <span>: {reasons.join('; ')}</span> : null}
      </p>
      {why === 'coverage' ? (
        <p className="text-ink" data-testid="low-coverage-line">
          {LOW_COVERAGE_LINE}
        </p>
      ) : why === 'compliance' ? (
        <>
          <p className="text-ink" data-testid="compliance-ungraded-line">
            {COMPLIANCE_UNGRADED_LINE}
          </p>
          {/* The content number stays on the ring here, so a low-confidence one still says it is rough. */}
          {isProvisional(quality.confidence) ? <p className="text-ink">{PROVISIONAL_LINE}</p> : null}
        </>
      ) : isProvisional(quality.confidence) ? (
        <p className="text-ink">{PROVISIONAL_LINE}</p>
      ) : null}
      {!compact && notes.length ? (
        <details className="group mt-1">
          <summary className="cursor-pointer rounded-sm font-semibold text-ink-2 hover:text-ink">
            {notes.length === 1 ? '1 check did not count' : `${notes.length} checks did not count`}
          </summary>
          <ul className="mt-1.5 flex flex-col gap-1" aria-label="Checks that did not count">
            {notes.map((n) => (
              <li key={`${n.check}-${n.reason}`} className="flex flex-wrap gap-x-2">
                <span className="font-semibold text-ink">{healthCheckName(n.check)}</span>
                <span className="text-ink">{n.text}</span>
                <span className="text-ink-3">({coverageReason(n.reason)})</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  )
}

/**
 * The Health score: ring, band word, coverage and confidence. `compact` for the Review
 * card (smaller ring, notes left out); `action` sits on the right. `overall` is the report's band:
 * when it is "Not enough data" the summary reads so too, whatever the content band says.
 * `compliance` is the report's status and rules state, so the summary can say why it is ungraded
 * (too little checked, or only compliance unmeasured).
 */
export function ScoreSummary({
  quality: raw,
  overall,
  compliance,
  compact,
  title = 'Health score',
  action,
  className,
}: {
  quality: Quality
  overall?: Band | null
  compliance?: ComplianceState | null
  compact?: boolean
  title?: ReactNode
  action?: ReactNode
  className?: string
}) {
  const quality = { ...raw, band: shownBand(raw.band, overall) }
  const reason = ungradedReason({ overall, content_quality: raw, compliance_status: compliance != null ? { state: compliance } : null })
  return (
    <div className={cn('flex flex-wrap items-start gap-4', className)} data-testid="score-summary">
      <ScoreRing quality={quality} reason={reason} size={compact ? 56 : 80} />
      {/* basis-48: on a phone the action wraps below instead of squeezing the words. */}
      <div className="min-w-0 flex-1 basis-48">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-h3 text-ink">{title}</h3>
          <BandChip band={quality.band} />
          {isProvisional(quality.confidence) && scoreShown(quality.band, reason) ? <ProvisionalTag /> : null}
        </div>
        <CoverageConfidence quality={quality} reason={reason} compact={compact} className="mt-1" />
      </div>
      {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
    </div>
  )
}

/**
 * One scan in a history list: the overall band in its own labelled slot, then the Health
 * score with its coverage and confidence (Rough score on Low). Without coverage or confidence the
 * number is left out, so it never shows bare (2.4).
 */
export function ScanScoreLine({
  summary,
  className,
}: {
  summary: { band: Band; score?: number | string | null; coverage?: number | string | null; confidence?: Confidence | null }
  className?: string
}) {
  const score = scoreText(summary.score)
  const coverage = percentText(summary.coverage)
  // No number under "Not enough data" (or a band this build does not know): it would read as earned.
  const showScore = score !== null && coverage !== null && !!summary.confidence && !isUngraded(summary.band)
  return (
    <span className={cn('flex flex-col items-start gap-0.5 text-left', className)} data-testid="scan-score-line">
      <span className="flex items-center gap-1.5">
        <span className="text-caption text-ink-3">Overall:</span>
        <BandChip band={summary.band} />
      </span>
      {showScore ? (
        <span className="flex flex-wrap items-center justify-start gap-x-1.5 text-caption text-ink-2">
          <span className="font-semibold text-ink tabular-nums">Health score {score}</span>
          {isProvisional(summary.confidence) ? <ProvisionalTag /> : null}
          {/* no leading separator: this part wraps to its own line in the narrow history column */}
          <span>
            {coverage} of checks · {confidenceWord(summary.confidence)} confidence
          </span>
        </span>
      ) : null}
    </span>
  )
}

function OutcomeChip({ check, testId }: { check: CheckResult | undefined; testId?: string }) {
  const outcome = checkOutcomeMeta(check)
  return outcome ? <MetaChip meta={outcome} testId={testId} /> : null
}

/** Why a "Not checked" check has no result, beside its chip. */
function NoDataReason({ check }: { check: CheckResult | undefined }) {
  const text = check?.result === 'no_data' ? check.evidence?.[0]?.text : null
  return text ? <span className="block text-caption break-words text-ink-3">{text}</span> : null
}

const FOLD_LINE = 'focus-ring w-fit cursor-pointer rounded-sm py-1 font-semibold text-ink-2 hover:text-ink'

type PickEvidence = (check: CheckResult) => readonly EvidenceItem[]
const allEvidence: PickEvidence = (c) => c.evidence ?? []

/** Each check's name and outcome, then its evidence and where that comes from. */
function EvidenceList({ checks, context, pick = allEvidence }: { checks: readonly CheckResult[]; context: string; pick?: PickEvidence }) {
  return (
    <ul className="mt-1.5 flex flex-col gap-3" aria-label={`Checks ${context}`}>
      {checks.map((c) => (
        <li key={c.id} className="min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-ink">{healthCheckName(c.id)}</span>
            <OutcomeChip check={c} />
          </span>
          {pick(c).length ? (
            <ul className="mt-1 flex flex-col gap-1.5">
              {pick(c).map((e, i) => {
                const source = evidenceSource(e)
                return (
                  <li key={i}>
                    <span className="block break-words text-ink">{evidenceText(e)}</span>
                    {source ? <span className="block text-caption text-ink-3">{source}</span> : null}
                  </li>
                )
              })}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

/** The evidence behind a score. Closed until asked for, so the page stays calm; nothing when no check has evidence. */
function CheckEvidence({
  checks,
  label,
  context,
}: {
  checks: readonly CheckResult[]
  label: string
  /** Read out after the label, so many "See the checks" controls on a page tell themselves apart. */
  context: string
}) {
  if (!checks.some((c) => allEvidence(c).length)) return null
  return (
    <details className="mt-2 text-small" data-testid="check-evidence">
      <summary className={FOLD_LINE}>
        {label}
        <span className="sr-only"> {context}</span>
      </summary>
      <EvidenceList checks={checks} context={context} />
    </details>
  )
}

/**
 * A card whose detail is closed until asked for, with its title and what is inside in view. The heading
 * sits in the summary, so heading navigation still finds the card.
 */
export function FoldCard({ title, sub, children, ...props }: { title: string; sub: string; children: ReactNode; 'data-testid'?: string }) {
  return (
    <LaCard pad="none" {...props}>
      <details className="group/fold">
        <summary className="focus-ring flex cursor-pointer list-none items-start justify-between gap-3 rounded-card p-5 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0">
            <h3 className="text-h3 text-ink">{title}</h3>
            <span className="mt-0.5 block text-small text-ink-2">{sub}</span>
          </span>
          <Icon name="chev" size={16} className="mt-1 shrink-0 text-ink-2 group-open/fold:rotate-180 motion-safe:transition-transform motion-safe:duration-150" />
        </summary>
        <div className="px-5 pb-5">{children}</div>
      </details>
    </LaCard>
  )
}

/** The marketplace status and rules, apart from the Health score (2.4). */
export function CompliancePanel({
  compliance,
  hardGates = [],
  results = [],
  critical = false,
  marketplace = 'Marketplace',
  className,
}: {
  compliance: Pick<ComplianceStatus, 'coverage' | 'checks'> & { state: ComplianceState }
  hardGates?: readonly string[]
  /** The report's C-dimension check results, for each check's outcome word and evidence. */
  results?: readonly CheckResult[]
  /** The report is Critical: the page's banner says what to fix first, so this card never points elsewhere. */
  critical?: boolean
  /** The marketplace's name, for the title. */
  marketplace?: string
  className?: string
}) {
  const gates = new Set(hardGates.filter((g) => g.startsWith('C')))
  const byId = new Map(results.map((r) => [r.id, r]))
  const line = complianceLine(compliance.state, { hasChecks: !!compliance.checks?.length, critical, noStatus: byId.get('C01')?.result === 'not_applicable' })
  const ids = compliance.checks ?? []
  const shown = ids.flatMap((id) => byId.get(id) ?? [])
  // A check with a problem stays in view; one that passed or did not run waits behind "See all checks".
  const isProblem = (id: string) => gates.has(id) || byId.get(id)?.status === 'fail' || byId.get(id)?.status === 'warn'
  const problems = ids.filter(isProblem)
  const rest = ids.filter((id) => !isProblem(id))
  const restLabel = !problems.length
    ? ids.length === 1
      ? 'See the check'
      : `See all ${ids.length} checks`
    : rest.length === 1
      ? 'See the other check'
      : `See the other ${rest.length} checks`
  const checkRow = (id: string) => (
    <li key={id}>
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-ink">{healthCheckName(id)}</span>
        {gates.has(id) ? <MetaChip meta={COMPLIANCE_META.blocked} /> : <OutcomeChip check={byId.get(id)} testId={`compliance-check-${id}`} />}
      </span>
      <NoDataReason check={byId.get(id)} />
    </li>
  )
  return (
    <LaCard className={className} data-testid="compliance-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-h3 text-ink">{marketplace.charAt(0).toUpperCase() + marketplace.slice(1)} status and rules</h3>
        <ComplianceChip state={compliance.state} />
      </div>
      <p className="mt-1 text-small text-ink-2">{line} Kept apart from the health score.</p>
      {/* The state, not a number: the contract gives compliance no confidence of its own, and a
          score is never shown without both (2.4). */}
      <p className="mt-2 text-small text-ink-2">{coverageText(compliance.coverage)}</p>
      {problems.length ? (
        <ul className="mt-3 flex flex-col gap-1.5 text-small" aria-label="Status and rule checks with a problem">
          {problems.map(checkRow)}
        </ul>
      ) : null}
      {rest.length ? (
        // A problem state with no check to show for it: the list opens by itself, so the line above never points at nothing.
        <details className="mt-2 text-small" data-testid="compliance-rest" open={!problems.length && (compliance.state === 'issues' || compliance.state === 'blocked')}>
          <summary className={FOLD_LINE}>{restLabel}</summary>
          <ul className="mt-1.5 flex flex-col gap-1.5" aria-label={problems.length ? 'Other status and rule checks' : 'Status and rule checks'}>
            {rest.map(checkRow)}
          </ul>
        </details>
      ) : null}
      {/* A check with no data already gives its reason above. */}
      <CheckEvidence checks={shown.filter((c) => c.result !== 'no_data')} label="See the evidence" context="for the status and rules" />
    </LaCard>
  )
}

/** "Photos · Not scored yet" (2.4): out of scope this version, so it never reads as zero. */
export function NotScoredInV2({ label = 'Photos', className }: { label?: string; className?: string }) {
  return (
    <div className={cn('flex items-center justify-between gap-3', className)} data-testid="not-scored-v2">
      <span className="text-small font-semibold text-ink-2">{label}</span>
      <TagChip tone="plain" className="border-dashed">
        <span aria-hidden className="text-[10px] leading-none">
          –
        </span>
        {NOT_SCORED_YET}
      </TagChip>
    </div>
  )
}

/** The four content dimensions as labelled meters, each with its coverage and its checks (closed); then photos, not scored. */
export function DimensionBars({
  dimensions,
  confidence,
  ungraded,
  className,
}: {
  dimensions: readonly DimensionResult[]
  /** The Health score's confidence: the dimensions have none of their own, so they share it. */
  confidence: Confidence
  /** Why the report is ungraded (`ungradedReason`): on a thin scan the numbers say they are no grade. */
  ungraded?: UngradedReason | null
  className?: string
}) {
  const rows = contentDimensions(dimensions)
  // The same coverage on every part is said once; parts that differ each say their own.
  const covered = new Set(rows.map((d) => percentText(d.coverage)))
  const shared = rows.length > 1 && covered.size === 1 ? [...covered][0]! : null
  return (
    <div className={cn('flex flex-col gap-4', className)}>
      <p className="text-small text-ink-2" data-testid="dimension-confidence">
        {shared ? `Each part is based on ${shared} of the checks. ` : ''}
        {confidenceWord(confidence)} confidence, the same as the health score
        {isProvisional(confidence) ? '; each number is a rough score' : ''}.
        {ungraded && ungraded !== 'compliance' ? (
          <span data-testid="dimension-not-a-grade"> These numbers cover only what could be checked, so they are not a grade.</span>
        ) : null}
      </p>
      <ul className="flex flex-col gap-4" aria-label="Content dimensions">
        {rows.map((d) => {
          const score = toNumber(d.score)
          const name = dimensionName(d.dimension)
          return (
            <li key={d.dimension} data-testid={`dimension-${d.dimension}`}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-small font-semibold text-ink">{name}</span>
                <span className="text-small text-ink tabular-nums">{score === null ? <span className="text-ink-3">{NOT_SCORED_YET}</span> : `${scoreText(score)} of 100`}</span>
              </div>
              <div
                role="meter"
                aria-label={name}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={score === null ? undefined : Math.round(score)}
                aria-valuetext={score === null ? NOT_SCORED_YET : `${scoreText(score)} of 100. ${coverageText(d.coverage)}`}
                className="mt-1.5 h-1.5 overflow-hidden rounded-full inset-track"
              >
                {score === null ? null : (
                  <div
                    // One neutral fill: the bar shows the server's number, never a pass/fail the browser decided.
                    className="h-full w-full origin-left bg-brand transition-transform duration-200 motion-reduce:transition-none"
                    style={{ transform: `scaleX(${Math.max(0, Math.min(1, score / 100))})` }}
                  />
                )}
              </div>
              {shared ? null : <p className="mt-1 text-caption text-ink-3">{coverageText(d.coverage)}</p>}
              <CheckEvidence checks={d.checks ?? []} label="See the checks" context={`for ${name}`} />
            </li>
          )
        })}
      </ul>
      <NotScoredInV2 />
    </div>
  )
}

/**
 * One fix-list item. `position` is its place in the server's order (1-based); the card never
 * re-sorts. Why and who stay in view; what it changes, its checks and their evidence (`checks` are the
 * report's check results) wait under "More about this fix". `where` is the page's link to where the seller acts, for an issue Kuinn does not rewrite.
 * `action` is optional (Fix with Kuinn lives on the page, not here).
 */
export function IssueCard({
  issue,
  position,
  checks = [],
  who,
  where,
  action,
  className,
}: {
  issue: HealthIssue
  position?: number
  checks?: readonly CheckResult[]
  /** Who does the work, when it is not the usual answer (a listing that is not in Kuinn). */
  who?: string
  where?: ReactNode
  action?: ReactNode
  className?: string
}) {
  const recommendation = recommendationText(issue.recommendation)
  const own = issue.check_ids.flatMap((id) => checks.find((c) => c.id === id) ?? [])
  return (
    <article
      className={cn('rounded-tile border border-line bg-surface p-4', issue.severity === 'critical' && 'border-danger-line', className)}
      data-testid="issue-card"
      data-severity={issue.severity}
      aria-label={`${position ? `Fix ${position}: ` : ''}${recommendation}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        {position ? (
          <span className="text-caption font-bold text-ink-3 tabular-nums" aria-hidden>
            {position}.
          </span>
        ) : null}
        <SeverityChip severity={issue.severity} />
        {/* Most fixes are about the text, so only another kind is worth a chip. */}
        {issue.label === 'content_quality' ? null : <TagChip tone="tag">{issueLabel(issue.label)}</TagChip>}
      </div>
      <p className="mt-2 text-body font-semibold text-ink">{recommendation}</p>
      <dl className="mt-2 grid gap-x-4 gap-y-1 text-small text-ink-2 sm:grid-cols-[auto_1fr]">
        {causeText(issue) ? (
          <>
            <dt className="text-ink-3">Why</dt>
            <dd>{causeText(issue)}</dd>
          </>
        ) : null}
        <dt className="text-ink-3">Who</dt>
        <dd>
          {who ?? whoText(issue)}
          {where ? <> · {where}</> : null}
        </dd>
      </dl>
      <details className="mt-2 text-small" data-testid="fix-more">
        <summary className={FOLD_LINE}>
          More about this fix{position ? <span className="sr-only"> (fix {position})</span> : null}
        </summary>
        <dl className="mt-1.5 grid gap-x-4 gap-y-1 text-ink-2 sm:grid-cols-[auto_1fr]">
          {issue.fix ? (
            <>
              <dt className="text-ink-3">Changes</dt>
              <dd>{fieldLabel(issue.fix.target)} only</dd>
            </>
          ) : null}
          <dt className="text-ink-3">Checks</dt>
          <dd>{issue.check_ids.map(healthCheckName).join(' · ')}</dd>
        </dl>
        {own.some((c) => whyEvidence(c).length) ? (
          <div className="mt-3" data-testid="check-evidence">
            <EvidenceList checks={own} context={position ? `for fix ${position}` : 'for this fix'} pick={whyEvidence} />
          </div>
        ) : null}
      </details>
      {action ? <div className="mt-3 flex flex-wrap gap-2">{action}</div> : null}
    </article>
  )
}
