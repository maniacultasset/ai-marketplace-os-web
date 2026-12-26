/**
 * The brand's own AI spend, /ai-spend (V2 Week 3). Draft pending the team's flow review.
 * Linked from Home (Q32). Behind GET /tenants/me `capabilities.ai_spend_view_enabled`; a 501
 * reads "not available yet", never as an error.
 *
 * Today against the two daily caps (drafting, and listing-health scans apart), whether one more
 * draft would start now, then the range day by day. USD as the server sends it: sub-cent figures
 * are kept, and a figure the server does not know reads "Not known", never $0.
 */
import type { ReactNode } from 'react'
import { isForbidden, isNotImplemented } from '@/api/errors'
import { Page, PageHeader } from '@/components/app/page-header'
import { CardHead, LaCard } from '@/components/la'
import { ProgressBar } from '@/components/la/progress'
import { CHIP_TONE } from '@/components/la/status-chip'
import { Segmented } from '@/components/la/tabs'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { Forbidden } from '@/components/states/forbidden'
import { NotAvailableYet } from '@/components/states/not-available-yet'
import { NotFound } from '@/components/states/not-found'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useBrandProfile } from '@/features/brand/api'
import { presetRange } from '@/features/analytics-images/analytics/metrics'
import { useCan } from '@/lib/permissions'
import { cn } from '@/lib/utils'
import { useAiSpend, useAiSpendEnabled } from './api'
import { SpendBreakdowns } from './breakdowns'
import {
  CAP_TEXT,
  capState,
  capStateLine,
  dayTotal,
  formatSpendDay,
  isEmptyRange,
  nextGeneration,
  spendLead,
  SPEND_RANGES,
  usedPercent,
  type AiSpend,
  type AiSpendCap,
  type SpendRange,
} from './model'
import { Usd } from './usd'

const resetFmt = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })

function CapCard({ kind, cap, note }: { kind: 'brand' | 'scans'; cap: AiSpendCap; note?: ReactNode }) {
  const text = CAP_TEXT[kind]
  const state = capState(cap)
  const pct = usedPercent(cap)
  return (
    <LaCard data-testid={`cap-${kind}`} data-state={state} className="min-w-0">
      <CardHead title={text.title} sub={text.sub} />
      <p className="mt-4 text-body text-ink">
        <Usd value={cap.used_usd} className="font-display text-h2" />
        <span className="text-ink-2"> used of </span>
        <Usd value={cap.cap_usd} />
      </p>
      {pct !== null ? <ProgressBar className="mt-3" value={pct / 100} label={`${text.title}: ${pct}% of today’s budget used`} /> : null}
      <details className="mt-3 text-small">
        <summary className="focus-ring w-fit cursor-pointer rounded-sm font-semibold text-ink-2 hover:text-ink">
          See the details<span className="sr-only">: {text.title}</span>
        </summary>
        <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
          <dt className="text-ink-3">Spent</dt>
          <dd className="text-right text-ink" data-testid={`cap-${kind}-spent`}>
            <Usd value={cap.spent_usd} />
          </dd>
          <dt className="text-ink-3">Set aside for work in progress</dt>
          <dd className="text-right text-ink" data-testid={`cap-${kind}-reserved`}>
            <Usd value={cap.reserved_usd} />
          </dd>
          <dt className="text-ink-3">Left today</dt>
          <dd className="text-right text-ink">
            <Usd value={cap.remaining_usd} />
          </dd>
        </dl>
      </details>
      {/* The bar already says how much is left. A line only where it changes what happens next. */}
      {state === 'no-cap' || state === 'reached' ? (
        <p className="mt-3 text-caption text-ink-2" data-testid={`cap-${kind}-line`}>
          {capStateLine(state)}
        </p>
      ) : null}
      {note ? <p className="mt-1 text-caption text-ink-3">{note}</p> : null}
    </LaCard>
  )
}

function NextGenerationChip({ value }: { value: AiSpend['next_generation'] }) {
  const m = nextGeneration(value)
  return (
    <span
      data-testid="next-generation"
      data-value={value}
      className={cn('inline-flex h-[22px] shrink-0 items-center rounded-full border px-[9px] text-caption font-semibold whitespace-nowrap', CHIP_TONE[m.tone])}
    >
      Next listing: {m.label}
    </span>
  )
}

