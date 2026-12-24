/**
 * Footer bar (hi-fi p02, p03, p08, p09, p11): pinned to the bottom of the content column, white,
 * 1px top line, padding 14 28 (16 on mobile). Left: save state / reassurance copy. Right: Back +
 * the one primary action. From md up the buttons never wrap under a long status line. On a phone the
 * status keeps a readable width, and buttons that no longer fit beside it go under it.
 * `statusRow` (Review): below lg the status has its own full row above the buttons.
 * `tallOnPhone` (Add a new product): a long note makes the bar taller on a phone; the page and the
 * toasts keep clear of that height (index.css).
 */
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

const ROW = 'flex flex-wrap items-center justify-between gap-3'

export function FooterBar({
  status,
  children,
  className,
  innerClassName,
  statusRow = false,
  tallOnPhone = false,
}: {
  status?: ReactNode
  children: ReactNode
  className?: string
  /** When given, status + actions sit in an inner row with these classes (e.g. to cap its width). */
  innerClassName?: string
  /** For a long status: below lg it takes its own row, and the buttons sit under it. */
  statusRow?: boolean
  /** The status has a note of its own, so on a phone the bar is about as tall as Review's. */
  tallOnPhone?: boolean
}) {
  const row = cn(ROW, statusRow ? 'lg:flex-nowrap' : 'md:flex-nowrap')
  const content = (
    <>
      <div className={cn('min-w-0 text-small text-ink-2', statusRow ? 'basis-full lg:flex-1' : 'flex-1 basis-36 md:basis-0')} aria-live="polite">
        {status}
      </div>
      <div className={cn('flex min-w-0 flex-wrap items-center gap-2', statusRow ? 'w-full justify-end lg:w-auto lg:shrink-0' : 'ml-auto justify-end md:shrink-0')}>{children}</div>
    </>
  )
  return (
    <div
      data-slot="footer-bar"
      data-status-row={statusRow || undefined}
      data-tall-on-phone={tallOnPhone || undefined}
      className={cn(
        'sticky bottom-0 z-20 border-t border-line bg-surface px-4 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] shadow-raised-up md:px-7',
        innerClassName ? 'flex items-center' : row,
        className,
      )}
    >
      {innerClassName ? <div className={cn(row, 'w-full', innerClassName)}>{content}</div> : content}
    </div>
  )
}
