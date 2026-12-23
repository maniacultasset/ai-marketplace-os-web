import { describe, expect, it } from 'vitest'
import { approveOffAction, approveOffReason, reviewApproveState } from './review-model'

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
