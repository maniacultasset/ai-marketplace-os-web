import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import report from '@/test/fixtures/health-report.json'
import critical from '@/test/fixtures/health-report-critical.json'
import { CompliancePanel, DimensionBars, IssueCard, NotScoredInV2, ScanScoreLine, ScoreSummary } from './health'
import {
  BAND_META,
  COMPLIANCE_META,
  contentDimensions,
  coverageText,
  fieldLabel,
  gateName,
  isCritical,
  noChangeNeeded,
  notMeasuredText,
  percentText,
  scoreSentence,
  scoreText,
  SEVERITY_META,
  toNumber,
  type HealthReport,
} from './health-model'

// The backend's golden fixtures (packages/schemas/fixtures/HealthReport*.json, contract 3.0.0).
const healthy = report as unknown as HealthReport
const blocked = critical as unknown as HealthReport

afterEach(cleanup)

describe('health model', () => {
  it('reads the contract decimals without re-scoring them', () => {
    expect(toNumber('72.5')).toBe(72.5)
    expect(toNumber(80)).toBe(80)
    expect(toNumber(null)).toBeNull()
    expect(toNumber('x')).toBeNull()
    expect(scoreText('72.5')).toBe('73')
    expect(percentText('0.876')).toBe('88%')
    expect(coverageText('0.88')).toBe('Based on 88% of the checks.')
    expect(coverageText(null)).toBe('Coverage not known.')
  })

  it('gives every band, state and severity a glyph and a word (never colour alone)', () => {
    for (const m of [...Object.values(BAND_META), ...Object.values(COMPLIANCE_META), ...Object.values(SEVERITY_META)]) {
      expect(m.glyph.length).toBeGreaterThan(0)
      expect(m.label.length).toBeGreaterThan(0)
    }
    expect(new Set(Object.values(BAND_META).map((m) => m.glyph)).size).toBe(Object.keys(BAND_META).length)
    expect(BAND_META.at_risk).toMatchObject({ label: 'At risk', tone: 'risk' })
  })

  it('keeps the content dimensions in the plan order and leaves C to its own panel', () => {
    expect(contentDimensions(healthy.dimensions).map((d) => d.dimension)).toEqual(['T', 'S', 'A', 'K'])
    expect(contentDimensions([...(healthy.dimensions ?? [])].reverse()).map((d) => d.dimension)).toEqual(['T', 'S', 'A', 'K'])
  })

  it('says "no change needed" only when no issue reaches Medium', () => {
    expect(noChangeNeeded(healthy.issues)).toBe(false)
    expect(noChangeNeeded([{ severity: 'low' }])).toBe(true)
    expect(noChangeNeeded([])).toBe(true)
  })

  it('reads Critical from the band or a hard gate', () => {
    expect(isCritical(healthy)).toBe(false)
    expect(isCritical(blocked)).toBe(true)
    expect(isCritical({ overall: 'at_risk', hard_gates: ['C01'] })).toBe(true)
  })

  it('names fields in plain words', () => {
    expect(fieldLabel('content.title')).toBe('Title')
    expect(fieldLabel('attributes.material')).toBe('Material')
    expect(fieldLabel('content.bullets[2]')).toBe('Bullet points')
  })

  it('puts score, band, coverage and confidence in one accessible sentence', () => {
    expect(scoreSentence(healthy.content_quality)).toBe('Content Quality 73 out of 100. Needs work. Based on 100% of the checks. High confidence.')
    expect(scoreSentence({ score: '40', band: 'at_risk', coverage: '0.5', confidence: 'low' })).toBe(
      'Content Quality 40 out of 100, provisional. At risk. Based on 50% of the checks. Low confidence.',
    )
  })
})

