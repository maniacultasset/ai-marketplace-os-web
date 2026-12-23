/**
 * The range's AI spend broken down by feature, marketplace, part of Kuinn and SKU (V2 Week 3), each in
 * the server's order (highest first). A row with no tag reads "Not tagged" (SKU: "No SKU");
 * the SKUs past the listed 50 come as one "other" line.
 */
import { CardHead, LaCard } from '@/components/la'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { agentLabel, featureLabel, formatCalls, marketplaceLabel, skuLabel, UNTAGGED, type AiSpend } from './model'
import { Usd } from './usd'

interface Row {
  key: string
  label: string
  untagged: boolean
  calls: number
  spent: string | null
}

function BreakdownTable({ title, sub, rows, testId, empty }: { title: string; sub: string; rows: Row[]; testId: string; empty: string }) {
  return (
    <LaCard pad="none" className="min-w-0" data-testid={testId}>
      <div className="p-5 pb-3">
        <CardHead title={title} sub={sub} />
      </div>
      {rows.length ? (
        <Table aria-label={title}>
          <TableHeader>
            <TableRow>
              <TableHead>{title.replace(/^By /, '').replace(/^\w/, (c) => c.toUpperCase())}</TableHead>
              <TableHead className="text-right">Calls</TableHead>
              <TableHead className="text-right">Spent</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.key} data-testid={`${testId}-row`}>
                <TableCell className={r.untagged ? 'text-ink-2 italic' : 'break-all text-ink'}>{r.label}</TableCell>
                <TableCell className="text-right whitespace-nowrap tabular-nums">{formatCalls(r.calls)}</TableCell>
                <TableCell className="text-right">
                  <Usd value={r.spent} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <p className="px-5 pb-5 text-small text-ink-2">{empty}</p>
      )}
    </LaCard>
  )
}

function AgentTable({ spend }: { spend: AiSpend }) {
  return (
    <LaCard pad="none" className="min-w-0" data-testid="by-agent">
      <div className="p-5 pb-3">
        <CardHead title="By part of Kuinn" sub="Which part of the work spent it, split as the days are." />
      </div>
      {spend.by_agent.length ? (
        <Table aria-label="By part of Kuinn">
          <TableHeader>
            <TableRow>
              <TableHead>Part of Kuinn</TableHead>
              <TableHead className="text-right">Calls</TableHead>
              <TableHead className="text-right">Drafting</TableHead>
              <TableHead className="text-right">Scans</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {spend.by_agent.map((a) => (
              <TableRow key={a.agent_name} data-testid="by-agent-row">
                <TableCell>{agentLabel(a.agent_name)}</TableCell>
                <TableCell className="text-right whitespace-nowrap tabular-nums">{formatCalls(a.calls)}</TableCell>
                <TableCell className="text-right">
                  <Usd value={a.drafting_spent_usd} />
                </TableCell>
                <TableCell className="text-right">
                  <Usd value={a.scan_spent_usd} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <p className="px-5 pb-5 text-small text-ink-2">No part of Kuinn spent anything in this range.</p>
      )}
    </LaCard>
  )
}

export function SpendBreakdowns({ spend }: { spend: AiSpend }) {
  const features: Row[] = spend.by_feature.map((f) => ({
    key: f.feature ?? '_none',
    label: featureLabel(f.feature),
    untagged: f.feature == null,
    calls: f.calls,
    spent: f.spent_usd,
  }))
  const markets: Row[] = spend.by_marketplace.map((m) => ({
    key: m.marketplace ?? '_none',
    label: marketplaceLabel(m.marketplace),
    untagged: m.marketplace == null,
    calls: m.calls,
    spent: m.spent_usd,
  }))
  const skus: Row[] = spend.by_sku.rows.map((s) => ({
    key: s.sku ?? '_none',
    label: skuLabel(s.sku),
    untagged: s.sku == null || s.sku === '',
    calls: s.calls,
    spent: s.spent_usd,
  }))
  const other = spend.by_sku.other
  if (other)
    skus.push({
      key: '_other',
      label: `${other.skus} more ${other.skus === 1 ? 'SKU' : 'SKUs'}`,
      untagged: true,
      calls: other.calls,
      spent: other.spent_usd,
    })
  return (
    <section aria-label="Breakdowns" className="grid gap-3 lg:grid-cols-2">
      <BreakdownTable title="By feature" sub={`What the spend was for. ${UNTAGGED}: recorded with no feature.`} rows={features} testId="by-feature" empty="Nothing in this range." />
      <BreakdownTable title="By marketplace" sub={`Where the listing is sold. ${UNTAGGED}: no marketplace on the call.`} rows={markets} testId="by-marketplace" empty="Nothing in this range." />
      <AgentTable spend={spend} />
      <BreakdownTable title="By SKU" sub="The 50 SKUs with the highest spend; the rest in one line." rows={skus} testId="by-sku" empty="Nothing in this range." />
    </section>
  )
}
