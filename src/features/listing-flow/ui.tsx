/**
 * Pieces shared by the listing-flow screens (p12, p13, p14, p18): the page head with the product
 * tile, the vertical timeline (hi-fi `.tl`: dot 12, line 2), the quality-gate list, the
 * key-value proof list and content-shaped skeletons.
 */
import type { ComponentProps, ReactNode } from 'react'
import { CHIP_META, Icon, StatusChip, UnavailableButton, type ChipStatus } from '@/components/la'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import type { ActionState } from '@/features/listings/model'
import { cn } from '@/lib/utils'
import { onlyRecommended, type GateResult, type GateState } from './gates'
import type { StepState } from './run-steps'

/* ---------------------------------------------------------------------------------------------- */

/**
 * 56px product tile. The API has no image URL for a product, so it is the neutral box glyph in a
 * raised matte squircle (same tokens as `IconTile`, one size up).
 */
export function ProductTile({ size = 56, className }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      data-slot="icon-tile"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-[14px] border border-[var(--tile-neutral-line)] bg-[var(--tile-neutral-bg)] text-[var(--tile-neutral-fg)] shadow-raised-sm',
        className,
      )}
      style={{ width: size, height: size }}
    >
      <Icon name="box" size={Math.round(size * 0.46)} />
    </span>
  )
}

/**
 * hi-fi `.phd`: tile + H1 + one muted line on the left, chips and actions on the right. With a tile
 * the right slot centres on the tile + title block; `align="start"` keeps it on the first line for
 * long titles that wrap.
 */
export function ScreenHead({
  title,
  sub,
  right,
  tile = true,
  align,
}: {
  title: ReactNode
  sub?: ReactNode
  right?: ReactNode
  tile?: boolean
  align?: 'center' | 'start'
}) {
  const centred = (align ?? (tile ? 'center' : 'start')) === 'center'
  return (
    <header className={cn('mb-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:justify-between sm:gap-x-4', centred ? 'sm:items-center' : 'sm:items-start')}>
      <div className="flex min-w-0 items-center gap-3.5 sm:flex-1 sm:basis-72">
        {tile ? <ProductTile /> : null}
        <div className="min-w-0">
          {/* A Skeleton is a div: render it in place of the heading, never inside it. */}
          {title == null ? (
            <Skeleton className="h-8 w-72 max-w-[60vw]" data-testid="screen-title-loading" />
          ) : (
            <h1 className="font-display text-h1 break-words text-ink sm:truncate" title={typeof title === 'string' ? title : undefined} data-testid="screen-title">
              {title}
            </h1>
          )}
          {sub ? <p className="mt-1 text-body text-ink-2">{sub}</p> : null}
        </div>
      </div>
      {right ? <div className="flex min-w-0 flex-wrap items-center gap-2">{right}</div> : null}
    </header>
  )
}

/* ---------------------------------------------------------------------------------------------- */

export type DotTone = 'ok' | 'now' | 'need' | 'bad' | 'todo'

const DOT: Record<DotTone, string> = {
  ok: 'border-success bg-success',
  // One calm ring on the step in progress: opacity and transform only, stopped under reduced motion.
  now: 'border-brand bg-brand shadow-selected after:absolute after:inset-[-4px] after:rounded-full after:border-2 after:border-brand/30 motion-safe:after:animate-ping',
  need: 'border-attention bg-attention',
  bad: 'border-danger bg-danger',
  todo: 'border-ink-3 bg-field shadow-inset-sm',
}

const DOT_WORD: Record<DotTone, string> = { ok: 'Done', now: 'In progress', need: 'Needs you', bad: 'Failed', todo: 'Not started' }

export const stepTone = (s: StepState): DotTone =>
  s === 'done' ? 'ok' : s === 'now' ? 'now' : s === 'needs-you' ? 'need' : s === 'failed' ? 'bad' : 'todo'

