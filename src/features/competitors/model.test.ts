/** Competitors model (V2 Week 4) on the contract's own 200 example: words only, no price maths. */
import { describe, expect, it } from 'vitest'
import openapi from '@/api/openapi.json'
import { ApiError } from '@/api/errors'
import {
  amountText,
  CANNOT_MEASURE,
  cannotMeasureLabel,
  competitorsView,
  gapReasons,
  positionLabel,
  pricingNote,
  refreshJobView,
  refreshRefusal,
  type CompetitorsRead,
} from './model'

type Spec = { paths: Record<string, Record<string, { responses: Record<string, { content?: Record<string, { example?: unknown }> }> }>> }
const spec = openapi as unknown as Spec
const contractExample = spec.paths['/api/v1/competitors/listings/{listing_id}']!.get!.responses['200']!.content!['application/json']!.example as CompetitorsRead
const enumOf = (name: string) =>
  ((openapi as unknown as { components: { schemas: Record<string, { properties: Record<string, { items?: { enum?: string[] }; enum?: string[] }> }> } }).components.schemas[name]!.properties)

const err = (status: number, type: string, retryAfter: number | null = null) =>
  new ApiError({ status, type: type as never, message: 'm', correlationId: 'r', details: [], retryAfter })

describe('competitors model', () => {
  it('words every cannot_measure value the contract has, and a new one falls back', () => {
    const contract = enumOf('CompetitorsOut').cannot_measure!.items!.enum!
    expect(Object.keys(CANNOT_MEASURE).sort()).toEqual([...contract].sort())
    expect(cannotMeasureLabel('something_new')).toBe('Some data was not available.')
  })

  it('words every price position the contract has', () => {
    for (const v of enumOf('PricePositionOut').own!.enum!) expect(positionLabel(v)).not.toBe('Not known')
    expect(positionLabel('sideways')).toBe('Not known')
  })

  it('the contract example reads as a set, its amounts as sent with the currency code', () => {
    const view = competitorsView(contractExample)
    expect(view.kind).toBe('set')
    if (view.kind !== 'set') return
    expect(view.set.items!.map((i) => i.asin)).toEqual(['B0KURTA001', 'B0KURTA002'])
    expect(amountText(view.set.own!.price)).toBe('INR 899.00')
    expect(amountText(view.set.price_position!.median)).toBe('INR 799.00')
    expect(pricingNote(view.set)).toBeNull()
  })

  it('keeps every decimal Amazon gave: no rounding, no float', () => {
    expect(amountText({ amount: '0.000001', currency: 'USD' })).toBe('USD 0.000001')
    expect(amountText({ amount: '999999999999.999999', currency: 'INR' })).toBe('INR 999999999999.999999')
    expect(amountText({ amount: '1.10', currency: 'INR' })).toBe('INR 1.10')
  })

  it('a missing price is null, never 0', () => {
    expect(amountText(null)).toBeNull()
    expect(amountText(undefined)).toBeNull()
  })

  it('null comparables is "none"; a non-Amazon listing is "unsupported"', () => {
    expect(competitorsView({ comparables: null, cannot_measure: [] }).kind).toBe('none')
    expect(competitorsView({ comparables: null }).kind).toBe('none')
    expect(competitorsView({ comparables: null, cannot_measure: ['marketplace_unsupported'] }).kind).toBe('unsupported')
  })

  it('reviews and ratings are a note, not a gap; gaps keep the server order, one each', () => {
    expect(gapReasons(['reviews', 'ratings'])).toEqual([])
    expect(gapReasons(['marketplace_access_pending', 'reviews'], ['price', 'marketplace_access_pending'], null)).toEqual(['marketplace_access_pending', 'price'])
  })

  it('pricing notes: role missing, partial, ok', () => {
    expect(pricingNote({ pricing: 'role_missing', partial: false })).toContain('can’t read prices')
    expect(pricingNote({ pricing: 'partial', partial: true })).toContain('without a price')
    expect(pricingNote({ pricing: 'ok', partial: true })).toContain('without a price')
    expect(pricingNote({ pricing: 'ok', partial: false })).toBeNull()
  })

  it('refresh refusals: the wait is the server’s Retry-After, never a fixed window', () => {
    const wait = refreshRefusal(err(429, 'RATE_LIMITED', 600))
    expect(wait?.testId).toBe('refresh-wait')
    expect(wait?.line).toContain('10 minutes')
    expect(wait?.line).not.toMatch(/6 hours|15 minutes/)
    expect(refreshRefusal(err(429, 'RATE_LIMITED', 6 * 3600))?.line).toContain('6 hours')
    expect(refreshRefusal(err(409, 'AUTH_EXPIRED'))?.link?.to).toBe('/marketplaces')
    expect(refreshRefusal(err(422, 'VALIDATION_FAILED'))?.testId).toBe('refresh-amazon-only')
    expect(refreshRefusal(err(409, 'IDEMPOTENCY_KEY_REUSED'))).toBeNull()
    expect(refreshRefusal(err(501, 'NOT_IMPLEMENTED'))).toBeNull()
    expect(refreshRefusal(new Error('x'))).toBeNull()
  })

  it('the refresh job in words', () => {
    expect(refreshJobView(null)).toBeNull()
    expect(refreshJobView({ status: 'queued' })?.working).toBe(true)
    expect(refreshJobView({ status: 'running' })?.working).toBe(true)
    expect(refreshJobView({ status: 'succeeded' })).toMatchObject({ working: false, tone: 'success' })
    // A refresh that stopped before reading also ends succeeded: with no set it never says updated.
    expect(refreshJobView({ status: 'succeeded' }, { kind: 'none' })).toMatchObject({ working: false, tone: 'neutral', title: expect.stringContaining('read nothing') })
    for (const s of ['failed', 'cancelled', 'dead_letter'] as const) expect(refreshJobView({ status: s })).toMatchObject({ working: false, tone: 'attention' })
    // Until the read after the job lands, a finished job is not judged; a failed read claims nothing.
    for (const s of ['succeeded', 'partial'] as const) {
      expect(refreshJobView({ status: s }, 'loading')).toMatchObject({ working: true, tone: 'neutral', title: expect.stringContaining('loading the results') })
      expect(refreshJobView({ status: s }, 'error')).toMatchObject({ working: false, tone: 'neutral', title: 'Refresh finished' })
    }
    expect(refreshJobView({ status: 'failed' }, 'loading')).toMatchObject({ working: false, tone: 'attention' })
    expect(refreshJobView({ status: 'running' }, { kind: 'none' })?.working).toBe(true)
    // The same set after the refresh: nothing new was stored, so it never reads as refreshed.
    const set = competitorsView(contractExample)
    if (set.kind !== 'set') throw new Error('the contract example has a set')
    expect(refreshJobView({ status: 'succeeded' }, set, set.set.id)).toMatchObject({ working: false, tone: 'neutral', title: expect.stringContaining('nothing new') })
    expect(refreshJobView({ status: 'succeeded' }, set, 'an-earlier-set')).toMatchObject({ tone: 'success', title: 'Refresh finished' })
    expect(refreshJobView({ status: 'succeeded' }, set, null)).toMatchObject({ tone: 'success' })
  })
})
