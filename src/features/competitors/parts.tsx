/** What the two screens of similar products share: one row, the price card, the gaps, a refused read, and the connection it needs. */
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { describeError, isApiError, isNotImplemented } from '@/api/errors'
import { Banner, CardHead, Icon, LaCard } from '@/components/la'
import { ReferenceId } from '@/components/states/reference-id'
import { Skeleton } from '@/components/ui/skeleton'
import { amazonPage } from './insights'
import { amountText, cannotMeasureLabel, gapReasons, positionLabel, pricingNote, refreshRefusal, type ComparableItem, type ComparableSet } from './model'

export function Gaps({ reasons, testId }: { reasons: string[]; testId?: string }) {
  if (!reasons.length) return null
  return (
    <ul className="mt-2 flex flex-col gap-0.5 text-caption text-ink-2" data-testid={testId}>
      {reasons.map((r) => (
        <li key={r} data-reason={r}>
          {cannotMeasureLabel(r)}
        </li>
      ))}
    </ul>
  )
}

/** `quiet`: a reason that is the same for every row, said once by the page instead. `onAmazon`: with the way to its page there. */
export function ItemRow({ item, quiet, onAmazon = false }: { item: ComparableItem; quiet?: string; onAmazon?: boolean }) {
  const price = amountText(item.price)
  const page = onAmazon ? amazonPage(item.asin) : null
  return (
    <li className="flex flex-col gap-1 border-b border-line py-3 last:border-b-0" data-testid="comparable" data-asin={item.asin}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1 text-body break-words text-ink">{item.title}</span>
        <span className="shrink-0 text-body font-semibold text-ink tabular-nums" data-testid="comparable-price">
          {price ?? <span className="font-normal text-ink-3">No price</span>}
        </span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-caption break-words text-ink-3">
          {[item.brand, `ASIN ${item.asin}`, item.sales_rank != null ? `Sales rank ${item.sales_rank}` : null].filter(Boolean).join(' · ')}
        </p>
        {page ? (
          // 44px to press, in the room of its line.
          <a
            href={page}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={`See on Amazon: ${item.title} (opens in a new tab)`}
            className="focus-ring -my-2.5 inline-flex min-h-11 shrink-0 items-center gap-1 rounded-sm text-small font-semibold text-brand hover:underline"
          >
            See on Amazon
            <Icon name="external" size={14} />
          </a>
        ) : null}
      </div>
      <Gaps reasons={gapReasons(item.cannot_measure).filter((r) => r !== quiet)} />
    </li>
  )
}

/** `own` and `range`: for a product that is not on Amazon, whose price comes with its place, or not at all. */
export function PositionCard({
  set,
  own = amountText(set.own?.price),
  range = set.price_position,
  children,
}: {
  set: ComparableSet
  /** The server can place the product's price with no own item in the set: no amount to show then. */
  own?: string | null
  range?: ComparableSet['price_range']
  children?: ReactNode
}) {
  const pos = set.price_position
  const note = pricingNote(set)
  return (
    <LaCard data-testid="price-position">
      <CardHead title="Your price among them" sub="Worked out by Kuinn from the prices Amazon gave." />
      {range ? (
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-small">
          {own ? (
            <>
              <dt className="text-ink-3">Your price</dt>
              <dd className="font-semibold text-ink tabular-nums" data-testid="own-price">
                {own}
              </dd>
            </>
          ) : null}
          {pos ? (
            <>
              <dt className="text-ink-3">Where it sits</dt>
              <dd className="font-semibold text-ink" data-testid="own-position" data-position={pos.own}>
                {positionLabel(pos.own)}
              </dd>
            </>
          ) : null}
          <dt className="text-ink-3">Lowest</dt>
          <dd className="text-ink tabular-nums" data-testid="position-min">
            {amountText(range.min)}
          </dd>
          <dt className="text-ink-3">Middle</dt>
          <dd className="text-ink tabular-nums" data-testid="position-median">
            {amountText(range.median)}
          </dd>
          <dt className="text-ink-3">Highest</dt>
          <dd className="text-ink tabular-nums" data-testid="position-max">
            {amountText(range.max)}
          </dd>
        </dl>
      ) : (
        <p className="mt-3 text-small text-ink-2" data-testid="no-position">
          Kuinn could not place your price this time.
        </p>
      )}
      {note ? (
        <p className="mt-3 text-caption text-ink-2" data-testid="pricing-note">
          {note}
        </p>
      ) : null}
      {children}
    </LaCard>
  )
}

export function RefreshError({ error }: { error: unknown }) {
  if (isNotImplemented(error))
    return (
      <Banner tone="neutral" role="status" title="Refreshing is not available yet" data-testid="refresh-not-available">
        The last results stay as they are.
      </Banner>
    )
  const calm = refreshRefusal(error)
  if (calm)
    return (
      <Banner tone="attention" role="status" title={calm.title} data-testid={calm.testId}>
        <p>{calm.line}</p>
        {calm.link ? (
          <p className="mt-2">
            <Link to={calm.link.to} className="font-semibold underline underline-offset-2">
              {calm.link.label}
            </Link>
          </p>
        ) : null}
      </Banner>
    )
  return (
    <Banner tone="danger" role="alert" title="The refresh could not start">
      <p>{describeError(error)}</p>
      {isApiError(error) ? <ReferenceId id={error.correlationId} /> : null}
    </Banner>
  )
}

export function CompetitorsSkeleton() {
  return (
    <div aria-busy="true" className="grid items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
      <Skeleton className="h-72 rounded-card" />
      <Skeleton className="h-48 rounded-card" />
    </div>
  )
}
