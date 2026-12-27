/**
 * Brand profile > a brand party (manufacturer, marketer, packer or importer): the default every
 * product inherits, set once (GET /brand-profile with its ETag -> PATCH /brand-profile with
 * If-Match, settings:manage, `default_<role>`). A product overrides it only when it differs
 * (product form, "Different for this product").
 * 409 STALE_VERSION: the latest is loaded, the person's draft is kept, and they save again.
 * The save tells `onSaved` the PATCH reply's `affected_listings` (the backend's verdicts).
 */
import { useEffect, useRef, useState } from 'react'
import { isStaleVersion } from '@/api/etag'
import { isApiError } from '@/api/errors'
import { startWork } from '@/api/work'
import { Banner, CardHead, LaCard, SourceBadge } from '@/components/la'
import { ReferenceId } from '@/components/states/reference-id'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import type { AffectedListing, BrandRole } from '@/features/inbox-groups/model'
import { useBrandManufacturer, useSaveBrandManufacturer } from '@/features/products/api'
import { PartyFields } from '@/features/products/intake-fields'
import {
  bodyErrorKey,
  fromPartyOut,
  partyPlace,
  partyProblems,
  samePartyDraft,
  toPartyIn,
  type PartyDraft,
  type PartyField,
} from '@/features/products/intake-model'
import { toast } from '@/lib/toast'
import { focusFirstInvalid } from '@/lib/validation'

type RoleCopy = { title: string; sub: string; add: string; removed: string; removeNote: string; id: string }

/** Plain words per party. Only the manufacturer is required to list. */
const PARTY_COPY: Record<BrandRole, RoleCopy> = {
  manufacturer: {
    title: 'Manufacturer',
    sub: 'Set once for the brand. Every product uses it on its label and marketplace listing, unless a product sets its own.',
    add: 'Add manufacturer',
    removed: 'Products without their own manufacturer now have none.',
    removeNote: 'Products that don’t set their own will have no manufacturer, and can’t be listed until they do.',
    id: 'brand-mfr',
  },
  marketer: {
    title: 'Marketer',
    sub: 'The company that markets your products, if not the manufacturer. Set once for the brand, unless a product sets its own.',
    add: 'Add marketer',
    removed: 'Products without their own marketer now have none.',
    removeNote: 'Products that don’t set their own will have no marketer.',
    id: 'brand-marketer',
  },
  packer: {
    title: 'Packer',
    sub: 'The company that packs your products, if not the manufacturer. Set once for the brand, unless a product sets its own.',
    add: 'Add packer',
    removed: 'Products without their own packer now have none.',
    removeNote: 'Products that don’t set their own will have no packer.',
    id: 'brand-packer',
  },
  importer: {
    title: 'Importer',
    sub: 'The company that imports your products, for goods made outside India. Set once for the brand, unless a product sets its own.',
    add: 'Add importer',
    removed: 'Products without their own importer now have none.',
    removeNote: 'Products that don’t set their own will have no importer.',
    id: 'brand-importer',
  },
}

/** What closing the edit form would lose: nothing, typed text, or a save on its way. */
export type PartyEdit = 'clean' | 'typed' | 'saving'

