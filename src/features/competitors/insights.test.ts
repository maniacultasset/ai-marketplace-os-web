import { describe, expect, it } from 'vitest'
import openapi from '@/api/openapi.json'
import { adviceHead, amazonPage, countOf, editKey, isOld, readDay, splitAdvice, stateText, usualPhotos, type Insights } from './insights'

type Spec = { paths: Record<string, Record<string, { responses: Record<string, { content: Record<string, { example: { comparables: { insights: Insights } } }> }> }>> }
const example = (openapi as unknown as Spec).paths['/api/v1/competitors/products/{product_id}']!.get!.responses['200']!.content['application/json']!.example.comparables.insights

describe('a missing number is not known', () => {
  it('counts "4 of 5", and never says 0', () => {
    expect(countOf(example.facts![0]!)).toBe('4 of 5')
    expect(countOf({ products: [], of: 5 })).toBe('Not known')
    expect(countOf({ products: ['B0SHIRT001'], of: 0 })).toBe('Not known')
  })
  it('the usual number of photos, and for how many it is known when not for all', () => {
    expect(usualPhotos(example.usual_images)).toEqual({ count: '6', known: null })
    expect(usualPhotos({ ...example.usual_images!, products: ['B0SHIRT001', 'B0SHIRT002'] })).toEqual({ count: '6', known: 'Known for 2 of 5' })
    expect(usualPhotos(null)).toEqual({ count: 'Not known', known: null })
    expect(usualPhotos({ ...example.usual_images!, count: 0 })).toEqual({ count: 'Not known', known: null })
  })
})

describe('the way to a product on Amazon', () => {
  it('only an ASIN of ten letters or digits goes in the address', () => {
    expect(amazonPage('B0SHIRT001')).toBe('https://www.amazon.in/dp/B0SHIRT001')
    for (const bad of ['B0SHIRT01', 'B0SHIRT0012', 'B0SHIRT/01', '../gp/sign', 'B0SHIRT0\n1', '', 'javascript:']) expect(amazonPage(bad)).toBeNull()
  })
})

describe('advice: what to do next comes first', () => {
  it('the lines with a place to act, then the rest, each in the server’s order', () => {
    const { todo, more } = splitAdvice(example.advice!)
    expect(todo).toEqual(example.advice!.filter((a) => a.action))
    expect(more).toEqual(example.advice!.filter((a) => !a.action))
    expect(todo.map((a) => a.kind)).toEqual(['facts', 'photos'])
  })
  it('an action a later server adds has no place here, so it is not a thing to do', () => {
    const later = { ...example.advice![0]!, kind: 'season', action: 'calendar' }
    expect(splitAdvice([later])).toEqual({ todo: [], more: [later] })
    expect(adviceHead('season')).toBeNull()
    expect(adviceHead('constructor')).toBeNull()
  })
})

describe('words of the server that can grow', () => {
  it('a state in words, and none for one this app does not know', () => {
    expect(stateText('not_told')).toBe('Kuinn is not sure of yours yet')
    expect(stateText('no_text')).toBe('You told us yours')
    expect(stateText('half_told')).toBeNull()
    expect(stateText('toString')).toBeNull()
  })
  it('each fact opens its own field, and an unknown one the first of the details', () => {
    expect(['fit', 'fabric', 'sleeve', 'pattern', 'gsm', 'neck', 'color'].map(editKey)).toEqual(['fit', 'fabric_type', 'sleeve_length', 'pattern', 'gsm', 'neckline', 'color'])
    expect(editKey('collar')).toBe('fabric_type')
    expect(editKey('toString')).toBe('fabric_type')
  })
})

describe('an old research', () => {
  const now = new Date('2026-12-29T12:00:00+05:30')
  it('is one of more than 7 days, and its date has the year', () => {
    expect(isOld('2026-12-22T12:00:00+05:30', now)).toBe(false)
    expect(isOld('2026-12-22T11:59:59+05:30', now)).toBe(true)
    expect(isOld('not a date', now)).toBe(false)
    expect(readDay('2025-12-18T09:30:00Z')).toBe('18 Dec 2025')
  })
})
