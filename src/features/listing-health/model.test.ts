import { describe, expect, it } from 'vitest'
import { ApiError } from '@/api/errors'
import type { ListingStatus } from '@/features/listings/model'
import { pollDelay } from './api'
import {
  calmRefusal,
  checkName,
  dataAsOf,
  eventText,
  fixStepView,
  fixUnavailable,
  healthSentence,
  earlierStops,
  latestRound,
  noChangeView,
  checkReasons,
  outcomeLine,
  outcomeMeta,
  scanFailure,
  scanForListing,
  scannedText,
  scanReason,
  scoreChangeText,
  skipReason,
  SNAPSHOT_ORIGIN,
  snapshotOrigin,
  valueAt,
  valueText,
  type HealthFixEvent,
} from './model'

const ev = (over: Partial<HealthFixEvent>): HealthFixEvent => ({
  id: `e${over.seq ?? 0}`,
  fix_id: 'f1',
  listing_id: 'l1',
  seq: 0,
  kind: 'state',
  created_at: '2026-12-09T10:00:00Z',
  ...over,
}) as HealthFixEvent

describe('scanForListing', () => {
  const scans = [
    { id: 's4', status: 'failed' as const, listing_version_id: 'v2' },
    { id: 's3', status: 'succeeded' as const, listing_version_id: null, snapshot_id: 'n1' },
    { id: 's2', status: 'succeeded' as const, listing_version_id: 'v1' },
    { id: 's1', status: 'succeeded' as const, listing_version_id: 'v2' },
  ]
  const at = (current_version_id: string | null, status: ListingStatus = 'validated') => scanForListing(scans, { current_version_id, status })?.id
  it('picks the newest finished scan of a draft, keeping the server order', () => {
    expect(at('v2')).toBe('s1')
    expect(at('v9')).toBe('s3')
    expect(at(null)).toBe('s3')
    expect(scanForListing(scans, undefined)?.id).toBe('s3')
    expect(scanForListing([], { current_version_id: 'v1', status: 'validated' })).toBeNull()
  })
  it('once published, a newer scan of the marketplace listing wins over the older scan of its draft', () => {
    expect(at('v2', 'published')).toBe('s3')
    expect(at('v2', 'needs_review')).toBe('s1') // edited after publishing: the draft is what is reviewed
    expect(scanForListing([...scans].reverse(), { current_version_id: 'v2', status: 'published' })?.id).toBe('s1')
  })
  it('after a reviewer turns a fix down, a new scan of the live listing is not hidden behind the rejected version’s', () => {
    const pick = (status_reason: string) => scanForListing(scans, { current_version_id: 'v2', status: 'blocked', status_reason })?.id
    expect(pick('rejected')).toBe('s3')
    expect(pick('validation_errors')).toBe('s1')
  })
})

