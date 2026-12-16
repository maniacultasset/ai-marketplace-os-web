/**
 * "Keywords" as a quiet link to /listings/$listingId/keywords, for the listing health page.
 * Renders nothing while keywords are off for the brand. Draft pending the team's flow review.
 */
import { Link } from '@tanstack/react-router'
import { Icon } from '@/components/la'
import { Button } from '@/components/ui/button'
import { useKeywordsEnabled } from './api'

export function KeywordsLink({ listingId }: { listingId: string }) {
  const enabled = useKeywordsEnabled()
  if (!enabled) return null
  return (
    <Button variant="ghost" size="sm" asChild>
      <Link to="/listings/$listingId/keywords" params={{ listingId }} data-testid="open-keywords">
        <Icon name="search" size={16} />
        Keywords
      </Link>
    </Button>
  )
}
