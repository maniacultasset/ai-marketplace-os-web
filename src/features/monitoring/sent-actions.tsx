/**
 * The seller's answers to a difference between what was sent and what the marketplace has (V2 Week 2,
 * T67), on the comparison (`SentCard`) and in the detail of its alert: send my version again, keep the
 * marketplace's version, or edit. `sent-answer.ts` says what can be chosen and what came of it.
 *
 * Neither answer sends anything. "Send again" is one request for the whole listing (the server holds one
 * at a time): a copy that a person approves, and then a person publishes, on Review as every version. So
 * there is one button with the fields to choose behind it, never one on each row. Who may not give an
 * answer sees one line on who can, and no button.
 */
import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'
import { newIdempotencyKey } from '@/api/idempotency'
import { startWork, type Work } from '@/api/work'
import { Banner } from '@/components/la'
import { Glyph, type ChipStatus } from '@/components/la/status-chip'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { mpName } from '@/features/listing-flow/format'
import { useListingHistory, useListingVersions } from '@/features/listings/api'
import { useOwnerMayApproveOwn } from '@/features/team-account/approver'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { useAskResend, useKeepTheirs, useListingSent } from './api'
import { priceAdvice, sentView, type SentAnswer } from './sent'
import { answerRefusal, askedAgain, choicesFor, isLost, notSendable, outcomeOf, whoCanLine, type Choice, type SentRow } from './sent-answer'
import { SENT_HASH } from './sent-place'

type Act = 'send' | 'keep'
/** The most differences one request may name. */
const MOST = 200
const PHONE = 'max-sm:min-h-11!'

function ReviewLink({ listingId, children, variant = 'secondary' }: { listingId: string; children: string; variant?: 'primary' | 'secondary' }) {
  return (
    <Button asChild variant={variant} className={PHONE}>
      <Link to="/listings/$listingId/review" params={{ listingId }}>
        {children}
      </Link>
    </Button>
  )
}

const itemsOf = (c: Choice) => (c.all ? (c.skus.length > 1 ? `All ${c.skus.length} items` : null) : c.skus.join(', '))

/** The chosen fields: boxes to choose from, or the one there is. */
function Choices({ choices, picked, onPick, mp, several, disabled }: { choices: Choice[]; picked: ReadonlySet<string>; onPick: (key: string) => void; mp: string; several: boolean; disabled: boolean }) {
  const id = useId()
  const about = (c: Choice) => [several ? itemsOf(c) : null, c.kept ? `You kept ${mp}’s version of this.` : null].filter(Boolean).join(' · ')
  const text = (c: Choice) => (
    <span className="min-w-0 wrap-anywhere">
      <span className="block text-body font-semibold text-ink">{c.label}</span>
      {about(c) ? <span className="block text-caption text-ink-2">{about(c)}</span> : null}
    </span>
  )
  if (choices.length === 1) return <p>{text(choices[0]!)}</p>
  return (
    <ul className="flex flex-col">
      {choices.map((c, i) => (
        <li key={c.key} className="border-t border-line first:border-t-0">
          <label htmlFor={`${id}-${i}`} className="flex min-h-11 cursor-pointer items-center gap-3 py-2">
            <Checkbox id={`${id}-${i}`} checked={picked.has(c.key)} onCheckedChange={() => onPick(c.key)} disabled={disabled} />
            {text(c)}
          </label>
        </li>
      ))}
    </ul>
  )
}

/**
 * One answer: the fields to choose, what will happen, and the request. A press sends one request; the
 * same choice keeps its key, so a lost answer can be asked for again. The work belongs to the brand it
 * began in: after a switch nothing is sent.
 */
