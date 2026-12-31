/** What the sends of a listing prove after an update: live and still changing, or live with its last update. */
import { describe, expect, it } from 'vitest'
import type { Submission } from '@/features/listings/model'
import { changedThere, liveProof } from './proof'

const FIRST = '2026-12-01T04:00:00Z'
const LATER = '2026-12-20T04:00:00Z'
const sub = (over: Partial<Submission> = {}): Submission => ({ id: 's1', attempt: 1, listing_version_id: 'v1', operation: 'create', outcome: 'live', items: [], created_at: FIRST, sent_at: FIRST, resolved_at: FIRST, requested_by_user_id: 'u1', ...over })
const newer = (over: Partial<Submission>) => sub({ id: 's2', listing_version_id: 'v2', operation: 'update', created_at: LATER, sent_at: LATER, resolved_at: null, ...over })
const listing = { marketplace: 'amazon', status: 'published', marketplace_state: 'live', live_url: 'https://www.amazon.in/dp/B0C9X12345' } as const
const proof = (subs: Submission[], over: object = {}) => liveProof({ ...listing, ...over }, null, subs)

describe('liveProof after an update', () => {
  it.each(['update', 'patch'] as const)('an %s Amazon took, on a listing that was live before: updating', (operation) => {
    expect(proof([newer({ operation, outcome: 'accepted' }), sub()])).toMatchObject({ state: 'updating', updated: true, sentAt: LATER })
  })

  it('an update that is done is live, with the time it was sent', () => {
    expect(proof([newer({ outcome: 'live', resolved_at: LATER }), sub()])).toMatchObject({ state: 'live', updated: true, sentAt: LATER })
    // The older one was replaced before Amazon showed it.
    expect(proof([newer({ outcome: 'live', resolved_at: LATER }), sub({ outcome: 'superseded' })])).toMatchObject({ state: 'live', updated: true })
  })

  it('a change of a brought in listing is an update: it has no first send of its own', () => {
    expect(proof([newer({ operation: 'patch', outcome: 'live', resolved_at: LATER })])).toMatchObject({ state: 'live', updated: true })
  })

  it.each<[string, Submission[], object, string]>([
    ['a first send', [sub()], {}, 'live'],
    ['a first send that was finished by sending the refused fields again', [newer({ operation: 'patch', outcome: 'live', resolved_at: LATER }), sub({ outcome: 'partially_accepted' })], {}, 'live'],
    ['a listing made again', [newer({ operation: 'create', outcome: 'live', resolved_at: LATER }), sub()], {}, 'live'],
    ['a first send Amazon took, not confirmed yet', [sub({ outcome: 'accepted', resolved_at: null })], {}, 'unconfirmed'],
    ['an update Amazon refused', [newer({ outcome: 'rejected', resolved_at: LATER }), sub()], {}, 'live'],
    ['an update while Amazon says processing', [newer({ outcome: 'accepted' }), sub()], { marketplace_state: 'processing' }, 'waiting'],
    ['a listing removed there', [newer({ outcome: 'accepted' }), sub()], { marketplace_state: 'removed' }, 'problem'],
    ['Flipkart', [newer({ outcome: 'accepted' }), sub()], { marketplace: 'flipkart' }, 'live'],
  ])('%s: not told as an update', (_name, subs, over, state) => {
    expect(proof(subs, over)).toMatchObject({ state, updated: false })
  })
})

describe('liveProof while the marketplace works on a send and a newer try ended', () => {
  const busy = { status: 'failed', marketplace_state: 'processing' }
  it.each<[string, Submission[], string]>([
    ['a newer try that sent nothing leaves no send of its own', [newer({ outcome: 'accepted' }), sub()], 'earlier'],
    ['the same after a first send', [sub({ outcome: 'accepted', resolved_at: null })], 'earlier'],
    ['a newer send that was refused', [newer({ outcome: 'rejected' }), sub({ outcome: 'accepted' })], 'problem'],
    ['a newer send that failed', [newer({ outcome: 'error' }), sub({ outcome: 'accepted' })], 'problem'],
    ['a newer send that was taken in part', [newer({ outcome: 'partially_accepted' }), sub({ outcome: 'superseded' })], 'problem'],
  ])('%s', (_name, subs, state) => {
    expect(proof(subs, busy)).toMatchObject({ state, updated: false })
  })
})

describe('changedThere: a later version of a listing Kuinn sent whole was taken', () => {
  it.each<[string, Submission[], boolean]>([
    ['an update', [newer({ outcome: 'accepted' }), sub()], true],
    ['an older update, replaced by a newer send', [newer({ operation: 'patch', outcome: 'live' }), sub({ id: 's3', operation: 'update', outcome: 'superseded' }), sub()], true],
    ['a change that adds a size', [newer({ operation: 'patch', outcome: 'live' }), sub()], true],
    ['the same after a first send that was taken in part', [newer({ operation: 'patch', outcome: 'accepted' }), sub({ outcome: 'partially_accepted' })], true],
    ['an update taken in part, then finished', [newer({ id: 's3', operation: 'patch', outcome: 'live' }), newer({ outcome: 'partially_accepted' }), sub()], true],
    ['a first send taken in part, then finished', [newer({ operation: 'patch', outcome: 'live', listing_version_id: 'v1' }), sub({ outcome: 'partially_accepted' })], false],
    ['a refused change', [newer({ operation: 'patch', outcome: 'rejected' }), sub()], false],
    ['a first send', [sub()], false],
    ['a refused update', [newer({ outcome: 'rejected' }), sub()], false],
    ['a brought in listing, which sends its changed text only', [newer({ operation: 'patch', outcome: 'live' })], false],
    ['no send', [], false],
  ])('%s', (_name, sends, there) => {
    expect(changedThere(sends)).toBe(there)
  })
})
