/**
 * What the seller sent beside what the marketplace has, field by field, on the page of one live listing
 * (V2 Week 2, T62, T67). `sent.ts` words the server's answer. The differences are in view, with a row that
 * several sizes or colours share told once; everything else is behind a button, so a listing that is as
 * it was sent stays short. What the seller can answer is in `sent-actions.tsx`.
 *
 * Nothing shows while monitoring is off and on a backend without the route. The alert that a listing is
 * not as it was sent opens this place (`sent-place.ts`).
 */
import { useEffect, useRef } from 'react'
import { CardHead, LaCard } from '@/components/la'
import { Icon } from '@/components/la/icons'
import { Glyph, StatusChip, type ChipStatus } from '@/components/la/status-chip'
import { ErrorState } from '@/components/states/error-state'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Skeleton } from '@/components/ui/skeleton'
import { mpName } from '@/features/listing-flow/format'
import { cn } from '@/lib/utils'
import { useListingSent } from './api'
import { dayTime, sentWords, type PairWords } from './changes'
import { SentActions } from './sent-actions'
import { fieldCount, isEarly, ownSentDate, readSpan, rowAdvice, sentRow, sentView, type SentAnswer, type SentField, type SentGroup, type SentPart, type SentView } from './sent'
import { goToSent, SENT_HASH } from './sent-place'
import { useFold } from './use-fold'
import { ValueRow, WideHead } from './value-row'

/** Rows of one group, and groups, in view before the button. */
const FOLD = 8

const MARK: Partial<Record<SentView['kind'], { glyph: ChipStatus; tone: string }>> = {
  same: { glyph: 'live', tone: 'text-success' },
  differ: { glyph: 'needs-you', tone: 'text-attention' },
  waiting: { glyph: 'working', tone: 'text-brand' },
  sending: { glyph: 'working', tone: 'text-brand' },
}
const NO_MARK = { glyph: 'not-listed', tone: 'text-ink-2' } as const

const itemsLabel = (g: SentGroup) => (g.all ? `All ${g.skus.length} items` : g.skus.length > 1 ? `${g.skus.length} items: ${g.skus.join(', ')}` : `SKU ${g.skus[0]}`)

/** What a row says of itself: a difference to solve, or one the seller kept. */
function RowChip({ field, missing }: { field: SentField; missing: boolean }) {
  if (field.kept_at) return <StatusChip status="not-listed">Kept {dayTime(field.kept_at)}</StatusChip>
  return <StatusChip status="needs-you">{missing ? 'Missing' : 'Different'}</StatusChip>
}

/** What every row is told with: the answer it is from, and if a later version of the listing was taken. */
interface About {
  answer: SentAnswer
  mp: string
  updated: boolean
}

function Rows({ group, words, level, chips, about }: { group: SentGroup; words: PairWords; level: 4 | 5; chips: boolean; about: About }) {
  const fold = useFold(group.rows, FOLD)
  return (
    <>
      <ul className="border-b border-line">
        {fold.shown.map((f, i) => {
          const { missing, view } = sentRow(f, about.answer, words, about.updated)
          return (
            <ValueRow
              key={`${i}-${f.field}`}
              label={f.label}
              view={view}
              words={words}
              level={level}
              wide
              chip={chips ? <RowChip field={f} missing={missing} /> : null}
              headRef={fold.refAt(i)}
              testId="sent-row"
              advice={rowAdvice(f, about.answer, about.mp, about.updated)}
              sentOn={ownSentDate(f, about.answer)}
            />
          )
        })}
      </ul>
      {fold.rest ? (
        <Button variant="secondary" size="sm" className="mt-2 max-sm:min-h-11!" onClick={fold.show}>
          Show {fold.rest} more {fold.rest === 1 ? 'field' : 'fields'}
        </Button>
      ) : null}
    </>
  )
}

