/**
 * "Add marketplace" (hi-fi p07 bulk bar, p17 "List on …"): queue AI generation of the same canonical
 * product on more marketplaces. Real call: POST /listings/generate per product x marketplace
 * (see ./generate.ts). For more than one product, while the server drafts in bulk (`onBatchStarted`
 * given), one POST /listings/generate/batch starts one run on the server instead, and the page shows
 * its progress; one product keeps the call per marketplace. Marketplaces outside the API (Myntra, AJIO, Meesho, Nykaa) are shown and
 * disabled with the reason, never selectable.
 */
import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useMemo, useRef, useState } from 'react'
import { isApiError, isNotImplemented, isPhotoClash } from '@/api/errors'
import { GoToPhotos } from '@/features/products/photo-clash-link'
import { useIntentKey } from '@/api/idempotency'
import { startWork } from '@/api/work'
import { Banner } from '@/components/la'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { useSelectionDraft } from '@/features/bulk-draft/api'
import { RunRefusal } from '@/features/bulk-draft/batch-progress'
import { usePublishNotes } from '@/features/listing-flow/publish-note'
import { invalidateListingWork } from '@/features/listings/api'
import { openForDrafts } from '@/features/marketplaces/meta'
import { useKeys } from '@/lib/query-keys'
import type { Listing, Marketplace, Product } from './catalog-model'
import { useAiPaused } from '@/features/ai-credit/use-ai-paused'
import { ListOnPicker, useConnectedMarketplaces } from './list-on'
import {
  acceptedSummary,
  DRAFT_RUN_MAX,
  generateMany,
  isWaitingForSlot,
  planGenerate,
  SKIP_COPY,
  WAITING_FOR_SLOT,
  type GenerateItem,
  type ItemOutcome,
} from './generate'
import { neededForApproval, viewGaps } from '@/features/analytics-images/images/photo-views'

const API_NAMES: Record<Marketplace, string> = { amazon: 'Amazon', flipkart: 'Flipkart', myntra: 'Myntra', meesho: 'Meesho', nykaa: 'Nykaa Fashion' }

