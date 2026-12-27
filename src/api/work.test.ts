import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
})
import { envelope, json, jwt } from '@/test/fake-api'
import { installBrands, signInTo, tokensFor } from '@/test/two-brands'
import { api, unwrap } from './client'
import { adoptStepUpToken, clearSession, getSession, storeTokens } from './session'
import { setStepUpHandler } from './step-up'
import { onWorkStopped, startWork } from './work'

const stopped = vi.fn()
let off = () => {}
const write = () => unwrap(api.POST('/products', { body: { sku: 'S', title: 'T' } as never }))

beforeEach(() => {
  signInTo('t1')
  stopped.mockReset()
  off = onWorkStopped(stopped)
})
afterEach(() => {
  off()
  clearSession('logout')
  vi.unstubAllGlobals()
})

describe('work of more than one request', () => {
  const step = vi.fn(async () => 'sent')
  beforeEach(() => step.mockClear())

  it('goes on in the same session, and with a new token for the same brand and person', async () => {
    const work = startWork()
    await expect(work.send(step)).resolves.toBe('sent')
    storeTokens(tokensFor('t1', 'u1', { jti: 'refreshed' }))
    adoptStepUpToken(jwt({ tid: 't1', sub: 'u1', amr: ['pwd', 'otp'] }))
    await expect(work.send(step)).resolves.toBe('sent')
    expect(work.isOver()).toBe(false)
    expect(stopped).not.toHaveBeenCalled()
  })

  it.each([
    ['another brand', () => signInTo('t2')],
    ['another person', () => signInTo('t1', 'u2')],
    ['a brand switched away and back', () => (signInTo('t2'), signInTo('t1'))],
    ['a sign out and another person', () => (clearSession('logout'), signInTo('t1', 'u2'))],
  ])('ends with %s: the next step is not sent, and it is said', async (_name, change) => {
    const work = startWork()
    change()
    await expect(work.send(step)).rejects.toMatchObject({ type: 'SESSION_CHANGED' })
    expect(step).not.toHaveBeenCalled()
    expect(stopped).toHaveBeenCalledTimes(1)
    // Work that starts now belongs to the new session.
    await expect(startWork().send(step)).resolves.toBe('sent')
  })

  it('ends with a sign out, with no message on the sign-in page', async () => {
    const work = startWork()
    clearSession('logout')
    await expect(work.send(step)).rejects.toMatchObject({ type: 'SESSION_CHANGED' })
    expect(step).not.toHaveBeenCalled()
    expect(stopped).not.toHaveBeenCalled()
  })
})

describe('one request and its replays', () => {
  it('is not sent again for the brand another tab switched to', async () => {
    // Every tab shares the stored refresh token: here it is the other tab's, for t2.
    const { lines } = installBrands(({ path }) => (path === '/auth/refresh' ? json(200, tokensFor('t2')) : envelope(401, 'UNAUTHENTICATED')))
    await expect(write()).rejects.toMatchObject({ type: 'SESSION_CHANGED' })
    expect(lines()).toEqual(['/products as t1/u1'])
    expect(getSession().tenantId).toBe('t2')
    expect(stopped).toHaveBeenCalledTimes(1)
  })

  it('is not sent again when its brand was left while it was out', async () => {
    const { lines } = installBrands(() => {
      signInTo('t2')
      return envelope(401, 'UNAUTHENTICATED')
    })
    await expect(write()).rejects.toMatchObject({ type: 'SESSION_CHANGED' })
    expect(lines()).toEqual(['/products as t1/u1'])
    // The new session is not ended by the old one's 401.
    expect(getSession()).toMatchObject({ status: 'authenticated', tenantId: 't2' })
  })

  it('is not sent again after a login code when the brand changed under the dialog', async () => {
    const unset = setStepUpHandler(async () => {
      signInTo('t2')
      return true
    })
    const { lines } = installBrands(() => envelope(403, 'MFA_STEP_UP_REQUIRED'))
    await expect(write()).rejects.toMatchObject({ type: 'SESSION_CHANGED' })
    unset()
    expect(lines()).toEqual(['/products as t1/u1'])
  })

  it('a read that is held back says nothing', async () => {
    installBrands(({ path }) => (path === '/auth/refresh' ? json(200, tokensFor('t2')) : envelope(401, 'UNAUTHENTICATED')))
    await expect(unwrap(api.GET('/auth/me'))).rejects.toMatchObject({ type: 'SESSION_CHANGED' })
    expect(stopped).not.toHaveBeenCalled()
  })

  it('the same person with a new token: the request is sent again as before', async () => {
    const { sent, lines } = installBrands(({ path }) =>
      path === '/auth/refresh' ? json(200, tokensFor('t1', 'u1', { jti: 'fresh' })) : sent.length === 1 ? envelope(401, 'UNAUTHENTICATED') : json(201, { id: 'p1' }),
    )
    await expect(write()).resolves.toMatchObject({ id: 'p1' })
    expect(lines()).toEqual(['/products as t1/u1', '/products as t1/u1'])
    expect(sent[1]!.auth).not.toBe(sent[0]!.auth)
  })
})
