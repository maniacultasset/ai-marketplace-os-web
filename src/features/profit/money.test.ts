/** Profit money (Q1): typed rupees and percents to integer paise and bps, exact, with no float. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { formatBps, formatPaise, MAX_PAISE, NOT_SET, toBps, toPaise } from './money'

const ok = (value: number) => ({ ok: true, value })
const no = (problem: string) => ({ ok: false, problem })

describe('toPaise', () => {
  it.each([
    ['499.50', 49950],
    ['499.5', 49950],
    ['499', 49900],
    ['0', 0],
    ['0.01', 1],
    ['0.10', 10],
    ['₹1,299', 129900],
    ['Rs. 1 299.05', 129905],
    ['INR 10', 1000],
    ['007', 700],
    ['999999999999.99', MAX_PAISE],
    // A float would give 2.9999999999999996 here; the digits are joined, not multiplied.
    ['0.29', 29],
    ['1.15', 115],
    ['4.35', 435],
  ])('%s gives %d paise', (raw, paise) => {
    expect(toPaise(raw)).toEqual(ok(paise))
  })

  it.each([
    ['1.005', 'decimals'],
    ['499.500', 'decimals'],
    ['', 'blank'],
    ['   ', 'blank'],
    ['-5', 'format'],
    ['+5', 'format'],
    ['5e2', 'format'],
    ['.5', 'format'],
    ['5.', 'format'],
    ['abc', 'format'],
    ['NaN', 'format'],
    ['Infinity', 'format'],
    ['50%', 'format'],
    ['١٢', 'format'],
    ['1000000000000', 'too_large'],
    ['9999999999999999999', 'too_large'],
  ])('%j is refused (%s)', (raw, problem) => {
    expect(toPaise(raw)).toEqual(no(problem))
  })
})

describe('toBps', () => {
  it.each([
    ['18', 1800],
    ['12.5', 1250],
    ['12.5%', 1250],
    ['0', 0],
    ['0.01', 1],
    ['100', 10000],
  ])('%s gives %d bps', (raw, bps) => {
    expect(toBps(raw)).toEqual(ok(bps))
  })

  it.each([
    ['1.005', 'decimals'],
    ['100.01', 'too_large'],
    ['250', 'too_large'],
    ['-1', 'format'],
    ['', 'blank'],
    ['₹5', 'format'],
  ])('%j is refused (%s)', (raw, problem) => {
    expect(toBps(raw)).toEqual(no(problem))
  })
})

describe('formatPaise and formatBps', () => {
  it('words integer paise with Indian grouping, exactly', () => {
    expect(formatPaise(49950)).toBe('₹499.50')
    expect(formatPaise(1)).toBe('₹0.01')
    expect(formatPaise(0)).toBe('₹0.00')
    expect(formatPaise(12345678)).toBe('₹1,23,456.78')
    expect(formatPaise(MAX_PAISE)).toBe('₹9,99,99,99,99,999.99')
    expect(formatPaise(-2550)).toBe('-₹25.50')
  })

  it('null, undefined and a non-integer read "Not set", never ₹0', () => {
    expect(formatPaise(null)).toBe(NOT_SET)
    expect(formatPaise(undefined)).toBe(NOT_SET)
    expect(formatPaise(499.5)).toBe(NOT_SET)
    expect(formatBps(null)).toBe(NOT_SET)
    expect(formatBps(1.5)).toBe(NOT_SET)
  })

  it('words bps as a percent', () => {
    expect(formatBps(1800)).toBe('18%')
    expect(formatBps(1250)).toBe('12.5%')
    expect(formatBps(5)).toBe('0.05%')
    expect(formatBps(-120)).toBe('-1.2%')
  })
})

/** Tokens that would bring float maths into money. Comments and quoted text are dropped first. */
const FLOAT_TOKENS = [/parseFloat/, /toFixed/, /Math\.round/, /Math\.floor/, /Math\.ceil/, /\*\s*100\b/, /\/\s*100\b/, /\d\.\d/]

function floatFindings(source: string): string[] {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
  return FLOAT_TOKENS.filter((t) => t.test(code)).map(String)
}

describe('no float in the money model', () => {
  for (const file of ['./money.ts', './model.ts']) {
    it(`${file} has no float maths`, () => {
      expect(floatFindings(readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8'))).toEqual([])
    })
  }

  it('the scan sees each float form', () => {
    expect(floatFindings('const v = parseFloat(x)')).toHaveLength(1)
    expect(floatFindings('const v = n * 100')).toHaveLength(1)
    expect(floatFindings('const v = paise / 100')).toHaveLength(1)
    expect(floatFindings('const v = (x).toFixed(2)')).toHaveLength(1)
    expect(floatFindings('const v = Math.round(x)')).toHaveLength(1)
    expect(floatFindings('const v = 0.1 + y')).toHaveLength(1)
    expect(floatFindings('// parseFloat is never used\nconst v = 1')).toEqual([])
    expect(floatFindings("const hint = 'like 12.5'")).toEqual([])
  })
})