export function AddMarketplaceDialog({
  open,
  onOpenChange,
  products,
  listingsOf,
  initial,
  onBatchStarted,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  /** Feedback 7: a product read with `photo_views` adds what approval will still need. */
  products: readonly (Pick<Product, 'id' | 'sku' | 'title' | 'parent_product_id'> & Partial<Pick<Product, 'photo_views' | 'size_chart_check' | 'category'>>)[]
  listingsOf: (productId: string) => Partial<Record<Marketplace, Listing>>
  /** Marketplaces ticked when the dialog opens. */
  initial?: readonly Marketplace[]
  /** Given while the server drafts in bulk: it gets the run a selection of more than one product started. */
  onBatchStarted?: (batchId: string) => void
}) {
  const keys = useKeys()
  const qc = useQueryClient()
  const [chosen, setChosen] = useState<Marketplace[]>(() => [...(initial ?? [])])
  const [sending, setSending] = useState<{ done: number; total: number } | null>(null)
  const [results, setResults] = useState<ItemOutcome[] | null>(null)
  const { connected, error: accountsError } = useConnectedMarketplaces()
  const contentRef = useRef<HTMLDivElement>(null)
  // Only marketplaces drafts can start for: a Flipkart preset is dropped while Flipkart is not
  // connected, because the picker hides its checkbox and it could not be unticked.
  const draftable = useMemo(() => openForDrafts(chosen, connected), [chosen, connected])

  // Off after all (501): this selection goes product by product, as before.
  const [serverOff, setServerOff] = useState(false)
  const onServer = !!onBatchStarted && !serverOff && products.length > 1
  const plan = useMemo(() => planGenerate(products, draftable, listingsOf, undefined, onServer), [products, draftable, listingsOf, onServer])
  const productIds = useMemo(() => [...new Set(plan.send.map((i) => i.product.id))], [plan])
  const tooMany = onServer && productIds.length > DRAFT_RUN_MAX
  const draft = useSelectionDraft()
  const intent = useIntentKey()
  // Set in the press itself: a second press before the button turns off starts nothing.
  const asking = useRef(false)
  // Feedback 7 and 8: said before the draft starts; it never stops the draft.
  const only = products.length === 1 ? products[0] : undefined
  const photosNeeded = only ? neededForApproval(viewGaps(only.photo_views, only.size_chart_check, draftable)) : []
  // W3C-42: for one product, the backend's publishable per marketplace as a calm label.
  const publishNotes = usePublishNotes(only?.category, draftable)
  const aiPaused = useAiPaused()

  const run = async (items: readonly GenerateItem[]) => {
    setSending({ done: 0, total: items.length })
    const out = await generateMany(items, (done) => setSending({ done, total: items.length }))
    setSending(null)
    setResults((prev) => {
      if (!prev) return out
      // A retry replaces the failed rows it re-sent, keeping earlier successes.
      const byKey = new Map(out.map((o) => [o.item.key, o]))
      return prev.map((p) => byKey.get(p.item.key) ?? p)
    })
    invalidateListingWork(
      qc,
      keys,
      out.flatMap((o) => (o.kind === 'accepted' && o.accepted.listing_id ? [o.accepted.listing_id] : [])),
    )
  }

  /** One request for the whole selection. Without an answer, the next press sends the same key: never a second run. */
  const startRun = () => {
    if (asking.current || tooMany) return
    asking.current = true
    const work = startWork()
    draft.mutate(
      { productIds, marketplaces: draftable, key: intent.get() },
      {
        onSuccess: (out) => {
          intent.reset()
          invalidateListingWork(qc, keys, [])
          onBatchStarted?.(out.batch_id)
        },
        onError: (e) => {
          if (isApiError(e) && e.type === 'IDEMPOTENCY_KEY_REUSED') intent.reset()
          if (isNotImplemented(e)) {
            setServerOff(true)
            void work.send(() => run(planGenerate(products, draftable, listingsOf).send)).catch(() => undefined)
          }
        },
        onSettled: () => {
          asking.current = false
        },
      },
    )
  }
  const choose = (v: Marketplace[]) => {
    setChosen(v)
    // Another request: a new key, and the last refusal is not about it.
    intent.reset()
    draft.reset()
  }
  const busy = !!sending || draft.isPending

  const accepted = results?.filter((r) => r.kind === 'accepted') ?? []
  const failed = results?.filter((r) => r.kind === 'failed') ?? []
  const single = accepted[0]?.kind === 'accepted' ? accepted[0] : null
  const close = (v: boolean) => {
    if (busy) return
    onOpenChange(v)
    if (!v) {
      setResults(null)
      setChosen([...(initial ?? [])])
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        ref={contentRef}
        className="sm:max-w-[560px]"
        // Focus the dialog itself, not its first tabbable: while the accounts load, the marketplace
        // checkboxes are placeholders and the first tabbable is a "not supported" hint whose tooltip
        // would open on focus and cover the checkboxes. Tab still starts at the first marketplace.
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          contentRef.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>Add marketplace</DialogTitle>
          <DialogDescription>
            Kuinn writes a listing from the same product. Nothing is sent to a marketplace until a person approves it.
          </DialogDescription>
        </DialogHeader>

        {results ? (
          <div className="flex flex-col gap-3" data-testid="generate-results">
            {accepted.length ? (
              <Banner tone="success" role="status" title={`${accepted.length} ${accepted.length === 1 ? 'listing' : 'listings'} queued`}>
                {acceptedSummary(accepted) ?? 'Each one shows as Working until Kuinn finishes. While processing is paused it stays queued.'}
              </Banner>
            ) : null}
            {/* listing-flow: each accepted job is an agent run (/runs/<job id>, p12). */}
            {accepted.length === 1 && single ? (
              <Button variant="secondary" size="sm" className="self-start" asChild>
                <Link to="/runs/$runId" params={{ runId: single.accepted.job_id }} data-testid={`watch-run-${single.item.marketplace}`}>
                  Watch the run
                </Link>
              </Button>
            ) : accepted.length > 1 ? (
              <ul className="max-h-48 divide-y divide-line overflow-y-auto rounded-banner border border-line" aria-label="Queued listings">
                {accepted.map((a) =>
                  a.kind === 'accepted' ? (
                    <li key={a.accepted.job_id} className="flex items-center justify-between gap-3 px-3 py-2 text-small text-ink-2">
                      <span className="min-w-0 truncate">
                        <b className="text-ink">{a.item.product.sku}</b> · {API_NAMES[a.item.marketplace]}
                        {isWaitingForSlot(a.accepted) ? <span className="text-ink-3"> · {WAITING_FOR_SLOT}</span> : null}
                      </span>
                      <Button variant="ghost" size="xs" className="shrink-0" asChild>
                        <Link
                          to="/runs/$runId"
                          params={{ runId: a.accepted.job_id }}
                          data-testid={`watch-run-${a.item.marketplace}`}
                          aria-label={`Watch the run for ${a.item.product.sku} on ${API_NAMES[a.item.marketplace]}`}
                        >
                          Watch
                        </Link>
                      </Button>
                    </li>
                  ) : null,
                )}
              </ul>
            ) : null}
            {failed.length ? (
              <Banner tone="danger" role="alert" title={`${failed.length} not started`}>
                <ul className="mt-1 flex flex-col gap-1">
                  {failed.map((f) =>
                    f.kind === 'failed' ? (
                      <li key={f.item.key} className="text-small">
                        <b>{f.item.product.sku}</b> on {API_NAMES[f.item.marketplace]}: {f.message} {isPhotoClash(f.error) ? <GoToPhotos productId={f.item.product.id} /> : null}
                      </li>
                    ) : null,
                  )}
                </ul>
              </Banner>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <ListOnPicker foldRoadmap value={draftable} onChange={choose} connected={connected} connectedUnknown={!!accountsError} aiPaused={aiPaused} notes={publishNotes} />
            <div className="rounded-banner border border-line bg-subtle px-4 py-3 text-small text-ink-2" aria-live="polite">
              {draftable.length === 0 ? (
                'Choose at least one marketplace.'
              ) : (
                <>
                  <p>
                    <b className="text-ink">{plan.send.length}</b> {plan.send.length === 1 ? 'listing' : 'listings'} to write
                    {plan.skipped.length ? `, ${plan.skipped.length} skipped` : ''}.
                  </p>
                  {photosNeeded.length && plan.send.length ? (
                    <p className="mt-1.5 text-attention-ink" data-testid="photos-needed">
                      Approval will need: {photosNeeded.join(', ')}. You can add {photosNeeded.length === 1 ? 'it' : 'them'} while Kuinn writes.
                    </p>
                  ) : null}
                  {plan.skipped.length ? (
                    <ul className="mt-1.5 flex max-h-32 flex-col gap-0.5 overflow-y-auto">
                      {plan.skipped.map((s) => (
                        <li key={`${s.product.id}-${s.marketplace}`}>
                          {s.product.sku} on {API_NAMES[s.marketplace]}: {SKIP_COPY[s.reason]}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {tooMany ? (
                    <p className="mt-1.5 text-attention-ink" data-testid="too-many-products">
                      One run takes up to {DRAFT_RUN_MAX} products. You chose {productIds.length.toLocaleString('en-IN')}, so select fewer.
                    </p>
                  ) : onServer && plan.send.length ? (
                    <p className="mt-1.5">You can close the page while they are written.</p>
                  ) : null}
                </>
              )}
            </div>
            {draft.error && !isNotImplemented(draft.error) ? (
              isApiError(draft.error) && draft.error.status === 404 ? (
                <Banner tone="attention" role="status" title="No listing was started" data-testid="run-refusal-gone">
                  A selected product no longer exists. Close this, reload the page and select again.
                </Banner>
              ) : (
                <RunRefusal error={draft.error} title="No listing was started" nothingLeft="Nothing is left to write: these products already have a listing there." />
              )
            ) : null}
          </div>
        )}

        <DialogFooter>
          {results ? (
            <>
              {failed.length ? (
                <Button variant="secondary" disabled={!!sending} onClick={() => void run(failed.map((f) => f.item))}>
                  {sending ? <Spinner data-icon="inline-start" /> : null}
                  Retry {failed.length}
                </Button>
              ) : null}
              {accepted.length ? (
                <Button variant="secondary" asChild>
                  <Link to="/inbox">Open Inbox</Link>
                </Button>
              ) : null}
              <Button onClick={() => close(false)}>Done</Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={() => close(false)} disabled={busy}>
                Cancel
              </Button>
              <Button className="min-w-40" disabled={plan.send.length === 0 || busy || tooMany} onClick={() => (onServer ? startRun() : void run(plan.send))} data-testid="start-generate">
                {busy ? <Spinner data-icon="inline-start" aria-hidden /> : null}
                {draft.isPending
                  ? 'Starting…'
                  : sending
                  ? `Starting ${sending.done}/${sending.total}…`
                  : plan.send.length === 1
                    ? 'Write 1 listing'
                    : `Write ${plan.send.length} listings`}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

