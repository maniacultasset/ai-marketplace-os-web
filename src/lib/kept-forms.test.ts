import { beforeEach, describe, expect, it } from 'vitest'
import { dropOldKeptForms, forgetKeptForms } from './kept-forms'

const NOW = Date.parse('2026-12-27T12:00:00Z')
const daysAgo = (n: number) => NOW - n * 24 * 60 * 60 * 1000
const put = (key: string, value: unknown) => localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value))
const keys = () => Object.keys({ ...localStorage }).sort()

beforeEach(() => localStorage.clear())

it('a sign-out removes what this person kept in every brand, and a draft that names no person', () => {
  for (const k of ['la.guided-draft.t1.u1', 'la.guided-saved.t1.u1', 'la.guided-draft.t2.u1', 'la.guided-draft.t1', 'la.guided-draft.t1.u2', 'la.guided-saved.t1.u2', 'la.imports.t1', 'mkos.rt']) put(k, {})
  forgetKeptForms('u1')
  expect(keys()).toEqual(['la.guided-draft.t1.u2', 'la.guided-saved.t1.u2', 'la.imports.t1', 'mkos.rt'])
})

describe('when Kuinn opens', () => {
  it('a draft goes after 14 days, whoever kept it', () => {
    put('la.guided-draft.t1.u1', { savedAt: new Date(daysAgo(13)).toISOString() })
    put('la.guided-draft.t1.u2', { savedAt: new Date(daysAgo(15)).toISOString() })
    put('la.guided-draft.t2', { savedAt: new Date(daysAgo(15)).toISOString() })
    put('la.imports.t1', [{ at: daysAgo(99) }])
    dropOldKeptForms(NOW)
    expect(keys()).toEqual(['la.guided-draft.t1.u1', 'la.imports.t1'])
  })

  it('a draft that names no person goes, however new it is', () => {
    put('la.guided-draft.t1', { savedAt: new Date(NOW).toISOString() })
    put('la.guided-draft.t1.u1', { savedAt: new Date(NOW).toISOString() })
    dropOldKeptForms(NOW)
    expect(keys()).toEqual(['la.guided-draft.t1.u1'])
  })

  it('of the saved products only the old ones go', () => {
    put('la.guided-saved.t1.u1', [{ id: 'old', at: daysAgo(20) }, { id: 'new', at: daysAgo(1) }])
    put('la.guided-saved.t1.u2', [{ id: 'old', at: daysAgo(20) }])
    dropOldKeptForms(NOW)
    expect(keys()).toEqual(['la.guided-saved.t1.u1'])
    expect(JSON.parse(localStorage.getItem('la.guided-saved.t1.u1')!)).toEqual([{ id: 'new', at: daysAgo(1) }])
  })

  it('what cannot be read or has no time goes too', () => {
    put('la.guided-draft.t1.u1', '{broken')
    put('la.guided-draft.t1.u2', { values: {} })
    dropOldKeptForms(NOW)
    expect(keys()).toEqual([])
  })
})
