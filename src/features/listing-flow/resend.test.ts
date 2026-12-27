import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/errors'
import type { ActionState, BatchAccepted, BatchResult } from '@/features/listings/model'
import type { Action } from '@/lib/permissions'
import { attempt, resolution } from '@/test/resolution-fixtures'
import { approveThenPublish, editSavedToast, isResend, resendView, savedHeldLine, sectionSavedToast, type ResendInput } from './resend'

const on: ActionState = { show: true, enabled: true }
const all = () => true
const fixReady = resolution({ state: 'fix_ready', next_step: { kind: 'approve', task_ids: [], text: '' } })

const input = (over: Partial<ResendInput> = {}, listing: Partial<ResendInput['listing']> = {}): ResendInput => ({
  resolution: fixReady,
  listing: { marketplace: 'amazon', status: 'needs_review', can_approve: true, approve_hint: null, ...listing },
  approve: on,
  can: all,
  publishBuilt: true,
  ...over,
})

describe('resendView: maker-checker decides who sees "Approve and send again"', () => {
  it('a teammate who may approve and send sees "Approve and send again"', () => {
    expect(resendView(input())).toEqual({ kind: 'approve_and_resend', state: on })
  })

  it('the version\'s maker or editor sees "Sent to a teammate for approval" and no button', () => {
    expect(resendView(input({}, { can_approve: false, approve_hint: 'own_work' }))).toEqual({ kind: 'teammate' })
  })

  it('the answerer of a fact question whose answer made the version is its maker too (T51)', () => {
    // A fact answer after a refused send: the read is idle, the listing was sent before.
    const afterAnswer = resolution({ state: 'idle', attempts: [attempt({ outcome: 'rejected' })] })
    expect(resendView(input({ resolution: afterAnswer }, { can_approve: false, approve_hint: 'own_work' }))).toEqual({ kind: 'teammate' })
    expect(resendView(input({ resolution: afterAnswer })).kind).toBe('approve_and_resend')
  })

  it('while Amazon publishing is paused (publishGate: no publish) the plain approve, never a send', () => {
    expect(resendView(input({ publishBuilt: false })).kind).toBe('none')
  })

  it('a role that may approve but not publish gets the plain approve', () => {
    const can = (a: Action) => a !== 'listing:publish'
    expect(resendView(input({ can })).kind).toBe('none')
  })

  it('a role that may not approve sees no resend button', () => {
    expect(resendView(input({ approve: { show: false, enabled: false } })).kind).toBe('none')
  })

  it('keeps the disabled reason (for example a missing check) on the button', () => {
    const off: ActionState = { show: true, enabled: false, reason: 'Approval needs a passing check on this version. Run checks first.' }
    expect(resendView(input({ approve: off }))).toEqual({ kind: 'approve_and_resend', state: off })
  })

  it('never on Flipkart, and never on a first send', () => {
    expect(resendView(input({}, { marketplace: 'flipkart' })).kind).toBe('none')
    expect(resendView(input({ resolution: resolution({ attempts: [attempt({ kind: 'precheck', number: 0, outcome: 'clean' })] }) })).kind).toBe('none')
    expect(resendView(input({ resolution: null })).kind).toBe('none')
  })

  it('an approved version is published from the banner, not approved again', () => {
    expect(resendView(input({}, { status: 'approved' })).kind).toBe('none')
  })

  it('isResend: a prepared fix, or a version after a send', () => {
    expect(isResend(fixReady)).toBe(true)
    expect(isResend(resolution({ attempts: [attempt()] }))).toBe(true)
    expect(isResend(resolution())).toBe(false)
  })
})

