import { describe, expect, it } from 'vitest'
import { keysFor } from './query-keys'

const k = keysFor('t1')
const isPrefix = (prefix: readonly unknown[], key: readonly unknown[]) =>
  prefix.every((p, i) => JSON.stringify(p) === JSON.stringify(key[i]))

describe('query keys', () => {
  it('scopes every key to the tenant', () => {
    expect(isPrefix(k.all(), k.listings.list({ status: 'approved' }))).toBe(true)
    expect(isPrefix(k.all(), k.signups.list('pending'))).toBe(true)
  })
  it('listing detail prefixes its sub-resources; lists() prefixes every filtered list', () => {
    const d = k.listings.detail('L')
    for (const sub of [k.listings.history('L'), k.listings.preview('L'), k.listings.status('L'), k.listings.submissions('L')])
      expect(isPrefix(d, sub)).toBe(true)
    expect(isPrefix(k.listings.lists(), k.listings.list({ marketplace: 'amazon' }))).toBe(true)
    expect(isPrefix(k.listings.lists(), d)).toBe(false)
  })
  it('V2 Week 2: keywords and the timeline sit under the listing detail; monitoring alerts share one prefix', () => {
    const d = k.listings.detail('L')
    expect(isPrefix(d, k.listings.keywords('L'))).toBe(true)
    expect(isPrefix(d, k.listings.monitoringTimeline('L'))).toBe(true)
    expect(isPrefix(k.monitoring.all(), k.monitoring.alerts({ state: 'all' }))).toBe(true)
    expect(isPrefix(k.monitoring.all(), k.monitoring.alert('A'))).toBe(true)
    expect(k.monitoring.alerts()).toEqual(k.monitoring.alerts({ state: 'open' }))
  })
  it('V2 Week 4: competitors sit under the listing detail', () => {
    expect(isPrefix(k.listings.detail('L'), k.listings.competitors('L'))).toBe(true)
  })
  it('V2 research: similar products sit under the product detail, so an edit of the product reaches them', () => {
    expect(isPrefix(k.products.detail('P'), k.products.similar('P'))).toBe(true)
  })
  it('V2 Week 4: fee tables sit under the profit prefix, apart from listings', () => {
    expect(isPrefix(k.profit.all(), k.profit.feeTables())).toBe(true)
    expect(isPrefix(k.listings.all(), k.profit.feeTables())).toBe(false)
  })
  it('normalizes filter defaults so equal filters share one cache entry', () => {
    expect(k.issues.list()).toEqual(k.issues.list({ status: 'open' }))
    expect(k.tasks.list()).toEqual(k.tasks.list('open'))
    expect(k.analytics.summary()).toEqual(k.analytics.summary({ from: null, to: null }))
    expect(k.analytics.aiSpend()).toEqual(k.analytics.aiSpend({ from: null, to: null }))
  })
  it('V2 Week 3: AI spend sits under analytics, apart from the summary', () => {
    expect(isPrefix(k.analytics.all(), k.analytics.aiSpend({ from: '2026-12-01', to: '2026-12-07' }))).toBe(true)
    expect(k.analytics.aiSpend({ from: '2026-12-01', to: '2026-12-07' })).not.toEqual(k.analytics.summary({ from: '2026-12-01', to: '2026-12-07' }))
  })
  it('brand profile and documents share the brand prefix', () => {
    expect(isPrefix(k.brand.all(), k.brand.profile())).toBe(true)
    expect(isPrefix(k.brand.all(), k.brand.documents())).toBe(true)
  })
})
