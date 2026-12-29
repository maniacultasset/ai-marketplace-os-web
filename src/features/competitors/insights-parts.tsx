/**
 * What a research says beside its products, the same on the page of a product and of a listing: what to do next
 * (`NextSteps`, before the products), what most of them show (`ShownByMost`), and one closed line over the long
 * rest (`ResearchMore`): the other advice, the gaps, the words and the brief. The sentences are the server's.
 */
import { Link } from '@tanstack/react-router'
import { useId, type ReactNode } from 'react'
import { Fold } from '@/components/app/fold'
import { CardHead, LaCard } from '@/components/la'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { OP_ACTION, useCan } from '@/lib/permissions'
import {
  adviceHead,
  advicePlace,
  countOf,
  editKey,
  gapPlace,
  hasField,
  isOld,
  NOT_KNOWN,
  placeOf,
  readDay,
  sentence,
  splitAdvice,
  stateText,
  usualPhotos,
  type AdviceLine,
  type Brief,
  type Gap,
  type Insights,
  type Place,
  type ProductPlace,
} from './insights'
import { amountText } from './model'
import { sourcesOf, type FactSource } from './research'

/** What the buttons open. An id is null while it is not known: no button then. */
export interface Places {
  productId: string | null
  listingId: string | null
  /** The details read from a photo that wait for a Confirm. */
  unconfirmed: readonly string[]
}

function useMayAct() {
  const can = useCan()
  return {
    product_facts: can(OP_ACTION['PATCH /products/{product_id}']),
    listing_text: can(OP_ACTION['PATCH /listings/{listing_id}/content']),
    photos: can(OP_ACTION['POST /images/upload']),
  } satisfies Record<Place, boolean>
}

/** `about`: the id of the text the button belongs to, for a screen reader. */
function PlaceButton({ place, to, label, about, places }: { place: Place; to: ProductPlace; label?: string; about: string; places: Places }) {
  const { productId, listingId } = places
  const may = useMayAct()
  if (!may[place]) return null
  const link =
    place === 'listing_text' ? (
      listingId && (
        <Link to="/listings/$listingId/review" params={{ listingId }} hash="section-title" aria-describedby={about}>
          Edit listing
        </Link>
      )
    ) : !productId ? null : place === 'photos' ? (
      <Link to="/products/$productId" params={{ productId }} search={{ tab: 'media' }} aria-describedby={about}>
        Open photos
      </Link>
    ) : (
      <Link to="/products/$productId" params={{ productId }} search={to} aria-describedby={about}>
        {'check' in to ? 'Check' : 'Edit'} {label ?? 'product'}
      </Link>
    )
  if (!link) return null
  return (
    <Button variant="secondary" size="sm" className="mt-1 min-h-11 max-w-full self-start" asChild>
      {link}
    </Button>
  )
}

function Source({ sources, before, testId }: { sources: readonly (FactSource | null | undefined)[]; before?: string; testId?: string }) {
  const text = sourcesOf(sources)
  if (!text) return null
  return (
    <p className="text-caption [overflow-wrap:anywhere] text-ink-2" data-testid={testId}>
      {before ? `${before}${text}` : sentence(text)}
      {before?.endsWith(' · ') ? '' : '.'}
    </p>
  )
}

const ROW = 'flex flex-col gap-1 border-b border-line py-3 last:border-b-0 last:pb-0'
const WRAP = '[overflow-wrap:anywhere]'

function AdviceList({ lines, gaps, places }: { lines: readonly AdviceLine[]; gaps: readonly Gap[]; places: Places }) {
  const id = useId()
  return (
    <ul className="mt-1 flex flex-col">
      {lines.map((line, i) => {
        const head = adviceHead(line.kind)
        const place = placeOf(line.action)
        const n = line.products.length
        return (
          <li key={i} className={ROW} data-testid="advice" data-kind={line.kind}>
            {head ? <p className="text-small font-semibold text-ink">{head}</p> : null}
            <p id={`${id}-${i}`} className={`max-w-[75ch] text-body text-ink ${WRAP}`} data-testid="advice-text">
              {line.text}
            </p>
            <Source sources={line.sources} before={n ? `${n} ${n === 1 ? 'product' : 'products'} · ` : ''} testId="advice-source" />
            {place ? <PlaceButton place={place} to={advicePlace(line, gaps, places.unconfirmed)} about={`${id}-${i}`} places={places} /> : null}
          </li>
        )
      })}
    </ul>
  )
}

