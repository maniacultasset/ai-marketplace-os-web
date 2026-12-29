/**
 * "Check and finish": every answer with Change, what is still needed, and which marketplaces Kuinn
 * writes for. Nothing is asked here, and nothing is saved or written until a button is pressed.
 */
import { useState } from 'react'
import { MarketplaceName } from '@/components/la'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { sendGroups, type CheckRow, type SendRow } from '../check-rows'
import type { Marketplace } from '../catalog-model'
import { ListOnPicker } from '../list-on'

export interface CheckFacts {
  rows: CheckRow[]
  needed: { approve: CheckRow[]; send: SendRow[] }
  /** What the type needs could not be read, or is still being read: the list may be too short. */
  needsState: 'ready' | 'pending' | 'error'
  onRetryNeeds: () => void
  /** Said when nothing is missing. */
  allSet: string
  listOn: Marketplace[]
  listOnPending: boolean
  onListOn: (next: Marketplace[]) => void
  connected: readonly Marketplace[] | null
  connectedUnknown: boolean
  /** Ticked before it is connected: what that means, per marketplace. */
  connectLater: { marketplace: Marketplace; text: string }[]
  aiPaused: boolean
  /** Quiet lines: what Kuinn reads from the photos. */
  notes: string[]
  /** The name and the Colour answer say different colours. It informs: nothing is locked by it. */
  twoColours: string | null
  /** Why nothing is written now, when it is not. */
  reason: string | null
  /** Saved: the answers are locked, so nothing here changes them. */
  locked: boolean
}

export function CheckStep({ c, onOpen }: { c: CheckFacts; onOpen: (row: CheckRow) => void }) {
  const [choosing, setChoosing] = useState(false)
  const { approve, send } = c.needed
  const [name, look] = ['Name', 'Look'].map((label) => c.rows.find((r) => r.label === label))
  return (
    <div className="flex flex-col gap-5">
      <dl className="flex flex-col" data-testid="check-rows">
        {c.rows.map((r) => (
          <div key={r.label} className="flex min-h-11 items-center gap-3 border-b border-line text-body sm:min-h-9">
            <dt className="w-24 shrink-0 text-ink-2">{r.label}</dt>
            <dd className="min-w-0 flex-1 text-right font-semibold [overflow-wrap:anywhere] text-ink">{r.value}</dd>
            {c.locked ? null : (
              <dd>
                <RowButton label={`Change ${r.label}`} onClick={() => onOpen(r)}>
                  Change
                </RowButton>
              </dd>
            )}
          </div>
        ))}
      </dl>
      {c.locked ? null : (
        <>
          {c.twoColours && name && look ? (
            <div role="group" aria-label="Two colours" className="rounded-tile border border-attention-line bg-attention-bg px-3 py-2" data-testid="two-colours">
              <p className="text-small text-ink">{c.twoColours}</p>
              <div className="flex flex-wrap gap-x-4">
                <RowButton onClick={() => onOpen(name)}>Change name</RowButton>
                <RowButton onClick={() => onOpen(look)}>Change colour</RowButton>
              </div>
            </div>
          ) : null}
          {approve.length || send.length ? (
            <div className="flex flex-col gap-4" data-testid="still-needed">
              <Needed title="Needed before you approve" rows={approve} onOpen={onOpen} />
              {sendGroups(send, c.listOn).map((g) => (
                <Needed key={g.title} title={g.title} rows={g.rows} onOpen={onOpen} />
              ))}
            </div>
          ) : c.needsState === 'ready' ? (
            <p className="text-small text-ink-2" data-testid="needs-done">
              {c.allSet}
            </p>
          ) : null}
          {c.needsState === 'error' ? (
            <p className="text-small text-ink-2" role="status" data-testid="needs-error">
              The list of what this type needs did not load, so more may be needed.{' '}
              <Button type="button" variant="link" size="sm" onClick={c.onRetryNeeds}>
                Try again
              </Button>
            </p>
          ) : c.needsState === 'pending' ? (
            <p className="text-small text-ink-2" role="status">
              Checking what this type needs
            </p>
          ) : null}
          <section aria-labelledby="g-writes-for" className="flex flex-col gap-2" data-testid="writes-for">
            <div className="flex min-h-11 items-center justify-between gap-3 text-small text-ink-2">
              {c.listOnPending ? (
                <Skeleton className="h-5 w-40" aria-label="Loading marketplaces" />
              ) : (
                <h2 id="g-writes-for" className="flex min-w-0 flex-wrap items-center gap-2 font-normal">
                  {c.listOn.length ? 'Writing for' : 'No marketplace is chosen'}
                  {c.listOn.map((m) => (
                    <MarketplaceName key={m} id={m} size="sm" />
                  ))}
                </h2>
              )}
              <RowButton label="Change marketplaces" expanded={choosing} onClick={() => setChoosing((on) => !on)}>
                {choosing ? 'Close' : 'Change'}
              </RowButton>
            </div>
            {choosing ? (
              <ListOnPicker foldRoadmap value={c.listOn} onChange={c.onListOn} connected={c.connected} connectedUnknown={c.connectedUnknown} aiPaused={c.aiPaused} />
            ) : (
              c.connectLater.map(({ marketplace, text }) => (
                <p key={marketplace} className="text-caption text-ink-2" data-testid={`guided-connect-later-${marketplace}`}>
                  {text}
                </p>
              ))
            )}
          </section>
          {c.notes.map((n) => (
            <p key={n} className="text-small text-ink-2">
              {n}
            </p>
          ))}
          {c.reason ? (
            <p id="guided-reason" className="text-small text-ink" data-testid="cannot-write">
              {c.reason}
            </p>
          ) : null}
        </>
      )}
    </div>
  )
}

function RowButton({ label, expanded, onClick, children }: { /** When the words alone do not say what it opens. */ label?: string; expanded?: boolean; onClick: () => void; children: string }) {
  return (
    <button type="button" aria-label={label} aria-expanded={expanded} onClick={onClick} className="focus-ring inline-flex min-h-11 min-w-11 shrink-0 items-center rounded-sm text-small font-semibold text-brand sm:min-h-8 sm:min-w-0">
      {children}
    </button>
  )
}

function Needed({ title, rows, onOpen }: { title: string; rows: readonly CheckRow[]; onOpen: (row: CheckRow) => void }) {
  if (!rows.length) return null
  return (
    <section>
      <h2 className="text-small font-bold text-ink">{title}</h2>
      <ul className="mt-1 flex flex-wrap gap-x-4">
        {rows.map((r) => (
          <li key={r.label}>
            <RowButton label={`Add: ${r.label}`} onClick={() => onOpen(r)}>
              {r.label}
            </RowButton>
          </li>
        ))}
      </ul>
    </section>
  )
}