describe('fixStepView', () => {
  it('walks the change states', () => {
    expect(fixStepView({ state: 'proposed' })).toMatchObject({ current: 0, done: [false, false, false, false, false], next: 'Kuinn is checking the fix…' })
    expect(fixStepView({ state: 'validated' })).toMatchObject({ current: 1, done: [true, false, false, false, false] })
    expect(fixStepView({ state: 'validated' }).next).toContain('Review screen')
    expect(fixStepView({ state: 'verified_live' })).toMatchObject({ current: 5, done: [true, true, true, true, true], next: 'Live: the marketplace shows the fix.' })
  })
  it('says why a fix stopped', () => {
    // Unknown cause while the events are unread: neutral words, never a guess.
    expect(fixStepView({ state: 'rejected' }).stopped).toBe('This fix was stopped and will not go out.')
    const failedRound = [{ kind: 'validation' as const, passed: false, seq: 2, to_state: null }]
    expect(fixStepView({ state: 'rejected' }, failedRound)).toMatchObject({ stoppedAt: 1, done: [true, false, false, false, false] })
    expect(fixStepView({ state: 'rejected' }, failedRound).stopped).toContain('did not pass its safety checks')
    // Passed its checks, then a reviewer rejected it: Checked is done, it stopped at Approved.
    const reviewed = [
      { kind: 'validation' as const, passed: true, seq: 2, to_state: null },
      { kind: 'state' as const, to_state: 'validated' as const, passed: null, seq: 3 },
      { kind: 'feedback' as const, to_state: null, passed: null, seq: 4 },
    ]
    expect(fixStepView({ state: 'rejected' }, reviewed)).toMatchObject({ stoppedAt: 2, done: [true, true, false, false, false] })
    expect(fixStepView({ state: 'rejected' }, reviewed).stopped).toContain('A reviewer rejected')
    expect(fixStepView({ state: 'verify_failed', verify_failed_reason: 'not_live' }).stoppedAt).toBe(4)
    // A passed round proves Checked even with no state event for it; no feedback names all causes.
    const passedOnly = [{ kind: 'validation' as const, passed: true, seq: 1, to_state: null }]
    expect(fixStepView({ state: 'rejected' }, passedOnly)).toMatchObject({ stoppedAt: 2, done: [true, true, false, false, false] })
    expect(fixStepView({ state: 'rejected' }, passedOnly).stopped).toContain('a reviewer turned it down, the listing changed')
    expect(fixStepView({ state: 'verify_failed', verify_failed_reason: 'not_live' }).stopped).toContain('Inbox warning')
    expect(fixStepView({ state: 'verify_failed', verify_failed_reason: 'superseded' }).stopped).toContain('newer change')
    // A missing or new reason names no Inbox warning it can't vouch for.
    for (const reason of [null, 'brand_new_reason' as never]) {
      const v = fixStepView({ state: 'verify_failed', verify_failed_reason: reason })
      expect(v.stopped).toBe('Kuinn could not confirm the fix live on the marketplace.')
      expect(v.stoppedAt).toBe(4)
    }
  })
})

describe('latestRound', () => {
  it('returns the newest round with all four checks in order, unnamed ones as not run', () => {
    const r = latestRound([
      ev({ seq: 1, kind: 'request' }),
      ev({ seq: 2, kind: 'validation', round: 1, passed: false, checks: [{ check: 'deterministic', outcome: 'failed', reasons: ['Banned term "best"'] }] }),
      ev({
        seq: 3,
        kind: 'validation',
        round: 2,
        passed: true,
        checks: [
          { check: 'regression', outcome: 'passed', reasons: [] },
          { check: 'deterministic', outcome: 'passed', reasons: [] },
          { check: 'marketplace', outcome: 'not_validated', reasons: [] },
        ],
      }),
    ])
    expect(r?.round).toBe(2)
    expect(r?.passed).toBe(true)
    expect(r?.checks.map((c) => [c.check, c.outcome])).toEqual([
      ['deterministic', 'passed'],
      ['marketplace', 'not_validated'],
      ['rescore', 'not_run'],
      ['regression', 'passed'],
    ])
  })
  it('is null without a validation event', () => {
    expect(latestRound([ev({ kind: 'request' })])).toBeNull()
    expect(latestRound(undefined)).toBeNull()
  })
})

describe('how old a report is', () => {
  const now = new Date('2026-12-20T12:00:00')
  it('names the day it was scanned, and today as today', () => {
    expect(scannedText({ created_at: '2026-12-09T09:00:00', finished_at: '2026-12-09T10:00:00' }, now)).toBe('Scanned 9 Dec, 10:00')
    expect(scannedText({ created_at: '2026-12-20T10:00:00', finished_at: null }, now)).toBe('Scanned today, 10:00')
    expect(scannedText({ created_at: 'x' }, now)).toBeNull()
  })
  it('dates the data once it is over 7 days old when read, not only when scanned', () => {
    const report = (fetched_at: string | null, data_as_of: string | null = null) =>
      ({ data_as_of, listing_ref: { source: 'live_snapshot', marketplace: 'amazon', fetched_at } }) as Parameters<typeof dataAsOf>[0]
    expect(dataAsOf(report('2026-12-13T12:00:00'), now)).toBeNull()
    expect(dataAsOf(report('2026-12-13T11:59:00'), now)).toBe('2026-12-13T11:59:00')
    expect(dataAsOf(report('2026-12-13T11:59:00', '2026-12-01T00:00:00'), now)).toBe('2026-12-01T00:00:00')
    expect(dataAsOf(report(null), now)).toBeNull()
  })
})

