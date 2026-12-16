/**
 * Bulk "Fix selected" on /listings/bulk (V2 Week 2): the progress, the result with every item's
 * answer, and the calm "not available yet". Draft pending the team's flow review. Who sees the
 * action and the run itself are in ./fix-api.ts.
 */
import { Link } from '@tanstack/react-router'
import type { RefObject } from 'react'
import { Banner, LaCard, ProgressBar } from '@/components/la'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import type { Running } from './fix-api'
import { fixHeadline, type FixRunResult } from './fix-model'

export function FixRunning({ running }: { running: Running }) {
  return (
    <LaCard data-testid="fix-running" role="status">
      <p className="flex items-center gap-2 font-semibold text-ink">
        <Spinner className="size-4" aria-hidden />
        {running.phase === 'reading' ? 'Reading health checks' : 'Asking Kuinn to fix'} {running.done.toLocaleString('en-IN')} of {running.total.toLocaleString('en-IN')}…
      </p>
      <ProgressBar value={running.total ? running.done / running.total : 0} label="Fix selected progress" className="mt-3" />
    </LaCard>
  )
}

export function FixUnavailable({ onClose }: { onClose: () => void }) {
  return (
    <Banner
      tone="neutral"
      role="status"
      title="Fixes are not available yet"
      data-testid="fix-unavailable"
      action={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      <p>Nothing was changed. You can still review and change each listing yourself.</p>
    </Banner>
  )
}

export function FixResult<T extends { id: string }>({
  result,
  names,
  onClose,
  focusRef,
}: {
  result: FixRunResult<T>
  names: Map<string, string>
  onClose: () => void
  focusRef: RefObject<HTMLDivElement | null>
}) {
  const name = (id: string) => names.get(id) ?? `Listing ${id.slice(0, 8)}`
  const problems = [...result.refused.map((r) => ({ listingId: r.listingId, line: r.line })), ...result.notSent.map((r) => ({ listingId: r.listingId, line: r.message }))]
  const healthLink = (id: string) => (
    <Link to="/listings/$listingId/health" params={{ listingId: id }} className="font-semibold hover:underline">
      {name(id)}
    </Link>
  )
  return (
    <div ref={focusRef} tabIndex={-1} className="outline-none">
      <Banner
        tone={problems.length ? 'attention' : 'success'}
        role="status"
        title={fixHeadline(result)}
        data-testid="fix-result"
        action={
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        }
      >
        {result.fixing.length ? <p>Kuinn checks each fix, then a person approves it before anything is published.</p> : null}
        {result.fixing.length ? (
          <ul className="mt-2 flex flex-col gap-1 text-small" aria-label="Being fixed" data-testid="fix-fixing">
            {result.fixing.map((f) => (
              <li key={f.listingId}>{healthLink(f.listingId)}: being fixed</li>
            ))}
          </ul>
        ) : null}
        {result.questions.length ? (
          <ul className="mt-2 flex flex-col gap-1 text-small" aria-label="Questions for you" data-testid="fix-questions">
            {result.questions.map((id) => (
              <li key={id}>{healthLink(id)}: Kuinn needs answers from you first; nothing was rewritten.</li>
            ))}
          </ul>
        ) : null}
        {problems.length ? (
          <ul className="mt-2 flex flex-col gap-1 text-small" aria-label="Not fixed" data-testid="fix-refused">
            {problems.map((p) => (
              <li key={p.listingId}>
                {healthLink(p.listingId)}: {p.line}
              </li>
            ))}
          </ul>
        ) : null}
        {result.skipped.length ? (
          <ul className="mt-2 flex flex-col gap-1 text-small" aria-label="Skipped before sending" data-testid="fix-skipped">
            {result.skipped.map((s) => (
              <li key={s.listing.id}>
                {healthLink(s.listing.id)}: {s.reason}
              </li>
            ))}
          </ul>
        ) : null}
      </Banner>
    </div>
  )
}
