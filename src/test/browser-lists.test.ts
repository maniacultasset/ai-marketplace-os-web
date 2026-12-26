import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

/**
 * A list the browser draws itself ignores our tokens and its place on the page: Chrome opened the
 * fibre suggestions as a black column beside the box, over the side panel and the Next button
 * (25 Dec 2026). A box with suggestions is `SuggestInput`; a fixed choice is `Select`.
 */
const BROWSER_LISTS = /<(?:datalist|select)(?=[\s/>])|calendar-picker-indicator/g

const SRC = join(process.cwd(), 'src')
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\.tsx?$/.test(f))

it('no screen uses a list drawn by the browser', () => {
  const found = files.flatMap((f) => (readFileSync(join(SRC, f), 'utf8').match(BROWSER_LISTS) ?? []).map((hit) => `${f}: ${hit}`))
  expect(found).toEqual([])
})