/** The rows of one part; with several items each group says which ones it is about. */
function Part({ part, several, words, about, chips = false }: { part: SentPart; several: boolean; words: PairWords; about: About; chips?: boolean }) {
  const fold = useFold(part.groups, FOLD)
  return (
    <div className="@container">
      <WideHead words={words} />
      {several ? (
        <div className="flex flex-col gap-4">
          {fold.shown.map((g, i) => (
            <section key={g.skus.join('\n')} data-testid="sent-group">
              <h4 ref={fold.refAt(i)} tabIndex={-1} className="focus-ring rounded-sm pb-2 font-sans text-small font-semibold wrap-anywhere text-ink-2">
                {itemsLabel(g)}
              </h4>
              <Rows group={g} words={words} level={5} chips={chips} about={about} />
            </section>
          ))}
          {fold.rest ? (
            <Button variant="secondary" size="sm" className="self-start max-sm:min-h-11!" onClick={fold.show}>
              Show more items
            </Button>
          ) : null}
        </div>
      ) : (
        part.groups.map((g) => <Rows key={g.skus.join('\n')} group={g} words={words} level={4} chips={chips} about={about} />)
      )}
    </div>
  )
}

function Folded({ title, intro, part, several, words, about, chips, open = false }: { title: string; intro?: string; part: SentPart; several: boolean; words: PairWords; about: About; chips?: boolean; open?: boolean }) {
  if (!part.fields) return null
  return (
    <Collapsible defaultOpen={open} className="rounded-control border border-line">
      <CollapsibleTrigger className="group focus-ring flex min-h-11 w-full items-center justify-between gap-2 rounded-control px-3 text-left text-small font-semibold text-ink-2 transition-colors duration-150 hover:bg-hover hover:text-ink">
        {title}
        <Icon name="chev" size={16} className="shrink-0 transition-transform duration-150 group-data-[state=open]:rotate-180 motion-reduce:transition-none" />
      </CollapsibleTrigger>
      <CollapsibleContent className="px-3 pt-1 pb-3">
        {intro ? <p className="pb-3 text-[15px] leading-[22px] text-ink-2">{intro}</p> : null}
        <Part part={part} several={several} words={words} about={about} chips={chips} />
      </CollapsibleContent>
    </Collapsible>
  )
}

/** Why the values under "not compared" are not: a photo, a value in a form that cannot be read, or both. */
function unsureIntro(part: SentPart, mp: string): string {
  const rows = part.groups.flatMap((g) => g.rows)
  const photo = `${mp} gives each photo an address of its own, so Kuinn cannot tell if it is the one you sent.`
  const value = 'Kuinn could not read these values well enough to compare them.'
  if (rows.every((r) => r.kind === 'image')) return photo
  return rows.some((r) => r.kind === 'image') ? `${photo} It could not read the other values well enough to compare them.` : value
}

