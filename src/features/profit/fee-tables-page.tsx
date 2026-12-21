/**
 * Settings → Fee tables (V2 Week 4, tier A). Read-only.
 *
 * One row per marketplace and category the brand sells in. Kuinn seeds no fee or rate, so every
 * table reads "Not set" until the brand enters its own; entering one comes with the editor later
 * (the update answers 501 today), so there is no edit button for any role. No rule numbers are
 * shown here. Behind GET /tenants/me `capabilities.profit_enabled`; a 501 hides the list.
 */
import { isNotImplemented } from '@/api/errors'
import { PageHeader } from '@/components/app/page-header'
import { LaCard } from '@/components/la'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { NotAvailableYet } from '@/components/states/not-available-yet'
import { NotFound } from '@/components/states/not-found'
import { Skeleton } from '@/components/ui/skeleton'
import { useBrandProfile } from '@/features/brand/api'
import { useFeeTables, useProfitEnabled } from './api'
import { feeTableRows } from './model'

const DESCRIPTION = 'The marketplace fees Kuinn uses for the profit check, one table per marketplace and category.'

export function FeeTablesPage() {
  const profile = useBrandProfile()
  const enabled = useProfitEnabled()
  const tables = useFeeTables()

  let body
  if (profile.isPending || (enabled && tables.isPending)) body = <Skeleton aria-busy="true" className="h-48 rounded-card" />
  else if (profile.isError && !profile.data)
    body = (
      <LaCard pad="none">
        <ErrorState error={profile.error} title="Couldn’t load your brand" onRetry={() => void profile.refetch()} />
      </LaCard>
    )
  else if (!enabled) body = <NotFound title="Fee tables are not on for this brand" description="Nothing is changed." backTo="/settings" backLabel="Back to settings" />
  else if (isNotImplemented(tables.error))
    body = (
      <LaCard pad="none">
        <NotAvailableYet title="Fee tables are not available yet" description="Nothing is changed." />
      </LaCard>
    )
  else if (tables.isError)
    body = (
      <LaCard pad="none">
        <ErrorState error={tables.error} title="Couldn’t load the fee tables" onRetry={() => void tables.refetch()} />
      </LaCard>
    )
  else {
    const rows = feeTableRows(tables.data)
    body = rows.length ? (
      <LaCard data-testid="fee-tables">
        <p className="text-small text-ink-2">
          Kuinn holds no fee numbers. Until you enter your own, every table reads Not set and the profit check shows no fee or profit figure.
        </p>
        <ul className="mt-3 flex flex-col">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-line py-3 last:border-b-0" data-testid="fee-table" data-set={r.set}>
              <span className="min-w-0 flex-1 text-body break-words text-ink">
                {r.category}
                <span className="text-ink-3"> · {r.marketplace}</span>
              </span>
              <span className={r.set ? 'shrink-0 text-small text-ink' : 'shrink-0 text-small text-ink-3'} data-testid="fee-table-state">
                {r.state}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-caption text-ink-3">Entering your own table comes later.</p>
      </LaCard>
    ) : (
      <LaCard pad="none" data-testid="fee-tables-empty">
        <EmptyState title="No fee tables yet" description="A table appears here for each marketplace and category you sell in." />
      </LaCard>
    )
  }

  return (
    <>
      <PageHeader title="Fee tables" description={DESCRIPTION} />
      {body}
    </>
  )
}
