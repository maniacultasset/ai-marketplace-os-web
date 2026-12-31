import { Banner } from '@/components/la'
import { useListingSubmissions } from '@/features/listings/api'
import { priceWasSent } from './price-on-amazon'

/**
 * After a photo was removed here: Amazon keeps its copy, and what to do about it. `listingId`: a listing that is
 * on Amazon. One brought in from Amazon never sends photos, so it is said only after a send of the whole listing.
 */
export function PhotoRemovedNote({ listingId }: { listingId: string }) {
  const sends = useListingSubmissions(listingId)
  if (!sends.isSuccess || !priceWasSent(sends.rows)) return null
  return (
    <Banner tone="info" role="status">
      <span className="block text-[15px] leading-[22px]" data-testid="photo-removed-note">
        Removed in Kuinn. Amazon keeps a photo until you remove it there. After your next update, open the photos in Seller Central and remove the one that is too many. The last photo can show twice.
      </span>
    </Banner>
  )
}
