import { describe, expect, it } from 'vitest'
import { draftBody, draftView, extraDescription, looksLikeText, NOT_LISTED_TEXT } from './category-draft'

describe('category suggestion before save (client feedback 11 Nov)', () => {
  it('sends the name, the brand and the filled attributes only', () => {
    expect(draftBody('  Cotton kurta  ', ' Acme ', { color: 'Red', fabric_type: ' ', 'Bad Key': 'x', z_note: 'y'.repeat(300) })).toEqual({
      title: 'Cotton kurta',
      brand: 'Acme',
      attributes: { color: 'Red', z_note: 'y'.repeat(200) },
    })
    expect(draftBody('Tee', '', {})).toEqual({ title: 'Tee', attributes: {} })
    // Client feedback 17 Nov: the description goes too, when there is one.
    expect(draftBody('Blue denim', '', {}, '  Type: Jeans  ')).toEqual({ title: 'Blue denim', description: 'Type: Jeans', attributes: {} })
    expect(draftBody('Blue denim', '', {}, 'x'.repeat(6000)).description).toHaveLength(5000)
    expect(extraDescription([{ key: 'Type', value: 'Jeans' }, { key: ' ', value: 'x' }, { key: 'Rise', value: ' Mid ' }])).toBe('Type: Jeans; Rise: Mid')
  })

  it('maps each answer to what the form shows', () => {
    expect(draftView(null, false)).toEqual({ kind: 'idle' })
    expect(draftView(null, true)).toEqual({ kind: 'asking' })
    expect(draftView({ not_listed: false, suggestion_id: 's', status: 'queued', candidates: [] }, false)).toEqual({ kind: 'asking' })
    expect(draftView({ not_listed: false, suggestion_id: null, status: 'unavailable', candidates: [] }, false)).toEqual({ kind: 'unavailable' })
    expect(draftView({ not_listed: false, suggestion_id: 's', status: 'suggested', candidates: [] }, false)).toEqual({ kind: 'none', notListed: false, looksLike: null })
    expect(draftView({ not_listed: false, suggestion_id: 's', status: 'failed', candidates: [] }, false).kind).toBe('failed')
    const ranked = draftView(
      {
        not_listed: false,
        suggestion_id: 's',
        status: 'suggested',
        candidates: [
          { category: 'tshirts', label: 'T-shirts', confidence: 0.4, rationale: 'Maybe.', unsure: true },
          { category: 'ethnic_wear_kurta_sets', label: 'Kurta sets', confidence: 0.9, rationale: 'Kurta.', unsure: false },
        ],
      },
      false,
    )
    expect(ranked.kind === 'chips' && ranked.candidates.map((c) => c.category)).toEqual(['ethnic_wear_kurta_sets', 'tshirts'])
  })
})

describe('not listed and looks like (client feedback 17 Nov)', () => {
  const tee = { category: 'tshirts', label: 'T-shirts', confidence: 0.95, rationale: 'Closest.', unsure: false }
  it('never shows a forced pick as confident', () => {
    const v = draftView({ suggestion_id: 's', status: 'suggested', candidates: [tee], not_listed: true }, false)
    expect(v).toEqual({ kind: 'chips', candidates: [{ ...tee, unsure: true }], notListed: true, looksLike: null })
    const l = draftView({ not_listed: false, suggestion_id: 's', status: 'suggested', candidates: [tee], looks_like: 'bottomwear' }, false)
    expect(l.kind === 'chips' && l.candidates[0]!.unsure).toBe(true)
    expect(l.kind === 'chips' && l.looksLike).toBe('bottomwear')
  })

  it('keeps a chip in the named group as it is, and drops the hint when the top pick is in it', () => {
    const jeans = { category: 'jeans', label: 'Jeans', confidence: 0.4, rationale: 'Denim.', unsure: false }
    const l = draftView({ not_listed: false, suggestion_id: 's', status: 'suggested', candidates: [tee, jeans], looks_like: 'bottomwear' }, false)
    expect(l).toEqual({ kind: 'chips', candidates: [{ ...tee, unsure: true }, jeans], notListed: false, looksLike: 'bottomwear' })
    const top = draftView({ not_listed: false, suggestion_id: 's', status: 'suggested', candidates: [{ ...jeans, confidence: 0.99 }, tee], looks_like: 'bottomwear' }, false)
    expect(top).toEqual({ kind: 'chips', candidates: [{ ...jeans, confidence: 0.99 }, tee], notListed: false, looksLike: null })
  })

  it('keeps a plain answer as it was, and ignores an unknown group', () => {
    const v = draftView({ suggestion_id: 's', status: 'suggested', candidates: [tee], not_listed: false, looks_like: null }, false)
    expect(v).toEqual({ kind: 'chips', candidates: [tee], notListed: false, looksLike: null })
    const odd = draftView({ not_listed: false, suggestion_id: 's', status: 'suggested', candidates: [tee], looks_like: 'other' }, false)
    expect(odd.kind === 'chips' && odd.looksLike).toBeNull()
    expect(draftView({ suggestion_id: 's', status: 'suggested', candidates: [], not_listed: true }, false)).toEqual({ kind: 'none', notListed: true, looksLike: null })
  })

  it('W3C-41: never offers a category the catalog does not offer to this brand', () => {
    const shirts = { category: 'shirts', label: 'Shirts', confidence: 0.99, rationale: 'Collar.', unsure: false }
    const answer = { suggestion_id: 's', status: 'suggested' as const, candidates: [shirts, tee], not_listed: false, looks_like: null }
    expect(draftView(answer, false, new Set(['shirts']))).toEqual({ kind: 'chips', candidates: [tee], notListed: false, looksLike: null })
    expect(draftView({ ...answer, candidates: [shirts] }, false, new Set(['shirts']))).toEqual({ kind: 'none', notListed: false, looksLike: null })
    // No catalog read: the answer as it came.
    expect(draftView(answer, false).kind === 'chips' && draftView(answer, false)).toMatchObject({ candidates: [shirts, tee] })
  })

  it('says it in plain words', () => {
    expect(looksLikeText('bottomwear')).toBe('Your title says bottomwear. Check the category.')
    expect(NOT_LISTED_TEXT).toBe('None of our categories fit this yet. Pick the closest, or leave the category empty for now.')
  })
})
