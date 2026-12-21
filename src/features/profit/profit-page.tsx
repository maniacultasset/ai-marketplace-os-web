/**
 * Profit check for one listing, /listings/$listingId/profit (V2 Week 4, tier A).
 *
 * The seller types their own price, costs and rates; Kuinn works out fees, payout and profit.
 * Kuinn holds no fee numbers yet, so every answer today is "Fees not set" and the screen shows no
 * fee, payout or profit figure (never ₹0). Nothing is stored and nothing is changed on the
 * marketplace. Kept apart from listing health: no score is read or shown here.
 * Behind GET /tenants/me `capabilities.profit_enabled` alone (Q46); a 501 hides the screen.
 */
import { Link } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'
import { describeError, isApiError, isNotFound, isNotImplemented } from '@/api/errors'
import { Page, PageHeader } from '@/components/app/page-header'
import { Banner, CardHead, fieldHintId, LaCard, LaField } from '@/components/la'
import { ErrorState } from '@/components/states/error-state'
import { NotAvailableYet } from '@/components/states/not-available-yet'
import { NotFound } from '@/components/states/not-found'
import { ReferenceId } from '@/components/states/reference-id'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { useBrandProfile } from '@/features/brand/api'
import { mpName } from '@/features/listing-flow/format'
import { useListing } from '@/features/listings/api'
import { useCalculateProfit, useProfitEnabled } from './api'
import {
  buildProfitBody,
  calculateRefusal,
  EMPTY_FORM,
  FIELD_SPEC,
  profitView,
  serverFieldErrors,
  type ProfitField,
  type ProfitForm,
  type ProfitView,
} from './model'

const GROUPS: { title: string; sub: string; fields: ProfitField[] }[] = [
  { title: 'Price', sub: 'What the buyer pays.', fields: ['price', 'mrp'] },
  { title: 'Your costs', sub: 'Per piece or per order, in rupees.', fields: ['cost', 'shipping', 'packaging'] },
  { title: 'Your rates', sub: 'In percent.', fields: ['gst', 'returns', 'ads', 'margin'] },
]
/** The fields in screen order, so focus goes to the first marked one a person sees. */
const SCREEN_ORDER = GROUPS.flatMap((g) => g.fields)

/** After a check that marked fields, focus goes to the first one (on a phone it is off screen). */
function focusFirstMarked(errors: Partial<Record<ProfitField, string>>) {
  const first = SCREEN_ORDER.find((f) => errors[f])
  if (first) document.getElementById(`profit-${first}`)?.focus()
}

