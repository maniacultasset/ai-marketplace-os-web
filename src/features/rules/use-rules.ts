import type { QueryKey } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api, unwrap } from '@/api/client'
import { PAGE_SIZE, useCursorList } from '@/hooks/use-cursor-list'
import { useKeys, type RulesFilters } from '@/lib/query-keys'
import type { Rule } from './labels'

/** The most rules one call gives (backend MAX_LIMIT): a marketplace's own rules fit in it. */
const ALL_PAGE_SIZE = 200

/** GET /rules with the server filters (marketplace, exact category), cursor paged. */
export function useRulesList(filters: RulesFilters, opts: { enabled?: boolean } = {}) {
  const keys = useKeys()
  return useRulesPages(keys.rules.list(filters), PAGE_SIZE, filters, opts)
}

function useRulesPages(queryKey: QueryKey, limit: number, filters: RulesFilters, opts: { enabled?: boolean }) {
  return useCursorList<Rule>({
    queryKey,
    enabled: opts.enabled,
    fetchPage: (cursor) =>
      unwrap(
        api.GET('/rules', {
          params: {
            query: {
              limit,
              cursor,
              marketplace: filters.marketplace,
              category: filters.category,
            },
          },
        }),
      ),
  })
}

/**
 * Every rule, for lookups, not tables: the largest page, then more until `has_more` is false. Its own
 * entry under the same tenant and rules keys, so the table keeps its pages of 50.
 */
export function useAllRules(filters: RulesFilters, opts: { enabled?: boolean } = {}) {
  const keys = useKeys()
  const list = useRulesPages([...keys.rules.list(filters), 'all'], ALL_PAGE_SIZE, filters, opts)
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = list
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage()
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage])
  return { ...list, complete: !!list.data && !hasNextPage }
}
