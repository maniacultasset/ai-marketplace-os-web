/**
 * Bring into Kuinn, as Marketplace listings and a listing's read-only health report offer it: the
 * promise before it starts, one at a time, and every answer in words.
 */
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { describeError, isApiError } from '@/api/errors'
import { newIdempotencyKey } from '@/api/idempotency'
import { Banner } from '@/components/la'
import { ReferenceId } from '@/components/states/reference-id'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useAdopted, useAdoptEnabled, useAdoptSnapshot } from './api'
import { adoptOff, adoptRefusal, rowName, type AdoptOut, type ListingSnapshot } from './model'

type AdoptResult = { snapshotId: string; name: string; sku: string } & ({ ok: true; out: AdoptOut } | { ok: false; error: unknown })

export function AdoptResults({
  results,
  onClose,
  focusRef,
  on = 'list',
}: {
  results: AdoptResult[]
  onClose: () => void
  focusRef: RefObject<HTMLDivElement | null>
  /** The page it is on: the list, or one listing's report. */
  on?: 'list' | 'report'
}) {
  if (!results.length) return null
  // After a run the row's button may be gone (it becomes Open in Kuinn): focus moves here.
  return (
    <div ref={focusRef} tabIndex={-1} className="outline-none">
      <Banner
        tone={results.every((r) => r.ok) ? 'success' : 'attention'}
        role="status"
        title="Bring into Kuinn"
        data-testid="adopt-results"
        action={
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        }
      >
        <ul className="mt-1 flex flex-col gap-2 text-small" aria-label="Bring into Kuinn results, newest first">
          {results.map((r) => {
            if (r.ok)
              return (
                <li key={r.snapshotId} data-testid="adopt-done">
                  <span className="font-semibold">{r.name}</span>: {r.out.created ? 'now a Kuinn listing.' : 'already a Kuinn listing.'}{' '}
                  <Link to="/listings/$listingId/review" params={{ listingId: r.out.listing_id }} className="font-semibold hover:underline">
                    Open the Kuinn listing
                  </Link>
                </li>
              )
            const refusal = adoptRefusal(r.error, on)
            return (
              <li key={r.snapshotId} data-testid={refusal?.testId ?? 'adopt-error'}>
                <span className="font-semibold">{r.name}</span>: {refusal ? `${refusal.title}. ${refusal.line}` : `Kuinn couldn’t bring it in. ${describeError(r.error)}`}{' '}
                {refusal?.link ? (
                  <Link to={refusal.link.to} className="font-semibold hover:underline">
                    {refusal.link.label}
                  </Link>
                ) : null}
                {!refusal && isApiError(r.error) ? <ReferenceId id={r.error.correlationId} className="inline" /> : null}
              </li>
            )
          })}
        </ul>
      </Banner>
    </div>
  )
}

export function AdoptDialog({ snapshot, onClose, onConfirm }: { snapshot: ListingSnapshot | null; onClose: () => void; onConfirm: (s: ListingSnapshot) => void }) {
  return (
    <AlertDialog open={!!snapshot} onOpenChange={(o) => (o ? null : onClose())}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Bring {snapshot ? rowName(snapshot) : 'this listing'} into Kuinn?</AlertDialogTitle>
          <AlertDialogDescription>
            Kuinn makes a product and a listing from the text Amazon shows now. Nothing is sent to Amazon now.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-small text-ink-2" data-testid="adopt-promise">
          <li>Later, Kuinn only ever sends changed text, and only after it is approved in Kuinn.</li>
          <li>Kuinn never sends images, price or your seller details for this listing.</li>
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => snapshot && onConfirm(snapshot)} data-testid="adopt-confirm">
            Bring into Kuinn
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function useAdoptFlow() {
  const on = useAdoptEnabled()
  const can = useCan()
  const adopt = useAdoptSnapshot()
  /** The listing whose promise is on screen. */
  const [confirm, ask] = useState<ListingSnapshot | null>(null)
  const [results, setResults] = useState<AdoptResult[]>([])
  const [hidden, setHidden] = useState(false)
  const adopted = useAdopted()
  // The last refusal of each read. Kept when the seller closes the results.
  const [refused, setRefused] = useState<ReadonlyMap<string, unknown>>(() => new Map())
  const [answered, setAnswered] = useState(0)
  const resultsRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (answered) resultsRef.current?.focus()
  }, [answered])

  const run = (s: ListingSnapshot) => {
    ask(null)
    const base = { snapshotId: s.id, name: rowName(s), sku: s.seller_sku }
    // One key per Bring into Kuinn: the server answers a repeat of the SKU with the same listing.
    adopt.mutate(
      { snapshotId: s.id, key: newIdempotencyKey() },
      {
        onSuccess: (out) => {
          setResults((r) => [{ ...base, ok: true as const, out }, ...r.filter((x) => x.snapshotId !== s.id)])
          setAnswered((n) => n + 1)
        },
        onError: (error) => {
          if (adoptOff(error)) {
            setHidden(true)
            return
          }
          setRefused((m) => new Map(m).set(s.id, error))
          setResults((r) => [{ ...base, ok: false as const, error }, ...r.filter((x) => x.snapshotId !== s.id)])
          setAnswered((n) => n + 1)
        },
      },
    )
  }

  return {
    /** Bring into Kuinn is on for this brand and this role. */
    allowed: on && !hidden && can(OP_ACTION['POST /listing-health/snapshots/{snapshot_id}/adopt']),
    confirm,
    ask,
    run,
    busy: adopt.isPending,
    pendingId: adopt.isPending ? adopt.variables?.snapshotId : undefined,
    adopted,
    refused,
    results,
    clearResults: () => setResults([]),
    resultsRef,
  }
}
