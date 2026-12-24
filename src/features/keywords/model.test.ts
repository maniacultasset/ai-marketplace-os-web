import { describe, expect, it } from 'vitest'
import { envelope } from '@/test/fake-api'
import { toApiError } from '@/api/errors'
import { applyRefusal, applyResult, clusterName, coverageRows, isSelectable, keywordKey, pickableTerms, relevanceMeta, skipReason, sourceLabel } from './model'

async function err(status: number, type: string, details: unknown[] | null = null) {
  const res = envelope(status, type, 'm', details)
  return toApiError(res, await res.json())
}

describe('keywords model', () => {
  it('lets a person pick only strong and good matches outside the wrong-intent group', () => {
    expect(isSelectable('primary', { relevance: 'high' })).toBe(true)
    expect(isSelectable('material', { relevance: 'medium' })).toBe(true)
    expect(isSelectable('primary', { relevance: 'low' })).toBe(false)
    expect(isSelectable('primary', { relevance: 'wrong' })).toBe(false)
    expect(isSelectable('wrong_intent', { relevance: 'high' })).toBe(false)
  })

  it('picks one copy per server key, keeps the first spelling and lets a blocked copy block every copy', () => {
    expect(keywordKey(' Linen ')).toBe(keywordKey('linen'))
    const picks = pickableTerms([
      {
        kind: 'primary',
        terms: [
          { term: 'Linen', source: 'facts', relevance: 'high', covered: false },
          { term: 'kurta set', source: 'facts', relevance: 'high', covered: false },
          { term: 'cotton', source: 'facts', relevance: 'medium', covered: false },
        ],
      },
      {
        kind: 'material',
        terms: [
          { term: 'linen ', source: 'external_demand', relevance: 'high', covered: false },
          { term: 'Cotton', source: 'facts', relevance: 'low', covered: false },
        ],
      },
      { kind: 'wrong_intent', terms: [{ term: 'Kurta Set', source: 'external_demand', relevance: 'high', covered: false }] },
    ])
    // 'kurta set' is also in wrong intent and 'cotton' is rated low elsewhere: the server skips both.
    expect(picks).toEqual([{ key: 'linen', term: 'Linen', at: '0:0' }])
  })

  it('words relevance with a glyph and source without volumes, and reads unknown values plainly', () => {
    expect(relevanceMeta('high')).toMatchObject({ label: 'Strong match', glyph: '●' })
    expect(relevanceMeta('new_value').label).toBe('Not rated')
    expect(sourceLabel('facts')).toBe('From your product facts')
    expect(sourceLabel('other')).toBe('Other source')
    expect(clusterName('wrong_intent')).toBe('Not for this product')
    expect(clusterName('colour')).toBe('Other terms')
  })

  it('builds the coverage map from the server coverage, in its order', () => {
    const rows = coverageRows([
      { kind: 'material', covered_in: ['title', 'backend'] },
      { kind: 'primary', covered_in: [] },
    ])
    expect(rows.map((r) => r.kind)).toEqual(['material', 'primary'])
    expect(rows[0]!.cells.map((c) => c.covered)).toEqual([true, false, false, true])
    expect(rows[1]!.cells.every((c) => !c.covered)).toBe(true)
  })

  it('says a new version waits for another member only when something was added', () => {
    const none = applyResult({ added: [], skipped: [{ term: 'kurta', reason: 'already_present' }] }, true)
    expect(none.title).toBe('Nothing was added')
    expect(none.line).not.toContain('approve')
    const some = applyResult({ added: ['cotton kurta'] }, false)
    expect(some.title).toBe('1 term added')
    expect(some.line).toBe('Saved as a new version. Someone else must approve it on Review.')
    expect(applyResult({ added: ['cotton kurta'] }, true).line).toBe('Saved as a new version. Open Review to approve it.')
    expect(some.skipped).toEqual([])
    expect(skipReason('cap')).toContain('50 search terms')
    expect(skipReason('unknown')).toBe('Not added')
  })

  it('words each refusal of the apply', async () => {
    expect(applyRefusal(await err(409, 'STALE_VERSION'))?.testId).toBe('apply-stale')
    expect(applyRefusal(await err(409, 'LISTING_BUSY'))?.testId).toBe('apply-busy')
    expect(applyRefusal(await err(409, 'LISTING_PAUSED'))?.title).toBe('The listing is paused')
    expect(applyRefusal(await err(409, 'LISTING_ARCHIVED'))?.title).toBe('The listing is archived')
    expect(applyRefusal(await err(409, 'INVALID_STATUS_TRANSITION'))?.testId).toBe('apply-listing-state')
    expect(applyRefusal(await err(422, 'VALIDATION_FAILED', [{ loc: ['body', 'keywords', 'search_terms'], msg: 'x' }]))?.testId).toBe('apply-refused')
    // A 422 elsewhere (an unknown keyword set, a bad body) is an error with its reference, not a calm state.
    expect(applyRefusal(await err(422, 'VALIDATION_FAILED', [{ loc: ['body', 'keyword_set_id'], msg: 'x' }]))).toBeNull()
    expect(applyRefusal(await err(422, 'VALIDATION_FAILED'))).toBeNull()
    expect(applyRefusal(await err(409, 'IDEMPOTENCY_KEY_REUSED'))).toBeNull()
    expect(applyRefusal(new Error('x'))).toBeNull()
  })
})