/** hi-fi `.tl`. Each item's state is in its accessible text, never the dot colour alone. */
export function Timeline({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <ol aria-label={label} className={cn('relative m-0 list-none pl-5 before:absolute before:top-1.5 before:bottom-1.5 before:left-[5px] before:w-0.5 before:bg-line', className)}>
      {children}
    </ol>
  )
}

export function TimelineItem({
  tone,
  children,
  meta,
  className,
}: {
  tone: DotTone
  children: ReactNode
  /** Small ink-3 line (the hi-fi `small`): above the text for log entries, below for steps. */
  meta?: ReactNode
  className?: string
}) {
  return (
    <li className={cn('relative pb-3.5 text-small last:pb-0', className)} data-tone={tone}>
      <span aria-hidden className={cn('absolute top-[3px] -left-5 size-3 rounded-full border-2', DOT[tone])} />
      <span className="sr-only">{DOT_WORD[tone]}: </span>
      {children}
      {meta ? <span className="block text-caption text-ink-3">{meta}</span> : null}
    </li>
  )
}

/* ---------------------------------------------------------------------------------------------- */

export const GATE_CHIP: Record<GateState, ChipStatus> = {
  passed: 'live',
  working: 'working',
  warning: 'needs-you',
  blocked: 'blocked',
  unchecked: 'not-listed',
}

const GATE_WORD: Record<GateState, string> = {
  passed: 'Passed',
  working: 'In progress',
  warning: 'Warning',
  blocked: 'Blocked',
  unchecked: 'Not checked yet',
}

/**
 * A gate's chip and word. A gate whose only findings are recommended attributes has nothing to
 * fix, so it reads as passed; its note says how many attributes are recommended.
 */
export function gateChip(g: Pick<GateResult, 'state' | 'findings'>): ChipStatus {
  return onlyRecommended(g) ? 'live' : GATE_CHIP[g.state]
}

export function gateWord(g: Pick<GateResult, 'state' | 'findings'>): string {
  return onlyRecommended(g) ? 'Passed' : GATE_WORD[g.state]
}

