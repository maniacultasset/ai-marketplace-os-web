/**
 * Sidebar "Agent" card (hi-fi p06): the listings in progress right now, from the same
 * GET /home/summary the Inbox badge and Home read (`listings.in_progress`: being written, being
 * sent, or sent and waiting on the marketplace). No read of its own.
 */
import { Link } from '@tanstack/react-router'
import { IconTile } from '@/components/la/icons'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useHomeSummary } from '@/features/home-inbox/api'
import { cn } from '@/lib/utils'

/** `failed` also when a re-read failed after a good one: an old count is never shown as current. */
function useAgentWork() {
  const summary = useHomeSummary()
  return { pending: summary.isPending, failed: summary.isError, count: summary.data?.listings.in_progress ?? 0 }
}

export function agentLine(w: { pending: boolean; failed: boolean; count: number }): string {
  if (w.pending) return 'Checking…'
  if (w.failed) return 'Status unavailable'
  if (w.count === 0) return 'Idle'
  return `Working on ${w.count} listing${w.count === 1 ? '' : 's'}`
}

/** 6px brand dot shown while Kuinn is working; pulses only when motion is allowed. */
function WorkingDot({ className }: { className?: string }) {
  return <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full bg-brand motion-safe:animate-pulse', className)} />
}

/**
 * Links to Products, where the work it counts lives. The visible line is not a live region (it
 * would repeat on every refetch); a separate polite region speaks the line once it is known and
 * again only when it changes. "Checking…" is never announced.
 */
export function AgentStatusCard({ collapsed, onNavigate }: { collapsed?: boolean; onNavigate?: () => void } = {}) {
  const work = useAgentWork()
  const line = agentLine(work)
  const working = work.count > 0 && !work.pending && !work.failed
  const label = `Kuinn: ${line}. Open products`
  const live = (
    <span className="sr-only" aria-live="polite">
      {work.pending ? '' : line}
    </span>
  )
  const tile = <IconTile icon="spark" size="sm" tone={working ? 'brand' : 'neutral'} flat className="shadow-inset-sm" />

  if (collapsed) {
    return (
      <div className="mt-auto flex shrink-0 justify-center">
        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              to="/products"
              onClick={onNavigate}
              aria-label={label}
              data-testid="agent-status"
              className="focus-ring tactile press relative inline-flex size-10 items-center justify-center rounded-card hover:bg-hover"
            >
              {tile}
              {working ? <WorkingDot className="absolute top-1.5 right-1.5 ring-2 ring-canvas" /> : null}
            </Link>
          </TooltipTrigger>
          <TooltipContent side="right">{line}</TooltipContent>
        </Tooltip>
        {live}
      </div>
    )
  }

  return (
    <>
      <Link
        to="/products"
        onClick={onNavigate}
        aria-label={label}
        data-testid="agent-status"
        className="focus-ring tactile press mt-auto flex shrink-0 items-center gap-2.5 rounded-card border border-line bg-surface px-3 py-2.5 shadow-raised-sm hover:bg-hover"
      >
        {tile}
        <span className="min-w-0">
          <span className="flex items-center gap-1.5 text-caption font-bold text-ink">
            Kuinn
            {working ? <WorkingDot /> : null}
          </span>
          <span className="block truncate text-caption text-ink-2 tabular-nums">{line}</span>
        </span>
      </Link>
      {live}
    </>
  )
}
