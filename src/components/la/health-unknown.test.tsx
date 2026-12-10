/**
 * The owner-approved additions of 10 Dec: compliance state `unknown` ("Not measured yet"), the
 * low-coverage band ("Not enough data") and a fallback for any enum value this build does not
 * know. None of them may read green, show a score that looks earned, or crash a screen.
 */
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { BandChip, CompliancePanel, ComplianceChip, IssueCard, ScanScoreLine, ScoreSummary, SeverityChip } from './health'
import {
  bandMeta,
  complianceCheckMeta,
  complianceMeta,
  complianceUnmeasured,
  confidenceWord,
  coverageReason,
  dimensionName,
  issueLabel,
  isUngraded,
  lookup,
  notEnoughData,
  rootCauseText,
  scoreSentence,
  severityMeta,
  shownBand,
  type Band,
  type CheckResult,
  type ComplianceState,
  type HealthIssue,
} from './health-model'

afterEach(cleanup)

// A value a newer server could send that this build has never heard of.
const future = 'some_future_value' as never

describe('compliance state unknown', () => {
  it('reads "Not measured yet" in a neutral tone, never the green of Clear', () => {
    expect(complianceMeta('unknown')).toMatchObject({ label: 'Not measured yet', tone: 'neutral' })
    expect(complianceMeta('unknown').tone).not.toBe(complianceMeta('clear').tone)
    expect(complianceUnmeasured('unknown')).toBe(true)
    expect(complianceUnmeasured('clear')).toBe(false)
  })

  it('renders the panel with the chip and a line that says it is not a pass', () => {
    render(<CompliancePanel compliance={{ state: 'unknown', coverage: '0', checks: ['C01', 'C02'] }} />)
    const panel = screen.getByTestId('compliance-panel')
    const chip = within(panel).getByTestId('compliance-chip')
    expect(chip.textContent).toContain('Not measured yet')
    expect(chip.getAttribute('data-tone')).toBe('neutral')
    expect(panel.textContent).toContain('No compliance or status check could run on this scan, so this is not a pass.')
    expect(panel.textContent).not.toContain('Clear')
    expect(panel.textContent).toContain('Based on 0% of the checks.')
  })
})

describe('low-coverage band (Not enough data)', () => {
  const thin = { score: '100', band: 'insufficient_data' as Band, coverage: '0.09', confidence: 'low' as const }

  it('is a neutral band with its own glyph and word', () => {
    expect(bandMeta('insufficient_data')).toMatchObject({ label: 'Not enough data', tone: 'neutral' })
    expect(isUngraded('insufficient_data')).toBe(true)
    expect(isUngraded('healthy')).toBe(false)
  })

  it('shows no number and no score colour on the content band', () => {
    render(<ScoreSummary quality={thin} />)
    const summary = screen.getByTestId('score-summary')
    expect(within(summary).getByTestId('band-chip').textContent).toContain('Not enough data')
    expect(within(summary).getByTestId('band-chip').getAttribute('data-tone')).toBe('neutral')
    const ring = within(summary).getByTestId('score-ring')
    expect(ring.textContent).toBe('–')
    expect(ring.getAttribute('aria-label')).toBe('Content Quality not scored. Not enough data. Based on 9% of the checks. Low confidence.')
    expect(ring.querySelectorAll('circle')).toHaveLength(1)
    expect(within(summary).getByTestId('low-coverage-line')).toBeTruthy()
    // Not "Provisional": there is no score to be provisional about.
    expect(summary.textContent).not.toContain('Provisional')
    // Coverage and confidence still show.
    expect(screen.getByTestId('coverage-confidence').textContent).toContain('Based on 9% of the checks.')
  })

  it('wins over a green content band when the overall band is low coverage', () => {
    render(<ScoreSummary quality={{ score: '100', band: 'healthy', coverage: '0.09', confidence: 'low' }} overall="insufficient_data" compact />)
    const chip = screen.getByTestId('band-chip')
    expect(chip.textContent).toContain('Not enough data')
    expect(chip.getAttribute('data-tone')).toBe('neutral')
    expect(screen.getByTestId('score-ring').textContent).not.toContain('100')
    expect(screen.queryByText('Healthy')).toBeNull()
  })

  it('keeps the content band when the overall band is an ordinary one', () => {
    expect(shownBand('healthy', 'critical')).toBe('healthy')
    expect(shownBand('healthy', null)).toBe('healthy')
    expect(shownBand('healthy', 'insufficient_data')).toBe('insufficient_data')
    // An overall band this build does not know never leaves a green content band showing.
    expect(shownBand('healthy', future)).toBe(future)
  })

  it('reads either field as not enough data for the report', () => {
    expect(notEnoughData({ overall: 'insufficient_data', content_quality: { band: 'healthy' } })).toBe(true)
    expect(notEnoughData({ overall: 'healthy', content_quality: { band: 'insufficient_data' } })).toBe(true)
    expect(notEnoughData({ overall: 'healthy', content_quality: { band: 'healthy' } })).toBe(false)
    expect(notEnoughData({ overall: future, content_quality: { band: 'healthy' } })).toBe(true)
    expect(notEnoughData({ overall: null, content_quality: { band: 'healthy' } })).toBe(false)
  })

  it('leaves the number out of a scan history line', () => {
    render(<ScanScoreLine summary={{ band: 'insufficient_data', score: '100', coverage: '0.09', confidence: 'low' }} />)
    const line = screen.getByTestId('scan-score-line')
    expect(line.textContent).toContain('Not enough data')
    expect(line.textContent).not.toContain('Content score')
  })
})

