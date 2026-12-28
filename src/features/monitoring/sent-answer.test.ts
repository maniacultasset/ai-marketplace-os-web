import { describe, expect, it } from 'vitest'
import { ApiError, networkError } from '@/api/errors'
import type { AuditEvent } from '@/features/listings/model'
import { answerRefusal, askedAgain, choicesFor, outcomeOf, whoCanLine } from './sent-answer'
import type { SentAnswer, SentField } from './sent'

const SENT = '2026-12-20T18:40:00Z'
const READ = '2026-12-24T04:00:00Z'
const ASKED = '2026-12-20T18:00:00Z'
const side = (text: string) => ({ state: 'known', texts: [text], cut: false, read_at: READ })
let n = 0
const field = (name: string, result: string, over: Partial<SentField> = {}): SentField => ({
  field: name, label: name.replace('content.', ''), kind: 'text', result, sent: side('a'), amazon: side(result === 'same' ? 'a' : 'b'),
  can_resend: result !== 'same', can_keep: result !== 'same', difference_id: result === 'same' ? null : String(++n).padStart(32, '0'), ...over,
})
type Item = NonNullable<SentAnswer['items']>[number]
const item = (seller_sku: string, fields: SentField[], read_at: string | null = READ): Item => ({ seller_sku, read_at, cut: false, fields })
const answer = (items: Item[], over: Partial<SentAnswer> = {}): SentAnswer => ({ state: 'compared', sent_at: SENT, read_at: READ, unsent_edits: false, listing_version_id: 'v2', resend: { state: 'none', listing_version_id: null }, items, ...over })
const event = (reason: string | null, over: Partial<AuditEvent> = {}) => ({ id: 'e1', action: 'listing.resend_requested', actor_type: 'user', entity_type: 'listing', entity_id: 'l1', occurred_at: ASKED, reason, ...over }) as AuditEvent
const versions = [{ id: 'v2', created_at: ASKED }, { id: 'v1', created_at: '2026-12-01T00:00:00Z' }]

describe('choicesFor', () => {
  it('is one choice for each field, with the id of every item that has it', () => {
    const a = answer([item('L', [field('content.title', 'different'), field('content.description', 'different')]), item('M', [field('content.title', 'missing_on_amazon'), field('content.description', 'same')])])
    const got = choicesFor(a, 'send')
    expect(got.map((c) => [c.label, c.skus, c.all, c.ids.length])).toEqual([
      ['title', ['L', 'M'], true, 2],
      ['description', ['L'], false, 1],
    ])
    expect(got[0]!.ids).toEqual(a.items!.map((i) => i.fields![0]!.difference_id))
  })

  it('takes only what the server lets go or be kept, and nothing without an id', () => {
    const price = field('price', 'different', { can_resend: false, can_keep: false })
    const type = field('product_type', 'different', { can_resend: false })
    const old = field('content.title', 'different', { difference_id: null })
    const a = answer([item('A', [price, type, old, field('content.fit', 'same')])])
    expect(choicesFor(a, 'send')).toEqual([])
    expect(choicesFor(a, 'keep').map((c) => c.label)).toEqual(['product_type'])
  })

  it('what was kept can be sent, apart from the rest, and is not kept twice', () => {
    const a = answer([item('L', [field('content.title', 'different', { kept_at: READ })]), item('M', [field('content.title', 'different')])])
    expect(choicesFor(a, 'send').map((c) => [c.skus, c.kept])).toEqual([[['M'], false], [['L'], true]])
    expect(choicesFor(a, 'keep').map((c) => c.skus)).toEqual([['M']])
  })

  it('a field that waits to be sent again is not offered to keep', () => {
    const a = answer([item('A', [field('content.title', 'different'), field('content.description', 'different')])])
    const waits = askedAgain(a, 'v2', [event('content.title of A')], versions)!
    expect(choicesFor(a, 'keep', waits.rows).map((c) => c.label)).toEqual(['description'])
  })
})

describe('askedAgain: which fields the version that went out again carried', () => {
  const a = answer([item('K-1', [field('content.title', 'same'), field('content.description', 'different')]), item('K-10', [field('content.title', 'different')])])
  const names = (reason: string | null, over: Partial<AuditEvent> = {}, id: string | null = 'v2') => askedAgain(a, id, [event(reason, over)], versions)?.rows.map((r) => `${r.field.field} of ${r.sku}`)

  it('reads them from the request, by field and item', () => {
    expect(names('content.title of K-1')).toEqual(['content.title of K-1'])
    expect(names('content.title of K-10, content.description of K-1')).toEqual(['content.description of K-1', 'content.title of K-10'])
  })

  it('knows nothing when a named field is not in the answer: not read, cut, or a cut list of names', () => {
    expect(names('content.title of K-1, content.fit of K-1')).toBeUndefined()
    expect(names('content.title of K-1, content.descr')).toBeUndefined()
    expect(names('')).toBeUndefined()
    expect(names(null)).toBeUndefined()
  })

  it('knows nothing about a version that was made in another way, or is not read', () => {
    expect(names('content.title of K-1', { action: 'listing.edited' })).toBeUndefined()
    expect(names('content.title of K-1', { occurred_at: '2026-12-20T18:00:09Z' })).toBeUndefined()
    expect(names('content.title of K-1', {}, 'v9')).toBeUndefined()
    expect(names('content.title of K-1', {}, null)).toBeUndefined()
  })
})

