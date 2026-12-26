/**
 * Lane F1 (client Chrome pass 2): the gate panel's counts, details and blocking reason all read
 * the same blockers. Shapes from prod: listing 372afc4b (3 rules findings, 6 marketplace check
 * issues, 3 photo check issues), 5b02befd (rules run passed, the stored issues block) and
 * b953c50b (blocked on an open question, no finding at all).
 */
import { describe, expect, it } from 'vitest'
import type { ValidationSummary } from '@/features/listings/model'
import { blockingQuestions, gateDetailsLabel, gateRowFindings, gateTotals, withoutAsked } from './gate-truth'
import { gateCounts, gatesSummary, GATES, previewProblems, rollUpGates, type ErrorItem } from './gates'

const V = '0b1c2d3e-0000-4000-8000-0000000004a1'

const item = (over: Partial<ErrorItem> = {}): ErrorItem => ({
  auto_fixable: false,
  error_code: 'MISSING_ATTRIBUTE',
  field: 'attributes.fabric_type',
  message: 'fabric_type is required',
  retryable: false,
  severity: 'error',
  source: 'rules_engine',
  ...over,
})

const validation = (errors: ErrorItem[]): ValidationSummary => ({
  blocking_count: errors.filter((e) => e.severity === 'error').length,
  warning_count: 0,
  listing_id: 'l1',
  listing_version_id: V,
  passed: !errors.some((e) => e.severity === 'error'),
  schema_version: '1',
  stages: [
    {
      attempt: 1,
      created_at: '2026-11-09T08:59:02Z',
      duration_ms: 0,
      listing_id: 'l1',
      listing_version_id: V,
      marketplace: 'amazon',
      passed: !errors.length,
      report: { attempts_used: 1, max_attempts: 3, retryable: false, schema_version: '1', status: errors.length ? 'failed' : 'passed', errors },
      rules_version: 3,
      schema_version: '1',
      source: 'rules_engine',
      tenant_id: 't',
    },
  ],
})

const listing = { status: 'blocked', status_reason: 'human_task_open', marketplace_state: 'not_submitted', current_version_id: V } as const

describe('one set of blockers for the gate panel (F1)', () => {
  // 372afc4b: "Attributes: 5 blocking issues, See 3 findings"; Media 3 and Commercial 2 with no detail
  const rulesFindings = [item({ field: 'attributes.color' }), item({ field: 'attributes.fabric_type' }), item({ field: 'attributes.neck_style' })]
  const issues = [
    item({ field: 'attributes.fit', source: 'schema' }),
    item({ field: 'attributes.sleeve_type', source: 'schema' }),
    item({ field: 'images[0]', error_code: 'IMAGE_NON_COMPLIANT', source: 'vision_model', message: 'Background is not white' }),
    item({ field: 'images[0]', error_code: 'IMAGE_NON_COMPLIANT', source: 'vision_model', message: 'Text on the image' }),
    item({ field: 'images[1]', error_code: 'IMAGE_NON_COMPLIANT', source: 'vision_model', message: 'Too small' }),
    item({ field: 'attributes.mrp', source: 'schema' }),
    item({ field: 'attributes.price', source: 'schema' }),
  ]
  const gates = rollUpGates({ listing, validation: validation(rulesFindings), rules: [], preview: null, imageCount: 2, issues })
  const gate = (id: string) => gates.find((g) => g.id === id)!

  it('lists every blocker a gate counts, from every source', () => {
    expect(gate('attributes').note).toBe('5 blocking issues')
    expect(gateRowFindings(gate('attributes'))).toHaveLength(5)
    expect(gate('media').note).toBe('3 blocking issues')
    expect(gateRowFindings(gate('media')).map((f) => f.message)).toEqual(['Background is not white', 'Text on the image', 'Too small'])
    expect(gateRowFindings(gate('commercial'))).toHaveLength(2)
  })

  it('totals the footer from the gates, not from the rules run alone', () => {
    expect(validation(rulesFindings).blocking_count).toBe(3)
    expect(gateTotals(gates)).toEqual({ blocking: 10, warnings: 0 })
  })

  it('5b02befd: a passed rules run with blocking stored issues is never "0 blocking"', () => {
    const g = rollUpGates({ listing, validation: validation([]), rules: [], preview: null, imageCount: 1, issues: [item({ field: 'attributes.mrp', source: 'schema' })] })
    expect(gateTotals(g).blocking).toBe(1)
  })

  it('counts a gate blocked without a finding (no image) once, and leaves recommendations out', () => {
    const recommended = item({ field: 'attributes.fit', severity: 'warning' })
    const g = rollUpGates({ listing, validation: validation([recommended]), rules: [], preview: null, imageCount: 0 })
    expect(gateTotals(g)).toEqual({ blocking: 1, warnings: 0 })
    expect(gateRowFindings(g.find((x) => x.id === 'attributes')!)).toEqual([])
  })
})

