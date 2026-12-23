import { createFileRoute } from '@tanstack/react-router'
import { zodValidator } from '@tanstack/zod-adapter'
import { useCallback } from 'react'
import { z } from 'zod'
import { HealthPage } from '@/features/listing-health/health-page'

const searchSchema = z.object({
  /** The scan still running, so a reload or a link from Scan selected keeps following it. */
  scan: z.uuid().optional().catch(undefined),
})

// V2 Week 1 listing health (FE-W1-05), behind GET /tenants/me capabilities.listing_health_enabled.
export const Route = createFileRoute('/_app/listings/$listingId/health')({
  staticData: { title: 'Listing health' },
  validateSearch: zodValidator(searchSchema),
  component: HealthRoute,
})

function HealthRoute() {
  const { listingId } = Route.useParams()
  const { scan } = Route.useSearch()
  const navigate = Route.useNavigate()
  const onScanId = useCallback(
    (id: string | null) => void navigate({ search: { scan: id ?? undefined }, replace: true, resetScroll: false }),
    [navigate],
  )
  return <HealthPage key={listingId} listingId={listingId} scanId={scan ?? null} onScanId={onScanId} />
}
