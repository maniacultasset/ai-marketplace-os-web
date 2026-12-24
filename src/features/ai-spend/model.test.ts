import { describe, expect, it } from 'vitest'
import {
  addUsd,
  agentLabel,
  CAP_TEXT,
  capState,
  dayTotal,
  featureLabel,
  formatCalls,
  formatUsd,
  fromMicros,
  isEmptyRange,
  isSpendRange,
  marketplaceLabel,
  nextGeneration,
  NO_SKU,
  skuLabel,
  spendLead,
  toMicros,
  totalMatches,
  UNKNOWN,
  UNTAGGED,
  usedPercent,
} from './model'

describe('formatUsd', () => {
  it('keeps a sub-cent figure: $0.0008 is never $0.00', () => {
    expect(formatUsd('0.000800')).toBe('$0.0008')
    expect(formatUsd('0.000001')).toBe('$0.000001')
    expect(formatUsd('0.004000')).toBe('$0.004')
  })
  it('shows cents at least, groups thousands, drops only trailing zeros', () => {
    expect(formatUsd('1.330000')).toBe('$1.33')
    expect(formatUsd('9.600000')).toBe('$9.60')
    expect(formatUsd('0.000000')).toBe('$0.00')
    expect(formatUsd('1204.500000')).toBe('$1,204.50')
    expect(formatUsd('12')).toBe('$12.00')
    expect(formatUsd('1.234567')).toBe('$1.234567')
  })
  it('an unknown figure is "Not known", never $0', () => {
    expect(formatUsd(null)).toBe(UNKNOWN)
    expect(formatUsd(undefined)).toBe(UNKNOWN)
    expect(formatUsd('abc')).toBe(UNKNOWN)
  })
})

describe('micro-dollar sums', () => {
  it('adds exactly, with no float drift', () => {
    expect(addUsd('0.100000', '0.200000')).toBe('0.300000')
    expect(addUsd('0.000800', '0.000200')).toBe('0.001000')
    expect(addUsd(null, '1.000000')).toBeNull()
    expect(toMicros('0.0008')).toBe(800n)
    expect(fromMicros(1_330_000n)).toBe('1.330000')
  })
})

describe('caps', () => {
  const cap = (over: Partial<{ cap_usd: string; used_usd: string; reached: boolean }> = {}) => ({ cap_usd: '1.800000', used_usd: '0.470000', reached: false, ...over })
  it('a cap of 0 is its own state and never divides', () => {
    expect(capState(cap({ cap_usd: '0.000000' }))).toBe('no-cap')
    expect(usedPercent(cap({ cap_usd: '0.000000' }))).toBeNull()
  })
  it('reached is the server word; percent is clamped', () => {
    expect(capState(cap({ reached: true }))).toBe('reached')
    expect(capState(cap())).toBe('open')
    expect(usedPercent(cap())).toBe(26)
    expect(usedPercent(cap({ used_usd: '2.000000' }))).toBe(100)
  })
  it('the brand cap is drafting only', () => {
    expect(CAP_TEXT.brand.sub).toContain('Listing health scans are not in it')
    expect(CAP_TEXT.scans.sub).toContain('own daily budget')
  })
})

describe('total', () => {
  const s = (b: string, sc: string, t: string) => ({
    brand: { cap_usd: '1.8', used_usd: b, reached: false, remaining_usd: '0' },
    scans: { cap_usd: '0.5', used_usd: sc, reached: false, remaining_usd: '0' },
    total: { used_usd: t },
  })
  it('total = brand + scans', () => {
    expect(totalMatches(s('0.470000', '0.070000', '0.540000'))).toBe(true)
    expect(totalMatches(s('0.000800', '0.000200', '0.001000'))).toBe(true)
    expect(totalMatches(s('0.470000', '0.070000', '0.470000'))).toBe(false)
  })
  it('a day total adds its two parts', () => {
    expect(dayTotal({ day: '2026-12-01', drafting_spent_usd: '0.910000', scan_spent_usd: '0.000800' })).toBe('0.910800')
  })
  it('a range is empty only with no spend and no recorded call', () => {
    const zero = [{ day: '2026-12-01', drafting_spent_usd: '0.000000', scan_spent_usd: '0.000000' }]
    expect(isEmptyRange({ days: zero, by_agent: [], by_feature: [] })).toBe(true)
    expect(isEmptyRange({ days: [{ ...zero[0]!, scan_spent_usd: '0.000100' }], by_agent: [], by_feature: [] })).toBe(false)
    // Calls that cost $0 still show their rows.
    expect(isEmptyRange({ days: zero, by_agent: [{ agent_name: 'embedding', calls: 3, drafting_spent_usd: '0.000000', scan_spent_usd: '0.000000' }], by_feature: [] })).toBe(false)
  })
})

describe('labels', () => {
  it('a null key reads untagged, never blank', () => {
    expect(featureLabel(null)).toBe(UNTAGGED)
    expect(marketplaceLabel(null)).toBe(UNTAGGED)
    expect(skuLabel(null)).toBe(NO_SKU)
    expect(featureLabel('health_scan')).toBe('Listing health scans')
    expect(marketplaceLabel('amazon')).toBe('Amazon')
    expect(agentLabel('content')).toBe('Content')
    expect(agentLabel('future_agent')).toBe('future_agent')
  })
  it('every next-generation state has words; an unknown one is not "allowed"', () => {
    for (const v of ['allowed', 'brand_cap', 'platform_cap', 'paused']) expect(nextGeneration(v).label).toBeTruthy()
    expect(nextGeneration('brand_cap').tone).toBe('attention')
    expect(nextGeneration('something_new').label).toBe('Not known')
  })
  it('the first line follows next_generation, and never promises a restart on a budget of 0', () => {
    const s = (next_generation: 'allowed' | 'brand_cap' | 'platform_cap' | 'paused', cap_usd = '1.800000') => ({ next_generation, brand: { cap_usd, reached: false } })
    expect(spendLead(s('allowed'), '5:30 am', true)).toBe('Kuinn can still write listings for you today')
    expect(spendLead(s('platform_cap'), '5:30 am', true)).toBe('Writing starts again at 5:30 am')
    expect(spendLead(s('paused'), '5:30 am', true)).toBeNull()
    expect(spendLead(s('brand_cap', '0.000000'), '5:30 am', true)).toBe('No writing budget is set for today')
  })
  it('calls and ranges', () => {
    expect(formatCalls(1)).toBe('1 call')
    expect(formatCalls(1284)).toBe('1,284 calls')
    expect(isSpendRange(31)).toBe(true)
    expect(isSpendRange(90)).toBe(false)
  })
})
