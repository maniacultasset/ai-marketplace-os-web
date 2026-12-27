/**
 * Inbox data. Checked against the backend:
 *   GET  /issues                    routers/issues.py issues_list   (tenant:read; status default 'open')
 *   POST /issues/{issue_id}/dismiss routers/issues.py issues_dismiss (listing:approve; Idempotency-Key;
 *                                   409 INVALID_STATUS_TRANSITION unless an open warning; 404 unknown id)
 *   GET  /tasks                     routers/tasks.py tasks_list     (tenant:read; status default 'open')
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, unwrap } from '@/api/client'
import { isApiError } from '@/api/errors'
import { idempotencyHeader, useIntentKey } from '@/api/idempotency'
import { PAGE_SIZE, useCursorList } from '@/hooks/use-cursor-list'
import { useKeys, type IssuesFilters, type QueryKeys, type TaskStatus } from '@/lib/query-keys'
import type { Issue, Task } from './model'

export function fetchIssuesPage(f: IssuesFilters, cursor: string | undefined) {
  return unwrap(
    api.GET('/issues', {
      params: {
        query: {
          limit: PAGE_SIZE,
          cursor,
          status: f.status ?? 'open',
          listing_id: f.listingId,
          source: f.source,
          error_code: f.errorCode,
          marketplace: f.marketplace,
        },
      },
    }),
  )
}

export function fetchTasksPage(status: TaskStatus, cursor: string | undefined, limit = PAGE_SIZE) {
  return unwrap(api.GET('/tasks', { params: { query: { limit, cursor, status } } }))
}

/** GET /home/summary's cache entry (under `listings.lists()`, so listing mutations refresh it). Its
 * `inbox` counts are the sidebar badge and the Inbox tabs (B16, B28): any invalidation of
 * issues or tasks refreshes it too (`createQueryClient`). */
export const homeSummaryKey = (keys: QueryKeys) => [...keys.listings.lists(), 'home-summary'] as const

export function useIssuesList(f: IssuesFilters, opts: { enabled?: boolean; refetchInterval?: number | false } = {}) {
  const keys = useKeys()
  return useCursorList<Issue>({
    queryKey: keys.issues.list(f),
    fetchPage: (cursor) => fetchIssuesPage(f, cursor),
    enabled: opts.enabled,
    refetchInterval: opts.refetchInterval,
  })
}

export function useTasksList(status: TaskStatus, opts: { enabled?: boolean; refetchInterval?: number | false } = {}) {
  const keys = useKeys()
  return useCursorList<Task>({
    queryKey: keys.tasks.list(status),
    fetchPage: (cursor) => fetchTasksPage(status, cursor),
    enabled: opts.enabled,
    refetchInterval: opts.refetchInterval,
  })
}

/** The most open questions `useAllOpenTasks` reads: 5 pages of the API's largest size, 1,000 in all. */
const ALL_OPEN = { pages: 5, limit: 200 }

/**
 * Every open question of the brand in one read, for a claim that none is left (GET /tasks has no
 * product filter). `complete` is false when the page limit was reached first: a question not among
 * `rows` may still be open then. An entry of its own under `tasks.all()`, so whatever refreshes the
 * questions refreshes it, and the Inbox list keeps its own pages.
 */
export function useAllOpenTasks({ enabled }: { enabled: boolean }) {
  const keys = useKeys()
  return useQuery({
    queryKey: [...keys.tasks.all(), 'all-open'] as const,
    enabled,
    meta: { toast: false },
    queryFn: async (): Promise<{ rows: Task[]; complete: boolean }> => {
      const rows: Task[] = []
      let cursor: string | undefined
      for (let i = 0; i < ALL_OPEN.pages; i++) {
        const { data, page } = await fetchTasksPage('open', cursor, ALL_OPEN.limit)
        rows.push(...data)
        if (!page.has_more) return { rows, complete: true }
        if (!page.next_cursor) break
        cursor = page.next_cursor
      }
      return { rows, complete: false }
    },
  })
}

/**
 * Dismiss (accept) one open warning. One Idempotency-Key per issue intent: a network retry of the
 * same click replays the stored answer. Errors are handled by the caller (`meta.toast: false`).
 * `said` runs as soon as the answer is in, even when the button is gone by the time every list has
 * been read again. A callback passed to `mutate` would be dropped then.
 */
export function useDismissIssue(issue: Pick<Issue, 'id' | 'listing_id'>, said: { onDismissed?: () => void; onRefused?: (err: Error) => void } = {}) {
  const keys = useKeys()
  const qc = useQueryClient()
  const intent = useIntentKey()
  return useMutation({
    meta: { toast: false },
    mutationFn: () =>
      unwrap(
        api.POST('/issues/{issue_id}/dismiss', {
          params: { path: { issue_id: issue.id }, header: idempotencyHeader(intent.get()) },
        }),
      ),
    onSuccess: () => {
      intent.reset()
      said.onDismissed?.()
    },
    onError: (err) => {
      // A 409 means the state moved (or the key was reused): the next click is a new intent.
      if (isApiError(err) && err.status === 409) intent.reset()
      said.onRefused?.(err)
    },
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: keys.issues.all() }),
        qc.invalidateQueries({ queryKey: keys.listings.detail(issue.listing_id) }),
        qc.invalidateQueries({ queryKey: homeSummaryKey(keys) }),
      ]),
  })
}