const L = { id: 'l1', status: 'needs_review' as const, status_reason: null, current_version_id: 'v2', approved_version_id: 'v1' }
const item = (over: Partial<BatchResult['items'][number]> = {}) => ({ listing_id: 'l1', http_status: 200, error: null, job_id: null, listing_status: null, ...over })
const ok = (): BatchResult => ({ items: [item({ listing_status: 'approved' })] }) as BatchResult
const accepted = (): BatchAccepted => ({ batch_id: 'b1', poll_url: '/x', items: [item({ http_status: 202, job_id: 'j1' })] }) as BatchAccepted
const report = (code: string) => ({ error_code: code, errors: [], request_id: 'req-1' }) as unknown as NonNullable<BatchResult['items'][number]['error']>

describe('approveThenPublish', () => {
  it('approves, then publishes the approved version, in that order, with nothing in between', async () => {
    const order: string[] = []
    const approve = vi.fn(async () => (order.push('approve'), ok()))
    const publish = vi.fn(async () => (order.push('publish'), accepted()))
    const out = await approveThenPublish(L, { approve, publish })
    expect(order).toEqual(['approve', 'publish'])
    expect(approve).toHaveBeenCalledWith([{ listing_id: 'l1', listing_version_id: 'v2', decision: 'approve', regenerate: false }])
    expect(publish).toHaveBeenCalledWith([{ listing_id: 'l1', listing_version_id: 'v2' }])
    expect(out).toEqual({ step: 'sent', jobId: 'j1' })
  })

  it('an approve 403 publishes nothing', async () => {
    const publish = vi.fn()
    const err = new ApiError({ status: 403, type: 'PERMISSION_DENIED', message: 'No.', correlationId: 'req-9' })
    const out = await approveThenPublish(L, { approve: () => Promise.reject(err), publish })
    expect(out.step).toBe('approve_failed')
    expect(publish).not.toHaveBeenCalled()
  })

  it('a maker-checker refusal on the item publishes nothing', async () => {
    const publish = vi.fn()
    const out = await approveThenPublish(L, { approve: async () => ({ items: [item({ http_status: 403, error: report('MAKER_CHECKER_VIOLATION') })] }) as BatchResult, publish })
    expect(out).toMatchObject({ step: 'approve_failed', message: 'You asked for or edited this version, so someone else must approve it.' })
    expect(publish).not.toHaveBeenCalled()
  })

  it('a publish 409 after a good approve says so once, keeps the approval and does not retry', async () => {
    const err = new ApiError({ status: 409, type: 'SUBMISSION_IN_FLIGHT', message: 'A submission is open.', correlationId: 'req-2' })
    const publish = vi.fn(() => Promise.reject(err))
    const approve = vi.fn(async () => ok())
    const out = await approveThenPublish(L, { approve, publish })
    expect(out.step).toBe('publish_failed')
    expect(out).toMatchObject({ requestId: 'req-2' })
    expect(approve).toHaveBeenCalledTimes(1)
    expect(publish).toHaveBeenCalledTimes(1)
  })

  it('a refused publish item is a publish failure too', async () => {
    const out = await approveThenPublish(L, {
      approve: async () => ok(),
      publish: async () => ({ batch_id: 'b', poll_url: '/x', items: [item({ http_status: 409, error: report('SUBMISSION_IN_FLIGHT') })] }) as BatchAccepted,
    })
    expect(out).toMatchObject({ step: 'publish_failed', message: 'This listing was sent and the marketplace has not answered yet.' })
  })
})

describe('section save toast (item 17)', () => {
  it('never says a teammate approves while owner approval is on', () => {
    const own = sectionSavedToast('Title', { ownApproval: true, resendEdit: false, mp: 'Amazon', held: null })
    expect(own).toEqual({ title: 'Title saved', description: 'Kept as your edit and locked. The checks ran again. You can approve it yourself.' })
    expect(own.description).not.toMatch(/teammate|Someone else/)
    const ownResend = sectionSavedToast('Title', { ownApproval: true, resendEdit: true, mp: 'Amazon', held: null })
    expect(ownResend.title).toBe('Title saved')
    expect(ownResend.description).toContain('You can approve it yourself and send it to Amazon again.')
  })

  it('names the teammate or someone else when owner approval is off', () => {
    expect(sectionSavedToast('Title', { ownApproval: false, resendEdit: true, mp: 'Amazon', held: null }).title).toBe('Sent to a teammate for approval')
    expect(sectionSavedToast('Key features', { ownApproval: false, resendEdit: false, mp: 'Amazon', held: null }).description).toContain('Someone else approves it.')
  })
})