/** The first card of the page. With nothing to press it is plain advice, and all of it is here. */
export function NextSteps({ insights, readAt, places }: { insights: Insights; readAt: string; places: Places }) {
  const may = useMayAct()
  const { todo, more } = splitAdvice(insights.advice ?? [])
  const lines = todo.length ? todo : more
  if (!lines.length) return null
  return (
    <LaCard className="min-w-0" data-testid="research-next">
      <CardHead title={todo.length ? 'What to do next' : 'Advice'} />
      {isOld(readAt) ? (
        <p className="mt-1 text-small text-attention-ink" data-testid="research-old">
          From {readDay(readAt)}. Prices and products may have changed since.
        </p>
      ) : null}
      <AdviceList lines={lines} gaps={insights.gaps ?? []} places={places} />
      {todo.some((a) => !may[placeOf(a.action)!]) ? <p className="mt-3 text-small text-ink-2">An owner or operator can do this.</p> : null}
    </LaCard>
  )
}

/** In the place of `NextSteps` while the product has not answered yet. */
export function NextStepsSkeleton() {
  return (
    <div aria-busy="true" data-testid="research-next-loading">
      <Skeleton className="h-40 rounded-card" />
    </div>
  )
}

/** A name with what is said of it, and its number at the right. */
function Fact({ name, says, count, children, ...rest }: { name: string; says?: string | null; count?: string; children?: ReactNode; 'data-testid'?: string; 'data-name'?: string }) {
  return (
    <li className="flex items-baseline justify-between gap-3 border-b border-line py-2 text-small last:border-b-0" {...rest}>
      <span className="flex min-w-0 flex-col">
        <span className={`text-ink ${WRAP}`}>{name}</span>
        {says ? <span className={`text-caption text-ink-2 ${WRAP}`}>{says}</span> : null}
        {children}
      </span>
      {count ? (
        <span className="shrink-0 font-semibold text-ink tabular-nums" data-testid="fact-count">
          {count}
        </span>
      ) : null}
    </li>
  )
}

export function ShownByMost({ insights }: { insights: Insights }) {
  const facts = insights.facts ?? []
  const photos = usualPhotos(insights.usual_images)
  return (
    <LaCard className="min-w-0" data-testid="research-facts">
      <CardHead title="What most of them show" />
      {facts.length ? null : <p className="mt-2 text-small text-ink-2">No detail is shown by most of these products.</p>}
      <ul className="mt-1 flex flex-col" aria-label="How many of the products show each detail">
        {facts.map((f) => (
          <Fact key={f.name} name={sentence(f.label)} says={stateText(f.state)} count={countOf(f)} data-testid="fact" data-name={f.name} />
        ))}
        <Fact name="Usual number of photos" says={photos.known} count={photos.count} data-testid="usual-photos" />
      </ul>
      <Source sources={[...facts.map((f) => f.source), insights.usual_images?.source]} />
    </LaCard>
  )
}

export function ResearchMore({ insights, places }: { insights: Insights; places: Places }) {
  const { todo, more } = splitAdvice(insights.advice ?? [])
  const other = todo.length ? more : []
  const rest = insights.brief ? ', words and the brief' : insights.brief_refused ? ', words and why there is no brief' : ' and words'
  return (
    <Fold title="More from this research:" text={`${other.length ? 'other advice, ' : ''}what is missing${rest}`} testId="research-more">
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          {other.length ? (
            <LaCard className="min-w-0" data-testid="research-advice">
              <CardHead title="Other advice" />
              <AdviceList lines={other} gaps={[]} places={places} />
            </LaCard>
          ) : null}
          <Missing insights={insights} places={places} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Words words={insights.words ?? []} />
          <BriefCard insights={insights} places={places} />
        </div>
      </div>
    </Fold>
  )
}

function Missing({ insights, places }: { insights: Insights; places: Places }) {
  const id = useId()
  const gaps = insights.gaps ?? []
  return (
    <LaCard className="min-w-0" data-testid="research-gaps">
      <CardHead title="What is missing" />
      {insights.text_note && !gaps.length ? <p className="mt-2 text-small text-ink-2">{insights.text_note}</p> : null}
      {gaps.length ? (
        <ul className="mt-1 flex flex-col">
          {gaps.map((g, i) => {
            const place: Place | null = g.result === 'not_told' ? 'product_facts' : g.result === 'not_in_text' ? 'listing_text' : null
            return (
              <li key={g.name} className={ROW} data-testid="gap" data-name={g.name}>
                <p id={`${id}-${i}`} className={`text-small ${g.result === 'not_applicable' ? 'text-ink-2' : 'text-ink'} ${WRAP}`} data-testid="gap-text">
                  {g.text}
                </p>
                {place ? <PlaceButton place={place} to={gapPlace(g.name, places.unconfirmed)} label={hasField(g.name) ? g.label : undefined} about={`${id}-${i}`} places={places} /> : null}
              </li>
            )
          })}
        </ul>
      ) : insights.text_note ? null : (
        <p className="mt-2 text-small text-ink-2">{insights.facts?.length ? 'Nothing that most of these products show.' : `${NOT_KNOWN}: no detail is shown by most of these products.`}</p>
      )}
      <div className="mt-3">
        <Source sources={gaps.map((g) => g.source)} />
      </div>
    </LaCard>
  )
}