describe('gateDetailsLabel', () => {
  it('speaks in the row note\'s count when a blocked row also holds warnings', () => {
    const e = item()
    const w = item({ severity: 'warning' })
    expect(gateDetailsLabel([e])).toBe('Show it')
    expect(gateDetailsLabel([e, e, e])).toBe('Show all 3')
    expect(gateDetailsLabel([e, e, e, e, e, w, w])).toBe('Show all 5 and 2 warnings')
    expect(gateDetailsLabel([e, w])).toBe('Show it and 1 warning')
    expect(gateDetailsLabel([w, w])).toBe('Show all 2')
  })
})

describe('blockingQuestions (B15)', () => {
  const task = (over: object = {}) => ({ id: 't1', kind: 'missing_fact' as const, target_path: 'facts.attributes.color', product_id: 'p1', status: 'open' as const, question: 'What is the colour?', blocking: true, ...over })
  const blocked = { status: 'blocked', status_reason: 'human_task_open', product_id: 'p1' } as const

  it('names the open questions of this product while the listing waits on one', () => {
    expect(blockingQuestions(blocked, [task(), task({ id: 't2', product_id: 'p2' }), task({ id: 't3', blocking: false })])).toEqual([task()])
  })

  it('is empty for another status and while the tasks are unread', () => {
    expect(blockingQuestions({ ...blocked, status_reason: 'validation_errors' }, [task()])).toEqual([])
    expect(blockingQuestions(blocked, undefined)).toEqual([])
  })
})

describe('checks before sending, in the seller’s words', () => {
  it('names the nine checks plainly; the ids never change', () => {
    expect(GATES.map((g) => [g.id, g.label])).toEqual([
      ['identity', 'Name, brand and barcode'],
      ['classification', 'Category'],
      ['attributes', 'Product details'],
      ['variants', 'Sizes and colours'],
      ['media', 'Photos'],
      ['content', 'Title and description'],
      ['compliance', 'Legal details'],
      ['commercial', 'Price and tax'],
      ['submission', 'Sending to marketplace'],
    ])
  })

  it('says "would refuse" for errors only, never for a warning', () => {
    const warning = item({ severity: 'warning', message: 'odd colour' })
    expect(previewProblems([warning, item(), item({ field: 'attributes.color' })], 'Amazon')).toMatchObject({
      count: 'Amazon would refuse 2 details',
      first: { message: 'fabric_type is required' },
    })
    expect(previewProblems([warning], 'Flipkart')).toMatchObject({ count: '1 detail to check', first: { message: 'odd colour' } })
    expect(previewProblems([], 'Amazon')).toBeNull()
  })
})

describe('a question and a finding on the same field are said once (display only)', () => {
  const rec = (key: string) => item({ field: `attributes.${key}`, severity: 'warning', message: `Recommended attribute ${key} is missing`, rule_id: null })
  const roll = (errors: ErrorItem[], issues: ErrorItem[] = []) => rollUpGates({ listing, validation: validation(errors), rules: [], preview: null, imageCount: 2, issues })
  const ask = (...paths: string[]) => paths.map((target_path) => ({ target_path }))
  const line = (gates: ReturnType<typeof roll>, n: number) => gatesSummary(gateCounts(gates), n)

  it('leaves out what the questions ask, and a row with nothing left; the count follows the rows', () => {
    const gates = roll(
      [item({ field: 'attributes.fabric_type' }), item({ field: 'attributes.style' }), ...['fit', 'neck', 'season', 'lining', 'length'].map(rec)],
      [item({ field: 'facts.mrp', error_code: 'REQUIRED_FIELD_MISSING' }), item({ field: 'variants[K-1].facts.selling_price', error_code: 'REQUIRED_FIELD_MISSING' }), item({ field: 'images[0]', error_code: 'IMAGE_NON_COMPLIANT', source: 'vision_model' })],
    )
    const shown = withoutAsked(gates, ask('facts.attributes.fabric_type', 'facts.attributes.Style', 'facts.mrp', 'facts.selling_price'))
    expect(line(shown, 4)).toBe('4 questions · 1 must fix · 5 optional')
    expect(shown.find((g) => g.id === 'commercial')).toBeUndefined()
    // The gates themselves are untouched: they still block.
    expect(gates.filter((g) => g.state === 'blocked').map((g) => g.id)).toEqual(expect.arrayContaining(['attributes', 'commercial', 'media']))
  })

  it('keeps a finding no question covers, counted again', () => {
    const gates = roll([item({ field: 'attributes.fabric_type' }), item({ field: 'attributes.color' })])
    const row = withoutAsked(gates, ask('facts.attributes.fabric_type')).find((g) => g.id === 'attributes')!
    expect([row.state, row.note, row.findings.map((f) => f.field)]).toEqual(['blocked', '1 blocking issue', ['attributes.color']])
  })

  it('a question about one variant covers that variant only', () => {
    const gates = roll([], ['K-1', 'K-2'].map((sku) => item({ field: `variants[${sku}].facts.mrp`, error_code: 'REQUIRED_FIELD_MISSING' })))
    const left = withoutAsked(gates, ask('variants[K-1].facts.mrp')).flatMap((g) => g.findings.map((f) => f.field))
    expect(left).toEqual(['variants[K-2].facts.mrp'])
  })

  it('changes nothing with no question', () => {
    const gates = roll([item()])
    expect(withoutAsked(gates, [])).toEqual(gates)
  })
})
