/**
 * What a full page load can start early, so it does not wait for GET /auth/me: the two reads every
 * screen of the app shell makes (`startFirstReads`), and the code of the screen (`startScreenCode`).
 * Both wait for the restored session, so a read goes out with the right brand's key and token.
 */
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import type { AnyRouter } from '@tanstack/react-router'
import type { ApiError } from '@/api/errors'
import { restoreSession } from '@/api/session'
import { brandProfileQuery } from '@/features/brand/api'
import { homeSummaryQuery } from '@/features/home-inbox/api'
import { keysFor } from './query-keys'

/**
 * GET /home/summary and GET /tenants/me, not awaited. Until a screen looks at one it fails
 * quietly, with no retry and no message, and the screen then reads it itself; once a screen
 * looks, it is retried exactly like the screen's own read.
 */
export function startFirstReads(client: QueryClient, tenantId: string): void {
  const keys = keysFor(tenantId)
  const { retry, retryDelay } = client.getDefaultOptions().queries ?? {}
  const quietUntilSeen = (queryKey: QueryKey) => {
    const seen = () => (client.getQueryCache().find({ queryKey, exact: true })?.getObserversCount() ?? 0) > 0
    return {
      retry: (count: number, error: ApiError) => seen() && typeof retry === 'function' && retry(count, error),
      // Asked before `retry`, and the default one says "Kuinn is busy" on a 429.
      retryDelay: (count: number, error: ApiError) => (seen() && typeof retryDelay === 'function' ? retryDelay(count, error) : 0),
    }
  }
  const summary = homeSummaryQuery(keys)
  const brand = brandProfileQuery(keys)
  // Once each: trying again from the error screen asks for /auth/me only.
  if (!client.getQueryState(summary.queryKey)) void client.prefetchQuery({ ...summary, ...quietUntilSeen(summary.queryKey) })
  if (!client.getQueryState(brand.queryKey)) void client.prefetchQuery({ ...brand, ...quietUntilSeen(brand.queryKey) })
}

/**
 * The code of the screen in the address, beside /auth/me instead of after it. Not during the
 * sign-in refresh: a file that fails to load reloads the page (chunk-reload.ts), and a reload in
 * the middle of a refresh would lose the new refresh token and sign the person out.
 */
export async function startScreenCode(router: AnyRouter): Promise<void> {
  const [routes] = router.getMatchedRoutes(router.latestLocation.pathname)
  if (!routes.some((r) => r.id === '/_app')) return
  if ((await restoreSession()) !== 'authenticated') return
  // A failure is left to the router, which asks again and shows the error.
  await Promise.all(routes.map((r) => router.loadRouteChunk(r)?.catch(() => undefined)))
}
