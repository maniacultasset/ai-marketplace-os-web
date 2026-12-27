/**
 * Two brands behind the real API client: a fake `fetch` that notes for whom each write went out, and
 * the sign-ins that change the session in the middle of it.
 */
import { vi } from 'vitest'
import { storeTokens } from '@/api/session'
import { jwt } from './fake-api'

export const tokensFor = (tid: string, sub = 'u1', extra: object = {}) => ({
  access_token: jwt({ tid, sub, ...extra }),
  refresh_token: `rt-${tid}-${sub}`,
  expires_in: 1800,
  token_type: 'bearer' as const,
  memberships: [],
})

/** Store a session the way a sign-in and a brand switch do. */
export const signInTo = (tid: string, sub = 'u1') => storeTokens(tokensFor(tid, sub))

/** Whose token a request carries: `t1/u1`. */
function bearer(auth: string | null): string {
  const part = auth?.split('.')[1]
  if (!part) return 'no one'
  const { tid, sub } = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { tid: string; sub: string }
  return `${tid}/${sub}`
}

export interface Sent {
  method: string
  path: string
  as: string
  auth: string | null
}

/** Replace global fetch. `sent` lists the API writes in order; `lines` is the same, readable. */
export function installBrands(answer: (r: Sent, req: Request) => Response | Promise<Response>) {
  const sent: Sent[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(input, init)
      const url = new URL(req.url)
      const auth = req.headers.get('Authorization')
      const r = { method: req.method, path: url.pathname.replace(/^\/api\/v1/, ''), as: bearer(auth), auth }
      if (r.method !== 'GET' && url.pathname.startsWith('/api/v1') && r.path !== '/auth/refresh') sent.push(r)
      return answer(r, req)
    }),
  )
  return { sent, lines: () => sent.map((r) => `${r.path} as ${r.as}`) }
}