export function BrandPartyCard({
  role,
  canEdit,
  onEditingChange,
  onSaved,
  inDialog,
}: {
  role: BrandRole
  canEdit: boolean
  /** Told when the edit form opens and closes, so a page can hold navigation over an unsaved draft. */
  onEditingChange?: (editing: boolean) => void
  /**
   * Told after a save: `set` is false when the party was removed; `affected` is the PATCH reply's
   * `affected_listings` (absent when the backend sends none).
   */
  onSaved?: (set: boolean, affected?: AffectedListing[]) => void
  /**
   * The fields alone, open at once, for a dialog that has its own title. The dialog closes itself on
   * `onCancel` and `onSaved`, and `onEdit` tells it what closing would lose. Removing stays on the Brand page.
   */
  inDialog?: { onCancel: () => void; onEdit: (edit: PartyEdit) => void }
}) {
  const copy = PARTY_COPY[role]
  const bodyKey = `default_${role}` as const
  const lower = copy.title.toLocaleLowerCase('en')
  const q = useBrandManufacturer()
  const save = useSaveBrandManufacturer()
  const party = q.data?.data[bodyKey] ?? null
  /** What the edit started from. */
  const [base, setBase] = useState<PartyDraft>(() => fromPartyOut(party))
  const [draft, setDraft] = useState<PartyDraft | null>(inDialog ? base : null)
  const [touched, setTouched] = useState<ReadonlySet<PartyField>>(() => new Set())
  const [submitted, setSubmitted] = useState(0)
  const [serverErrors, setServerErrors] = useState<Partial<Record<PartyField, string>>>({})
  /** How many saves met a newer version in this edit. */
  const [stale, setStale] = useState(0)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [formEl, setFormEl] = useState<HTMLElement | null>(null)
  /** The ETag the edit started from: a background refetch must never swap it (silent overwrite). */
  const [etag, setEtag] = useState<string | null>(inDialog ? (q.data?.etag ?? null) : null)

  const editing = draft !== null
  const client = draft ? partyProblems(draft) : {}
  const errors: Partial<Record<PartyField, string>> = { ...serverErrors }
  for (const [k, v] of Object.entries(client) as [PartyField, string][]) if (submitted > 0 || touched.has(k)) errors[k] ??= v

  const onEdit = inDialog?.onEdit
  const edit: PartyEdit = save.isPending ? 'saving' : draft && !samePartyDraft(draft, base) ? 'typed' : 'clean'
  useEffect(() => onEdit?.(edit), [edit, onEdit])

  // A dialog scrolls under its own buttons: what a failed save says must not stay behind them.
  const scrolls = !!inDialog
  const errorRef = useRef<HTMLDivElement>(null)
  const staleRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (scrolls && error) errorRef.current?.scrollIntoView({ block: 'center' })
  }, [scrolls, error])
  useEffect(() => {
    if (scrolls && stale) staleRef.current?.scrollIntoView({ block: 'center' })
  }, [scrolls, stale])

  const start = () => {
    setEtag(q.data?.etag ?? null)
    setBase(fromPartyOut(party))
    setDraft(fromPartyOut(party))
    setTouched(new Set())
    setSubmitted(0)
    setServerErrors({})
    setStale(0)
    setError(null)
    onEditingChange?.(true)
  }
  const stop = () => {
    setDraft(null)
    setStale(0)
    setError(null)
    onEditingChange?.(false)
  }

  const submit = async (value: ReturnType<typeof toPartyIn> | null) => {
    setError(null)
    const work = startWork()
    try {
      const out = await save.mutateAsync({ body: { [bodyKey]: value }, etag })
      // What follows the save (`onSaved` can start rewrites) belongs to the brand it was made in.
      if (work.isOver()) return stop()
      toast.success(value ? `${copy.title} saved` : `${copy.title} removed`, {
        description: value ? 'Every product uses it unless it sets its own.' : copy.removed,
      })
      setConfirmRemove(false)
      if (!inDialog) stop()
      onSaved?.(!!value, out.data.affected_listings ?? undefined)
    } catch (err) {
      if (work.isOver()) return stop()
      if (isStaleVersion(err)) {
        // Only here does the base move: to the version someone else saved.
        const fresh = await q.refetch()
        if (fresh.data) setEtag(fresh.data.etag)
        else {
          setError(fresh.error ?? err)
          return
        }
        setStale((n) => n + 1)
        setConfirmRemove(false)
        return
      }
      if (isApiError(err) && err.status === 422) {
        const fields: Partial<Record<PartyField, string>> = {}
        let unmapped = false
        for (const d of err.details) {
          const key = bodyErrorKey(d.loc)
          const f = key?.startsWith(`${bodyKey}.`) ? (key.split('.')[1] as PartyField) : null
          if (f) fields[f] = d.msg
          else unmapped = true
        }
        setServerErrors(fields)
        if (unmapped || !Object.keys(fields).length) setError(err)
        requestAnimationFrame(() => focusFirstInvalid(formEl))
        return
      }
      setError(err)
    }
  }

  const onSave = () => {
    if (!draft) return
    setSubmitted((n) => n + 1)
    if (Object.keys(partyProblems(draft)).length) {
      requestAnimationFrame(() => focusFirstInvalid(formEl))
      return
    }
    void submit(toPartyIn(draft))
  }

  const buttons = (
    <>
      <Button variant="ghost" onClick={inDialog?.onCancel ?? stop} disabled={save.isPending}>
        Cancel
      </Button>
      <Button onClick={onSave} disabled={save.isPending} data-testid={`${role}-save`}>
        {save.isPending ? <Spinner data-icon="inline-start" aria-hidden /> : null}
        {save.isPending ? 'Saving…' : `Save ${lower}`}
      </Button>
    </>
  )
  const fields = draft ? (
    <section ref={setFormEl} aria-label={`Edit ${lower}`} className="flex flex-col gap-4">
      {stale ? (
        <div ref={staleRef}>
          <Banner tone="attention" role="status" title="Someone changed this while you were editing">
            The latest is now {party ? <b>{party.legal_name}</b> : 'empty'}. Your changes are kept below. Save again to use them.
          </Banner>
        </div>
      ) : null}
      <PartyFields
        id={copy.id}
        value={draft}
        onChange={(v) => {
          setDraft(v)
          setServerErrors({})
        }}
        errors={errors}
        onBlur={(k) => setTouched((t) => new Set(t).add(k))}
        submitCount={submitted}
        disabled={save.isPending}
      />
      {error ? (
        <div ref={errorRef}>
          <Banner tone="danger" role="alert" title={`Couldn’t save the ${lower}`}>
            {isApiError(error) ? error.message : 'Something went wrong. Try again.'}
            {isApiError(error) ? <ReferenceId id={error.correlationId} className="mt-1" /> : null}
          </Banner>
        </div>
      ) : null}
      {inDialog ? (
        <DialogFooter>{buttons}</DialogFooter>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {party && !confirmRemove ? (
              <Button variant="ghost" size="sm" className="-ml-3 text-danger" onClick={() => setConfirmRemove(true)} disabled={save.isPending}>
                Remove
              </Button>
            ) : null}
          </div>
          <div className="flex gap-2">{buttons}</div>
        </div>
      )}
      {confirmRemove ? (
        <Banner
          tone="attention"
          role="alert"
          title={`Remove the brand ${lower}?`}
          action={
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => setConfirmRemove(false)} disabled={save.isPending}>
                Keep it
              </Button>
              <Button variant="danger" size="sm" onClick={() => void submit(null)} disabled={save.isPending}>
                Remove
              </Button>
            </div>
          }
        >
          {copy.removeNote}
        </Banner>
      ) : null}
    </section>
  ) : null
  if (inDialog) return fields

  return (
    <LaCard id={role} data-testid={`brand-${role}-card`} className="scroll-mt-24 md:scroll-mt-4">
      <CardHead
        icon="store"
        title={copy.title}
        sub={copy.sub}
        action={
          canEdit && !editing && q.data ? (
            <Button variant="secondary" size="sm" onClick={start} data-testid={`${role}-edit`}>
              {party ? 'Edit' : copy.add}
            </Button>
          ) : null
        }
      />
      <div className="mt-4">
        {q.isPending ? (
          <div className="flex flex-col gap-2" aria-busy="true" aria-label={`Loading ${lower}`}>
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-72 max-w-full" />
          </div>
        ) : q.error && !q.data ? (
          <Banner tone="danger" action={<Button variant="secondary" size="sm" onClick={() => void q.refetch()}>Try again</Button>}>
            Couldn’t load the {lower}.
          </Banner>
        ) : editing ? (
          fields
        ) : party ? (
          <div className="flex flex-col gap-1 text-small">
            <p className="font-semibold text-ink">{party.legal_name}</p>
            <p className="text-ink-2">{[party.address_line1, party.address_line2].filter(Boolean).join(', ')}</p>
            <p className="text-ink-2">{partyPlace(party)}</p>
            {party.gstin ? <p className="font-mono text-caption text-ink-2">GSTIN {party.gstin}</p> : null}
            <p className="mt-1.5">
              <SourceBadge source={{ kind: 'you' }} />
            </p>
          </div>
        ) : (
          <p className="text-small text-ink-2">
            Not set yet. {canEdit ? 'Add it once and every product uses it.' : 'An owner or admin can add it.'}
          </p>
        )}
      </div>
    </LaCard>
  )
}
