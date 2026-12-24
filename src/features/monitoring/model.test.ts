import { describe, expect, it } from 'vitest'
import { alertSeverity, canAcknowledge, EVENT_LABEL, eventCode, eventDetail, eventLabel, lifecycleMeta, lifecycleSteps, openAlertsView } from './model'

describe('monitoring model', () => {
  it('words every lifecycle with a glyph, and an unknown one plainly', () => {
    expect(lifecycleMeta('open')).toMatchObject({ label: 'Open', glyph: '▲' })
    expect(lifecycleMeta('acknowledged').line).toContain('fresh read of the marketplace')
    expect(lifecycleMeta('resolved').label).toBe('Resolved')
    expect(lifecycleMeta('dismissed').label).toBe('Dismissed')
    expect(lifecycleMeta('later').label).toBe('Updated')
    expect(alertSeverity('error').label).toBe('Needs fixing')
    expect(alertSeverity('warning').label).toBe('Worth a look')
  })

  it('offers Mark as seen only on an open alert', () => {
    expect(canAcknowledge({ lifecycle: 'open' })).toBe(true)
    expect(canAcknowledge({ lifecycle: 'acknowledged' })).toBe(false)
    expect(canAcknowledge({ lifecycle: 'resolved' })).toBe(false)
    expect(canAcknowledge({ lifecycle: 'dismissed' })).toBe(false)
  })

  it('places the lifecycle on its three steps', () => {
    expect(lifecycleSteps({ lifecycle: 'acknowledged' }).map((s) => [s.reached, s.current])).toEqual([
      [true, false],
      [true, true],
      [false, false],
    ])
    expect(lifecycleSteps({ lifecycle: 'dismissed' }).some((s) => s.reached || s.current)).toBe(false)
  })

  it('has a plain label for every kind the backend emits, and a generic one for others', () => {
    const kinds = ['suppressed', 'unsuppressed', 'buyable_lost', 'status_change', 'marketplace_error', 'content_drift', 'content_published', 'content_changed', 'price_change', 'score_drop']
    expect(Object.keys(EVENT_LABEL).sort()).toEqual([...kinds].sort())
    for (const k of kinds) expect(eventLabel(k)).not.toBe(eventLabel('something_new'))
    expect(eventLabel('something_new')).toBe('Something changed on the marketplace')
  })

  it('reads the detail values as given, never computing them', () => {
    expect(eventDetail({ kind: 'price_change', detail: { from: '499.00', to: '549.00' } })).toBe('Was 499.00, now 549.00.')
    expect(eventDetail({ kind: 'status_change', detail: { from: ['BUYABLE', 'DISCOVERABLE'], to: ['DISCOVERABLE'] } })).toBe('Before: can be bought, shows in search. Now: shows in search.')
    expect(eventDetail({ kind: 'buyable_lost', detail: { from: ['BUYABLE'], to: [] } })).toBe('Before: can be bought. Now: neither.')
    expect(eventDetail({ kind: 'status_change', detail: { from: [], to: ['NEW_TOKEN'] } })).toBe('Before: neither. Now: a status Kuinn does not know yet.')
    expect(eventDetail({ kind: 'content_drift', detail: { paths: ['content.title', 'content.bullets'] } })).toBe('2 fields changed.')
    expect(eventDetail({ kind: 'score_drop', detail: { score: '61.5', baseline: '74.0' } })).toBe('Now 61.5, was 74.0.')
    expect(eventDetail({ kind: 'marketplace_error', detail: { raw_code: '8541', error_code: null } })).toBe('Check this listing on the marketplace to see why.')
    expect(eventCode({ kind: 'marketplace_error', detail: { raw_code: '8541', error_code: null } })).toBe('8541')
    expect(eventCode({ kind: 'marketplace_error', detail: { raw_code: null, error_code: 'UNKNOWN' } })).toBe('UNKNOWN')
    expect(eventCode({ kind: 'price_change', detail: { raw_code: '1' } })).toBeNull()
    expect(eventDetail({ kind: 'suppressed', detail: { first: true } })).toContain('first time')
    expect(eventDetail({ kind: 'price_change', detail: {} })).toBeNull()
    expect(eventDetail({ kind: 'mystery', detail: { a: 1 } })).toBeNull()
  })
})

describe('openAlertsView (Home row)', () => {
  it('zero reads as no open alerts, with no number', () => {
    expect(openAlertsView({ n: 0, more: false })).toEqual({ value: null, caption: 'No open alerts', attention: false })
  })
  it('one and many', () => {
    expect(openAlertsView({ n: 1, more: false }).value).toBe('1')
    expect(openAlertsView({ n: 1, more: false }).caption).toMatch(/^open alert on/)
    expect(openAlertsView({ n: 3, more: false }).caption).toMatch(/^open alerts on/)
  })
  it('formats in en-IN and marks a lower bound', () => {
    expect(openAlertsView({ n: 1234, more: false }).value).toBe('1,234')
    expect(openAlertsView({ n: 123456, more: false }).value).toBe('1,23,456')
    expect(openAlertsView({ n: 50, more: true }).value).toBe('50+')
  })
})