describe('the saved message of a version nobody can approve yet', () => {
  const on: ActionState = { show: true, enabled: true }
  const off: ActionState = { show: true, enabled: false, reason: 'Approval needs a passing check on this version. Run checks first.' }
  const blocked = { marketplace: 'amazon' as const, status: 'blocked' as const, status_reason: 'validation_errors' }
  const ready = { marketplace: 'amazon' as const, status: 'validated' as const, status_reason: null }
  const held = (saved: Parameters<typeof savedHeldLine>[0]['saved'], before: Parameters<typeof savedHeldLine>[0]['before'], approve = off, ownApproval = true) =>
    savedHeldLine({ saved, before, approve, ownApproval })

  it('says it is blocked, still or now, for everyone who edits', () => {
    for (const own of [true, false]) {
      expect(held(blocked, blocked, off, own)).toBe('The checks ran again and the listing is still blocked. What to do next is on this page.')
      expect(held(blocked, ready, off, own)).toContain('is now blocked')
    }
  })

  it('says something needs you, never blocked, while the status is not blocked: Approve can be on', () => {
    const photo = { ...ready, display_state: 'needs_you' as const, needs_you_count: 1 }
    for (const approve of [on, off])
      for (const own of [true, false]) {
        expect(held(photo, photo, approve, own)).toBe('The checks ran again. Something still needs you before it can be approved.')
        expect(held(photo, blocked, approve, own)).toBe('The checks ran again. Something still needs you before it can be approved.')
        expect(held(photo, ready, approve, own)).toBe('The checks ran again. Something needs you before it can be approved.')
      }
  })

  it('says a draft that only waits for the marketplace is ready, not blocked', () => {
    const waiting = { ...blocked, publish_state: 'waiting_for_format' as const, display_state: 'draft' as const, needs_you_count: 0 }
    expect(held(waiting, waiting)).toBe('Your draft is ready. Sending to Amazon is not open for this type yet.')
    // With something to fix as well, it is blocked.
    const both = { ...waiting, display_state: 'needs_you' as const, needs_you_count: 1 }
    expect(held(both, both)).toContain('is still blocked')
  })

  it('gives an owner the reason Approve is off, and nothing once it is on', () => {
    expect(held(ready, blocked)).toBe(`The checks ran again. ${off.reason}`)
    expect(held(ready, blocked, on)).toBeNull()
    expect(held(ready, blocked, off, false)).toBeNull() // someone else approves it, as before
  })

  it('never names an approver in either message while it is held, also on a resend', () => {
    for (const ownApproval of [true, false])
      for (const resendEdit of [true, false]) {
        const o = { ownApproval, resendEdit, mp: 'Amazon', held: held(blocked, blocked) }
        expect(sectionSavedToast('Title', o)).toEqual({ title: 'Title saved', description: `Kept as your edit and locked. ${o.held}` })
        expect(editSavedToast(o)).toEqual({ title: 'Saved as a new version', description: o.held })
      }
  })

  it('keeps the edit dialog message of a version that can be approved', () => {
    const say = (ownApproval: boolean, resendEdit: boolean) => editSavedToast({ ownApproval, resendEdit, mp: 'Amazon', held: null })
    expect(say(true, false)).toEqual({ title: 'Saved as a new version', description: 'The checks ran again. You can approve it yourself.' })
    expect(say(true, true).description).toBe('The checks ran again. You can approve it yourself and send it to Amazon again.')
    expect(say(false, false).description).toBe('The checks ran again. Someone else approves your edit.')
    expect(say(false, true)).toEqual({ title: 'Sent to a teammate for approval', description: 'Saved as a new version. A teammate approves it and sends it to Amazon again.' })
  })
})
