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
  healthCheckName,
  HEALTH_CHECK_NAME,
  evidenceSource,
  evidenceText,
  isCritical,
  noChangeNeeded,
  notMeasuredText,
  percentText,
  recommendationText,
  scoreSentence,
  scoreText,
  SEVERITY_META,
  toNumber,
  causeText,
  kuinnAsks,
  kuinnCanFix,
  sellerPlace,
  whoText,
  type CheckResult,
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
    expect(fieldLabel('content.bullets[2]')).toBe('Key features')
  })

  it('puts score, band, coverage and confidence in one accessible sentence', () => {
    expect(scoreSentence(healthy.content_quality)).toBe('Health score 73 out of 100. Needs work. Based on 100% of the checks. High confidence.')
    expect(scoreSentence({ score: '40', band: 'at_risk', coverage: '0.5', confidence: 'low' })).toBe(
      'Health score 40 out of 100, a rough score. At risk. Based on 50% of the checks. Low confidence.',
    )
  })
})

describe('ScoreSummary', () => {
  it('never shows the score without its coverage and confidence', () => {
    render(<ScoreSummary quality={healthy.content_quality} />)
    expect(screen.getByRole('img', { name: /Health score 73 out of 100/ })).toBeTruthy()
    expect(screen.getByTestId('band-chip').textContent).toContain('Needs work')
    const cc = screen.getByTestId('coverage-confidence')
    expect(cc.textContent).toContain('Based on 100% of the checks.')
    expect(cc.textContent).toContain('High confidence')
    expect(screen.queryByText('Rough score')).toBeNull()
  })

  it('shows a low-confidence score as a Rough score, with the reasons and the checks that did not count', () => {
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
    expect(screen.getByText('Rough score')).toBeTruthy()
    expect(screen.getByTestId('coverage-confidence').textContent).toContain('Low confidence: status data is 2 days old')
    expect(screen.getByText(/scan again or add the missing facts/i)).toBeTruthy()
    expect(screen.getByText('1 check did not count')).toBeTruthy()
    // The check is named, never a bare code.
    const notes = screen.getByRole('list', { name: 'Checks that did not count' })
    expect(within(notes).getByText('Live and buyable')).toBeTruthy()
    expect(notes.textContent).not.toContain('C01')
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
  it('shows the marketplace status and rules apart, with the state in words', () => {
    render(<CompliancePanel marketplace="Amazon" compliance={healthy.compliance_status} hardGates={healthy.hard_gates} />)
    const panel = screen.getByTestId('compliance-panel')
    expect(within(panel).getByRole('heading', { name: 'Amazon status and rules' })).toBeTruthy()
    expect(within(panel).getByTestId('compliance-chip').textContent).toContain('Clear')
    expect(panel.textContent).toContain('Kept apart from the health score.')
    // No bare number: compliance has no confidence of its own, so only the state and coverage show.
    expect(panel.textContent).not.toContain('of 100')
    expect(panel.textContent).toContain('Based on')
    // Nothing failed: every check waits behind one closed line that counts them.
    const all = within(panel).getByTestId('compliance-rest') as HTMLDetailsElement
    expect(all.open).toBe(false)
    expect(all.querySelector('summary')!.textContent).toBe('See all 5 checks')
    expect(within(panel).getByRole('list', { name: 'Status and rule checks', hidden: true }).children).toHaveLength(5)
  })

  it('flags a C hard gate as a serious problem, never as blocking: the score stops no approval', () => {
    render(<CompliancePanel compliance={{ state: 'blocked', coverage: '0.7', checks: ['C01', 'C02'] }} hardGates={['C01', 'T06']} />)
    expect(screen.getByTestId('compliance-chip').textContent).toContain('Serious problem')
    // Attention, like a failed check: the danger tone is the Critical band's.
    expect(screen.getByTestId('compliance-chip').getAttribute('data-tone')).toBe('attention')
    // The chip of the panel, and the one of the gated check.
    expect(screen.getAllByText('Serious problem')).toHaveLength(2)
    expect(screen.getByTestId('compliance-panel').textContent).not.toMatch(/block/i)
  })

  it('never says an Issues listing is not blocked (a V1 gate can still block it)', () => {
    render(<CompliancePanel compliance={{ state: 'issues', coverage: '0.8', checks: ['C01', 'C02'] }} />)
    const panel = screen.getByTestId('compliance-panel')
    expect(within(panel).getByTestId('compliance-chip').textContent).toContain('Issues')
    expect(panel.textContent).toContain(
      'Status or rule problems found. See each check below; the Review screen shows whether the listing is blocked. Kept apart from the health score.',
    )
    expect(panel.textContent).not.toMatch(/do(es)? not block/)
    for (const m of Object.values(COMPLIANCE_META)) {
      expect(m.line).not.toMatch(/not block/)
      expect(m.lineNoChecks ?? '').not.toMatch(/not block/)
    }
  })

  it('a clear scan of a draft says it read no marketplace status, and one of a live listing keeps its line', () => {
    const c01 = (result: 'score' | 'not_applicable') => [{ id: 'C01', result, status: result === 'score' ? ('pass' as const) : null, score: null, source: 'code' as const, evidence: [] }]
    const clear = { state: 'clear' as const, coverage: '1.0', checks: ['C01', 'C03'] }
    const { rerender } = render(<CompliancePanel compliance={clear} results={c01('not_applicable')} />)
    const panel = () => screen.getByTestId('compliance-panel').textContent
    expect(panel()).toContain('No problem found with the marketplace rules. This scan read the draft, so there is no marketplace status in it. Kept apart from the health score.')
    expect(panel()).not.toContain('No open problem with its status')
    rerender(<CompliancePanel compliance={clear} results={c01('score')} />)
    expect(panel()).toContain('No open problem with its status or the marketplace rules. Kept apart')
    // A problem state keeps its own words, draft or not.
    rerender(<CompliancePanel compliance={{ ...clear, state: 'issues' }} results={c01('not_applicable')} />)
    expect(panel()).toContain('Status or rule problems found.')
  })

  it('says no more than that problems were found while the Critical banner says what to fix first', () => {
    const { rerender } = render(<CompliancePanel critical compliance={{ state: 'issues', coverage: '0.8', checks: ['C01', 'C02'] }} />)
    expect(screen.getByTestId('compliance-panel').textContent).toContain('Status or rule problems found. See each check below. Kept apart')
    expect(screen.getByTestId('compliance-panel').textContent).not.toContain('Review screen')
    // The other states keep their own line.
    rerender(<CompliancePanel critical compliance={{ state: 'blocked', coverage: '0.8', checks: ['C01'] }} />)
    expect(screen.getByTestId('compliance-panel').textContent).toContain('Kuinn found a serious problem. See each check below. Kept apart')
  })

  it('does not point at a check list when the report lists no checks', () => {
    render(<CompliancePanel compliance={{ state: 'issues', coverage: '0.8', checks: [] }} />)
    const panel = screen.getByTestId('compliance-panel')
    expect(panel.textContent).toContain(
      'Status or rule problems found. The Review screen shows whether the listing is blocked. Kept apart from the health score.',
    )
    expect(panel.textContent).not.toContain('See each check below')
    expect(within(panel).queryByRole('list', { name: /tatus and rule checks/, hidden: true })).toBeNull()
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
    // a hard gate says Serious problem instead of a second chip
    expect(screen.queryByTestId('compliance-check-C04')).toBeNull()
    expect(screen.getAllByText('Serious problem')).toHaveLength(2)
    // the problem stays in view, the other three are one click away
    expect(screen.getByRole('list', { name: 'Status and rule checks with a problem' }).children).toHaveLength(1)
    const rest = screen.getByTestId('compliance-rest') as HTMLDetailsElement
    expect(rest.open).toBe(false)
    expect(rest.querySelector('summary')!.textContent).toBe('See the other 3 checks')
  })
})

const evidence = (text: string, over: Partial<NonNullable<CheckResult['evidence']>[number]> = {}) => ({ text, source_type: 'kuinn_draft' as const, penalised: true, ...over })
const result = (id: string, over: Partial<CheckResult> = {}): CheckResult => ({ id, result: 'score', status: 'fail', score: 0, source: 'code', evidence: [], ...over })

describe('evidence', () => {
  it('says where each kind of evidence comes from, with its field and the time it was read', () => {
    expect(evidenceSource(evidence('x', { field_path: 'attributes.fabric_type' }))).toBe('Fabric type · Your draft')
    expect(evidenceSource(evidence('x', { source_type: 'seller_entered' }))).toBe('You entered')
    expect(evidenceSource(evidence('x', { source_type: 'kuinn_inferred' }))).toBe('Kuinn’s reading')
    expect(evidenceSource(evidence('x', { source_type: 'marketplace_observed', fetched_at: '2026-12-09T10:00:00Z' }))).toMatch(/^Seen on the marketplace · .*Dec, \d\d:\d\d$/)
    // No data has no source, and neither has a source this build does not know.
    expect(evidenceSource(evidence('x', { source_type: 'unavailable' }))).toBe('')
    expect(evidenceSource(evidence('x', { source_type: 'later' as never }))).toBe('')
  })

  it('makes only the field key readable, and leaves the rest of the text as sent', () => {
    expect(evidenceText(evidence('Required attribute fabric_type is missing', { field_path: 'attributes.fabric_type' }))).toBe('Required attribute fabric type is missing')
    expect(evidenceText(evidence('SKU ks_001 is refused', { field_path: 'attributes.color' }))).toBe('SKU ks_001 is refused')
  })

  it('a dimension lists its checks with outcome and evidence, closed by default', () => {
    render(<DimensionBars dimensions={healthy.dimensions ?? []} confidence="high" />)
    const title = within(screen.getByTestId('dimension-T'))
    expect((title.getByTestId('check-evidence') as HTMLDetailsElement).open).toBe(false)
    const checks = title.getByRole('list', { name: 'Checks for Title', hidden: true })
    expect(checks.children).toHaveLength(4)
    expect(checks.children[1]!.textContent).toContain('Key details in the title')
    expect(checks.children[1]!.textContent).toContain('Failed')
    expect(checks.children[1]!.textContent).toContain('Facts say fit_type=Straight; the title omits it')
    expect(checks.children[1]!.textContent).toContain('Title · Your draft')
    expect(checks.textContent).not.toContain('T03')
  })

  it('an issue card shows what its checks found: every missing attribute of a root-cause issue', () => {
    const issue = { ...healthy.issues![0]!, check_ids: ['A01', 'S02'], recommendation: 'Fill the missing required attributes' }
    const checks = [
      result('A01', {
        evidence: [
          evidence('Required attribute fabric_type is missing', { field_path: 'attributes.fabric_type' }),
          evidence('Required attribute fabric_type is missing', { field_path: 'attributes.fabric_type' }),
          evidence('Colour is filled', { penalised: false }),
        ],
      }),
      result('S02', { result: 'no_data', status: null, score: null, evidence: [evidence('The rules could not run', { source_type: 'unavailable', penalised: false })] }),
      result('K01', { evidence: [evidence('Not of this issue')] }),
    ]
    render(<IssueCard issue={issue} position={2} checks={checks} />)
    const card = screen.getByTestId('issue-card')
    expect((within(card).getByTestId('fix-more') as HTMLDetailsElement).open).toBe(false)
    expect(within(card).getByTestId('check-evidence').closest('details')).toBe(within(card).getByTestId('fix-more'))
    expect(within(card).getAllByText('Required attribute fabric type is missing')).toHaveLength(2)
    expect(within(card).getByText('The rules could not run')).toBeTruthy()
    expect(within(card).getByRole('list', { name: 'Checks for fix 2', hidden: true })).toBeTruthy()
    expect(card.textContent).toContain('Required attributes · Key details in the description')
    // What did not cost the check points is no reason, and another check's evidence is not shown.
    expect(card.textContent).not.toContain('Colour is filled')
    expect(card.textContent).not.toContain('Not of this issue')
    expect(card.textContent).not.toMatch(/A01|S02/)
  })

  it('shows the marketplace errors behind C02, and no evidence block when there is none', () => {
    const issue = { ...healthy.issues![0]!, check_ids: ['C02'] }
    const seen = { source_type: 'marketplace_observed' as const, fetched_at: '2026-12-09T10:00:00Z' }
    const { rerender } = render(
      <IssueCard issue={issue} checks={[result('C02', { evidence: [evidence('The marketplace reports an error on this listing', seen), evidence('The main image is missing', seen)] })]} />,
    )
    expect(screen.getByText('The main image is missing')).toBeTruthy()
    expect(screen.getAllByText(/^Seen on the marketplace · /)).toHaveLength(2)
    rerender(<IssueCard issue={issue} checks={[result('C02')]} />)
    expect(screen.queryByTestId('check-evidence')).toBeNull()
    rerender(<IssueCard issue={issue} />)
    expect(screen.queryByTestId('check-evidence')).toBeNull()
  })

  it('the compliance panel says beside "Not checked" why, and keeps the other evidence closed', () => {
    render(
      <CompliancePanel
        compliance={{ state: 'issues', coverage: '0.6', checks: ['C03', 'C05'] }}
        results={[
          result('C03', { evidence: [evidence('Title is longer than 200 characters')] }),
          result('C05', { result: 'no_data', status: null, score: null, evidence: [evidence('The marketplace check could not run', { source_type: 'unavailable', penalised: false })] }),
        ]}
      />,
    )
    // `result` fails C03, so it stays in view; the check with no data is the other one.
    const list = screen.getByRole('list', { name: 'Status and rule checks with a problem' })
    expect(list.children).toHaveLength(1)
    expect(list.textContent).not.toContain('Title is longer')
    const rest = screen.getByRole('list', { name: 'Other status and rule checks', hidden: true })
    expect(rest.textContent).toContain('Not checked')
    expect(rest.textContent).toContain('The marketplace check could not run')
    const closed = screen.getByTestId('check-evidence') as HTMLDetailsElement
    expect(closed.open).toBe(false)
    expect(closed.textContent).toContain('Title is longer than 200 characters')
  })
})

describe('DimensionBars', () => {
  it('labels each content dimension as a meter, and says images are not scored in V2', () => {
    render(<DimensionBars dimensions={healthy.dimensions ?? []} confidence="medium" />)
    expect(screen.getByTestId('dimension-confidence').textContent).toContain('Medium confidence, the same as the health score')
    const meters = screen.getAllByRole('meter')
    expect(meters.map((m) => m.getAttribute('aria-label'))).toEqual(['Title', 'Description', 'Attributes and catalog', 'Search relevance'])
    expect(meters[0]!.getAttribute('aria-valuenow')).toBe('78')
    expect(screen.queryByText('Marketplace status and rules')).toBeNull()
    expect(screen.getByTestId('not-scored-v2').textContent).toContain('Not scored yet')
  })

  it('says "Not scored" instead of zero for a dimension with no score', () => {
    render(<DimensionBars dimensions={[{ dimension: 'K', weight: '40', coverage: '0', score: null, checks: [] }]} confidence="low" />)
    expect(screen.getByTestId('dimension-confidence').textContent).toContain('each number is a rough score')
    expect(screen.getByRole('meter', { name: 'Search relevance' }).getAttribute('aria-valuetext')).toBe('Not scored yet')
  })

  it('says the coverage once when every part has the same, and per part when they differ', () => {
    const part = (dimension: 'T' | 'S', coverage: string) => ({ dimension, weight: '30', coverage, score: '80', checks: [] })
    const { container, rerender } = render(<DimensionBars dimensions={[part('T', '1'), part('S', '1')]} confidence="high" />)
    expect(screen.getByTestId('dimension-confidence').textContent).toContain('Each part is based on 100% of the checks.')
    expect(container.textContent!.match(/of the checks/g)).toHaveLength(1)
    rerender(<DimensionBars dimensions={[part('T', '1'), part('S', '0.5')]} confidence="high" />)
    expect(screen.getByTestId('dimension-confidence').textContent).not.toContain('Each part')
    expect(screen.getByTestId('dimension-S').textContent).toContain('Based on 50% of the checks.')
  })

  it('renders the photo line on its own', () => {
    render(<NotScoredInV2 />)
    expect(screen.getByText('Photos')).toBeTruthy()
  })
})

describe('ScanScoreLine', () => {
  it('puts the overall band in its own slot and marks a low-confidence score a Rough score', () => {
    render(<ScanScoreLine summary={{ band: 'critical', score: '85', coverage: '0.8', confidence: 'low' }} />)
    const line = screen.getByTestId('scan-score-line')
    expect(line.textContent).toContain('Overall:')
    expect(within(line).getByTestId('band-chip').textContent).toContain('Critical')
    expect(line.textContent).toContain('Health score 85')
    expect(line.textContent).toContain('Rough score')
    expect(line.textContent).toContain('80% of checks · Low confidence')
    // One left edge: the band and the number under it never sit at two sides of the cell.
    expect(line.outerHTML).not.toMatch(/items-end|justify-end|text-right/)
  })

  it('never shows the number without coverage and confidence', () => {
    render(<ScanScoreLine summary={{ band: 'healthy', score: '90', coverage: null, confidence: 'high' }} />)
    const line = screen.getByTestId('scan-score-line')
    expect(line.textContent).toContain('Healthy')
    expect(line.textContent).not.toContain('90')
  })
})

describe('notMeasuredText and healthCheckName', () => {
  it('words not-measured items and check ids', () => {
    expect(notMeasuredText('images (V3)')).toBe('Photos: not scored yet')
    expect(notMeasuredText('sales and traffic')).toBe('Sales and traffic')
    expect(healthCheckName('C03')).toBe('Rule violations')
    expect(healthCheckName('T06')).toBe('Title claims')
    expect(healthCheckName('C05')).toBe('Marketplace format')
    expect(healthCheckName('Z99')).toBe('Z99')
  })

  it('names every check of the plan once, as a topic', () => {
    const ids = [['T', 8], ['S', 7], ['A', 8], ['K', 6], ['C', 5]].flatMap(([d, n]) => Array.from({ length: Number(n) }, (_, i) => `${d}0${i + 1}`))
    expect(Object.keys(HEALTH_CHECK_NAME).sort()).toEqual(ids.sort())
    expect(new Set(Object.values(HEALTH_CHECK_NAME)).size).toBe(ids.length)
  })
})

describe('IssueCard', () => {
  it('shows severity, label, the one field it changes and who does the work', () => {
    const issue = blocked.issues![0]!
    render(<IssueCard issue={issue} position={1} />)
    const card = screen.getByTestId('issue-card')
    expect(card.getAttribute('data-severity')).toBe('critical')
    expect(card.textContent).toContain('Critical')
    expect(card.textContent).toContain('Breaks a marketplace rule')
    // The one field and the checks wait under one closed line; why and who stay in view.
    const more = screen.getByTestId('fix-more') as HTMLDetailsElement
    expect(more.open).toBe(false)
    expect(more.textContent).toContain('Checks')
    expect(more.textContent).not.toContain('Who')
    expect(card.textContent).toContain(issue.recommendation)
    expect(screen.getByRole('article', { name: `Fix 1: ${issue.recommendation}` })).toBeTruthy()
  })

  it('shows no kind chip for a text fix, the usual kind', () => {
    render(<IssueCard issue={{ ...blocked.issues![0]!, label: 'content_quality' }} />)
    expect(screen.getByTestId('issue-card').textContent).not.toContain('Content quality')
  })

  it('drops a check code it can name, and writes MRP in capitals', () => {
    expect(recommendationText('Fix what fails A01: mrp is required to list the item for sale on Amazon.')).toBe('MRP is required to list the item for sale on Amazon.')
    expect(recommendationText('Fix what fails A01: Required attribute fabric_type is missing')).toBe('Required attribute fabric type is missing')
    // A code with no name here stays, and other text is not touched.
    expect(recommendationText('Fix what fails Z99: something')).toBe('Fix what fails Z99: something')
    expect(recommendationText('Use the main keyword in the first bullet')).toBe('Use the main keyword in the first bullet')
  })

  it.each([
    ['Fill the missing required attributes (a code fix or one seller question).', 'Add the missing details the marketplace needs.'],
    ['Ask the seller the missing facts once (Inbox), then regenerate.', 'Add the missing product facts, then write the listing again.'],
    ['Confirm the fact with the seller, then fix every field that states it.', 'One product fact does not match across the listing. Check it and correct it.'],
    ['Re-classify the product into the right category and product type, then regenerate.', 'The category may be wrong. Check it on the product.'],
    ['Move the product to the right category and product type, then write the listing again.', 'The category may be wrong. Check it on the product.'],
    ['Re-run keywords, then rewrite the title and bullets with them.', 'Use the main search words in the title and key features.'],
  ])('says an engine sentence to the seller, also from a stored report: %s', (stored, said) => {
    expect(recommendationText(stored)).toBe(said)
    expect(recommendationText(` ${stored} `)).toBe(said)
  })

  it.each([
    ['Fabric type is required by the Amazon category mapping.', 'Add the fabric type. Amazon needs it for this category.'],
    ['HSN code is required by the Flipkart category mapping.', 'Add the HSN code. Flipkart needs it for this category.'],
    ['mrp is required by the Amazon category mapping.', 'Add the MRP. Amazon needs it for this category.'],
    ['Fix what fails A01: fabric_type is required by the Amazon category mapping.', 'Add the fabric type. Amazon needs it for this category.'],
    // Only that sentence, whole: anything else stays as it is.
    ['Fabric type is required by the Myntra category mapping.', 'Fabric type is required by the Myntra category mapping.'],
    ['Fabric type is required by the Amazon category mapping. Ask the seller.', 'Fabric type is required by the Amazon category mapping. Ask the seller.'],
  ])('says what to add, not that a mapping asks for it: %s', (stored, said) => {
    expect(recommendationText(stored)).toBe(said)
  })

  it('says Kuinn can fix it only when Fix with Kuinn rewrites it, and else sends the seller to the Inbox', () => {
    const base = { ...blocked.issues![0]!, root_cause: null, effort: 1 }
    const mrp = { ...base, check_ids: ['A01'], recommendation: 'Fix what fails A01: mrp is required.' }
    render(<IssueCard issue={mrp} position={1} where={<a href="/inbox">Open the Inbox</a>} />)
    const card = screen.getByRole('article', { name: 'Fix 1: MRP is required.' })
    expect(card.textContent).toContain('Needs an answer from you · Open the Inbox')
    expect(card.textContent).not.toContain('Kuinn can fix this now')
    // The engine can name a field on a problem Fix with Kuinn never rewrites, and none on one it does.
    expect(whoText({ ...base, check_ids: ['A03'] })).toBe('Needs you')
    expect(whoText({ ...base, check_ids: ['C03'] })).toBe('Needs you')
    expect(whoText({ ...base, check_ids: ['T03', 'K01'] })).toBe('Kuinn can fix this now')
  })

  it('sends the seller to the Inbox only when the scan put the issue there, else to where they can act', () => {
    const base = { ...blocked.issues![0]!, root_cause: null, effort: 1, severity: 'critical' as const }
    const fact = { ...base, check_ids: ['A01'] }
    expect(sellerPlace(fact, 'manual')).toBe('inbox')
    expect(sellerPlace({ ...fact, severity: 'high' }, 'bulk')).toBe('inbox')
    // Medium never reaches the Inbox, and neither does a scan nobody asked for.
    expect(sellerPlace({ ...fact, severity: 'medium' }, 'manual')).toBe('product')
    for (const reason of ['creation_gate', 'monitor', 'fix_verify']) expect(sellerPlace(fact, reason)).toBe('product')
    expect(sellerPlace({ ...base, check_ids: ['C03'] }, 'monitor')).toBe('review')
    // The marketplace status is never put in the Inbox by a scan.
    expect(sellerPlace({ ...base, check_ids: ['C01'] }, 'manual')).toBe('review')
    // Fix with Kuinn is the way.
    expect(sellerPlace({ ...base, check_ids: ['T03'] }, 'manual')).toBeNull()
  })

  it('the cause of an issue Kuinn can settle blames the text, not the seller’s facts', () => {
    const why = (root_cause: string, effort: number, check_ids: string[]) => causeText({ root_cause, effort, check_ids } as never)
    expect(why('facts_incomplete', 1, ['S02', 'T03'])).toBe('Your product details are not used in the text')
    expect(why('wrong_fact', 1, ['S07', 'T06'])).toBe('The text says something your product details do not')
    // the seller has to act: as before
    expect(why('facts_incomplete', 2, ['A02', 'S02'])).toBe('Some product facts are missing')
    expect(why('facts_incomplete', 1, ['A02'])).toBe('Some product facts are missing')
    expect(why('wrong_fact', 2, ['S07', 'T06'])).toBe('A fact looks wrong')
    expect(why('keyword_mapping_incomplete', 1, ['K01'])).toBe('Keywords are not mapped fully')
    expect(why('something_new', 1, ['K01'])).toBeNull()
  })

  it('a wrong fact left to the seller is not one Kuinn rewrites, whatever its checks', () => {
    const issue = { check_ids: ['T06', 'S07'], effort: 2, root_cause: 'wrong_fact' as const }
    expect(kuinnCanFix(issue)).toBe(false)
    expect(kuinnCanFix({ ...issue, effort: 1 })).toBe(true) // the report says Kuinn can settle it
    expect(kuinnCanFix({ ...issue, root_cause: 'facts_incomplete' })).toBe(true) // only a wrong fact reads the effort
  })

  it('says Kuinn asks only where the backend opens a question: a known fact, and no check it leaves alone', () => {
    const on = (check_ids: string[], target: string | null) => kuinnAsks({ check_ids, fix: target ? ({ target } as never) : null })
    expect(on(['A01'], 'attributes.fabric_type')).toBe(true)
    expect(on(['A02'], 'facts.mrp')).toBe(true)
    expect(on(['T03', 'A04'], 'variants[K-S].facts.size')).toBe(true)
    // The strictest check decides, and an unknown check is never fixed.
    for (const other of ['A03', 'C01', 'C03', 'A09', 'Z01']) expect(on(['A01', other], 'attributes.fabric_type')).toBe(false)
    // No fact is named, so no question opens.
    expect(on(['A01'], null)).toBe(false)
    expect(on(['A01'], 'content.title')).toBe(false)
    for (const id of ['A05', 'A06', 'A07', 'A08']) expect(on([id], 'attributes.fabric_type')).toBe(false)
    expect(on(['T03'], 'attributes.color')).toBe(false)
  })

  it('names the field a fix touches', () => {
    render(<IssueCard issue={healthy.issues![0]!} />)
    expect(screen.getByText('Title only')).toBeTruthy()
    expect(screen.getByText('Kuinn can fix this now')).toBeTruthy()
  })
})
