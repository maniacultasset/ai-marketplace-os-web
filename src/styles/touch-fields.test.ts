/**
 * Fields are 16px on touch and at phone width, or iOS Safari zooms the page on focus. The rule sits
 * outside every cascade layer, so no text-size utility on a field can win over it. (jsdom does not
 * evaluate media queries; the computed size is checked at 360 px in products-add.spec.ts.)
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(import.meta.dirname, '../index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const at = css.search(/\binput,\s*select,\s*textarea\s*\{\s*font-size:\s*16px;\s*\}/)

/** The at-rules open at `end`, outermost first. */
function open(end: number): string[] {
  const stack: string[] = []
  let from = 0
  for (let i = 0; i < end; i++) {
    if (css[i] === '{') stack.push(css.slice(from, i).trim())
    else if (css[i] === '}') stack.pop()
    if ('{};'.includes(css[i]!)) from = i + 1
  }
  return stack
}

describe('fields on touch', () => {
  it('are 16px for a touch pointer and at phone width, over any utility', () => {
    expect(at).toBeGreaterThan(-1)
    expect(open(at)).toEqual(['@media (pointer: coarse), (max-width: 767px)'])
  })

  it('and the page keeps its own zoom', () => {
    const html = readFileSync(join(import.meta.dirname, '../../index.html'), 'utf8')
    expect(html).toContain('width=device-width')
    expect(html).not.toMatch(/maximum-scale|user-scalable/)
  })
})
