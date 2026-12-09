/**
 * "Listing health" as a quiet link to /listings/$listingId/health, for screens outside the
 * health page (Live). Renders nothing while Listing Health is off for the brand, so a brand
 * without it sees exactly V1.
 */
import { Link } from '@tanstack/react-router'
import { Icon } from '@/components/la'
import { Button } from '@/components/ui/button'
import { useListingHealthEnabled } from './api'

export function HealthLink({ listingId, label = 'Listing health' }: { listingId: string; label?: string }) {
  const enabled = useListingHealthEnabled()
  if (!enabled) return null
  return (
    <Button variant="ghost" asChild>
      <Link to="/listings/$listingId/health" params={{ listingId }} data-testid="open-health">
        <Icon name="activity" size={16} />
        {label}
      </Link>
    </Button>
  )
}
