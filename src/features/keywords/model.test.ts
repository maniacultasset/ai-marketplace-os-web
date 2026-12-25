import { describe, expect, it } from 'vitest'
import { envelope, json } from '@/test/fake-api'
import { toApiError } from '@/api/errors'
import { addedBytes, applyRefusal, applyResult, clusterName, coverageRows, isSelectable, keywordKey, pickableTerms, relevanceMeta, searchSpace, skipReason, sourceLabel } from './model'

async function err(status: number, type: string, details: unknown[] | null = null) {
  const res = envelope(status, type, 'm', details)
  return toApiError(res, await res.json())
}

/** The backend's 422 for refused search terms, with the code of each check that refused them. */
async function refusedBy(...codes: string[]) {
  const errors = codes.map((error_code) => ({ field: 'keywords.search_terms', error_code, message: 'x', source: 'schema', retryable: false }))
  const res = json(422, {
    error: {
      type: 'VALIDATION_FAILED',
      message: 'm',
      status: 422,
      correlation_id: 'req-test',
      details: [{ loc: ['body', 'keywords', 'search_terms'], msg: 'x' }],
      error_report: { status: 'failed', error_code: 'VALIDATION_FAILED', errors },
    },
  })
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
    // A blocked listing has its text, so it must not read as "nothing written yet".
    expect(applyRefusal(await err(409, 'INVALID_STATUS_TRANSITION'), 'blocked')).toEqual({
      title: 'This listing can’t take new terms yet',
      line: 'Nothing was saved. Fix what holds the listing back on Review first, then add terms here.',
      testId: 'apply-listing-state',
      review: 'page',
    })
    expect(applyRefusal(await err(422, 'VALIDATION_FAILED', [{ loc: ['body', 'keywords', 'search_terms'], msg: 'x' }]))?.testId).toBe('apply-refused')
    // A 422 elsewhere (an unknown keyword set, a bad body) is an error with its reference, not a calm state.
    expect(applyRefusal(await err(422, 'VALIDATION_FAILED', [{ loc: ['body', 'keyword_set_id'], msg: 'x' }]))).toBeNull()
    expect(applyRefusal(await err(422, 'VALIDATION_FAILED'))).toBeNull()
    expect(applyRefusal(await err(409, 'IDEMPOTENCY_KEY_REUSED'))).toBeNull()
    expect(applyRefusal(new Error('x'))).toBeNull()
  })

  it('words a listing that takes no edit now by its status, and sends only a blocked one to Review', async () => {
    const e = await err(409, 'INVALID_STATUS_TRANSITION')
    expect(applyRefusal(e, 'publishing')).toEqual({
      title: 'This listing is being sent',
      line: 'It is on its way to the marketplace. Nothing was saved. Try again when that is done.',
      testId: 'apply-listing-state',
    })
    // Moving on, or a page that has not read the new status yet: nothing is known to need fixing.
    for (const status of ['approved', 'published', undefined] as const)
      expect(applyRefusal(e, status)).toEqual({
        title: 'This listing can’t take new terms yet',
        line: 'Nothing was saved. The listing is changing. Try again in a moment.',
        testId: 'apply-listing-state',
      })
  })

  it('tells terms that do not fit from any other rule by the code in the report', async () => {
    const full = applyRefusal(await refusedBy('PATTERN_MISMATCH', 'BYTE_BUDGET_EXCEEDED'))
    expect(full).toMatchObject({ testId: 'apply-no-room', title: 'No room for these terms', review: 'terms' })
    expect(full?.line).toBe('Nothing was saved. Remove some search terms on Review first, then add terms here.')
    expect(applyRefusal(await refusedBy('PATTERN_MISMATCH'))).toMatchObject({ testId: 'apply-refused', title: 'These terms were refused' })
    // An older backend sends no report: any other rule.
    expect(applyRefusal(await err(422, 'VALIDATION_FAILED', [{ loc: ['body', 'keywords', 'search_terms'], msg: 'There is no room for these search terms.' }]))?.testId).toBe('apply-refused')
  })
})