function Today({ spend, canDraft }: { spend: AiSpend; canDraft: boolean }) {
  const next = nextGeneration(spend.next_generation)
  const resetTime = resetFmt.format(new Date(spend.resets_at))
  const lead = spendLead(spend, resetTime, canDraft)
  return (
    <section aria-label="Today" className="flex flex-col gap-3">
      {lead ? (
        <p className="text-body font-semibold text-ink" data-testid="spend-lead">
          {lead}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="font-display text-h3 text-ink">Today</h2>
        <NextGenerationChip value={spend.next_generation} />
        <span className="text-caption text-ink-3">Resets at {resetTime} IST</span>
      </div>
      {spend.next_generation === 'allowed' ? null : (
        <p className="text-small text-ink-2" data-testid="next-generation-line">
          {next.line}
        </p>
      )}
      <div className="grid gap-3 md:grid-cols-3">
        <CapCard kind="brand" cap={spend.brand} />
        <CapCard kind="scans" cap={spend.scans} note={spend.scan_enabled ? null : 'Listing Health is off for this brand, so no scans run.'} />
        <LaCard data-testid="spend-total" className="min-w-0">
          <CardHead title="All AI spend today" sub="Writing and scans together. There is no cap on the sum." />
          <p className="mt-4">
            <Usd value={spend.total.used_usd} className="font-display text-h2 text-ink" />
          </p>
        </LaCard>
      </div>
    </section>
  )
}

function DaysTable({ spend }: { spend: AiSpend }) {
  return (
    <LaCard pad="none" className="min-w-0">
      <div className="p-5 pb-3">
        <CardHead title="Day by day" sub="Oldest first. Each day runs 5:30 am to 5:30 am IST. Work in progress is not in it." />
      </div>
      <Table aria-label="AI spend per day" data-testid="spend-days">
        <TableHeader>
          <TableRow>
            <TableHead>Day</TableHead>
            <TableHead className="text-right">Writing</TableHead>
            <TableHead className="text-right">Scans</TableHead>
            <TableHead className="text-right">Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {spend.days.map((d) => (
            <TableRow key={d.day} data-testid="spend-day">
              <TableCell className="whitespace-nowrap">{formatSpendDay(d.day)}</TableCell>
              <TableCell className="text-right">
                <Usd value={d.drafting_spent_usd} />
              </TableCell>
              <TableCell className="text-right">
                <Usd value={d.scan_spent_usd} />
              </TableCell>
              <TableCell className="text-right font-medium">
                <Usd value={dayTotal(d)} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </LaCard>
  )
}

const RANGE_LABEL: Record<SpendRange, string> = { 7: '7 days', 31: '31 days' }

export function AiSpendPage({ range, onRange }: { range: SpendRange; onRange: (r: SpendRange) => void }) {
  const profile = useBrandProfile()
  const enabled = useAiSpendEnabled()
  const can = useCan()
  // 7 days is the backend default window (ending the server's today), so no dates are sent.
  const q = useAiSpend(range === 7 ? {} : presetRange(range))

  if (profile.isPending)
    return (
      <Page>
        <Skeleton className="h-64 rounded-card" />
      </Page>
    )
  if (profile.isError && !profile.data)
    return (
      <Page>
        <LaCard pad="none">
          <ErrorState error={profile.error} title="Couldn’t load your brand" onRetry={() => void profile.refetch()} />
        </LaCard>
      </Page>
    )
  if (!enabled)
    return (
      <Page>
        <NotFound title="AI spend is not on for this brand" description="Your caps still apply to every listing and scan." backTo="/home" backLabel="Go to home" />
      </Page>
    )
  if (!can('analytics:read') || isForbidden(q.error))
    return (
      <Page>
        <Forbidden />
      </Page>
    )

  return (
    <Page className="max-w-[1180px]">
      <PageHeader
        title="AI spend"
        description="Your brand’s own AI spend in US dollars, against its daily caps."
        actions={
          <Segmented<`${SpendRange}`>
            label="Range"
            value={`${range}`}
            options={SPEND_RANGES.map((r) => ({ value: `${r}` as const, label: RANGE_LABEL[r] }))}
            onChange={(v) => onRange(Number(v) as SpendRange)}
          />
        }
      />
      {q.isPending ? (
        <div className="flex flex-col gap-3" data-testid="spend-loading">
          <Skeleton className="h-48 rounded-card" />
          <Skeleton className="h-64 rounded-card" />
        </div>
      ) : isNotImplemented(q.error) ? (
        <LaCard pad="none">
          <NotAvailableYet title="AI spend is not available yet" description="Your caps still apply to every listing and scan." />
        </LaCard>
      ) : q.error && !q.data ? (
        <LaCard pad="none">
          <ErrorState error={q.error} title="Couldn’t load your AI spend" onRetry={() => void q.refetch()} />
        </LaCard>
      ) : q.data ? (
        <div className={cn('flex flex-col gap-6', q.isPlaceholderData && 'opacity-60')}>
          <Today spend={q.data} canDraft={can('listing:generate')} />
          {isEmptyRange(q.data) ? (
            <LaCard pad="none" data-testid="spend-empty">
              <EmptyState icon="check" title="No AI spend in this range" description="Nothing was written or scanned on these days." />
            </LaCard>
          ) : (
            <>
              <DaysTable spend={q.data} />
              <SpendBreakdowns spend={q.data} />
            </>
          )}
        </div>
      ) : null}
    </Page>
  )
}