function Comparison({ answer, listingId, mp, gone, updated, retry, busy }: { answer: SentAnswer; listingId: string; mp: string; gone: boolean; updated: boolean; retry: () => void; busy: boolean }) {
  const v = sentView(answer, mp, gone, updated)
  const words = sentWords(mp)
  const about = { answer, mp, updated }
  const mark = MARK[v.kind] ?? NO_MARK
  const compared = v.kind === 'same' || v.kind === 'differ' || v.kind === 'kept' || v.kind === 'nothing'
  const sentAt = v.kind === 'last_send_unfinished' || v.kind === 'sending' ? null : dayTime(answer.sent_at)
  const readAt = compared ? readSpan(answer) : null
  return (
    <>
      <div className="mt-3 flex items-start gap-2.5">
        <span className={cn('flex h-5 w-2.5 shrink-0 items-center justify-center', mark.tone)}>
          <Glyph status={mark.glyph} />
        </span>
        <div className="min-w-0">
          <p role="status" className="text-body text-ink" data-testid="sent-line">
            {v.line}
          </p>
          {sentAt || readAt ? (
            <p className="mt-0.5 flex flex-wrap gap-x-4 text-small text-ink-2" data-testid="sent-times">
              {sentAt ? <span>Last sent: {sentAt}</span> : null}
              {readAt ? (
                <span>
                  Last read on {mp}: {readAt}
                </span>
              ) : null}
            </p>
          ) : null}
          {v.kind === 'differ' && isEarly(answer) ? <p className="mt-1 text-small text-ink-2">{mp} can take a few days to show what you sent, so this can still change.</p> : null}
          {answer.unsent_edits ? <p className="mt-1 text-small text-ink-2">This listing has changes in Kuinn that are not sent yet. They are not compared here.</p> : null}
        </div>
      </div>
      {v.kind === 'not_available' ? (
        <Button variant="secondary" size="sm" className="mt-3 max-sm:min-h-11!" onClick={retry} disabled={busy}>
          Try again
        </Button>
      ) : null}
      <SentActions answer={answer} listingId={listingId} mp={mp} open={v.kind === 'differ' || v.kind === 'kept'} gone={gone} className="mt-4" />
      {compared ? (
        <div className="mt-4 flex flex-col gap-3 empty:hidden">
          {v.kind === 'differ' ? <Part part={v.differ} several={v.several} words={words} about={about} chips /> : null}
          {v.kind === 'differ' && v.clean.length ? <p className="text-small wrap-anywhere text-ink-2">No difference found on {v.clean.join(', ')}.</p> : null}
          {v.unread.length ? <p className="text-small wrap-anywhere text-ink-2">Not read since the send: {v.unread.join(', ')}.</p> : null}
          {v.cut ? <p className="text-small text-ink-2">Not every field is here. The ones with a difference come first.</p> : null}
          {/* In view: each of these has a step to take, and an update alone does not solve it. */}
          <Folded title={`${fieldCount(v.norecord.fields)} with no record in Kuinn`} part={v.norecord} several={v.several} words={words} about={about} open />
          <Folded title={`${fieldCount(v.kept.fields)} kept as on ${mp}`} intro={`You kept what ${mp} has here. Kuinn tells you again when ${mp} shows something else.`} part={v.kept} several={v.several} words={words} about={about} chips />
          <Folded title={`${fieldCount(v.same.fields)} ${v.same.fields === 1 ? 'is' : 'are'} the same`} part={v.same} several={v.several} words={words} about={about} />
          <Folded title={`${fieldCount(v.only.fields)} only on ${mp}`} intro={updated ? `${mp} has these. Your last send from Kuinn did not have them. That is no fault.` : 'You did not send these. That is no fault.'} part={v.only} several={v.several} words={words} about={about} />
          <Folded title={`${fieldCount(v.unsure.fields)} not compared`} intro={unsureIntro(v.unsure, mp)} part={v.unsure} several={v.several} words={words} about={about} />
        </div>
      ) : null}
    </>
  )
}

/** `gone`: the marketplace did not show the listing, or one item of it, at the last look. `updated`: it took a later version of a listing that was sent whole. */
export function SentCard({ listingId, marketplace, gone = false, updated = false }: { listingId: string; marketplace: string; gone?: boolean; updated?: boolean }) {
  const q = useListingSent(listingId, marketplace)
  const mp = mpName(marketplace)
  // A link to this place comes before the answer: move here once, when the card has its content.
  const ready = !q.absent && !q.isPending
  const moved = useRef(false)
  useEffect(() => {
    if (!ready || moved.current) return
    moved.current = true
    if (window.location.hash === `#${SENT_HASH}`) goToSent()
  }, [ready])
  if (q.absent) return null
  const title = `What you sent and what ${mp} has`
  const retry = () => void q.refetch()
  return (
    <LaCard id={SENT_HASH} role="region" aria-label={title} tabIndex={-1} aria-busy={q.isPending || undefined} className="mt-4 scroll-mt-24 outline-none max-sm:p-4 md:scroll-mt-4" data-testid="sent-card">
      <CardHead title={title} />
      {q.isPending ? (
        <Skeleton className="mt-3 h-12 w-full" />
      ) : !q.data ? (
        <ErrorState compact error={q.error} title="Couldn’t load the comparison" onRetry={retry} className="max-sm:[&_button]:min-h-11!" />
      ) : (
        <>
          {q.error ? (
            <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-small text-ink-2">
              Couldn’t refresh this. It is from the last time it worked.
              <Button variant="outline" size="sm" className="max-sm:min-h-11!" onClick={retry} disabled={q.isFetching}>
                Try again
              </Button>
            </div>
          ) : null}
          <Comparison answer={q.data} listingId={listingId} mp={mp} gone={gone} updated={updated} retry={retry} busy={q.isFetching} />
        </>
      )}
    </LaCard>
  )
}
