/** W3C-42: the publish note (./publish-note.ts) as a quiet line, or nothing. */
import { cn } from '@/lib/utils'
import { usePublishNotes } from './publish-note'

export function PublishNote({ category, marketplace, className }: { category: string | null | undefined; marketplace: string; className?: string }) {
  const note = usePublishNotes(category, [marketplace])[marketplace]
  if (!note) return null
  return (
    <span className={cn('block text-caption text-ink-3', className)} data-testid={`publish-note-${marketplace}`}>
      {note}
    </span>
  )
}