function AnswerDialog({ act, answer, choices, listingId, mp, lead, onDone }: { act: Act; answer: SentAnswer; choices: Choice[]; listingId: string; mp: string; lead: boolean; onDone: (note: string) => void }) {
  const [open, setOpen] = useState(false)
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const busy = useRef(false)
  const done = useRef(false)
  const work = useRef<Work | null>(null)
  const intent = useRef<{ for: string; key: string } | null>(null)
  const resend = useAskResend(listingId)
  const keep = useKeepTheirs(listingId)
  const ownApproval = useOwnerMayApproveOwn()
  const qc = useQueryClient()
  const keys = useKeys()

  // Chosen at first: all that is still to solve. What was kept goes only when the seller says so.
  const first = (c: Choice) => !c.kept || choices.every((x) => x.kept)
  const picked = new Set(choices.filter((c) => first(c) !== changed.has(c.key)).map((c) => c.key))
  const ids = choices.filter((c) => picked.has(c.key)).flatMap((c) => c.ids)
  const refusal = error ? answerRefusal(error) : null
  const label = act === 'send' ? 'Send my version again' : `Keep ${mp}’s version`
  const go = refusal?.again ? 'Try again' : act === 'send' ? 'Ask to send again' : label
  const price = act === 'send' ? notSendable(answer) : ''

  const show = (next: boolean) => {
    if (busy.current) return
    if (next) {
      work.current = startWork()
      setChanged(new Set())
      setError(null)
    }
    setOpen(next)
  }
  const pick = (key: string) => {
    setError(null)
    setChanged((was) => {
      const next = new Set(was)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }
  const submit = async () => {
    const own = work.current
    const versionId = answer.listing_version_id
    if (busy.current || !own || !ids.length || (act === 'send' && !versionId)) return
    busy.current = true
    setPending(true)
    setError(null)
    const wanted = JSON.stringify([versionId, [...ids].sort()])
    if (intent.current?.for !== wanted) intent.current = { for: wanted, key: newIdempotencyKey() }
    const { key } = intent.current
    try {
      await own.send<unknown>(() => (act === 'send' ? resend.mutateAsync({ versionId: versionId!, ids, key }) : keep.mutateAsync({ ids, key })))
      intent.current = null
      if (own.isOver()) return
      done.current = true
      setOpen(false)
      // The way of a send again is told by its own line. The server's note on a kept field is not shown: it is of
      // a send of the whole listing, and an update leaves out what did not change in Kuinn.
      onDone(act === 'keep' ? `Kept. Your own text in Kuinn stays as it is. When you change it in Kuinn and publish, your text goes out and replaces what ${mp} has.` : '')
    } catch (e) {
      // Only a lost answer is asked for again with the same key.
      if (!isLost(e)) intent.current = null
      if (own.isOver()) setOpen(false)
      else setError(e)
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={show}>
      <DialogTrigger asChild>
        <Button variant={lead ? 'primary' : 'secondary'} className={PHONE}>
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={false}
        onCloseAutoFocus={(e) => {
          // The button can be gone by now: `onDone` has moved the focus.
          if (done.current) e.preventDefault()
          done.current = false
        }}
      >
        <DialogHeader>
          <DialogTitle>{act === 'send' ? 'Send your version again?' : `Keep ${mp}’s version?`}</DialogTitle>
          <DialogDescription className="text-body text-ink-2">
            {act === 'send'
              ? `Nothing goes out now. Kuinn makes a copy of the version you sent. ${ownApproval ? 'You or another approver approves it' : 'Another person, an owner or reviewer, approves it'}, and then it is published.`
              : `Nothing is sent. Kuinn stops telling you about this until ${mp} shows something else. Your own text in Kuinn stays as it is. If you change it in Kuinn later and publish, your text goes out and replaces what ${mp} has.`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 text-body text-ink">
          <p>
            {act === 'send'
              ? `Only ${choices.length > 1 ? 'the fields you choose go' : 'this field goes'} to ${mp}, as you last sent ${choices.length > 1 ? 'them' : 'it'}: `
              : choices.length > 1
                ? 'Choose the fields to keep: '
                : 'This field: '}
          </p>
          <Choices choices={choices} picked={picked} onPick={pick} mp={mp} several={(answer.items ?? []).length > 1} disabled={pending} />
          {act === 'send' ? <p className="text-small text-ink-2">The price is not sent.</p> : null}
          {price ? <p className="text-[15px] leading-[22px] wrap-anywhere text-ink-2">Not part of this: {price}. Kuinn cannot send it alone and leaves it as it is on {mp}. To change it, use Seller Central.</p> : null}
          {ids.length > MOST ? <p className="text-small text-ink-2">Choose fewer fields. Kuinn can take {MOST} differences at a time, and these are {ids.length}.</p> : null}
        </div>
        {refusal ? (
          <Banner
            tone={refusal.again ? 'danger' : 'attention'}
            role="alert"
            title={act === 'send' ? 'It was not asked for' : 'It was not kept'}
          >
            {refusal.text}
          </Banner>
        ) : null}
        <DialogFooter>
          <Button variant="secondary" className={PHONE} onClick={() => show(false)} disabled={pending}>
            {refusal && !refusal.again ? 'Close' : 'Cancel'}
          </Button>
          {refusal && !refusal.again ? (
            refusal.next === 'reload' ? (
              <Button
                className={PHONE}
                onClick={() => {
                  show(false)
                  void qc.invalidateQueries({ queryKey: keys.listings.monitoringSent(listingId) })
                }}
              >
                Show the newest
              </Button>
            ) : refusal.next ? (
              <ReviewLink listingId={listingId} variant="primary">
                {refusal.next === 'edit' ? 'Edit the listing' : 'Open the listing'}
              </ReviewLink>
            ) : null
          ) : (
            <Button className={PHONE} onClick={() => void submit()} disabled={pending || !ids.length || ids.length > MOST}>
              {pending ? <Spinner data-icon="inline-start" aria-hidden /> : null}
              {pending ? (act === 'send' ? 'Asking…' : 'Keeping…') : go}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

interface Way {
  glyph: ChipStatus
  tone: string
  line: string
  /** The way on, for who may take it. */
  link: { label: string; may: boolean } | null
  /** Who may, for everyone else. */
  who: string
}

/** Where a send again is; null when there is none, or when the comparison itself says it (`sending`). */
function wayOf(state: string | undefined, may: { approve: boolean; publish: boolean; edit: boolean }, fields: string): Way | null {
  const about = fields ? ` It carries: ${fields}.` : ''
  switch (state) {
    case 'waiting_for_approval':
      return { glyph: 'working', tone: 'text-brand', line: `Waiting for approval. Nothing is sent yet.${about}`, link: { label: 'Review and approve', may: may.approve }, who: 'An owner or reviewer can approve it.' }
    case 'approved':
      return { glyph: 'working', tone: 'text-brand', line: `Approved, but not sent yet.${about}`, link: { label: 'Open and publish', may: may.publish }, who: 'An owner or operator can publish it.' }
    case 'not_sent':
      return { glyph: 'needs-you', tone: 'text-attention', line: `The last try to send your version again did not go through.${about}`, link: { label: 'Open the listing', may: may.publish || may.edit }, who: 'An owner or operator can publish it again or edit it.' }
    case 'rejected':
      return { glyph: 'not-listed', tone: 'text-ink-2', line: 'Your version was not approved, so it was not sent. You can ask again.', link: null, who: '' }
    default:
      return null
  }
}

function StatusLine({ glyph, tone, children, testId }: { glyph: ChipStatus; tone: string; children: string; testId?: string }) {
  return (
    <p className="flex items-start gap-2.5 text-body text-ink">
      <span className={cn('flex h-5 w-2.5 shrink-0 items-center justify-center', tone)}>
        <Glyph status={glyph} />
      </span>
      <span className="min-w-0 wrap-anywhere" data-testid={testId}>
        {children}
      </span>
    </p>
  )
}

const labelsOf = (rows: readonly SentRow[]) => [...new Set(rows.map((r) => r.field.label))].join(', ')

/** `gone`: the marketplace did not show the listing at the last look, so nothing is told as fixed. `open`: the comparison is of now and has a difference. `lead`: its first button leads the place it is in. `both`: with a way to the comparison. Nothing shows when there is nothing to say. */
export function SentActions({ answer, listingId, mp, open, gone = false, lead = true, both = false, className }: { answer: SentAnswer; listingId: string; mp: string; open: boolean; gone?: boolean; lead?: boolean; both?: boolean; className?: string }) {
  const can = useCan()
  const compared = answer.state === 'compared'
  const history = useListingHistory(listingId, compared)
  const versions = useListingVersions(listingId, compared)
  const [note, setNote] = useState<string | null>(null)
  const place = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (note !== null) place.current?.focus()
  }, [note])

  const state = answer.resend?.state
  const onWay = state === 'waiting_for_approval' || state === 'approved' || state === 'sending' || state === 'not_sent'
  const asked = compared ? askedAgain(answer, onWay ? answer.resend?.listing_version_id : answer.listing_version_id, history.rows, versions.rows) : null
  const waits = onWay ? asked?.rows : undefined
  const may = {
    send: can(OP_ACTION['POST /monitoring/listings/{listing_id}/sent/resend']),
    keep: can(OP_ACTION['POST /monitoring/listings/{listing_id}/sent/keep']),
    approve: can(OP_ACTION['POST /listings/approve']),
    publish: can(OP_ACTION['POST /listings/publish']),
    edit: can(OP_ACTION['PATCH /listings/{listing_id}/content']),
  }
  const send = open && !onWay && answer.listing_version_id ? choicesFor(answer, 'send') : []
  // A field on its way cannot be kept, and while Kuinn does not know which one that is, none can.
  const keep = open && (!onWay || waits) ? choicesFor(answer, 'keep', waits) : []
  const toSolve = send.some((c) => !c.kept) || keep.length > 0
  const held = answer.unsent_edits === true
  const way = wayOf(state, may, waits ? labelsOf(waits) : '')
  const outcome = gone ? null : outcomeOf(answer, asked, mp)
  // The dialog says it when something else can be sent.
  const alone = open && !onWay && !send.length ? notSendable(answer) : ''
  const who = whoCanLine({ send: send.length > 0 && !held, keep: keep.length > 0 }, may, mp)
  const sendNow = send.length > 0 && may.send && !held
  const keepNow = keep.length > 0 && may.keep
  // Beside the comparison the row of the price says it; in an alert there are no rows.
  const price = both && open ? priceAdvice(answer, mp) : ''
  // An edit sends only what it changes, so it is no way on when all that is left cannot go alone.
  const editNow = may.edit && !onWay && toSolve && !alone
  if (!way && !outcome && !note && !send.length && !keep.length && !alone && !price) return null
  return (
    <div ref={place} tabIndex={-1} className={cn('flex flex-col gap-3 rounded-sm outline-none', className)} data-testid="sent-answers">
      {outcome ? (
        <StatusLine glyph={outcome.kind === 'fixed' ? 'live' : 'needs-you'} tone={outcome.kind === 'fixed' ? 'text-success' : 'text-attention'} testId="sent-outcome">
          {outcome.line}
        </StatusLine>
      ) : null}
      {way ? (
        <div className="flex flex-col items-start gap-3" data-testid="sent-resend">
          <StatusLine glyph={way.glyph} tone={way.tone}>
            {way.link && !way.link.may ? `${way.line} ${way.who}` : way.line}
          </StatusLine>
          {way.link?.may ? <ReviewLink listingId={listingId} variant={lead ? 'primary' : 'secondary'}>{way.link.label}</ReviewLink> : null}
        </div>
      ) : null}
      {note ? (
        <p role="status" className="text-[15px] leading-[22px] text-ink-2">
          {note}
        </p>
      ) : null}
      {alone ? (
        <p className="text-[15px] leading-[22px] wrap-anywhere text-ink-2" data-testid="sent-alone">
          Kuinn cannot send this alone: {alone}. {held ? `If you did not change it in Kuinn, it stays as it is on ${mp}. To change it there, use Seller Central.` : `Kuinn leaves it as it is on ${mp}. To change it, use Seller Central.`}
        </p>
      ) : null}
      {price ? (
        <p className="text-[15px] leading-[22px] wrap-anywhere text-ink" data-testid="sent-price">
          {price}
        </p>
      ) : null}
      {held && send.length ? <p className="text-small text-ink-2">Your earlier version cannot go out again while a change waits. Send or edit the change first.</p> : null}
      {sendNow || keepNow || editNow ? (
        <div className="flex flex-wrap gap-2 max-sm:flex-col">
          {sendNow ? <AnswerDialog act="send" answer={answer} choices={send} listingId={listingId} mp={mp} lead={lead && toSolve} onDone={setNote} /> : null}
          {keepNow ? <AnswerDialog act="keep" answer={answer} choices={keep} listingId={listingId} mp={mp} lead={false} onDone={setNote} /> : null}
          {editNow ? <ReviewLink listingId={listingId}>Edit the listing</ReviewLink> : null}
        </div>
      ) : null}
      {both ? (
        <Link to="/listings/$listingId/live" params={{ listingId }} hash={SENT_HASH} className="focus-ring inline-flex items-center self-start rounded-sm text-small font-semibold text-brand hover:underline max-sm:min-h-11">
          See both side by side
        </Link>
      ) : null}
      {who ? (
        <p className="text-small text-ink-2" data-testid="sent-who">
          {who}
        </p>
      ) : null}
    </div>
  )
}

/** The same answers in the detail of an open alert that a listing changed there. Nothing shows while there is no comparison with something to answer. */
export function AlertAnswers({ listingId, marketplace, both, className }: { listingId: string; marketplace: string; both: boolean; className?: string }) {
  const { data } = useListingSent(listingId, marketplace)
  if (!data) return null
  const mp = mpName(marketplace)
  const { kind } = sentView(data, mp)
  return <SentActions answer={data} listingId={listingId} mp={mp} open={kind === 'differ' || kind === 'kept'} lead={false} both={both} className={className} />
}