describe('room in the search terms', () => {
  const at = (used_bytes: number, limit_bytes = 250) => ({ used_bytes, limit_bytes })
  const see = (space: Parameters<typeof searchSpace>[0]['space'], chosen: string[] = [], pickable = ['cotton kurta', 'kurta'], present: string[] = []) =>
    searchSpace({ space, mp: 'Amazon', chosen, pickable, present })

  it('counts a new term in UTF-8 bytes plus one space, and a term the listing has as nothing', () => {
    expect(addedBytes(['kurta'], [], 10)).toBe(6)
    expect(addedBytes(['kurta', ' linen '], [], 10)).toBe(12)
    // The first term of an empty field needs no space before it.
    expect(addedBytes(['kurta', 'linen'], [], 0)).toBe(11)
    expect(addedBytes(['कुर्ता'], [], 10)).toBe(19)
    expect(addedBytes([' Kurta', 'linen'], ['kurta'], 10)).toBe(6)
    expect(addedBytes([], [], 0)).toBe(0)
  })

  it('shows nothing while no limit is known', () => {
    expect(see(null)).toBeNull()
    expect(see(undefined, ['kurta'])).toBeNull()
  })

  it('has room: no warning, and the picks are counted before the click', () => {
    expect(see(at(100))).toMatchObject({ used: 100, limit: 250, chip: { glyph: '●', label: 'Has room' }, withChosen: null, problem: null })
    expect(see(at(100), ['kurta'])).toMatchObject({ withChosen: 106, problem: null })
    // Exactly full is still allowed; one byte more is not.
    expect(see(at(244), ['kurta'])?.problem).toBeNull()
    expect(see(at(245), ['kurta'])?.problem).toMatchObject({ blocks: true })
  })

  it('says that no term fits before anything is picked', () => {
    expect(see(at(250))).toMatchObject({
      chip: { glyph: '■', label: 'Full' },
      problem: { title: 'No room for more terms', line: 'Remove some search terms on Review first, then add terms here.', blocks: false },
    })
    expect(see(at(246))).toMatchObject({ chip: { glyph: '▲', label: 'Almost full' }, problem: { title: 'No room for more terms' } })
    expect(see(at(0, 0))).toMatchObject({ chip: { label: 'Full' } })
    // Every term is in the listing already: nothing needs room, so nothing is missing.
    expect(see(at(246), [], ['kurta'], ['kurta'])?.problem).toBeNull()
  })

  it('says how far over the limit the search terms are', () => {
    expect(see(at(262))).toMatchObject({
      chip: { glyph: '■', label: 'Over the limit' },
      problem: { title: 'Over what Amazon takes', line: 'The search terms are 12 bytes too long. Remove some on Review first.', blocks: false },
    })
  })

  it('says what to do when the picks do not fit: fewer, shorter, or remove some first', () => {
    expect(see(at(236), ['cotton kurta', 'kurta'])?.problem).toEqual({ title: 'These terms do not fit', line: 'Pick fewer, or remove some search terms on Review first.', blocks: true })
    expect(see(at(240), ['cotton kurta'])?.problem).toEqual({ title: 'This term does not fit', line: 'Pick a shorter one, or remove some search terms on Review first.', blocks: true })
    expect(see(at(249), ['kurta'])?.problem).toEqual({ title: 'This term does not fit', line: 'Remove some search terms on Review first, then add terms here.', blocks: true })
    // The chip never says there is room beside picks that do not fit.
    expect(see(at(236), ['cotton kurta', 'kurta'])?.chip).toMatchObject({ glyph: '▲', label: 'Not enough room' })
    // A pick the listing already has needs no room, even in a full field.
    expect(see(at(250), ['kurta'], ['kurta', 'cotton kurta'], ['kurta'])?.problem).toMatchObject({ blocks: false })
  })
})
