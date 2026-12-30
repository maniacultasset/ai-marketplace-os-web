import { describe, expect, it } from 'vitest'
import { ApiError } from '@/api/errors'
import { adoptOff, adoptRefusal, importJobView, importOff, importRefusal, liveState, snapshotFilters, waitWords } from './model'

const err = (status: number, type: string, over: Partial<ConstructorParameters<typeof ApiError>[0]> = {}) =>
  new ApiError({ status, type: type as never, message: 'm', correlationId: 'req-1', ...over })

describe('listings on Amazon model', () => {
  it('maps the page search onto the server filters, absent meaning no filter', () => {
    expect(snapshotFilters({})).toEqual({ accountId: undefined, inKuinn: undefined, suppressed: undefined })
    expect(snapshotFilters({ kuinn: 'no', suppressed: 'yes', account: 'a1' })).toEqual({ accountId: 'a1', inKuinn: false, suppressed: true })
    expect(snapshotFilters({ kuinn: 'yes' }).inKuinn).toBe(true)
  })

  it('names how Amazon shows a listing, the suppression signal first, always with a glyph', () => {
    expect(liveState({ suppressed: true, suppressed_signal: 'listing_suppressed', statuses: ['BUYABLE'] }).label).toBe('Suppressed on Amazon')
    expect(liveState({ suppressed: true, suppressed_signal: 'search_suppressed', statuses: [] }).label).toBe('Hidden from search')
    expect(liveState({ suppressed: false, suppressed_signal: null, statuses: ['BUYABLE', 'DISCOVERABLE'] })).toMatchObject({ label: 'Live', glyph: '✓' })
    expect(liveState({ suppressed: false, suppressed_signal: null, statuses: ['BUYABLE'] }).label).toBe('Buyable, not in search')
    expect(liveState({ suppressed: false, suppressed_signal: null, statuses: [] }).label).toBe('Not buyable')
    for (const st of [['BUYABLE'], ['DISCOVERABLE'], []] as const) expect(liveState({ suppressed: false, statuses: [...st] }).glyph).toMatch(/\S/)
  })

  it('words the server wait, rounding up', () => {
    expect(waitWords(30)).toBe('a minute')
    expect(waitWords(600)).toBe('10 minutes')
    expect(waitWords(3600)).toBe('60 minutes')
    expect(waitWords(86_000)).toBe('24 hours')
    expect(waitWords(null)).toBe('a minute')
  })

  it('reads each import refusal in plain words, and a 501 as off', () => {
    expect(importRefusal(err(429, 'RATE_LIMITED', { retryAfter: 7200 }))?.line).toContain('read them again in about 2 hours')
    expect(importRefusal(err(409, 'AUTH_EXPIRED'))).toMatchObject({ testId: 'import-reconnect', link: { to: '/marketplaces' } })
    expect(importRefusal(err(404, 'NOT_FOUND'))?.testId).toBe('import-no-account')
    expect(importRefusal(err(422, 'VALIDATION_FAILED'))?.testId).toBe('import-amazon-only')
    expect(importRefusal(err(500, 'INTERNAL_ERROR'))).toBeNull()
    expect(importOff(err(501, 'NOT_IMPLEMENTED'))).toBe(true)
    expect(importOff(err(429, 'RATE_LIMITED'))).toBe(false)
  })

  it('never claims every listing was imported', () => {
    expect(importJobView({ status: 'queued' })?.working).toBe(true)
    expect(importJobView({ status: 'running' })?.working).toBe(true)
    expect(importJobView({ status: 'succeeded' })?.line).not.toMatch(/all/i)
    expect(importJobView({ status: 'partial' })?.title).toBe('Finished reading, with gaps')
    expect(importJobView({ status: 'failed', error: { error_code: 'AUTH_EXPIRED' } as never })?.line).toContain('sign in again')
    expect(importJobView(null)).toBeNull()
  })

  it('says how long to wait when Amazon refuses the account, in the words of the server', () => {
    const said = 'Amazon did not let Kuinn read this account. If you connected it in the last hour, wait 60 minutes and start again, and do not connect it again before that. If not, check in Seller Central, under Manage Your Apps, that Kuinn still has access.'
    const failed = (error_code: string, message?: string) => importJobView({ status: 'failed', error: { error_code, errors: message ? [{ message }] : [] } as never })
    expect(failed('ACCOUNT_PERMISSION_DENIED', said)).toMatchObject({ title: 'Kuinn did not finish reading', line: said, tone: 'danger', working: false })
    // No words from the server, or words of a job that are not for the seller: the usual line.
    const usual = 'Kuinn could not read your listings this time. You can start it again.'
    expect(failed('ACCOUNT_PERMISSION_DENIED')).toMatchObject({ title: 'Kuinn did not finish reading', line: usual, tone: 'danger' })
    expect(failed('ACCOUNT_PERMISSION_DENIED', '  ')?.line).toBe(usual)
    expect(failed('IMPORT_FAILED', 'The catalog import job does not name its marketplace account.')?.line).toBe(usual)
  })

  it('names every Bring into Kuinn refusal', () => {
    expect(adoptRefusal(err(409, 'STALE_VERSION'))?.testId).toBe('adopt-stale')
    expect(adoptRefusal(err(409, 'SKU_CONFLICT'))?.testId).toBe('adopt-sku-conflict')
    expect(adoptRefusal(err(422, 'CATEGORY_NOT_MAPPED'))?.testId).toBe('adopt-category')
    // One type fits several categories (jeans, trousers), none, or one that is off: the API does not tell them apart.
    const category = adoptRefusal(err(422, 'CATEGORY_NOT_MAPPED'))
    expect(category?.title).toBe('No single category fits')
    expect(category?.line).toBe(
      'This Amazon product type fits more than one Kuinn category, as with jeans and trousers, or none yet. Kuinn can’t choose for you, so it can’t bring this listing in. Change it in Seller Central for now.',
    )
    expect(adoptRefusal(err(404, 'NOT_FOUND'))?.testId).toBe('adopt-not-found')
    const standalone = adoptRefusal(err(422, 'VALIDATION_FAILED', { details: [{ loc: ['body', 'snapshot_id'], msg: 'Invalid value.' }] }))
    expect(standalone?.testId).toBe('adopt-not-standalone')
    // Three reasons the API doesn't tell apart: all three are named, none is asserted.
    expect(standalone?.line).toMatch(/variation.*not active.*SKU/)
    const text = adoptRefusal(err(422, 'VALIDATION_FAILED', { details: [{ loc: ['body', 'content', 'title'], msg: 'Invalid value.' }] }))
    expect(text).toMatchObject({ testId: 'adopt-text' })
    const bullet = adoptRefusal(err(422, 'VALIDATION_FAILED', { details: [{ loc: ['body', 'content', 'bullets', 2], msg: 'Invalid value.' }] }))
    expect(bullet?.line).toContain('Key feature 3 is missing')
    expect(text?.line).toContain('Title')
    expect(adoptRefusal(err(500, 'INTERNAL_ERROR'))).toBeNull()
    expect(adoptOff(err(501, 'NOT_IMPLEMENTED'))).toBe(true)
  })
})
