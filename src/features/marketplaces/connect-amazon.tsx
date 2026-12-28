/** The way to the page where an owner or admin connects Amazon, or connects it again. */
import { Link } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'

export function ConnectAmazon({ label }: { label: string }) {
  return (
    <Button size="sm" asChild>
      <Link to="/marketplaces" search={{ mp: 'amazon' }}>
        {label}
      </Link>
    </Button>
  )
}
