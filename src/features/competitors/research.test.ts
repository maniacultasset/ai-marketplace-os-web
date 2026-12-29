import { describe, expect, it } from 'vitest'
import openapi from '@/api/openapi.json'
import { ApiError } from '@/api/errors'
import type { ComparableSet } from './model'
import { categoryNeeded, lastRead, priceGaps, researchRefusal, researchView, sourcesOf, sourceText, when, type ResearchRead } from './research'

type Spec = { paths: Record<string, Record<string, { responses: Record<string, { content?: Record<string, { example?: unknown }> }> }>> }
const example = (openapi as unknown as Spec).paths['/api/v1/competitors/products/{product_id}']!.get!.responses['200']!.content!['application/json']!.example as ResearchRead
const now = new Date('2026-12-18T12:00:00Z')
const set = (over: Partial<ComparableSet>): ResearchRead => ({ ...example, comparables: { ...example.comparables!, ...over } })
const last = (over: Partial<NonNullable<ResearchRead['last_refresh']>>) => lastRead({ job_id: 'j', status: 'succeeded', stopped: null, finished_at: null, ...over })
const refused = (status: number, type: string, more: { retryAfter?: number; loc?: string[] } = {}) =>
  researchRefusal(new ApiError({ status, type: type as never, message: 'm', retryAfter: more.retryAfter, details: more.loc ? [{ loc: more.loc, msg: 'm' }] : null }))

describe('the last read', () => {
  it('runs while its job is queued or running, so a reload still says so', () => {
    expect(last({ status: 'queued' })).toBe('running')
    expect(last({ status: 'running' })).toBe('running')
  })
  it('failed when its job failed, or read nothing', () => {
    expect(last({ status: 'failed' })).toBe('failed')
    expect(last({ status: 'dead_letter' })).toBe('failed')
    expect(last({ stopped: 'switch_off' })).toBe('failed')
  })
  it('a cancelled read is no failure, and none is none', () => {
    expect(last({ status: 'cancelled' })).toBeNull()
    expect(lastRead(null)).toBeNull()
    expect(last({})).toBe('done')
    expect(last({ status: 'partial' })).toBe('done')
  })
})

describe('what a read shows', () => {
  it('an empty answer is "nothing found" only when the search was whole', () => {
    expect(researchView({ comparables: null }).kind).toBe('none')
    expect(researchView(example).kind).toBe('found')
    expect(researchView(set({ items: [] })).kind).toBe('nothing')
    expect(researchView(set({ items: [], partial: true })).kind).toBe('unfinished')
    expect(researchView(set({ items: [], cannot_measure: ['marketplace_access_pending'] })).kind).toBe('unfinished')
    expect(researchView(set({ items: [], cannot_measure: ['marketplace_unsupported'] }))).toMatchObject({ kind: 'unfinished', why: 'Kuinn can’t search Amazon with this account yet.' })
  })
  it('beside the prices: only what has no words elsewhere', () => {
    expect(priceGaps({ cannot_measure: ['reviews', 'ratings', 'price', 'product_type', 'pricing_role_missing', 'too_few_prices', 'currency'] })).toEqual(['too_few_prices', 'currency'])
  })
})

describe('source and time in plain words', () => {
  it('each source', () => {
    const at = '2026-10-14T05:12:00Z'
    const clock = when(at, now)
    expect(sourceText({ source: 'amazon_catalog', at }, now)).toBe(`from Amazon’s catalog, read ${clock}`)
    expect(sourceText({ source: 'amazon_price', at }, now)).toBe(`from Amazon’s prices, read ${clock}`)
    expect(sourceText({ source: 'amazon_listing', at }, now)).toBe(`from your offer on Amazon, read ${clock}`)
    // Never "you typed it": it may have come from a file.
    expect(sourceText({ source: 'kuinn', at }, now)).toBe(`saved in Kuinn ${clock}`)
    expect(sourceText({ source: 'something_new', at }, now)).toBe(`from another source, read ${clock}`)
    expect(sourceText({ source: 'constructor', at }, now)).toBe(`from another source, read ${clock}`)
  })
  it('today is said', () => {
    expect(when('2026-12-18T11:59:00Z', now)).toMatch(/^today, \d\d:\d\d$/)
    expect(when('2026-10-14T05:12:00Z', now)).toMatch(/^14 Oct, \d\d:\d\d$/)
  })
  it('the same source is said once; an unknown one is not guessed', () => {
    const a = { source: 'amazon_catalog', at: '2026-10-14T05:12:00Z' }
    expect(sourcesOf([a, a, null], now)).toBe(sourceText(a, now))
    expect(sourcesOf([a, { ...a, source: 'kuinn' }], now)).toContain('; saved in Kuinn')
    expect(sourcesOf([null, undefined], now)).toBeNull()
  })
})

describe('a refused start', () => {
  it('429 says when to try again, for a product and not for a listing', () => {
    const r = refused(429, 'RATE_LIMITED', { retryAfter: 21_600 })!
    expect(r.line).toContain('Try again in about 6 hours.')
    expect(r.line).not.toContain('listing')
  })
  it('409: never connected, or not any more', () => {
    expect(refused(409, 'AUTH_EXPIRED', { loc: ['marketplace_account', 'not_connected'] })).toMatchObject({ title: 'Connect Amazon first', to: 'marketplaces' })
    expect(refused(409, 'AUTH_EXPIRED', { loc: ['marketplace_account', 'reconnect'] })).toMatchObject({ title: 'Connect Amazon again first', to: 'marketplaces' })
  })
  it('422 is the category, never "Amazon only"', () => {
    for (const type of ['VALIDATION_FAILED', 'CATEGORY_NOT_MAPPED']) expect(refused(422, type)).toMatchObject({ title: 'Choose a category first', to: 'category' })
  })
  it('anything else has no words of its own', () => {
    expect(refused(500, 'INTERNAL_ERROR')).toBeNull()
    expect(refused(409, 'IDEMPOTENCY_KEY_REUSED')).toBeNull()
    expect(researchRefusal(new Error('x'))).toBeNull()
  })
})

it('no category, or one Amazon does not have yet', () => {
  expect(categoryNeeded(null).title).toBe('Choose a category first')
  expect(categoryNeeded('other_clothing').title).toBe('Choose a more exact category')
})
