import { clearSession, getSession, storeTokens } from '@/api/session'

/** A signed-in session of one person in one brand, as the sign-in and the brand switch store it. */
export function signInAs(tid: string, sub = 'u1') {
  const part = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600, tid, sub }))
  storeTokens({ access_token: `h.${part}.s`, refresh_token: 'r', token_type: 'bearer', expires_in: 3600 } as never)
}

/** What a reload leaves behind: everything the browser stored, the person who was signed in, and nothing else this page held in memory. */
export function forgetPage() {
  const stored = Object.entries({ ...localStorage })
  const { tenantId, userId } = getSession()
  // The end of a session is what empties the memory.
  signInAs('t1')
  clearSession('logout')
  localStorage.clear()
  for (const [key, value] of stored) localStorage.setItem(key, value)
  if (tenantId && userId) signInAs(tenantId, userId)
}
