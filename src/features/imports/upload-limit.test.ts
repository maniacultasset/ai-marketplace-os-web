import { describe, expect, it } from 'vitest'
import { uploadLimitMessage } from './upload-limit'

describe('uploadLimitMessage', () => {
  it('names the two-upload limit even when the backend sends a retry time', () => {
    expect(uploadLimitMessage(30)).toBe(
      'Kuinn runs two uploads at a time. Wait for one to finish. If none is running, try again in 30 seconds.',
    )
  })
  it('counts one second as one', () => {
    expect(uploadLimitMessage(1)).toMatch(/try again in 1 second\.$/)
  })
  it('gives no number when none was sent', () => {
    expect(uploadLimitMessage(null)).toContain('try again shortly')
  })
})
