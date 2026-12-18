import { describe, expect, it } from 'vitest'
import { ApiError } from '@/api/errors'
import { checkWords, CLOSED_TEXT, PROMPT_LINE, sendRefusal, waitText, WORDS_MAX } from './model'

const err = (status: number, retryAfter: number | null = null) => new ApiError({ type: 'RATE_LIMITED', status, message: 'x', retryAfter })
const describe_ = () => 'Something went wrong.'

describe('W3C-43 category request words', () => {
  it('sends the words as the backend stores them: NFC and trimmed', () => {
    expect(checkWords('  Nehru jackets  ')).toEqual({ ok: true, words: 'Nehru jackets' })
    // "é" typed as e + combining accent becomes one character.
    expect(checkWords('Café aprons')).toEqual({ ok: true, words: 'Café aprons' })
    expect(checkWords('   ')).toEqual({ ok: false, message: null })
  })

  it('counts characters, not UTF-16 units, up to the backend’s 120', () => {
    expect(WORDS_MAX).toBe(120)
    expect(checkWords('क'.repeat(120)).ok).toBe(true)
    expect(checkWords('😀'.repeat(120)).ok).toBe(true)
    expect(checkWords('a'.repeat(121))).toEqual({ ok: false, message: 'Keep it to 120 characters. This is 121.' })
  })

  it('refuses a second line, a tab or an invisible format character', () => {
    for (const bad of ['Nehru\njackets', 'Nehru\tjackets', 'Nehru​jackets', 'Nehru jackets']) expect(checkWords(bad)).toEqual({ ok: false, message: 'Use letters, numbers and spaces on one line.' })
  })

  it('says the words never reach an AI prompt', () => {
    expect(PROMPT_LINE).toBe('We read these to choose the next categories. What you type here is never used in AI prompts.')
  })
})

describe('W3C-43 refusals', () => {
  it('reads 501 and 404 as a calm "not open" and hides the input', () => {
    expect(sendRefusal(err(501), describe_)).toEqual({ kind: 'closed', message: CLOSED_TEXT })
    expect(sendRefusal(err(404), describe_)).toEqual({ kind: 'closed', message: CLOSED_TEXT })
  })

  it('reads a 404 for a request that named a product as that product, and keeps the input', () => {
    expect(sendRefusal(err(404), describe_, { withProduct: true })).toEqual({ kind: 'failed', message: 'That product isn’t in your catalog any more, so this wasn’t saved.' })
    expect(sendRefusal(err(501), describe_, { withProduct: true }).kind).toBe('closed')
  })

  it('reads 429 with its Retry-After in hours or minutes, never raw seconds', () => {
    expect(sendRefusal(err(429, 5 * 3600 + 100), describe_)).toEqual({ kind: 'wait', message: 'You’ve sent the most requests for today. Try again in about 5 hours.' })
    expect(sendRefusal(err(429, 30), describe_)).toEqual({ kind: 'wait', message: 'Too many requests just now. Try again in a minute.' })
    expect(sendRefusal(err(429), describe_).message).toBe('You’ve sent the most requests for today. Try again later today.')
    expect(waitText(null)).toBe('later today')
    expect(waitText(30)).toBe('in a minute')
    expect(waitText(20 * 60)).toBe('in about 20 minutes')
    expect(waitText(3600)).toBe('in about an hour')
  })

  it('asks for a resend after a 409 and names anything else plainly', () => {
    expect(sendRefusal(err(409), describe_).kind).toBe('again')
    expect(sendRefusal(err(422), describe_)).toEqual({ kind: 'failed', message: 'Use letters, numbers and spaces on one line, up to 120 characters.' })
    expect(sendRefusal(new Error('boom'), describe_)).toEqual({ kind: 'failed', message: 'Something went wrong.' })
  })
})