function Words({ words }: { words: NonNullable<Insights['words']> }) {
  const groups = [
    ['True for your product', words.filter((w) => w.in_facts), 'words-true'],
    // Not wrong, and not offered for the text either: Kuinn only does not know.
    ['Not in your facts', words.filter((w) => !w.in_facts), 'words-other'],
  ] as const
  return (
    <LaCard className="min-w-0" data-testid="research-words">
      <CardHead title="Words in similar titles" />
      {words.length ? null : <p className="mt-2 text-small text-ink-2">No word comes back in these titles.</p>}
      {groups.map(([title, list, testId]) =>
        list.length ? (
          <div key={testId} className="mt-3" data-testid={testId}>
            <p className="text-small font-semibold text-ink">{title}</p>
            <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-small text-ink">
              {list.map((w) => (
                <li key={w.text} className={`min-w-0 ${WRAP}`}>
                  {w.text}
                  <span className="ml-1.5 text-caption whitespace-nowrap text-ink-2 tabular-nums">{countOf(w)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null,
      )}
      <div className="mt-3">
        <Source sources={words.map((w) => w.source)} />
      </div>
    </LaCard>
  )
}

function BriefCard({ insights, places }: { insights: Insights; places: Places }) {
  const id = useId()
  const { brief, brief_refused: refused } = insights
  if (!brief && !refused) return null
  return (
    <LaCard className="min-w-0" data-testid="research-brief">
      <CardHead title="Brief for your listing text" sub={brief ? `From ${brief.products} similar ${brief.products === 1 ? 'product' : 'products'}.` : undefined} />
      {brief ? (
        <BriefBody brief={brief} />
      ) : (
        <div className="mt-2 flex flex-col gap-1">
          <p id={id} className={`text-small text-ink ${WRAP}`} data-testid="brief-refused">
            {refused!.text}
          </p>
          <PlaceButton place="product_facts" to={{ edit: editKey(refused!.name) }} about={id} places={places} />
        </div>
      )}
    </LaCard>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-3">
      <p className="text-small font-semibold text-ink">{title}</p>
      {children}
    </div>
  )
}

function BriefBody({ brief }: { brief: Brief }) {
  const range = brief.price_range
  const photos = usualPhotos(brief.usual_images)
  const first = brief.facts_first ?? []
  const special = brief.special ?? []
  const words = brief.allowed_words ?? []
  const none = <p className="mt-1 text-small text-ink-2">{NOT_KNOWN}</p>
  return (
    <>
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-small">
        <dt className="text-ink-2">Prices</dt>
        <dd className="text-ink tabular-nums" data-testid="brief-price">
          {range ? `${amountText(range.min)} to ${amountText(range.max)}, middle ${amountText(range.median)}` : NOT_KNOWN}
        </dd>
        <dt className="text-ink-2">Usual number of photos</dt>
        <dd className="text-ink tabular-nums" data-testid="brief-photos">
          {photos.count}
        </dd>
      </dl>
      <Part title="Show first">
        {first.length ? (
          <ul className="flex flex-col">
            {first.map((f) => (
              <Fact key={f.name} name={sentence(f.label)} says={f.value ?? stateText('not_told')} count={countOf(f)} data-testid="brief-fact" data-name={f.name} />
            ))}
          </ul>
        ) : (
          none
        )}
      </Part>
      <Part title="Words you can use">
        {words.length ? (
          <p className={`mt-1 text-small text-ink ${WRAP}`} data-testid="brief-words">
            {words.map((w) => w.text).join(', ')}
          </p>
        ) : (
          none
        )}
      </Part>
      <Part title="Special about yours">
        {special.length ? (
          <ul className="flex flex-col" data-testid="brief-special">
            {special.map((s) => (
              <Fact key={s.name} name={sentence(s.label)} says={s.value} />
            ))}
          </ul>
        ) : (
          none
        )}
      </Part>
      {brief.photo_advice ? (
        <Part title="Photos">
          <p className={`mt-1 text-small text-ink ${WRAP}`}>{brief.photo_advice.text}</p>
        </Part>
      ) : null}
      <div className="mt-3 flex flex-col gap-0.5" data-testid="brief-sources">
        <Source sources={[brief.usual_images?.source, ...first.map((f) => f.source), ...words.map((w) => w.source)]} before="Products: " />
        <Source sources={[brief.price_source]} before="Prices: " />
        <Source sources={[...first.map((f) => f.value_source), ...special.map((s) => s.source)]} before="Your details: " />
      </div>
    </>
  )
}