describe('ScoreSummary', () => {
  it('never shows the score without its coverage and confidence', () => {
    render(<ScoreSummary quality={healthy.content_quality} />)
    expect(screen.getByRole('img', { name: /Content Quality 73 out of 100/ })).toBeTruthy()
    expect(screen.getByTestId('band-chip').textContent).toContain('Needs work')
    const cc = screen.getByTestId('coverage-confidence')
    expect(cc.textContent).toContain('Based on 100% of the checks.')
    expect(cc.textContent).toContain('High confidence')
    expect(screen.queryByText('Provisional')).toBeNull()
  })

  it('shows a low-confidence score as Provisional, with the reasons and the checks that did not count', () => {
    render(
      <ScoreSummary
        quality={{
          ...healthy.content_quality,
          confidence: 'low',
          coverage: '0.55',
          confidence_reasons: ['status data is 2 days old'],
          coverage_notes: [{ check: 'C01', reason: 'stale', text: 'Status data is 2 days old' }],
        }}
      />,
    )
    expect(screen.getByText('Provisional')).toBeTruthy()
    expect(screen.getByTestId('coverage-confidence').textContent).toContain('Low confidence: status data is 2 days old')
    expect(screen.getByText(/scan again or add the missing facts/i)).toBeTruthy()
    expect(screen.getByText('1 check did not count')).toBeTruthy()
    expect(screen.getByText('(Data older than 24 hours)')).toBeTruthy()
  })

  it('MKT-11: a check a staged marketplace cannot give reads as not measured, never as the marketplace refusing', () => {
    render(
      <ScoreSummary
        quality={{
          ...healthy.content_quality,
          coverage_notes: [{ check: 'C02', reason: 'not_supported', text: 'Listing status is not read on Myntra' }],
        }}
      />,
    )
    const notes = screen.getByRole('list', { name: 'Checks that did not count' })
    expect(within(notes).getByText('(Not measured yet: Kuinn cannot read this on this marketplace)')).toBeTruthy()
    expect(notes.textContent).not.toMatch(/not available|not supported|failed/i)
  })

  it('marks the At risk band with its own token and word', () => {
    render(<ScoreSummary quality={{ score: '41', band: 'at_risk', coverage: '0.9', confidence: 'medium' }} compact />)
    const chip = screen.getByTestId('band-chip')
    expect(chip.textContent).toContain('At risk')
    expect(chip.getAttribute('data-tone')).toBe('risk')
    expect(chip.className).toContain('text-risk')
  })
})

describe('CompliancePanel', () => {
  it('shows Compliance & Status apart, with the state in words', () => {
    render(<CompliancePanel compliance={healthy.compliance_status} hardGates={healthy.hard_gates} />)
    const panel = screen.getByTestId('compliance-panel')
    expect(within(panel).getByTestId('compliance-chip').textContent).toContain('Clear')
    expect(panel.textContent).toContain('Kept apart from the Content Quality score.')
    // No bare number: compliance has no confidence of its own, so only the state and coverage show.
    expect(panel.textContent).not.toContain('of 100')
    expect(panel.textContent).toContain('Based on')
    expect(within(panel).getByRole('list', { name: 'Compliance checks' }).children).toHaveLength(5)
  })

  it('flags a blocking C check', () => {
    render(<CompliancePanel compliance={{ state: 'blocked', coverage: '0.7', checks: ['C01', 'C02'] }} hardGates={['C01', 'T06']} />)
    expect(screen.getByTestId('compliance-chip').textContent).toContain('Blocked')
    // The same tone as StatusChip's Blocked, so one word never has two colours.
    expect(screen.getByTestId('compliance-chip').getAttribute('data-tone')).toBe('attention')
    expect(screen.getAllByText('Blocking')).toHaveLength(1)
  })

  it('never says an Issues listing is not blocked (a V1 gate can still block it)', () => {
    render(<CompliancePanel compliance={{ state: 'issues', coverage: '0.8', checks: ['C01', 'C02'] }} />)
    const panel = screen.getByTestId('compliance-panel')
    expect(within(panel).getByTestId('compliance-chip').textContent).toContain('Issues')
    expect(panel.textContent).toContain(
      'Compliance problems found. See each check below; the Review screen shows whether the listing is blocked. Kept apart from the Content Quality score.',
    )
    expect(panel.textContent).not.toMatch(/do(es)? not block/)
    for (const m of Object.values(COMPLIANCE_META)) {
      expect(m.line).not.toMatch(/not block/)
      expect(m.lineNoChecks ?? '').not.toMatch(/not block/)
    }
  })

  it('does not point at a check list when the report lists no checks', () => {
    render(<CompliancePanel compliance={{ state: 'issues', coverage: '0.8', checks: [] }} />)
    const panel = screen.getByTestId('compliance-panel')
    expect(panel.textContent).toContain(
      'Compliance problems found. The Review screen shows whether the listing is blocked. Kept apart from the Content Quality score.',
    )
    expect(panel.textContent).not.toContain('See each check below')
    expect(within(panel).queryByRole('list', { name: 'Compliance checks' })).toBeNull()
  })

  it('words each check\'s outcome, so a check not run on a draft never reads as a pass', () => {
    const check = (id: string, result: 'score' | 'not_applicable' | 'no_data', status: 'pass' | 'fail' | null = null) => ({ id, result, status, score: null, source: 'code' as const, evidence: [] })
    render(
      <CompliancePanel
        compliance={{ state: 'blocked', coverage: '0.57', checks: ['C01', 'C03', 'C04', 'C05'] }}
        hardGates={['C04']}
        results={[check('C01', 'not_applicable'), check('C03', 'score', 'pass'), check('C04', 'score', 'fail'), check('C05', 'no_data')]}
      />,
    )
    expect(screen.getByTestId('compliance-check-C01').textContent).toContain('Not applicable')
    expect(screen.getByTestId('compliance-check-C03').textContent).toContain('Passed')
    expect(screen.getByTestId('compliance-check-C05').textContent).toContain('Not checked')
    // a hard gate keeps its Blocking word instead of a second chip
    expect(screen.queryByTestId('compliance-check-C04')).toBeNull()
    expect(screen.getAllByText('Blocking')).toHaveLength(1)
  })
})

