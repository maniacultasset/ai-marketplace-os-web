import { columnHelper, DataTable } from '@/components/data-table'
import { EmptyState } from '@/components/states/empty-state'
import { Button } from '@/components/ui/button'
import type { RulesFilters } from '@/lib/query-keys'
import { plainField, ruleTypeLabel, severityText, type Rule } from './labels'
import { CategoryText, EnabledDot, MarketplaceMark, ScopeBadge } from './rule-badges'
import { RulesFiltersBar } from './rules-filters'
import type { useRulesList } from './use-rules'
import { CONCEPT_ICON } from '@/components/la/concept-icons'

const col = columnHelper<Rule>()
const columns = col.columns([
  col.accessor('marketplace', {
    header: 'Marketplace',
    cell: (c) => <MarketplaceMark marketplace={c.getValue()} compact />,
    meta: { className: 'w-10 sm:w-32' },
  }),
  col.accessor('category', {
    header: 'Category',
    cell: (c) => <CategoryText category={c.getValue()} />,
    meta: { className: 'hidden md:table-cell' },
  }),
  col.accessor('field', {
    header: 'Field',
    cell: (c) => (
      // The code stays one hover away, and in the rule's own sheet.
      <span title={c.getValue()}>{plainField(c.getValue())}</span>
    ),
    meta: { className: 'max-w-32 truncate sm:max-w-56' },
  }),
  col.accessor('rule_type', {
    header: 'Rule type',
    // A real button so keyboard users can open the row (its click bubbles to the row handler).
    cell: (c) => (
      <button
        type="button"
        className="rounded-sm text-left font-medium whitespace-nowrap underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        {ruleTypeLabel(c.getValue())}
      </button>
    ),
  }),
  col.accessor('severity', {
    header: 'If it fails',
    cell: (c) => <span className="text-ink-2">{severityText(c.getValue())}</span>,
    meta: { className: 'hidden w-24 whitespace-nowrap sm:table-cell' },
  }),
  col.accessor('version', {
    header: 'Version',
    cell: (c) => <span className="text-muted-foreground tabular-nums">v{c.getValue()}</span>,
    meta: { className: 'hidden w-20 lg:table-cell' },
  }),
  col.accessor('enabled', {
    header: 'Enabled',
    cell: (c) => <EnabledDot enabled={c.getValue()} />,
    meta: { className: 'hidden w-20 sm:table-cell' },
  }),
  col.accessor('scope', {
    header: 'Scope',
    cell: (c) => <ScopeBadge scope={c.getValue()} />,
    meta: { className: 'hidden w-24 lg:table-cell' },
  }),
])

export function RulesTable({
  list,
  filters,
  onFiltersChange,
  onOpenRule,
}: {
  list: ReturnType<typeof useRulesList>
  filters: RulesFilters
  onFiltersChange: (next: RulesFilters) => void
  onOpenRule: (rule: Rule) => void
}) {
  const filtered = !!filters.marketplace || !!filters.category
  const n = list.rows.length
  const meta =
    list.isPending || (list.isError && !list.data)
      ? null
      : `${n.toLocaleString('en-IN')}${list.hasNextPage ? '+' : ''} rule${n === 1 && !list.hasNextPage ? '' : 's'}`
  return (
    <DataTable
      label="Rules"
      list={list}
      columns={columns}
      getRowId={(r) => r.id}
      onRowClick={onOpenRule}
      renderCard={(r) => <RuleCard rule={r} onOpen={() => onOpenRule(r)} />}
      cardBreakpoint="xl"
      toolbar={<RulesFiltersBar value={filters} onChange={onFiltersChange} meta={meta} />}
      empty={
        filtered ? (
          <EmptyState
            compact
            icon={CONCEPT_ICON.rules}
            title="No rules match these filters"
            description={
              filters.category
                ? `No rules are set for category ${filters.category}${filters.marketplace ? ' on this marketplace' : ''}. Category must match exactly.`
                : 'No rules are set for this marketplace.'
            }
            actions={
              <Button variant="outline" size="sm" onClick={() => onFiltersChange({})}>
                Reset filters
              </Button>
            }
          />
        ) : (
          <EmptyState
            compact
            icon={CONCEPT_ICON.rules}
            title="No rules yet"
            description="Platform and brand rules appear here once they are set up."
          />
        )
      }
    />
  )
}

/** Below 1280px the table becomes cards (hi-fi build notes). The whole card opens the rule sheet. */
function RuleCard({ rule, onOpen }: { rule: Rule; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="rule-card"
      className="focus-ring flex w-full flex-col gap-2 tactile lift rounded-card border border-line bg-surface p-4 text-left shadow-raised-md active:shadow-pressed"
    >
      <span className="flex items-center justify-between gap-2">
        <MarketplaceMark marketplace={rule.marketplace} />
        <span className="shrink-0 text-caption text-ink-2">{severityText(rule.severity)}</span>
      </span>
      <span className="font-semibold text-ink">{ruleTypeLabel(rule.rule_type)}</span>
      <span className="break-words text-ink-2" title={rule.field}>
        {plainField(rule.field)}
      </span>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-ink-2">
        <CategoryText category={rule.category} />
        <span className="tabular-nums">v{rule.version}</span>
        <EnabledDot enabled={rule.enabled} />
        <ScopeBadge scope={rule.scope} />
      </span>
    </button>
  )
}