describe('scoreChangeText', () => {
  it('words the server’s number, and says nothing without one', () => {
    expect(scoreChangeText(8)).toBe('Up 8 since the last scan')
    expect(scoreChangeText(-3)).toBe('Down 3 since the last scan')
    expect(scoreChangeText(0)).toBe('Same score as the last scan')
    expect(scoreChangeText(null)).toBeNull()
    expect(scoreChangeText(undefined)).toBeNull()
  })
})

describe('a fix Kuinn stopped itself', () => {
  const state = { state: 'rejected' as const, verify_failed_reason: null }
  const feedback = (reason_code: string, note: string | null = null) => ev({ seq: 3, kind: 'feedback', reason_code, note })
  const round = (passed: boolean) => ev({ seq: 2, kind: 'validation', round: 1, passed })
  const why = (...events: HealthFixEvent[]) => fixStepView(state, events).stopped

  it('says the listing changed, never that a reviewer rejected it', () => {
    expect(why(round(true), feedback('superseded'))).toBe('The listing changed after Kuinn wrote this fix, so the fix was stopped.')
  })
  it('says Kuinn could not finish it, unless its safety checks failed first (the better reason)', () => {
    expect(why(feedback('job_failed'))).toBe('Kuinn could not finish this fix. You can ask for it again.')
    // With the job's own reason, the line never invites a retry that would be refused.
    expect(why(feedback('job_failed', 'The daily AI budget is used up.'))).toBe('The daily AI budget is used up.')
    expect(why(round(false), feedback('job_failed'))).toContain('did not pass its safety checks')
  })
  it('keeps a reviewer’s reject, with any other code or none', () => {
    expect(why(round(true), feedback('poor_quality', 'Too long'))).toBe('A reviewer rejected this fix.')
    expect(why(round(true), ev({ seq: 3, kind: 'feedback' }))).toBe('A reviewer rejected this fix.')
  })
  it('never shows its note as a person’s feedback in the history', () => {
    expect(eventText(feedback('job_failed', 'The daily AI budget is used up.'))).toBe('Stopped: The daily AI budget is used up.')
    expect(eventText(feedback('superseded'))).toBe('The listing changed after Kuinn wrote this fix, so the fix was stopped.')
  })
})

describe('outcomeLine: why a fix is not checked with the marketplace', () => {
  const line = (...reasons: string[]) => outcomeLine({ outcome: 'not_validated', reasons })
  it('says the check was skipped when the listing already had a problem, never that there is no test check', () => {
    const text = line('Already on the listing, not changed by this fix: facts.identifier: A barcode is needed.')
    expect(text).toBe('The marketplace check was skipped. These problems were there before this fix:')
    expect(text).not.toContain('test check')
  })
  it('reads the API’s newer sentences the same way, and says each thing once', () => {
    const before = ['Already there before this fix. Barcode: a barcode is needed.', 'Already there before this fix. Brand name: not approved.']
    expect(line(...before)).toBe('The marketplace check was skipped. These problems were there before this fix:')
    expect(checkReasons({ outcome: 'not_validated', reasons: before })).toEqual(['Barcode: a barcode is needed.', 'Brand name: not approved.'])
    expect(checkReasons({ outcome: 'not_validated', reasons: ['Already on the listing, not changed by this fix: A barcode is needed.'] })).toEqual(['A barcode is needed.'])
    // The line above already says that it was not checked.
    expect(line('The marketplace did not test this fix.')).toBe('The marketplace did not check this fix.')
    expect(checkReasons({ outcome: 'not_validated', reasons: ['The marketplace did not test this fix.'] })).toEqual([])
    expect(checkReasons({ outcome: 'failed', reasons: ['Title: too long.'] })).toEqual(['Title: too long.'])
  })
  it('never says a new problem was there before the fix', () => {
    const mixed = ['Already there before this fix. Barcode: a barcode is needed.', 'Title: too long.']
    expect(line(...mixed)).toBe('The marketplace check was skipped, because this listing had a problem before this fix.')
    expect(checkReasons({ outcome: 'not_validated', reasons: mixed })).toEqual(mixed)
  })
  it('says there is no test check only with no reason or that reason', () => {
    expect(line()).toContain('no test check')
    expect(line('This marketplace has no validation dry run; the version is not marketplace-validated.')).toContain('no test check')
  })
  it('claims no cause for another reason, which is printed below it', () => {
    expect(line('Connect the Amazon account to run this check.')).toBe('The marketplace did not check this fix.')
  })
  it('keeps the other outcomes as they are', () => {
    expect(outcomeLine({ outcome: 'passed', reasons: [] })).toBeUndefined()
    expect(outcomeLine({ outcome: 'not_run', reasons: [] })).toContain('an earlier check failed')
  })
})