describe('DimensionBars', () => {
  it('labels each content dimension as a meter, and says images are not scored in V2', () => {
    render(<DimensionBars dimensions={healthy.dimensions ?? []} confidence="medium" />)
    expect(screen.getByTestId('dimension-confidence').textContent).toContain('Medium confidence, the same as the Content Quality score')
    const meters = screen.getAllByRole('meter')
    expect(meters.map((m) => m.getAttribute('aria-label'))).toEqual(['Title', 'Description', 'Attributes and catalog', 'Search relevance'])
    expect(meters[0]!.getAttribute('aria-valuenow')).toBe('78')
    expect(screen.queryByText('Compliance and status')).toBeNull()
    expect(screen.getByTestId('not-scored-v2').textContent).toContain('Not scored in V2')
  })

  it('says "Not scored" instead of zero for a dimension with no score', () => {
    render(<DimensionBars dimensions={[{ dimension: 'K', weight: '40', coverage: '0', score: null, checks: [] }]} confidence="low" />)
    expect(screen.getByTestId('dimension-confidence').textContent).toContain('each number is provisional')
    expect(screen.getByRole('meter', { name: 'Search relevance' }).getAttribute('aria-valuetext')).toBe('Not scored')
  })

  it('renders the image line on its own', () => {
    render(<NotScoredInV2 />)
    expect(screen.getByText('Images')).toBeTruthy()
  })
})

describe('ScanScoreLine', () => {
  it('puts the overall band in its own slot and marks a low-confidence score Provisional', () => {
    render(<ScanScoreLine summary={{ band: 'critical', score: '85', coverage: '0.8', confidence: 'low' }} />)
    const line = screen.getByTestId('scan-score-line')
    expect(line.textContent).toContain('Overall:')
    expect(within(line).getByTestId('band-chip').textContent).toContain('Critical')
    expect(line.textContent).toContain('Content score 85')
    expect(line.textContent).toContain('Provisional')
    expect(line.textContent).toContain('80% of checks · Low confidence')
  })

  it('never shows the number without coverage and confidence', () => {
    render(<ScanScoreLine summary={{ band: 'healthy', score: '90', coverage: null, confidence: 'high' }} />)
    const line = screen.getByTestId('scan-score-line')
    expect(line.textContent).toContain('Healthy')
    expect(line.textContent).not.toContain('90')
  })
})

describe('notMeasuredText and gateName', () => {
  it('words not-measured items and gate ids', () => {
    expect(notMeasuredText('images (V3)')).toBe('Images: not scored in V2')
    expect(notMeasuredText('sales and traffic')).toBe('Sales and traffic')
    expect(gateName('C03')).toBe('Rule violations')
    expect(gateName('T06')).toBe('T06')
  })
})

describe('IssueCard', () => {
  it('shows severity, label, the one field it changes and who does the work', () => {
    const issue = blocked.issues![0]!
    render(<IssueCard issue={issue} position={1} />)
    const card = screen.getByTestId('issue-card')
    expect(card.getAttribute('data-severity')).toBe('critical')
    expect(card.textContent).toContain('Critical')
    expect(card.textContent).toContain('Confirmed violation')
    expect(card.textContent).toContain(issue.recommendation)
    expect(screen.getByRole('article', { name: `Fix 1: ${issue.recommendation}` })).toBeTruthy()
  })

  it('names the field a fix touches', () => {
    render(<IssueCard issue={healthy.issues![0]!} />)
    expect(screen.getByText('Title only')).toBeTruthy()
    expect(screen.getByText('Kuinn can fix this now')).toBeTruthy()
  })
})
