/**
 * FE-06: the one listing health a Products row shows, and the band filter and health sort that
 * read the same pick (catalog-model `rowHealth`, `filterByHealth`, `sortByHealth`).
 */
import { describe, expect, it } from 'vitest'
import { filterByHealth, healthBasis, isGradedHealth, rowHealth, sortByHealth, type CatalogRow, type ListingHealth } from './catalog-model'
import { cleanProductsSearch, productsSearchSchema } from './products-search'

const AT = '2026-12-20T09:00:00Z'
const health = (score: string, band: ListingHealth['band'], over: Partial<ListingHealth> = {}): ListingHealth => ({
  scan_id: `s-${score}-${band}`,
  score,
  band,
  confidence: 'high',
  finished_at: AT,
  ...over,
})
type H = ListingHealth | null | undefined
const row = (name: string, amazon?: H, flipkart?: H) =>
  ({
    product: { id: name, sku: name },
    listings: {
      ...(amazon !== undefined ? { amazon: { id: `${name}-a`, latest_health: amazon } } : {}),
      ...(flipkart !== undefined ? { flipkart: { id: `${name}-f`, latest_health: flipkart } } : {}),
    },
  }) as unknown as CatalogRow
const names = (rows: readonly CatalogRow[]) => rows.map((r) => r.product.sku)

describe('rowHealth', () => {
  it('is null with no listing, an unscanned listing, or a listing from a server without the field', () => {
    expect(rowHealth(row('A'))).toBeNull()
    expect(rowHealth(row('B', null))).toBeNull()
    const old = { listings: { amazon: { id: 'x' } } } as unknown as CatalogRow
    expect(rowHealth(old)).toBeNull()
  })

  it('takes the worse band first, even when its score is higher', () => {
    const shown = rowHealth(row('A', health('40', 'at_risk'), health('85', 'critical')))!
    expect(shown.marketplace).toBe('flipkart')
    expect(shown.health.band).toBe('critical')
    expect(shown.health.score).toBe('85')
    expect(shown.scanned).toBe(2)
  })

  it('takes the lower score in the same band, read as numbers (Decimal strings)', () => {
    const shown = rowHealth(row('A', health('9.5', 'critical'), health('10.00', 'critical')))!
    expect(shown.marketplace).toBe('amazon')
    expect(shown.health.score).toBe('9.5')
  })

  it('puts an ungraded scan above Healthy, never under a green chip', () => {
    expect(rowHealth(row('A', health('92', 'healthy'), health('50', 'insufficient_data')))!.health.band).toBe('insufficient_data')
    expect(rowHealth(row('A', health('65', 'needs_work'), health('50', 'insufficient_data')))!.health.band).toBe('needs_work')
  })

  it('counts one scanned listing when the other has none', () => {
    const shown = rowHealth(row('A', null, health('70', 'needs_work')))!
    expect(shown).toMatchObject({ marketplace: 'flipkart', scanned: 1 })
  })
})

describe('isGradedHealth', () => {
  it('is false for low coverage, a null or unknown band, or an unreadable score', () => {
    expect(isGradedHealth(health('72.5', 'needs_work'))).toBe(true)
    expect(isGradedHealth(health('72.5', 'insufficient_data'))).toBe(false)
    expect(isGradedHealth(health('72.5', null))).toBe(false)
    expect(isGradedHealth(health('72.5', 'brand_new' as never))).toBe(false)
    expect(isGradedHealth(health('', 'healthy'))).toBe(false)
  })
})

describe('healthBasis', () => {
  it('says how much was checked and how sure the score is', () => {
    expect(healthBasis(health('72.5', 'needs_work', { coverage: '0.8800', confidence: 'medium' }))).toBe('88% of checks, Medium confidence')
  })

  it('keeps the confidence when the server sends no coverage, and is null with neither', () => {
    expect(healthBasis(health('72.5', 'needs_work'))).toBe('High confidence')
    expect(healthBasis(health('72.5', 'needs_work', { coverage: null }))).toBe('High confidence')
    expect(healthBasis(health('72.5', 'needs_work', { confidence: null }))).toBeNull()
  })

  it('is null when no score is shown', () => {
    expect(healthBasis(health('30', 'insufficient_data', { coverage: '0.4' }))).toBeNull()
  })
})

const rows = [
  row('HEALTHY-90', health('90', 'healthy')),
  row('NONE', null),
  row('RISK-55', health('55.5', 'at_risk')),
  row('THIN', health('40', 'insufficient_data')),
  row('WORK-72', health('72', 'needs_work')),
  row('NOLISTING'),
  row('RISK-55B', health('55.50', 'at_risk')),
]

describe('filterByHealth', () => {
  it('keeps the rows whose shown band is the one chosen', () => {
    expect(names(filterByHealth(rows, 'at_risk'))).toEqual(['RISK-55', 'RISK-55B'])
    expect(names(filterByHealth(rows, 'insufficient_data'))).toEqual(['THIN'])
    expect(names(filterByHealth(rows, 'healthy'))).toEqual(['HEALTHY-90'])
  })

  it('Not scanned keeps the rows with no scan at all', () => {
    expect(names(filterByHealth(rows, 'not_scanned'))).toEqual(['NONE', 'NOLISTING'])
  })

  it('filters on the shown pick: a product with a critical listing is not Healthy', () => {
    const mixed = [row('MIXED', health('95', 'healthy'), health('20', 'critical'))]
    expect(filterByHealth(mixed, 'healthy')).toEqual([])
    expect(names(filterByHealth(mixed, 'critical'))).toEqual(['MIXED'])
  })

  it('keeps every row without a filter', () => expect(filterByHealth(rows, null)).toEqual(rows))
})

describe('sortByHealth', () => {
  it('lowest first: scored rows by number, then ungraded, then not scanned last; ties keep list order', () => {
    expect(names(sortByHealth(rows, 'health_asc'))).toEqual(['RISK-55', 'RISK-55B', 'WORK-72', 'HEALTHY-90', 'THIN', 'NONE', 'NOLISTING'])
  })

  it('highest first: not scanned still last', () => {
    expect(names(sortByHealth(rows, 'health_desc'))).toEqual(['HEALTHY-90', 'WORK-72', 'RISK-55', 'RISK-55B', 'THIN', 'NONE', 'NOLISTING'])
  })

  it('compares numbers, not text ("9" sorts below "10")', () => {
    expect(names(sortByHealth([row('TEN', health('10', 'critical')), row('NINE', health('9', 'critical'))], 'health_asc'))).toEqual(['NINE', 'TEN'])
  })

  it('no sort keeps the list order (newest first)', () => expect(sortByHealth(rows, null)).toEqual(rows))
})

describe('health in the URL', () => {
  it('reads a band and a sort, and drops a bad value', () => {
    expect(productsSearchSchema.parse({ health: 'at_risk', sort: 'health_asc' })).toEqual({ health: 'at_risk', sort: 'health_asc' })
    expect(productsSearchSchema.parse({ health: 'great', sort: 'name' })).toEqual({})
    expect(cleanProductsSearch({ health: 'not_scanned', sort: 'health_desc', q: '' })).toEqual({ health: 'not_scanned', sort: 'health_desc' })
  })
})
