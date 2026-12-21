/**
 * "Competitors" as a quiet link to /listings/$listingId/competitors, for the listing health page.
 * Renders nothing while competitors are off for the brand.
 */
import { Link } from '@tanstack/react-router'
import { Icon } from '@/components/la'
import { Button } from '@/components/ui/button'
import { useCompetitorsEnabled } from './api'

export function CompetitorsLink({ listingId }: { listingId: string }) {
  const enabled = useCompetitorsEnabled()
  if (!enabled) return null
  return (
    <Button variant="ghost" size="sm" asChild>
      <Link to="/listings/$listingId/competitors" params={{ listingId }} data-testid="open-competitors">
        <Icon name="users" size={16} />
        Competitors
      </Link>
    </Button>
  )
}
