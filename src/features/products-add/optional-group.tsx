/**
 * A group of optional fields on the guided form, behind one line that says why it can wait. It opens
 * by itself when it holds a value or an error, or when a chosen marketplace needs one of its fields.
 */
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { Icon } from '@/components/la/icons'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { cn } from '@/lib/utils'

export function OptionalGroup({
  title,
  text,
  open: opens,
  error,
  testId,
  onOpen,
  lineRef,
  children,
}: {
  title: string
  text: string
  /** It holds a value, or a field a chosen marketplace needs. */
  open: boolean
  /** A field inside shows an error: the group opens, and stays open until it is fixed. */
  error: boolean
  testId: string
  /** Told each time it opens or closes, and when it goes away: an open group's questions are on the screen. */
  onOpen?: (open: boolean) => void
  /** The line itself: it is always there, so focus can go back to it. */
  lineRef?: Ref<HTMLButtonElement>
  children: ReactNode
}) {
  // Each new reason opens it. Clearing the last value never closes it on the person typing, and
  // their own close holds until the next reason.
  const reason = error ? 'error' : opens ? 'open' : ''
  const [seen, setSeen] = useState(reason)
  const [open, setOpen] = useState(reason !== '')
  if (reason !== seen) {
    setSeen(reason)
    if (reason) setOpen(true)
  }
  const tell = useRef(onOpen)
  useEffect(() => {
    tell.current = onOpen
  })
  useEffect(() => {
    if (!open) return
    tell.current?.(true)
    return () => tell.current?.(false)
  }, [open])
  return (
    <Collapsible open={open} onOpenChange={(next) => setOpen(next || error)} className="border-t border-line">
      <CollapsibleTrigger
        ref={lineRef}
        type="button"
        data-testid={testId}
        className="focus-ring flex min-h-11 w-full items-center justify-between gap-3 rounded-control py-2.5 text-left text-small text-ink-2"
      >
        <span className="min-w-0">
          <span className="font-semibold text-ink">{title}</span> {text}
        </span>
        <Icon name="chev" size={16} className={cn('shrink-0 text-ink-2 motion-safe:transition-transform motion-safe:duration-150', open && 'rotate-180')} />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="pt-1 pb-4">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}
