/**
 * Stepper, Progress bar and ProgressRing (hi-fi Components → Tabs, segmented, stepper, progress).
 * Stepper is only for real sequences (setup, bulk upload): 3px top rule, 24px numbered circle,
 * done = success + check, current = brand.
 *
 * By default every step before `current` is done (a gated sequence such as bulk upload). Pass
 * `done` when a step can be passed without being completed (setup): only steps whose entry is
 * true get the check; an earlier step that is not done reads "(not done yet)" to screen readers.
 * Pass `stopped` for a sequence that ended off the happy path (a rejected fix): that step shows a
 * cross in a neutral tone, reads "(stopped)", and no step is current.
 */
import { cn } from '@/lib/utils'
import { Icon } from './icons'

export interface StepDef {
  label: string
}

export function Stepper({
  steps,
  current,
  done,
  stopped,
  className,
}: {
  steps: readonly StepDef[]
  /** 0-based */
  current: number
  /** Real completion per step. Omit only when position alone proves completion. */
  done?: readonly boolean[]
  /** 0-based: the step where the sequence stopped. Nothing is current then. */
  stopped?: number | null
  className?: string
}) {
  const halted = stopped !== undefined && stopped !== null
  return (
    <ol className={cn('@container flex gap-3', className)} aria-label="Progress">
      {steps.map((s, i) => {
        const isDone = done ? !!done[i] && (halted || i !== current) : i < current
        const state = halted && i === stopped ? 'stopped' : isDone ? 'done' : !halted && i === current ? 'on' : 'todo'
        const skipped = state === 'todo' && !halted && i < current
        return (
          <li
            key={s.label}
            aria-current={state === 'on' ? 'step' : undefined}
            className={cn(
              'flex min-w-0 flex-1 flex-col items-start gap-x-2.5 gap-y-1.5 border-t-[3px] @xl:flex-row @xl:items-center pt-3 font-semibold',
              state === 'done' && 'border-success text-success',
              state === 'on' && 'border-brand text-ink',
              state === 'todo' && 'border-line-strong text-ink-3',
              state === 'stopped' && 'border-ink-3 text-ink',
            )}
          >
            <span
              className={cn(
                'inline-flex size-6 shrink-0 items-center justify-center rounded-full border-[1.5px] text-caption',
                state === 'done' && 'border-success bg-success text-white shadow-raised-sm',
                state === 'on' && 'border-brand bg-brand text-white shadow-raised-brand',
                state === 'todo' && 'border-line-strong bg-field text-ink-2 shadow-inset-sm',
                state === 'stopped' && 'border-ink-3 bg-subtle text-ink-2',
              )}
            >
              {/* Status-dot exception: a check inside a filled circle takes stroke 2.5. */}
              {state === 'done' ? (
                <Icon name="check" size={14} strokeWidth={2.5} />
              ) : state === 'stopped' ? (
                <Icon name="x" size={14} strokeWidth={2.5} />
              ) : (
                i + 1
              )}
            </span>
            <span className="max-w-full min-w-0 leading-snug break-words">
              {s.label}
              {state === 'done' ? <span className="sr-only"> (done)</span> : null}
              {state === 'stopped' ? <span className="sr-only"> (stopped)</span> : null}
              {skipped ? <span className="sr-only"> (not done yet)</span> : null}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** 6px bar. `value` 0..1. Pass `label` for the accessible name. */
export function ProgressBar({ value, tone = 'brand', label, className }: { value: number; tone?: 'brand' | 'success'; label: string; className?: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100)
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      className={cn('h-1.5 overflow-hidden rounded-full inset-track', className)}
    >
      {/* Grows with transform (no layout per frame); the rounded track clips the ends. */}
      <div
        className={cn(
          'h-full w-full origin-left transition-transform duration-200 ease-[var(--ease-tactile)] motion-reduce:transition-none',
          tone === 'success' ? 'bg-success' : 'bg-brand',
        )}
        style={{ transform: `scaleX(${pct / 100})` }}
      />
    </div>
  )
}

/** 56px ring with a 7px stroke and "done/total" in the middle (Home first run "3/4"). */
export function ProgressRing({ done, total, label, size = 56, className }: { done: number; total: number; label: string; size?: number; className?: string }) {
  const stroke = 7
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const frac = total > 0 ? Math.max(0, Math.min(1, done / total)) : 0
  return (
    <div
      role="img"
      aria-label={`${label}: ${done} of ${total}`}
      className={cn('relative inline-flex shrink-0 items-center justify-center rounded-full bg-surface shadow-raised-sm', className)}
      style={{ width: size, height: size }}
    >
      {/* inset well under the track */}
      <span aria-hidden className="absolute inset-[9px] rounded-full bg-field shadow-inset-sm" />
      <svg width={size} height={size} className="relative -rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--brand)"
          strokeWidth={stroke}
          strokeLinecap={frac > 0 && frac < 1 ? 'round' : 'butt'}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
        />
      </svg>
      <b className="absolute text-small font-bold text-ink tabular-nums">
        {done}/{total}
      </b>
    </div>
  )
}
