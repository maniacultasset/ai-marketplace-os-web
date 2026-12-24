/**
 * Words a seller must never read, because in a clothing business they mean something else or nothing
 * (docs/DESIGN.md, Words). It reads the screens' source, comments left out, so a new screen is covered.
 */
import { describe, expect, it } from 'vitest'

const sources = import.meta.glob<string>(['/src/features/**/*.{ts,tsx}', '/src/components/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}'], {
  query: '?raw',
  import: 'default',
  eager: true,
})

const withoutComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')

const NEVER: [RegExp, string][] = [
  [/\b(?:a|the) worker\b/i, 'a worker is a person: say that it waits to start'],
  [/\bredrafts\b/i, 'say "Writing again"'],
  [/<code[^>]*>CATEGORY_NOT_MAPPED/, 'an error code'],
]

describe('words a seller never reads', () => {
  it.each(NEVER)('%s (%s)', (word) => {
    const found = Object.entries(sources).flatMap(([file, text]) =>
      withoutComments(text)
        .split('\n')
        .filter((line) => word.test(line))
        .map((line) => `${file}: ${line.trim()}`),
    )
    expect(Object.keys(sources).length).toBeGreaterThan(100)
    expect(found).toEqual([])
  })
})
