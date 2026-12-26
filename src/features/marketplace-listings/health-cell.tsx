/**
 * The health of one Listings on Amazon row: the newest score, a check that runs, or why the last
 * one gave no result, and "Check health". A reviewer reads the score and has no button.
 */
import type { ReactNode } from 'react'
import { ScanScoreLine } from '@/components/la'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import type { CheckView, Unchecked } from './checks-model'

export function HealthCell({
  view,
  unchecked,
  name,
  canCheck,
  starting,
  onCheck,
  report,
  why,
}: {
  view: CheckView
  /** What to say while `view` has neither a score nor a note. */
  unchecked: Unchecked
  /** The listing's name, for the button's accessible name. */
  name: string
  canCheck: boolean
  /** Its request is on its way. */
  starting: boolean
  onCheck: () => void
  /** The way to the full report, shown once there is one. */
  report?: ReactNode
  /** The way to the reason the newest check failed, shown while the row does not know it. */
  why?: ReactNode
}) {
  const checking = view.checking || starting
  const other = view.score || view.note || unchecked.loading ? null : unchecked
  const score = view.score ?? other?.score
  const known = score || view.note
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5 whitespace-normal" data-testid="health-cell">
      <div aria-live="polite" className="flex min-w-0 flex-col items-start gap-1">
        {score ? <ScanScoreLine summary={score} className="items-start text-left" /> : null}
        {other?.score ? <span className="text-caption text-ink-3">{other.line}</span> : null}
        {checking ? (
          // The button says it to the eye; this says it once to a screen reader.
          <span className={canCheck ? 'sr-only' : 'text-small text-ink-2'}>Checking…</span>
        ) : view.note ? (
          <span className="max-w-72 text-caption text-ink-2" data-testid="check-note">
            {view.note}
          </span>
        ) : score ? null : other ? (
          <span className="text-caption text-ink-3">{other.line}</span>
        ) : (
          <Skeleton className="h-4 w-24" />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {score ? report : view.askWhy && !checking ? why : null}
        {canCheck ? (
          // It stays in place while the check runs, so a keyboard keeps its focus; a press then does nothing.
          <Button
            variant="secondary"
            size="sm"
            aria-disabled={checking || undefined}
            onClick={checking ? undefined : onCheck}
            data-testid={checking ? 'checking' : 'check-health'}
          >
            {checking ? <Spinner data-icon="inline-start" aria-hidden /> : null}
            {checking ? 'Checking…' : known ? 'Check again' : 'Check health'}
            <span className="sr-only"> {name}</span>
          </Button>
        ) : null}
      </div>
    </div>
  )
}
