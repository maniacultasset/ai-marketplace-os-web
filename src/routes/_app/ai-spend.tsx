import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { AiSpendPage } from '@/features/ai-spend/ai-spend-page'
import { DEFAULT_SPEND_RANGE, isSpendRange, type SpendRange } from '@/features/ai-spend/model'

const searchSchema = z.object({
  range: z.coerce.number().pipe(z.custom<SpendRange>(isSpendRange)).optional().catch(undefined),
})

/**
 * /ai-spend: the brand's own AI spend (V2 Week 3, GET /analytics/ai-spend). Linked from Home
 * (Q32), not in the sidebar. Behind GET /tenants/me capabilities.ai_spend_view_enabled. Draft
 * pending the team's flow review.
 */
export const Route = createFileRoute('/_app/ai-spend')({
  validateSearch: searchSchema,
  staticData: { title: 'AI spend' },
  component: AiSpendRoute,
})

function AiSpendRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: '/ai-spend' })
  return (
    <AiSpendPage
      range={search.range ?? DEFAULT_SPEND_RANGE}
      onRange={(r) => void navigate({ search: (s) => ({ ...s, range: r === DEFAULT_SPEND_RANGE ? undefined : r }), replace: true })}
    />
  )
}