describe('scanFailure', () => {
  it('gives the reason and the next step for each code a scan can fail with', () => {
    expect(scanFailure('BUDGET_EXCEEDED')).toContain('resets at 5:30 am IST')
    expect(scanFailure('CATEGORY_NOT_MAPPED')).toContain('Check the category')
    expect(scanFailure('JOB_TIMEOUT')).toContain('Scan again')
    expect(scanFailure('AI_CREDIT_EXHAUSTED')).toContain('AI is paused')
    expect(scanFailure('AI_PROVIDER_KEY_INVALID')).toBe(scanFailure('AI_CREDIT_EXHAUSTED'))
  })
  it('claims nothing for a code it does not know', () => {
    for (const code of ['INTERNAL_ERROR', 'BRAND_NEW', 'toString', null, undefined]) expect(scanFailure(code)).toBeNull()
  })
})

describe('earlierStops', () => {
  const failedRound = (seq: number, round: number, check: 'deterministic' | 'rescore' | 'regression', reasons: string[]) =>
    ev({
      seq,
      kind: 'validation',
      round,
      passed: false,
      checks: [
        { check: 'marketplace', outcome: 'passed', reasons: [] },
        { check, outcome: 'failed', reasons },
      ],
    })
  it('gives the reasons of the rounds before the newest one, oldest first', () => {
    const repeated = 'Kuinn proposed the same changes as a round that already failed.'
    expect(
      earlierStops([
        failedRound(4, 3, 'deterministic', [repeated]),
        failedRound(3, 2, 'rescore', ['S01: the fix did not resolve or improve the issue.']),
        failedRound(2, 1, 'regression', ['T01 dropped by 12 points.']),
        ev({ seq: 1, kind: 'request' }),
      ]),
    ).toEqual([
      { round: 1, check: 'regression', reasons: ['T01 dropped by 12 points.'] },
      { round: 2, check: 'rescore', reasons: ['S01: the fix did not resolve or improve the issue.'] },
    ])
  })
  it('is empty for one round, no rounds, or a round with no reasons', () => {
    expect(earlierStops([failedRound(1, 1, 'rescore', ['x'])])).toEqual([])
    expect(earlierStops(undefined)).toEqual([])
    expect(earlierStops([failedRound(1, 1, 'rescore', []), failedRound(2, 2, 'rescore', ['x'])])).toEqual([])
  })
})

describe('eventText', () => {
  it('words every event kind', () => {
    expect(eventText(ev({ kind: 'state', to_state: 'validated' }))).toBe('Passed its checks')
    expect(eventText(ev({ kind: 'request' }))).toBe('Fix with Kuinn was asked for')
    expect(eventText(ev({ kind: 'validation', round: 1, passed: false }))).toBe('Safety checks, try 1: did not pass')
    expect(eventText(ev({ kind: 'seller_edit', changed_paths: ['content.title'] }))).toBe('Edited by a person (1 field)')
    expect(eventText(ev({ kind: 'feedback', note: 'Too long' }))).toBe('Feedback: Too long')
  })
})

