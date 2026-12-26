import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

/**
 * An open list keeps clear of a bar pinned to the bottom only when it can find the bar
 * (`placeFor` in components/ui/list-place.ts). So every such bar says what it is.
 */
const SRC = join(process.cwd(), 'src')

it('every bar pinned to the bottom is marked, so an open list never covers its buttons', () => {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'))
  const bars = files.flatMap((f) => {
    const text = readFileSync(join(SRC, f), 'utf8')
    return [...text.matchAll(/["'` ]sticky [^"'`]*\bbottom-\d/g)].map((m) => ({ f, tag: text.slice(text.lastIndexOf('<', m.index), m.index) }))
  })
  expect(bars.length).toBeGreaterThanOrEqual(6)
  expect(bars.filter(({ tag }) => !/data-pinned-bar|data-slot="footer-bar"/.test(tag)).map(({ f }) => f)).toEqual([])
})