function Result({ view }: { view: ProfitView }) {
  return (
    <LaCard data-testid="profit-result" data-kind={view.kind}>
      <CardHead title="Result" />
      {view.kind === 'fees_not_set' ? (
        <div className="mt-3" data-testid="fees-not-set">
          <p className="text-body font-semibold text-ink">Fees not set</p>
          <p className="mt-1 text-small text-ink-2">
            Kuinn has no fee numbers for this marketplace yet, so it shows no fee, payout or profit figure. An unknown fee is never counted as
            zero.
          </p>
        </div>
      ) : (
        <p className="mt-3 text-small text-ink-2" data-testid="result-not-shown">
          Kuinn worked out this price, but this screen cannot show the result yet.
        </p>
      )}
      {view.notes.length ? (
        <ul className="mt-3 flex flex-col gap-1 text-small text-ink" data-testid="profit-notes">
          {view.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
      <p className="mt-3 text-caption text-ink-3">Nothing is saved and nothing is changed on the marketplace.</p>
    </LaCard>
  )
}

function CalculateError({ error }: { error: unknown }) {
  const calm = calculateRefusal(error)
  if (calm)
    return (
      <Banner tone="attention" role="status" title={calm.title} data-testid={calm.testId}>
        {calm.line}
      </Banner>
    )
  return (
    <Banner tone="danger" role="alert" title="The check could not run">
      <p>{describeError(error)}</p>
      {isApiError(error) ? <ReferenceId id={error.correlationId} /> : null}
    </Banner>
  )
}

export function ProfitPage({ listingId }: { listingId: string }) {
  const profile = useBrandProfile()
  const enabled = useProfitEnabled()
  const listing = useListing(listingId, { enabled })
  const calc = useCalculateProfit()
  const [form, setForm] = useState<ProfitForm>(EMPTY_FORM)
  const [errors, setErrors] = useState<Partial<Record<ProfitField, string>>>({})
  const [submits, setSubmits] = useState(0)

  const change = (field: ProfitField, value: string) => {
    setForm((f) => ({ ...f, [field]: value }))
    setErrors((e) => ({ ...e, [field]: undefined }))
    // An answer for other numbers is not shown beside the new ones.
    if (calc.data || calc.error) calc.reset()
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setSubmits((n) => n + 1)
    const built = buildProfitBody(listingId, form)
    if (!built.ok) {
      setErrors(built.errors)
      focusFirstMarked(built.errors)
      return
    }
    setErrors({})
    calc.mutate(built.body, {
      onError: (err) => {
        const marked = serverFieldErrors(err)
        setErrors(marked)
        focusFirstMarked(marked)
      },
    })
  }

  if (profile.isPending)
    return (
      <Page>
        <Skeleton aria-busy="true" className="h-96 rounded-card" />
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
        <NotFound title="Profit is not on for this brand" description="Your listings are not changed." backTo={`/listings/${listingId}/live`} backLabel="Back to the listing" />
      </Page>
    )
  if (isNotFound(listing.error) || isNotFound(calc.error))
    return (
      <Page>
        <NotFound title="Listing not found" backTo="/products" backLabel="Go to products" />
      </Page>
    )
  if (isNotImplemented(calc.error))
    return (
      <Page>
        <LaCard pad="none">
          <NotAvailableYet title="Profit is not available yet" description="Your listings are not changed." />
        </LaCard>
      </Page>
    )

  const detail = listing.data?.data
  const title = detail?.content?.content?.title
  const view = calc.data ? profitView(calc.data) : null
  const fieldErrorShown = Object.values(errors).some(Boolean)

  return (
    <Page className="max-w-[1180px]">
      <PageHeader
        title="Profit check"
        description={
          detail ? (
            `${title ?? 'Untitled listing'} · ${mpName(detail.marketplace)}`
          ) : listing.isError ? (
            // The check does not need the name: say it is missing instead of a placeholder that never ends.
            <span data-testid="profit-listing-unread">Couldn’t load the listing name. The check still works.</span>
          ) : (
            <span aria-hidden className="inline-block h-4 w-56 max-w-full rounded-md bg-muted align-middle" />
          )
        }
        breadcrumbs={[{ label: 'Products', to: '/products' }, { label: 'Listing', to: `/listings/${listingId}/live` }, { label: 'Profit' }]}
        actions={
          <Button variant="ghost" size="sm" asChild>
            <Link to="/listings/$listingId/live" params={{ listingId }}>
              Back to the listing
            </Link>
          </Button>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
        <form noValidate onSubmit={submit} data-testid="profit-form" className="flex min-w-0 flex-col gap-4">
          {GROUPS.map((g) => (
            <LaCard key={g.title}>
              <CardHead title={g.title} sub={g.sub} />
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                {g.fields.map((f) => {
                  const spec = FIELD_SPEC[f]
                  const id = `profit-${f}`
                  return (
                    <LaField key={f} label={spec.label} htmlFor={id} hint={spec.hint} error={errors[f]} required={!spec.optional} submitCount={submits}>
                      <Input
                        id={id}
                        name={f}
                        inputMode="decimal"
                        autoComplete="off"
                        value={form[f]}
                        onChange={(e) => change(f, e.target.value)}
                        aria-invalid={!!errors[f]}
                        aria-describedby={fieldHintId(id)}
                        data-testid={id}
                      />
                    </LaField>
                  )
                })}
              </div>
            </LaCard>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={calc.isPending} data-testid="check-profit">
              {calc.isPending ? <Spinner data-icon="inline-start" aria-hidden /> : null}
              {calc.isPending ? 'Checking…' : 'Check profit'}
            </Button>
            {fieldErrorShown ? (
              <p className="text-small text-danger" role="status">
                Check the fields marked above.
              </p>
            ) : null}
          </div>
        </form>
        <div className="flex min-w-0 flex-col gap-4" aria-live="polite">
          {calc.error && !fieldErrorShown ? <CalculateError error={calc.error} /> : null}
          {view ? (
            <Result view={view} />
          ) : (
            <LaCard data-testid="profit-empty">
              <CardHead title="Result" />
              <p className="mt-3 text-small text-ink-2">Type your price, costs and rates, then check. Kuinn fills nothing in for you.</p>
            </LaCard>
          )}
        </div>
      </div>
    </Page>
  )
}
