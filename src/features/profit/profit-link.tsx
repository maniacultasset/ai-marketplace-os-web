/**
 * "Profit check" as a quiet link to /listings/$listingId/profit, for the listing's Live page.
 * Renders nothing while profit is off for the brand, so a brand without it sees exactly V1.
 */
import { Link } from '@tanstack/react-router'
import { IndianRupee } from 'lucide-react'
import { IconGlyph } from '@/components/la/icons'
import { Button } from '@/components/ui/button'
import { useProfitEnabled } from './api'

export function ProfitLink({ listingId }: { listingId: string }) {
  const enabled = useProfitEnabled()
  if (!enabled) return null
  return (
    <Button variant="ghost" asChild>
      <Link to="/listings/$listingId/profit" params={{ listingId }} data-testid="open-profit">
        <IconGlyph icon={IndianRupee} size={16} />
        Profit check
      </Link>
    </Button>
  )
}
