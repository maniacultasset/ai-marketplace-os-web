/**
 * A group of optional fields on the guided form, behind one line that says why it can wait. It opens
 * by itself when it holds a value or an error, or when a chosen marketplace needs one of its fields.
 */
import { useState, type ReactNode } from 'react'
import { Icon } from '@/components/la/icons'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { cn } from '@/lib/utils'

export function OptionalGroup({
  title,
  text,
  open: opens,
  error,
  testId,
  children,
}: {
  title: string
  text: string
  /** It holds a value, or a field a chosen marketplace needs. */
  open: boolean
  /** A field inside shows an error: the group opens, and stays open until it is fixed. */
  error: boolean
  testId: string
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
  return (
    <Collapsible open={open} onOpenChange={(next) => setOpen(next || error)} className="rounded-card border border-line bg-surface">
      <CollapsibleTrigger
        type="button"
        data-testid={testId}
        className="focus-ring flex min-h-11 w-full items-center justify-between gap-3 rounded-card px-4 py-3 text-left text-small text-ink-2"
      >
        <span className="min-w-0">
          <span className="font-semibold text-ink">{title}</span> {text}
        </span>
        <Icon name="chev" size={16} className={cn('shrink-0 text-ink-2 motion-safe:transition-transform motion-safe:duration-150', open && 'rotate-180')} />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="border-t border-line px-4 py-4">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}
