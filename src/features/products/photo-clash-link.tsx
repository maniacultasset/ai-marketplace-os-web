/**
 * Asking for a listing was refused because the front photo and the details do not agree (409
 * IMAGE_NON_COMPLIANT). Every place that asks says the same sentence and leads to the question, on the
 * product's Photos tab. The add form asks the question itself.
 */
import { Link, useNavigate } from '@tanstack/react-router'
import { isPhotoClash, PHOTO_CLASH_TEXT } from '@/api/errors'
import { toast, toastError } from '@/lib/toast'
import { cn } from '@/lib/utils'

const GO = 'Go to photos'
/** `ask`: focus goes to the question once it is there. */
const search = { tab: 'media', ask: 'photo' } as const

export function GoToPhotos({ productId, className }: { productId: string; className?: string }) {
  return (
    <Link to="/products/$productId" params={{ productId }} search={search} className={cn('focus-ring inline-flex items-center rounded font-semibold underline max-sm:min-h-11 pointer-coarse:min-h-11', className)} data-testid="go-to-photos">
      {GO}
    </Link>
  )
}

/** Says why a listing did not start: `title` and the reason, or for a clash its sentence with the way to the question. */
export function useSayNotStarted() {
  const navigate = useNavigate()
  return (error: unknown, title: string, productId: string | null | undefined) => {
    if (!isPhotoClash(error) || !productId) return toastError(error, title)
    toast.error(PHOTO_CLASH_TEXT, {
      duration: 10000,
      action: { label: GO, onClick: () => void navigate({ to: '/products/$productId', params: { productId }, search }) },
    })
  }
}
