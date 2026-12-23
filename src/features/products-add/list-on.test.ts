import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const s = vi.hoisted(() => ({ live: null as Record<string, { status: string } | null> | null, error: null as unknown }))
vi.mock('@/features/marketplaces/api', () => ({
  useCurrentMarketplaceAccounts: () => ({ data: s.live ? { live: s.live } : undefined, error: s.error }),
}))

const { defaultListOn, parseListOn, serializeListOn, useListOnChoice } = await import('./list-on')

describe('list on param', () => {
  it('keeps only API marketplaces, in a stable order', () => {
    expect(parseListOn('flipkart,myntra,amazon')).toEqual(['amazon', 'flipkart'])
    expect(serializeListOn(['flipkart', 'amazon'])).toBe('amazon,flipkart')
  })
  it('tells "no choice yet" from "all unticked", and carries both through a link', () => {
    expect(parseListOn(undefined)).toBeNull()
    expect(parseListOn('junk')).toBeNull()
    expect(parseListOn('none')).toEqual([])
    expect(serializeListOn(null)).toBeUndefined()
    expect(serializeListOn([])).toBe('none')
    expect(parseListOn(serializeListOn([]))).toEqual([])
  })
})

describe('the default choice', () => {
  it('is what the brand has connected, else the marketplaces that allow a draft before connecting', () => {
    expect(defaultListOn([])).toEqual(['amazon'])
    expect(defaultListOn(['amazon', 'flipkart'])).toEqual(['amazon', 'flipkart'])
    expect(defaultListOn(['flipkart'])).toEqual(['flipkart'])
  })
})

describe('useListOnChoice (/add/guided)', () => {
  beforeEach(() => {
    s.live = null
    s.error = null
  })
  const choice = (raw?: string) => renderHook(() => useListOnChoice(raw)).result.current

  it('waits for the accounts before it picks the default', () => {
    expect(choice()).toEqual({ listOn: [], pending: true })
    s.live = { amazon: null, flipkart: null }
    expect(choice()).toEqual({ listOn: ['amazon'], pending: false })
    s.live = { amazon: null, flipkart: { status: 'active' } }
    expect(choice()).toEqual({ listOn: ['flipkart'], pending: false })
  })
  it('never waits for, or overrides, a choice carried in the link', () => {
    expect(choice('amazon')).toEqual({ listOn: ['amazon'], pending: false })
    expect(choice('none')).toEqual({ listOn: [], pending: false })
  })
  it('still writes a draft when the accounts could not be read', () => {
    s.error = new Error('down')
    expect(choice()).toEqual({ listOn: ['amazon'], pending: false })
  })
})
