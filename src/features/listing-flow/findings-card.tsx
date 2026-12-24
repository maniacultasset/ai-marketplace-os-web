/**
 * "What the checks found" on Review, in three groups (client feedback item 10): what must be
 * fixed before approval, the recommended attributes to add, and the other warnings. Each group
 * shows a few rows and opens the rest on request.
 */
import { Link } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { CardHead, LaCard, StatusChip } from '@/components/la'
import { Button } from '@/components/ui/button'
import { fieldLabel, findingText, sellerFinding } from './format'
import { groupRepeats, plural, SKUS_SHOWN, whereRepeated, type ErrorItem, type RepeatedFinding } from './gates'
import { addOnProductLink, groupFindings, recommendedHelp, recommendedKey } from './recommended'

/** Rows each group shows before "Show N more". */
export const GROUP_SHOWN = 3

/**
 * Which sizes and colours one row stands for: the first few by SKU, and all of them on request, since
 * each one has to be fixed. Nothing when only the product itself is named.
 */
export function FindingSkus({ row }: { row: RepeatedFinding }) {
  const [all, setAll] = useState(false)
  const where = whereRepeated(row, all)
  if (!where) return null
  return (
    <p className="text-caption [overflow-wrap:anywhere] text-ink-3">
      <span data-testid="finding-skus">{where}</span>
      {row.skus.length > SKUS_SHOWN ? (
        <>
          {' '}
          <Button
            variant="link"
            size="sm"
            className="hit-area h-auto p-0 align-baseline text-caption font-semibold"
            aria-expanded={all}
            onClick={() => setAll((o) => !o)}
          >
            {all ? 'Show fewer SKUs' : `Show all ${row.skus.length} SKUs`}
          </Button>
        </>
      ) : null}
    </p>
  )
}

/** One finding in seller words: plain message, where it is, the field, the value, a suggestion meant for them. */
export function FindingBody({ row }: { row: RepeatedFinding }) {
  const f = row.finding
  // Seller words (labels, no agent guidance) with the value line that says "sent" only for a
  // marketplace's answer.
  const s = sellerFinding(f)
  const t = findingText(f)
  return (
    <div className="min-w-0 flex-1">
      <p className="text-body text-ink">{s.message}</p>
      <FindingSkus row={row} />
      <p className="text-caption text-ink-3">
        <span title={f.field}>{fieldLabel(f.field)}</span>
        {t.value ? ` · ${t.value}` : ''}
      </p>
      {s.action ? <p className="mt-0.5 text-small text-ink-2">{s.action}</p> : null}
    </div>
  )
}

function Group({
  title,
  sub,
  items,
  more,
  testId,
  children,
}: {
  title: string
  sub?: string
  items: readonly ErrorItem[]
  /** The words after "Show" for this many hidden findings. */
  more: (hidden: number) => string
  testId: string
  children: (row: RepeatedFinding) => ReactNode
}) {
  const [all, setAll] = useState(false)
  const rows = groupRepeats(items)
  // Counted in findings, like the number in the title, though five sizes with one problem are one row.
  const hidden = rows.slice(GROUP_SHOWN).reduce((n, r) => n + r.count, 0)
  const shown = all ? rows : rows.slice(0, GROUP_SHOWN)
  return (
    <section className="mt-4 first:mt-3" data-testid={testId} aria-label={title}>
      <h4 className="text-small font-semibold text-ink">
        {title} <span className="font-normal text-ink-3 tabular-nums">· {items.length}</span>
      </h4>
      {sub ? <p className="text-caption text-ink-3">{sub}</p> : null}
      <ul className="m-0 mt-1 flex list-none flex-col p-0">
        {shown.map((r, i) => (
          <li key={i} className="flex items-start gap-3 border-b border-line py-3 last:border-b-0 last:pb-0">
            {children(r)}
          </li>
        ))}
      </ul>
      {hidden ? (
        <Button variant="ghost" size="sm" className="mt-1 -ml-2" aria-expanded={all} onClick={() => setAll((o) => !o)}>
          {all ? 'Show fewer' : `Show ${more(hidden)}`}
        </Button>
      ) : null}
    </section>
  )
}

export function FindingsCard({ findings, productId }: { findings: readonly ErrorItem[]; productId: string | null | undefined }) {
  const { blocking, recommended, warnings } = groupFindings(findings)
  return (
    <LaCard data-testid="findings" id="findings" className="scroll-mt-20 md:scroll-mt-4">
      <CardHead title="What the checks found" />
      {blocking.length ? (
        <Group title="Must fix before approval" items={blocking} more={(n) => `${n} more to fix`} testId="findings-blocking">
          {(row) => (
            <>
              <StatusChip status="blocked" iconOnly label="Blocking" />
              <FindingBody row={row} />
            </>
          )}
        </Group>
      ) : null}
      {recommended.length ? (
        <Group
          title="Recommended to add"
          sub="Not needed for approval. Add one only if you know it, then write again to use it."
          items={recommended}
          more={(n) => plural(n, 'more recommendation')}
          testId="findings-recommended"
        >
          {(row) => {
            const f = row.finding
            const key = recommendedKey(f)
            return (
              <>
                <StatusChip status="draft" iconOnly label="Recommended" />
                <div className="min-w-0 flex-1">
                  <p className="text-body text-ink">{fieldLabel(f.field)}</p>
                  <p className="text-small text-ink-2">{recommendedHelp(key)}</p>
                  {productId ? (
                    <Link
                      {...addOnProductLink(productId, key)}
                      className="focus-ring mt-0.5 inline-block rounded-sm text-small font-semibold text-brand hover:underline"
                      data-testid={`recommended-add-${key}`}
                    >
                      Add on the product
                    </Link>
                  ) : null}
                </div>
              </>
            )
          }}
        </Group>
      ) : null}
      {warnings.length ? (
        <Group title={blocking.length || recommended.length ? 'Other warnings' : 'Warnings'} items={warnings} more={(n) => plural(n, 'more warning')} testId="findings-warnings">
          {(row) => (
            <>
              <StatusChip status="needs-you" iconOnly label="Warning" />
              <FindingBody row={row} />
            </>
          )}
        </Group>
      ) : null}
    </LaCard>
  )
}
