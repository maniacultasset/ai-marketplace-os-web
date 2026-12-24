import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, it } from 'vitest'

/**
 * `overflow-x-auto` paints a bar where bars are always visible (a Mac with a mouse, Windows). Under a
 * wide table that is right. On a row of tabs, chips or thumbnails it covers the controls, and
 * `overflow-x: auto` turns on a vertical bar too (the Inbox tabs, 24 Dec 2026).
 *
 * A row of controls uses `scroll-row` with `ref={scrollRow}`, or wraps. This list is the wide data
 * boxes only, with how many each file has: add to it only for a table or code.
 */
const DATA_BOXES: Record<string, number> = {
  'components/ui/sidebar.tsx': 1, // the main menu: scrolls down, `no-scrollbar`
  'components/ui/table.tsx': 1,
  'features/analytics-images/analytics/dashboard.tsx': 1,
  'features/assist/column-map-review.tsx': 1,
  'features/assist/quality-section.tsx': 2,
  'features/bulk-draft/batch-progress.tsx': 1,
  'features/keywords/keywords-page.tsx': 1,
  'features/products-add/bulk-upload.tsx': 2,
  'features/products-add/product-detail-page.tsx': 2,
  'features/products-add/product-details.tsx': 1,
  'features/products-add/variants-page.tsx': 2,
  'features/products/intake-fields.tsx': 1,
  'features/public/landing-solution.tsx': 2, // the step rail: `snap-rail` hides its bar
  'features/public/privacy-policy.tsx': 2,
  'features/rules/validation-result.tsx': 1,
}

const SRC = join(process.cwd(), 'src')
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))

it('only data boxes have a sideways scrollbar', () => {
  const found: Record<string, number> = {}
  for (const f of files) {
    const n = readFileSync(join(SRC, f), 'utf8').match(/overflow-(x-)?(auto|scroll)\b/g)?.length
    if (n) found[relative(SRC, join(SRC, f))] = n
  }
  expect(found).toEqual(DATA_BOXES)
})
