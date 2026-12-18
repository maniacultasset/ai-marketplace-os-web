/**
 * AI spend API (V2 Week 3). Behind GET /tenants/me `capabilities.ai_spend_view_enabled`
 * (backend AI_SPEND_VIEW_ENABLED): while it is not true nothing here is read.
 *
 *   GET /analytics/ai-spend?from&to   analytics:read (every role, own brand only, Q27)
 *
 * 501 (off on the server) is never retried and the page shows "not available yet". 429 waits once
 * on Retry-After (query-client default), then the page shows its error with Try again.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api, unwrap } from '@/api/client'
import { useBrandProfile } from '@/features/brand/api'
import { useKeys, type AnalyticsRange } from '@/lib/query-keys'
import { useCan } from '@/lib/permissions'
import type { AiSpend } from './model'

/** The spend view is on for this brand. False until the brand read lands, and when it failed. */
export function useAiSpendEnabled(): boolean {
  return useBrandProfile().data?.data.capabilities?.ai_spend_view_enabled === true
}

/** The brand's AI spend over `range` (inclusive UTC days; empty = the backend default 7 days). */
export function useAiSpend(range: AnalyticsRange) {
  const keys = useKeys()
  const can = useCan()
  const enabled = useAiSpendEnabled() && can('analytics:read')
  return useQuery({
    queryKey: keys.analytics.aiSpend(range),
    enabled,
    queryFn: ({ signal }): Promise<AiSpend> =>
      unwrap(api.GET('/analytics/ai-spend', { params: { query: { from: range.from ?? undefined, to: range.to ?? undefined } }, signal })),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  })
}
