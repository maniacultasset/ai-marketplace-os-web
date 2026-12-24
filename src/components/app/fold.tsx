/**
 * Rare or optional cards behind one closed line: the trigger row, and the cards under it (never a card
 * inside a card). `open` is a reason to open by itself (a saved value, an error); each new reason opens
 * it, and the person's own close holds until the next one. `keepOpen` refuses a close, so a form being
 * edited inside is never lost.
 */
import { useState, type ReactNode } from 'react'
import { Icon } from '@/components/la/icons'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { cn } from '@/lib/utils'

export function Fold({
  title,
  text,
  open: reason = false,
  keepOpen = false,
  testId,
  className,
  children,
}: {
  title: string
  /** The rest of the line, after the title. */
  text?: string
  open?: boolean
  keepOpen?: boolean
  testId: string
  className?: string
  children: ReactNode
}) {
  const [seen, setSeen] = useState(reason)
  const [open, setOpen] = useState(reason)
  if (reason !== seen) {
    setSeen(reason)
    if (reason) setOpen(true)
  }
  return (
    <Collapsible open={open} onOpenChange={(next) => setOpen(next || keepOpen)} className={className}>
      <CollapsibleTrigger
        type="button"
        data-testid={testId}
        className="focus-ring tactile flex min-h-11 w-full items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3 text-left text-small text-ink-2 hover:border-edge-hover"
      >
        <span className="min-w-0">
          <span className="font-semibold text-ink">{title}</span>
          {text ? ` ${text}` : null}
        </span>
        <Icon name="chev" size={16} className={cn('shrink-0 text-ink-2 motion-safe:transition-transform motion-safe:duration-150', open && 'rotate-180')} />
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-4 pt-4">{children}</CollapsibleContent>
    </Collapsible>
  )
}