/** p13 grid (two columns, chip then label) or p18 list (label left, chip right). */
export function GateList({ gates, layout = 'grid' }: { gates: readonly GateResult[]; layout?: 'grid' | 'list' }) {
  return (
    <ul
      data-testid="quality-gates"
      className={cn('m-0 list-none p-0', layout === 'grid' ? 'mt-3 grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2' : 'mt-3 flex flex-col gap-2')}
    >
      {gates.map((g) => {
        const chip = <StatusChip status={gateChip(g)} iconOnly label={`${g.label}: ${gateWord(g)}. ${g.note}`} />
        return (
          <li
            key={g.id}
            data-gate={g.id}
            data-state={g.state}
            className={cn('flex items-center gap-1.5 text-small', layout === 'list' && 'min-h-7 justify-between text-body')}
          >
            {layout === 'grid' ? chip : null}
            <span className={cn(g.state === 'unchecked' ? 'text-ink-2' : 'text-ink')}>{g.label}</span>
            {layout === 'list' ? (
              g.state === 'blocked' ? <StatusChip status="blocked" /> : chip
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}

/** The gate list's shape while its reads settle, so the gates paint once (same grid or list). */
export function GateListSkeleton({ layout = 'grid', className }: { layout?: 'grid' | 'list'; className?: string }) {
  return (
    <ul
      aria-hidden
      data-testid="quality-gates-loading"
      className={cn('m-0 list-none p-0', layout === 'grid' ? 'mt-3 grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2' : 'mt-3 flex flex-col gap-2', className)}
    >
      {Array.from({ length: 9 }, (_, i) => (
        <li key={i} className={cn('flex items-center gap-1.5', layout === 'list' && 'min-h-7 flex-row-reverse justify-between')}>
          <Skeleton className="size-4 rounded-full" />
          <Skeleton className="h-4 w-24" />
        </li>
      ))}
    </ul>
  )
}

/** The glyph legend under a gate list, so the states never rely on colour or hover alone. */
export function GateLegend({ className }: { className?: string }) {
  const items: [ChipStatus, string][] = [
    ['live', 'passed'],
    ['needs-you', 'warning'],
    ['blocked', 'blocked'],
    ['not-listed', 'not checked yet'],
  ]
  return (
    <p className={cn('text-caption text-ink-3', className)}>
      {items.map(([s, w], i) => (
        <span key={s}>
          {i ? ' · ' : ''}
          <span aria-hidden>{CHIP_META[s].glyph}</span> {w}
        </span>
      ))}
    </p>
  )
}

/* ---------------------------------------------------------------------------------------------- */

/** hi-fi `.kv`: 130px muted terms, 13px values. */
export function KeyValues({ rows, className }: { rows: readonly { term: string; value: ReactNode; testId?: string }[]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-[130px_minmax(0,1fr)] gap-x-3 gap-y-2 text-small', className)}>
      {rows.map((r) => (
        <div key={r.term} className="contents">
          <dt className="text-ink-3">{r.term}</dt>
          <dd className="m-0 min-w-0 break-words text-ink" data-testid={r.testId}>
            {r.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/* ---------------------------------------------------------------------------------------------- */

export function HeadSkeleton() {
  return (
    <div className="mb-5 flex items-center gap-3.5" aria-hidden>
      <Skeleton className="size-14 rounded-2xl" />
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-72 max-w-[60vw]" />
        <Skeleton className="h-4 w-48" />
      </div>
    </div>
  )
}

export function CardSkeleton({ lines = 4, className }: { lines?: number; className?: string }) {
  return (
    <div className={cn('rounded-card border border-line bg-surface p-5 shadow-raised-md', className)} aria-hidden>
      <Skeleton className="h-5 w-32" />
      <div className="mt-4 flex flex-col gap-3">
        {Array.from({ length: lines }, (_, i) => (
          <Skeleton key={i} className="h-4" style={{ width: `${85 - i * 9}%` }} />
        ))}
      </div>
    </div>
  )
}

/**
 * p13 product line and marketplace tabs, until the product and its listings are read. `children`
 * (the approval banner) sits between them, exactly where it sits once they land.
 */
export function ReviewTopSkeleton({ children }: { children?: ReactNode }) {
  return (
    <div data-testid="review-top-loading">
      <Skeleton className="mb-3 h-4 w-56" />
      {children}
      <div aria-hidden className="mb-5 flex h-[42px] items-center gap-4 border-b border-line">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-4 w-20" />
      </div>
    </div>
  )
}

/** p13 "How it will read": head, image box, title and bullets, then the preview note. */
export function ReadsAsSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn('rounded-card border border-line bg-surface p-5 shadow-raised-md', className)} aria-hidden>
      <Skeleton className="h-5 w-56" />
      <Skeleton className="mt-1.5 h-4 w-44" />
      <div className="mt-4 flex flex-col items-start gap-4 sm:flex-row">
        <Skeleton className="size-[130px] shrink-0 rounded-xl" />
        <div className="flex w-full min-w-0 flex-1 flex-col gap-3">
          <Skeleton className="h-6 w-3/4" />
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-4" style={{ width: `${92 - i * 8}%` }} />
          ))}
        </div>
      </div>
      <div className="mt-4 border-t border-line pt-3">
        <Skeleton className="h-3 w-72 max-w-full" />
      </div>
    </div>
  )
}

/** A real action that is off for a reason: the reason is the tooltip and accessible description. */
export function ActionButton({
  state,
  children,
  ...props
}: { state: ActionState; children: ReactNode } & Omit<ComponentProps<typeof Button>, 'children'>) {
  if (!state.show) return null
  if (state.enabled) return <Button {...props}>{children}</Button>
  const { onClick: _ignored, disabled: _d, asChild: _a, ...rest } = props
  return (
    <UnavailableButton {...rest} reason={state.reason ?? 'Not available right now.'}>
      {children}
    </UnavailableButton>
  )
}
