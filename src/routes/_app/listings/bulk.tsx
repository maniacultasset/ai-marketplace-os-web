import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { zodValidator } from '@tanstack/zod-adapter'
import { z } from 'zod'
import { BulkReviewPage } from '@/features/bulk-review/bulk-review-page'

// V2 Week 1 bulk review, approve and publish (FE-W1-02), behind capabilities.listing_health_enabled.
const searchSchema = z.object({
  status: z.enum(['validated', 'needs_review', 'blocked', 'approved', 'all']).optional().catch(undefined),
  mp: z.enum(['amazon', 'flipkart']).optional().catch(undefined),
})

export const Route = createFileRoute('/_app/listings/bulk')({
  staticData: { title: 'Review in bulk' },
  validateSearch: zodValidator(searchSchema),
  component: BulkReviewRoute,
})

function BulkReviewRoute() {
  const s = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <BulkReviewPage
      filter={s.status ?? 'validated'}
      marketplace={s.mp ?? null}
      onFilter={(next) =>
        void navigate({
          search: { status: next.filter === 'validated' ? undefined : next.filter, mp: next.marketplace ?? undefined },
          replace: true,
        })
      }
    />
  )
}