describe('valueAt / valueText', () => {
  const listing = { content: { title: 'Kurta', bullets: ['A', 'B'] }, attributes: { material: { value: 'Cotton' } } }
  it('reads a field by its path', () => {
    expect(valueText(valueAt(listing, 'content.title'))).toBe('Kurta')
    expect(valueText(valueAt(listing, 'content.bullets[1]'))).toBe('B')
    expect(valueText(valueAt(listing, 'content.bullets'))).toBe('A\nB')
    expect(valueText(valueAt(listing, 'attributes.material'))).toBe('Cotton')
    expect(valueText(valueAt(listing, 'attributes.colour'))).toBe('—')
  })
})

describe('pollDelay', () => {
  const err = (status: number, retryAfter: number | null = null) =>
    new ApiError({ type: status === 429 ? 'RATE_LIMITED' : 'NOT_FOUND', status, message: 'm', retryAfter })
  it('backs off like a job, waits Retry-After on 429 and stops on 404, 403 and 501', () => {
    expect(pollDelay(null, 0, 5_000)).toBe(1_000)
    expect(pollDelay(null, 0, 30_000)).toBe(2_000)
    expect(pollDelay(null, 0, 90_000)).toBe(5_000)
    expect(pollDelay(err(429, 7), 0, 1)).toBe(7_000)
    expect(pollDelay(err(404), 0, 1)).toBe(false)
    expect(pollDelay(err(403), 0, 1)).toBe(false)
    expect(pollDelay(err(501), 0, 1)).toBe(false)
  })
})

describe('fix refusals are keyed on the error type, never the status alone', () => {
  const e = (status: number, type: string, message = 'm', details: { loc: (string | number)[]; msg: string; type: string }[] = []) =>
    new ApiError({ type: type as ApiError['type'], status, message, details })
  it('501 NOT_IMPLEMENTED is Listing Health off; 409 NOT_IMPLEMENTED is fixes not available yet', () => {
    expect(fixUnavailable(e(501, 'NOT_IMPLEMENTED'))).toBe('off')
    expect(fixUnavailable(e(409, 'NOT_IMPLEMENTED', 'Fixes are not available yet.'))).toBe('not-yet')
    expect(calmRefusal(e(409, 'NOT_IMPLEMENTED'))).toBeNull()
  })
  it('other 409 types are their own states, not "not available"', () => {
    expect(fixUnavailable(e(409, 'STALE_VERSION'))).toBeNull()
    expect(fixUnavailable(e(409, 'LISTING_BUSY'))).toBeNull()
    expect(calmRefusal(e(409, 'STALE_VERSION'))?.testId).toBe('fix-stale')
    expect(calmRefusal(e(409, 'LISTING_BUSY'))?.testId).toBe('fix-busy')
    expect(calmRefusal(e(409, 'IDEMPOTENCY_KEY_REUSED'))).toBeNull()
    // An edit that is not published yet is its own state: waiting or scanning again does not help.
    const edit = calmRefusal(e(409, 'INVALID_STATUS_TRANSITION', 'm', [{ loc: ['listing', 'unpublished_edit'], msg: 'm', type: 'conflict' }]))
    expect(edit?.testId).toBe('fix-unpublished-edit')
    expect(edit?.line).toContain('is not sent yet. Send it')
    expect(calmRefusal(e(409, 'INVALID_STATUS_TRANSITION'))?.testId).toBe('fix-listing-state')
    expect(fixUnavailable(new Error('x'))).toBeNull()
  })
  it('the 422 is "nothing to fix" only at issue_keys', () => {
    const at = (loc: string[]) => [{ loc, msg: 'x', type: 'x' }]
    expect(calmRefusal(e(422, 'VALIDATION_FAILED', 'm', at(['body', 'issue_keys'])))?.testId).toBe('fix-nothing')
    expect(calmRefusal(e(422, 'VALIDATION_FAILED', 'Nothing in this report can be fixed.'))?.testId).toBe('fix-nothing')
    expect(calmRefusal(e(422, 'VALIDATION_FAILED', 'm', at(['body', 'other'])))).toBeNull()
  })
})

