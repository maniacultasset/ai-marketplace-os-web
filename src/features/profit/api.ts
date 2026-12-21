/**
 * Profit API (V2 Week 4, tier A). All three ops are in OP_ACTION.
 * Behind GET /tenants/me `capabilities.profit_enabled` alone (backend PROFIT_ENABLED; it does not
 * need Listing Health, Q46): while it is false nothing here is read or sent, and the routes
 * answer 501 anyway.
 *
 *   POST  /profit/calculate              fees, payout and profit for a price; stores nothing (no Idempotency-Key)
 *   GET   /profit/fee-tables             the brand's fee tables, every pair (`not_set` until entered)
 *   PATCH /profit/fee-tables/{id}        not used yet: 501 until the editor (tier B)
 */
import { useMutation, useQuery } from '@tanstack/react-query'
import { api, unwrap } from '@/api/client'
import { useBrandProfile } from '@/features/brand/api'
import { useKeys } from '@/lib/query-keys'
import type { FeeTableList, ProfitIn, ProfitOut } from './model'

/** Profit is on for this brand (GET /tenants/me). False until the read lands. */
export function useProfitEnabled(): boolean {
  return useBrandProfile().data?.data.capabilities?.profit_enabled === true
}

/** The brand's fee tables. Read-only here. */
export function useFeeTables() {
  const keys = useKeys()
  const enabled = useProfitEnabled()
  return useQuery({
    queryKey: keys.profit.feeTables(),
    enabled,
    queryFn: (): Promise<FeeTableList> => unwrap(api.GET('/profit/fee-tables')),
  })
}

/** One profit check. Nothing is stored, so a repeat is safe and needs no key. */
export function useCalculateProfit() {
  return useMutation({
    meta: { toast: false },
    mutationFn: (body: ProfitIn): Promise<ProfitOut> => unwrap(api.POST('/profit/calculate', { body })),
  })
}
