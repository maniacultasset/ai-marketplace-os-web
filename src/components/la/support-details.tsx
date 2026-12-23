/**
 * Codes only our support team asks for (user ID, brand code, marketplace product type): one closed
 * "Details for support" line on the card they belong to, each with its copy button.
 */
import { useState } from 'react'
import { Icon } from '@/components/la/icons'
import { cn } from '@/lib/utils'

function CopyValue({ value, label, testId }: { value: string; label: string; testId?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <code className="truncate font-mono text-xs text-ink-2" title={value} data-testid={testId}>
        {value}
      </code>
      <button
        type="button"
        aria-label={copied ? `Copied ${label}` : `Copy ${label}`}
        className="-my-2 inline-flex size-10 tactile shrink-0 items-center md:size-8 justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground active:bg-pressed active:shadow-pressed focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        onClick={() =>
          void navigator.clipboard
            ?.writeText(value)
            .then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            })
            .catch(() => undefined)
        }
      >
        {copied ? <Icon name="check" size={14} className="text-success" /> : <Icon name="copy" size={14} />}
      </button>
    </span>
  )
}

export interface SupportRow {
  label: string
  value: string
  /** The copy button's words: "Copy brand ID". */
  copy: string
  testId?: string
}

export function SupportDetails({ rows, className }: { rows: readonly SupportRow[]; className?: string }) {
  return (
    <details className={cn('text-small', className)} data-testid="support-details">
      <summary className="focus-ring w-fit cursor-pointer rounded-sm py-1 font-semibold text-ink-2 hover:text-ink">Details for support</summary>
      <dl className="mt-1">
        {rows.map((r) => (
          <div key={r.label} className="grid min-w-0 gap-1 py-2 sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-center sm:gap-4">
            <dt className="text-ink-3">{r.label}</dt>
            <dd className="min-w-0">
              <CopyValue value={r.value} label={r.copy} testId={r.testId} />
            </dd>
          </div>
        ))}
      </dl>
    </details>
  )
}