describe('values added on 10 Dec and values this build does not know', () => {
  it('words the scan_refresh snapshot origin, and every known one', () => {
    expect(snapshotOrigin('scan_refresh')).toBe('Read for a scan')
    for (const o of Object.keys(SNAPSHOT_ORIGIN)) expect(snapshotOrigin(o).length).toBeGreaterThan(0)
    expect(snapshotOrigin('brand_new_origin')).toBe('Read from the marketplace')
    expect(snapshotOrigin(null)).toBe('Read from the marketplace')
  })

  it('falls back for an unknown scan reason, check, outcome and skip reason', () => {
    expect(scanReason('manual')).toBe('Scanned on request')
    expect(scanReason('brand_new_reason')).toBe('Scan')
    expect(checkName('brand_new_check')).toBe('brand_new_check')
    expect(outcomeMeta('brand_new_outcome')).toMatchObject({ tone: 'neutral' })
    expect(skipReason('brand_new_reason')).toBe('Left out of this fix')
  })

  it('words an unknown event kind and fix state without crashing', () => {
    expect(eventText({ kind: 'brand_new_kind' as never })).toBe('Updated')
    expect(eventText({ kind: 'state', to_state: 'brand_new_state' as never })).toBe('State changed')
    const v = fixStepView({ state: 'brand_new_state' as never, verify_failed_reason: null })
    expect(v.done.every((d) => !d)).toBe(true)
    expect(v.stoppedAt).toBeNull()
    expect(v.next).toContain('Refresh')
  })
})

describe('noChangeView: the fix list and the fix panel say the same thing', () => {
  it('is null for a graded, fully measured report (the plain "No change needed")', () => {
    expect(noChangeView(null, false)).toBeNull()
  })

  it('names compliance as the reason, never "too little", when only compliance is unmeasured', () => {
    const v = noChangeView('compliance', true)!
    expect(v.title).toBe('Not graded yet')
    expect(v.head).not.toContain('too little')
    expect(v.head).toContain('does not grade this listing yet')
    // Said once: the panel has nothing to add.
    expect(v.panel).toBeNull()
  })

  it('says too little was checked on a thin scan, whatever compliance says', () => {
    expect(noChangeView('coverage', true)!.testId).toBe('fix-thin-data')
    expect(noChangeView('coverage', false)!.head).toContain('too little')
  })

  it('says "not a full pass" when compliance is unmeasured under a real band', () => {
    const v = noChangeView(null, true)!
    expect(v.title).toBe('No text change needed')
    expect(v.head).toBe('Kuinn found no important text problem. The marketplace status and rules are not checked yet, so this is not a full pass.')
    expect(v.panel).toBeNull()
  })
})

describe('healthSentence', () => {
  const base = { past: false, critical: false, issues: [], quiet: null, complianceState: 'clear' }
  const of = (over: Partial<Parameters<typeof healthSentence>[0]>) => healthSentence({ ...base, ...over })?.text ?? null

  it('counts what reaches Medium, and calls a clean report done only when it is', () => {
    expect(of({ issues: [{ severity: 'high' }, { severity: 'medium' }, { severity: 'low' }] })).toBe('2 things to fix.')
    expect(of({ issues: [{ severity: 'medium' }] })).toBe('1 thing to fix.')
    expect(of({ issues: [{ severity: 'low' }] })).toBe('No change needed.')
    expect(of({ complianceState: 'issues' })).toBe('No text change needed. Check the status and rule problems on this page.')
    expect(of({ quiet: noChangeView('coverage', true), complianceState: 'unknown' })).toBe('Nothing to fix yet.')
    expect(of({ quiet: noChangeView('compliance', true), complianceState: 'unknown' })).toBe('Not graded yet.')
  })

  it('stays quiet on a Critical or a past report', () => {
    expect(of({ critical: true, issues: [{ severity: 'critical' }] })).toBeNull()
    expect(of({ past: true, issues: [{ severity: 'medium' }] })).toBeNull()
  })
})