describe('values this build does not know', () => {
  it('lookup falls back, and never reads inherited keys', () => {
    expect(lookup({ a: 1 }, 'a', 0)).toBe(1)
    expect(lookup({ a: 1 }, 'b', 0)).toBe(0)
    expect(lookup({ a: 1 }, 'toString', 0)).toBe(0)
    expect(lookup({ a: 1 }, null, 0)).toBe(0)
  })

  it('gives every word map a neutral fallback', () => {
    expect(bandMeta(future)).toMatchObject({ label: 'Not known yet', tone: 'neutral' })
    expect(complianceMeta(future)).toMatchObject({ label: 'Not known yet', tone: 'neutral' })
    expect(complianceUnmeasured(future)).toBe(true)
    expect(severityMeta(future).tone).toBe('neutral')
    expect(confidenceWord(future)).toBe('Unknown')
    expect(coverageReason(future)).toBe('Not counted')
    expect(dimensionName('Z')).toBe('Z')
    expect(issueLabel(future)).toBe('Issue')
    expect(rootCauseText(future)).toBeNull()
    expect(complianceCheckMeta({ id: 'C09', result: future, status: null } as unknown as CheckResult)).toMatchObject({ tone: 'neutral' })
    expect(complianceCheckMeta({ id: 'C09', result: 'score', status: future } as unknown as CheckResult)).toMatchObject({ tone: 'neutral' })
    expect(scoreSentence({ score: '80', band: future, coverage: '1', confidence: future })).toBe(
      'Content Quality not scored. Not known yet. Based on 100% of the checks. Unknown confidence.',
    )
  })

  it('renders chips, the score and the panel without crashing', () => {
    render(
      <>
        <BandChip band={future as Band} />
        <ComplianceChip state={future as ComplianceState} />
        <SeverityChip severity={future} />
        <ScoreSummary quality={{ score: '90', band: future as Band, coverage: '1', confidence: future }} />
        <CompliancePanel compliance={{ state: future as ComplianceState, coverage: '1', checks: ['C01'] }} />
        <IssueCard
          issue={{ issue_key: 'k', severity: future, label: future, root_cause: future, recommendation: 'Do a thing', effort: 1, check_ids: ['X1'] } as unknown as HealthIssue}
        />
      </>,
    )
    expect(screen.getAllByTestId('band-chip')[0]!.getAttribute('data-tone')).toBe('neutral')
    expect(screen.getAllByTestId('compliance-chip')[0]!.getAttribute('data-tone')).toBe('neutral')
    expect(screen.getByTestId('score-ring').textContent).not.toContain('90')
    expect(screen.getByTestId('issue-card').textContent).toContain('Do a thing')
  })
})
