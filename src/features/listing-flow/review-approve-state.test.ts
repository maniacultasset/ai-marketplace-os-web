import { describe, expect, it } from 'vitest'
import { answerStep, approveOffAction, approveOffReason, noneLeftToAnswer, reviewApproveState } from './review-model'

const on = { show: true, enabled: true } as const
const off = { show: true, enabled: false, reason: 'You edited this version, so another reviewer must approve it.' } as const

describe('reviewApproveState (prod Chrome pass 12 Nov, B10)', () => {
  it('holds Approve while a saved edit re-reads the history and the server has not decided', () => {
    // the edit answer had no can_approve: the stale history named the old maker, so Approve was "on"
    const s = reviewApproveState(on, { canApprove: null, historySettled: false, fixesPending: false })
    expect(s).toEqual({ show: true, enabled: false, reason: 'Checking who worked on this version…' })
  })
  it('trusts the server answer without waiting for the history', () => {
    expect(reviewApproveState(on, { canApprove: true, historySettled: false, fixesPending: false })).toBe(on)
  })
  it('waits for what Kuinn fixed', () => {
    expect(reviewApproveState(on, { canApprove: true, historySettled: true, fixesPending: true }).enabled).toBe(false)
  })
  it('never turns a disabled Approve on, and keeps its reason', () => {
    expect(reviewApproveState(off, { canApprove: null, historySettled: false, fixesPending: true })).toBe(off)
  })
})

describe('why Approve is off, in the bottom bar', () => {
  it('says the reason the button holds', () => {
    expect(approveOffReason(off)).toBe('You edited this version, so another reviewer must approve it.')
  })

  it('says nothing while Approve is on or not there', () => {
    expect(approveOffReason(on)).toBeNull()
    expect(approveOffReason({ show: false, enabled: false })).toBeNull()
    expect(approveOffReason({ show: true, enabled: false })).toBeNull()
  })

  it.each(['Checking the other marketplaces…', 'Checking what Kuinn did…', 'Checking who worked on this version…', 'Checking what Kuinn fixed…'])(
    'skips the short wait "%s"',
    (reason) => {
      expect(approveOffReason({ show: true, enabled: false, reason })).toBeNull()
    },
  )

  it('offers the step "What Kuinn did" offers, else the question the listing waits on', () => {
    expect(approveOffAction('blocked', { kind: 'marketplace', taskId: 't1' }, [{ id: 'q1' }])).toEqual({ kind: 'marketplace', taskId: 't1' })
    expect(approveOffAction('blocked', { kind: 'none' }, [{ id: 'q1' }])).toEqual({ kind: 'answer', taskId: 'q1' })
    expect(approveOffAction('blocked', undefined, [])).toBeNull()
  })

  it('offers no step on a listing that is not stuck', () => {
    expect(approveOffAction('approved', { kind: 'marketplace', taskId: 't1' }, [])).toBeNull()
    expect(approveOffAction('published', { kind: 'change' }, [])).toBeNull()
  })
})

describe('answerStep: where "answer" goes', () => {
  const ask = (id: string, target_path: string, question = 'Add it on the product.') => ({ id, kind: 'missing_fact' as const, product_id: 'p1', target_path, question })
  const color = ask('c', 'facts.attributes.color')
  const selling = ask('s', 'facts.selling_price')
  const mrp = ask('m', 'facts.mrp')

  it('opens the price field for a price, MRP first', () => {
    expect(answerStep(['s', 'm'], [selling, mrp], {})).toMatchObject({ given: false, price: { field: 'mrp', label: 'Add the MRP' } })
    expect(answerStep(['s', 'm'], [selling, mrp], { mrp: '1999.00' })).toMatchObject({ given: false, taskId: 's', price: { field: 'selling_price' } })
  })

  it('opens the Inbox for any other question, and for one that is not loaded', () => {
    expect(answerStep(['c'], [color], {})).toEqual({ given: false, taskId: 'c', price: null })
    expect(answerStep(['x'], [mrp], {})).toEqual({ given: false, taskId: 'x', price: null })
    expect(answerStep([], [], {})).toEqual({ given: false, taskId: null, price: null })
  })

  it('is given once every price asked for is on the product', () => {
    expect(answerStep(['s', 'm'], [selling, mrp], { mrp: '1999.00', selling_price: '999.00' })).toEqual({ given: true })
    expect(answerStep(['m', 'c'], [mrp, color], { mrp: '1999.00' })).toEqual({ given: false, taskId: 'c', price: null })
  })
})

describe('noneLeftToAnswer: whether a question about the product still waits', () => {
  const ask = (product_id: string, target_path: string) => ({ id: `${product_id}-${target_path}`, kind: 'missing_fact' as const, product_id, target_path, question: 'Add it on the product.' })
  const other = ask('p2', 'facts.attributes.color')
  const color = ask('p1', 'facts.attributes.color')
  const mrp = ask('p1', 'facts.mrp')
  const priced = { mrp: '1999.00' }

  it('looks at the questions of this product only', () => {
    expect(noneLeftToAnswer([], 'p1', {})).toBe(true)
    expect(noneLeftToAnswer([other], 'p1', {})).toBe(true)
    expect(noneLeftToAnswer([other, color], 'p1', {})).toBe(false)
  })

  it('counts a price already on the product, and nothing else beside it', () => {
    expect(noneLeftToAnswer([mrp], 'p1', {})).toBe(false)
    expect(noneLeftToAnswer([mrp], 'p1', undefined)).toBe(false)
    expect(noneLeftToAnswer([mrp, other], 'p1', priced)).toBe(true)
    expect(noneLeftToAnswer([mrp, color], 'p1', priced)).toBe(false)
  })
})
