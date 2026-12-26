import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

/**
 * One mark on every "show more" line. The base rule in index.css draws our chevron on a `<summary>`;
 * one that draws its own mark, or none, says so with a class the rule leaves out. A new way to hide
 * the browser's mark must be added to the rule too, or that line gets two marks.
 */
const SRC = join(process.cwd(), 'src')

it('the browser’s own triangle is hidden and our chevron drawn, except where a line has its own mark', () => {
  const css = readFileSync(join(SRC, 'index.css'), 'utf8')
  const left = /summary:not\(([^)]+)\)\s*\{/.exec(css)?.[1]
  expect(left?.split(',').map((c) => c.trim().replace(/\\/g, '').slice(1)).sort()).toEqual(['lg:list-none', 'list-none', 'marker:content-none'])
})

it('no summary hides its mark in a way the rule does not know', () => {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'))
  const odd = files.flatMap((f) =>
    [...readFileSync(join(SRC, f), 'utf8').matchAll(/<summary className="([^"]*)"/g)]
      .filter(([, cls]) => /marker|list-none/.test(cls!) && !cls!.split(' ').some((c) => ['list-none', 'lg:list-none', 'marker:content-none'].includes(c)))
      .map(([, cls]) => `${f}: ${cls}`),
  )
  expect(odd).toEqual([])
})