describe('outcomeOf: "fixed" only after a newer read that shows both sides equal', () => {
  const run = (a: SentAnswer, reason = 'content.title of A') => outcomeOf(a, askedAgain(a, a.listing_version_id, [event(reason)], versions), 'Amazon')
  const same = field('content.title', 'same')

  it('is fixed when every field that went out again is the same now, with the time of that read', () => {
    const got = run(answer([item('A', [same, field('content.description', 'different')])]))
    expect(got).toMatchObject({ kind: 'fixed' })
    expect(got!.line).toMatch(/^Fixed, seen at 24 Dec( 2026)?, 09:30\. Amazon shows your version of title\.$/)
  })

  it.each(['different', 'missing_on_amazon'])('is not fixed while it is %s there', (result) => {
    expect(run(answer([item('A', [field('content.title', result)])]))).toEqual({ kind: 'still', line: 'Your version went out again, but Amazon still shows something else for title.' })
  })

  it('is not fixed when one of two fields is', () => {
    const a = answer([item('A', [same, field('content.description', 'different')])])
    expect(run(a, 'content.title of A, content.description of A')).toMatchObject({ kind: 'still', line: expect.stringContaining('for description.') })
  })

  it.each<[string, SentAnswer]>([
    ['the marketplace still works on it', answer([], { state: 'waiting' })],
    ['a copy still waits for approval', answer([item('A', [same])], { resend: { state: 'waiting_for_approval', listing_version_id: 'v3' } })],
    ['the read is from before the send', answer([item('A', [same], '2026-12-20T18:39:00Z')])],
    ['the item was not read since', answer([item('A', [], null)])],
    ['Kuinn cannot tell', answer([item('A', [field('content.title', 'not_known')])])],
    ['the time of the send is not known', answer([item('A', [same])], { sent_at: null })],
  ])('says nothing when %s', (_name, a) => {
    expect(run(a)).toBeNull()
  })

  it('says nothing about a version that was not a send again', () => {
    expect(outcomeOf(answer([item('A', [same])]), null, 'Amazon')).toBeNull()
  })
})

describe('whoCanLine', () => {
  it('names who can do what this person may not', () => {
    expect(whoCanLine({ send: true, keep: true }, { send: true, keep: true }, 'Amazon')).toBeNull()
    expect(whoCanLine({ send: true, keep: true }, { send: false, keep: true }, 'Amazon')).toBe('An owner or operator can send your version again.')
    expect(whoCanLine({ send: true, keep: true }, { send: true, keep: false }, 'Amazon')).toBe('An owner or reviewer can keep Amazon’s version.')
    expect(whoCanLine({ send: true, keep: true }, { send: false, keep: false }, 'Amazon')).toBe('An owner or operator can send your version again. An owner or reviewer can keep Amazon’s version.')
    expect(whoCanLine({ send: false, keep: true }, { send: false, keep: true }, 'Amazon')).toBeNull()
  })
})

describe('answerRefusal: the server’s words and a next step', () => {
  const conflict = (cause: string, message = 'Say why. Do this.') => new ApiError({ type: 'INVALID_STATUS_TRANSITION', status: 409, message, details: [{ loc: ['listing', cause], msg: message }] })

  it.each([
    ['unsent_change', 'open'],
    ['not_published', 'open'],
    ['resend_waiting', 'open'],
    ['resend_not_sent', 'open'],
    ['product_changed', 'edit'],
    ['not_sendable', 'edit'],
    ['in_review', 'reload'],
    ['not_read', 'reload'],
    ['not_compared', 'reload'],
    ['stopped', 'reload'],
    ['a_new_cause', 'reload'],
  ])('%s', (cause, next) => {
    expect(answerRefusal(conflict(cause))).toEqual({ text: 'Say why. Do this.', next, again: false })
  })

  it('a difference that moved is shown again', () => {
    expect(answerRefusal(new ApiError({ type: 'STALE_VERSION', status: 409, message: 'It has changed. Open it again, then choose.' }))).toEqual({ text: 'It has changed. Open it again, then choose.', next: 'reload', again: false })
  })

  it('today’s checks stop it: the words are in the detail', () => {
    const e = new ApiError({ type: 'VALIDATION_FAILED', status: 422, message: 'Request validation failed.', details: [{ loc: ['body', 'listing'], msg: 'Today\'s checks stop this version. Edit the listing.' }] })
    expect(answerRefusal(e)).toEqual({ text: 'Today\'s checks stop this version. Edit the listing.', next: 'edit', again: false })
  })

  it.each([
    // Also the answer while a sent Listing Health fix is still checked: a reload shows the same card for days.
    ['LISTING_BUSY', 'Kuinn is still working on this listing, or still checking the last fix it sent. That check can take up to 3 days. You can wait, or edit the listing.', 'edit'],
    ['LISTING_PAUSED', 'The listing is paused.', 'open'],
    ['LISTING_ARCHIVED', 'The listing is archived.', 'open'],
  ] as const)('%s has no sentence of the server, so it has ours', (type, text, next) => {
    expect(answerRefusal(new ApiError({ type, status: 409, message: 'The request conflicts with the current state.' }))).toEqual({ text, next, again: false })
  })

  it('a lost answer can be tried again, and says that this is safe', () => {
    for (const e of [networkError(), new ApiError({ type: 'INTERNAL_ERROR', status: 500, message: 'Internal server error.' })])
      expect(answerRefusal(e)).toEqual({ text: 'Kuinn’s answer did not come through. Try again: it is asked only once.', next: null, again: true })
  })
})
