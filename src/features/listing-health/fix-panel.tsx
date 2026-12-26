/**
 * Fix with Kuinn (tech lead plan 2.13): ask for a fix of the shown scan, then follow it through
 * its change states and the four safety checks, with the before and after. A fix that passes its
 * checks goes into V1's approval: this panel links to Review and never offers Approve or Publish
 * itself (maker-checker stays there).
 *
 * Calm states, never errors: nothing to fix (202 with no fix: the questions and the skipped
 * issues), fixes not available yet (501 Listing Health off, or 409 NOT_IMPLEMENTED with no fix step), no change needed (no issue at Medium or above).
 *
 * A fix that was sent offers "Put the earlier text back" (RollbackAction): a new fix, followed here the
 * same way, that restores the text the sent one replaced. Nothing changes until a person approves it.
 * When the newest fix never went out, the button is about the change that was sent before it (`lastSentFix`).
 *
 * "Not available yet" shows up front, with no button, while GET /tenants/me
 * `capabilities.listing_health_fixes_enabled` is false (the switch "Fix selected" reads). The 501 and
 * 409 NOT_IMPLEMENTED answers still lead there when the switch is on or could not be read.
 */
import { Link } from '@tanstack/react-router'
import { useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { describeError, isApiError, isNotImplemented } from '@/api/errors'
import { useIntentKey } from '@/api/idempotency'
import { Banner, CardHead, Icon, LaCard, ScoreSummary, Stepper, UnavailableButton } from '@/components/la'
import { fieldLabel, recommendationText, type HealthIssue, type UngradedReason } from '@/components/la/health-model'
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
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { AI_PAUSED_REASON } from '@/features/ai-credit/model'
import { useAiPaused } from '@/features/ai-credit/use-ai-paused'
import { useBrandProfile } from '@/features/brand/api'
import { clock } from '@/features/listing-flow/format'
import type { ListingDetail } from '@/features/listings/model'
import { isTerminalJob, useJobPolling } from '@/hooks/use-job-polling'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { cn } from '@/lib/utils'
import { useFixEvents, useHealthFix, useHealthScan, useInvalidateFixed, useLatestFix, useRecentFixes, useRequestFix, useRollbackFix } from './api'
import {
  calmRefusal,
  changeAt,
  checkName,
  FIX_STEPS,
  fixIsWorking,
  fixStepView,
  checkReasons,
  fixUnavailable,
  noChangeView,
  earlierStops,
  lastSentFix,
  latestRound,
  outcomeLine,
  outcomeMeta,
  rollbackNote,
  rollbackRefusal,
  rollbackSentence,
  rollbackTarget,
  rollbackWaits,
  skipReason,
  valueAt,
  valueText,
  type HealthFix,
  type HealthFixAccepted,
  type HealthFixDetail,
} from './model'

const OUTCOME_TONE = {
  success: 'bg-success-bg text-success border-success-line',
  danger: 'bg-danger-bg text-danger border-danger-line',
  attention: 'bg-attention-bg text-attention border-attention-line',
  neutral: 'bg-subtle text-ink-2 border-line-strong border-dashed',
} as const

/** The four safety checks of the newest round, each with its outcome in words and its reasons. */
export function ValidationResults({ listingId, fix }: { listingId: string; fix: HealthFix }) {
  const events = useFixEvents(listingId, fix)
  const round = latestRound(events.data?.events)
  const earlier = earlierStops(events.data?.events)
  if (events.isPending) return <Skeleton className="h-24 w-full rounded-tile" />
  if (events.error)
    return <p className="text-small text-ink-2">{isNotImplemented(events.error) ? 'The safety check results are not available yet.' : 'Couldn’t load the safety checks.'}</p>
  if (!round) return <p className="text-small text-ink-2" data-testid="checks-pending">{fixIsWorking(fix.state) ? 'Kuinn is running the four safety checks…' : 'No safety check results yet.'}</p>
  return (
    <div data-testid="validation-results">
      <p className="text-small text-ink-2">
        Safety checks{round.round ? `, try ${round.round}` : ''} · {clock(round.at)}
      </p>
      <ol className="mt-2 flex flex-col gap-2" aria-label="Safety checks">
        {round.checks.map((c) => {
          const meta = outcomeMeta(c.outcome)
          const line = outcomeLine(c)
          const reasons = checkReasons(c)
          return (
            <li key={c.check} className="rounded-tile border border-line bg-surface px-3 py-2" data-testid={`check-${c.check}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-small font-semibold text-ink">{checkName(c.check)}</span>
                <span className={cn('inline-flex h-[22px] items-center gap-[5px] rounded-full border px-[9px] text-caption font-semibold', OUTCOME_TONE[meta.tone])}>
                  <span aria-hidden className="text-[10px] leading-none">
                    {meta.glyph}
                  </span>
                  {meta.label}
                </span>
              </div>
              {line ? <p className="mt-1 text-caption text-ink-2">{line}</p> : null}
              {reasons.length ? (
                <ul className="mt-1 list-disc pl-4 text-caption text-ink-2">
                  {reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              ) : null}
            </li>
          )
        })}
      </ol>
      {earlier.length ? (
        <div className="mt-3" data-testid="earlier-rounds">
          <p className="text-small font-semibold text-ink">Why the earlier tries stopped</p>
          <ul className="mt-1 flex flex-col gap-2" aria-label="Earlier tries">
            {earlier.map((e, i) => (
              <li key={e.round ?? i} className="text-caption text-ink-2">
                {e.round ? `Try ${e.round}, ` : ''}
                {checkName(e.check)}
                <ul className="mt-1 list-disc pl-4">
                  {e.reasons.map((r) => (
                    <li key={r} className="break-words">
                      {r}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {round.passed === false ? (
        <p className="mt-2 text-small text-ink" role="status">
          {fix.rollback_of ? 'Kuinn couldn’t put this text back safely' : 'Kuinn couldn’t fix this safely'}, so the change never reached approval. The reasons are above.
        </p>
      ) : null}
    </div>
  )
}

function ScanQuality({ listingId, scanId, label }: { listingId: string; scanId: string | null | undefined; label: string }) {
  const q = useHealthScan(listingId, scanId)
  const quality = q.data?.report?.content_quality
  // The heading names which score it is ("Health score before"), so heading navigation tells them apart.
  const title = `Health score ${label.toLowerCase()}`
  return (
    <div className="rounded-tile border border-line bg-surface p-3">
      {quality ? null : <h3 className="mb-2 text-small font-bold text-ink">{title}</h3>}
      {!scanId ? (
        <p className="text-small text-ink-2">Not scored yet.</p>
      ) : q.isPending ? (
        <Skeleton className="h-14 w-full" />
      ) : quality ? (
        <ScoreSummary quality={quality} overall={q.data?.report?.overall} compliance={q.data?.report?.compliance_status?.state} compact title={title} />
      ) : (
        <p className="text-small text-ink-2">{q.data?.status === 'unavailable' ? 'Could not be scored.' : 'Being scored…'}</p>
      )}
    </div>
  )
}

function ChangeText({ label, text, muted = false }: { label: string; text: string | null | undefined; muted?: boolean }) {
  return (
    <div className={cn('min-w-0 rounded-control border border-line p-2', muted ? 'bg-subtle' : 'bg-surface')}>
      <dt className="text-caption text-ink-3">{label}</dt>
      <dd className={cn('mt-0.5 text-small break-words whitespace-pre-line', muted ? 'text-ink-2' : 'text-ink')}>{text || 'Empty'}</dd>
    </div>
  )
}

/**
 * Before and after: each changed field with its old and new text (`changes`), also once the listing has
 * moved on, then both scores with their coverage and confidence. A field without them (an older
 * backend, or a version that could not be read) shows the new text while the fix's version is the
 * listing's current one, else says it can't be shown (Review has only the current text). The panel
 * says the earlier text can't be shown.
 */
export function BeforeAfter({ listingId, fix, listing }: { listingId: string; fix: HealthFixDetail; listing: ListingDetail | null | undefined }) {
  const current = !!listing && !!fix.after_version_id && fix.after_version_id === listing.current_version_id
  const paths = fix.changed_paths ?? []
  const changes = new Map((fix.changes ?? []).map((c) => [c.path, c]))
  return (
    <div className="flex flex-col gap-3" data-testid="before-after">
      {paths.length ? (
        <div>
          <p className="text-small font-semibold text-ink">
            {paths.length === 1 ? 'One field changed' : `${paths.length} fields changed`}; nothing else was touched.
          </p>
          <ul className="mt-2 flex flex-col gap-2" aria-label="Changed fields">
            {paths.map((p) => {
              const change = changes.get(p)
              return (
                <li key={p} className="rounded-tile border border-line bg-surface p-3">
                  <p className="text-caption font-bold text-ink-3">{fieldLabel(p)}</p>
                  {change ? (
                    <dl className="mt-1.5 grid gap-2 md:grid-cols-2">
                      <ChangeText label="Before" text={change.before} muted />
                      <ChangeText label="After" text={change.after} />
                    </dl>
                  ) : current ? (
                    <p className="mt-1 text-small whitespace-pre-line text-ink">{valueText(valueAt(listing!.content, p))}</p>
                  ) : (
                    <p className="mt-1 text-small text-ink-2">The new text can’t be shown here.</p>
                  )}
                </li>
              )
            })}
          </ul>
          {paths.every((p) => changes.has(p)) ? null : (
            <p className="mt-2 text-caption text-ink-3">
              {changes.size ? 'Some of the earlier text is kept with the fix but can’t be shown here.' : 'The earlier text is kept with the fix. It can’t be shown here yet.'}
            </p>
          )}
        </div>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2">
        <ScanQuality listingId={listingId} scanId={fix.before_scan_id} label="Before" />
        <ScanQuality listingId={listingId} scanId={fix.after_scan_id} label="After" />
      </div>
    </div>
  )
}

/**
 * "Put the earlier text back": a quiet action that asks first, then asks Kuinn for a new fix with the
 * text `fixId` replaced. The panel follows that fix (`onAsked`); a refusal is said right here.
 */
function RollbackAction({
  listingId,
  scanId,
  fixId,
  sentence,
  disabled,
  statusRef,
  onAsked,
}: {
  listingId: string
  /** The shown scan: a refusal about an older one is gone once the listing was scanned again. */
  scanId: string
  fixId: string
  sentence: string
  disabled: boolean
  /** Where focus goes once asked: this button is gone then. */
  statusRef: RefObject<HTMLDivElement | null>
  onAsked: (out: HealthFixAccepted) => void
}) {
  const [open, setOpen] = useState(false)
  const [refusedOn, setRefusedOn] = useState<string | null>(null)
  const asked = useRef(false)
  const intent = useIntentKey()
  const rollback = useRollbackFix(listingId)
  const aiPaused = useAiPaused()
  const err = refusedOn === scanId ? rollback.error : null
  const refusal = rollbackRefusal(err)
  const label = 'Put the earlier text back'

  const confirm = (e: MouseEvent) => {
    // The dialog stays open until the server has answered.
    e.preventDefault()
    rollback.mutate(
      { fixId, key: intent.get() },
      {
        onSuccess: (out) => {
          intent.reset()
          asked.current = true
          setOpen(false)
          onAsked(out)
        },
        onError: (e) => {
          if (isApiError(e) && e.type === 'IDEMPOTENCY_KEY_REUSED') intent.reset()
          setRefusedOn(scanId)
          setOpen(false)
        },
      },
    )
  }

  if (aiPaused)
    return (
      <div>
        <UnavailableButton variant="secondary" size="sm" reason={AI_PAUSED_REASON}>
          {label}
        </UnavailableButton>
      </div>
    )
  return (
    <div className="flex flex-col items-start gap-3">
      <AlertDialog open={open} onOpenChange={(o) => !rollback.isPending && setOpen(o)}>
        <AlertDialogTrigger asChild>
          <Button variant="secondary" size="sm" disabled={disabled} data-testid="fix-rollback">
            {label}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent
          data-testid="rollback-dialog"
          onCloseAutoFocus={(e) => {
            if (!asked.current) return
            e.preventDefault()
            statusRef.current?.focus()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Put the earlier text back?</AlertDialogTitle>
            <AlertDialogDescription>{sentence}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={rollback.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirm} disabled={rollback.isPending} data-testid="rollback-confirm">
              {rollback.isPending ? <Spinner data-icon="inline-start" aria-hidden /> : null}
              {rollback.isPending ? 'Asking Kuinn…' : label}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {refusal ? (
        <div className="w-full">
          <Calm title={refusal.title} testId="rollback-refused">
            <p>{refusal.line}</p>
          </Calm>
        </div>
      ) : err ? (
        <Banner tone="danger" role="alert" title="Kuinn couldn’t put the earlier text back" className="w-full">
          <p>{describeError(err)}</p>
          {isApiError(err) ? <ReferenceId id={err.correlationId} /> : null}
        </Banner>
      ) : null}
    </div>
  )
}

function FixStatus({
  listingId,
  fix,
  listing,
  rollback,
}: {
  listingId: string
  fix: HealthFixDetail
  listing: ListingDetail | null | undefined
  /** How to ask for the earlier text; null when this viewer can't, or fixes are off. */
  rollback: { scanId: string; stalled: boolean; disabled: boolean; onAsked: (out: HealthFixAccepted) => void } | null
}) {
  const can = useCan()
  const statusRef = useRef<HTMLDivElement>(null)
  const note = rollbackNote(fix)
  // A fix that never went out (not a rollback) may stand in front of one that did: undo that one.
  const neverSent = !!rollback && fix.rollback_of === null && (fix.state === 'rejected' || rollback.stalled)
  const older = useRecentFixes(listingId, { enabled: neverSent })
  const earlier = neverSent && older.data ? lastSentFix(older.data) : null
  const target = rollback ? (rollbackTarget(fix, rollback.stalled) ?? earlier?.id ?? null) : null
  // The same read as ValidationResults (one query): a stopped fix's step and words come from its events.
  const events = useFixEvents(listingId, fix)
  const view = fixStepView(fix, events.data?.events)
  const mayApprove = can(OP_ACTION['POST /listings/approve'])
  return (
    <div className="flex flex-col gap-4" data-testid="fix-status" data-state={fix.state}>
      <div ref={statusRef} tabIndex={-1} role="group" aria-label="Status of this change" className="outline-none">
        {note ? (
          <p className="mb-3 text-small text-ink-2" data-testid="rollback-note">
            {note}
          </p>
        ) : null}
        {/* Below md the labels go to screen readers only (as in setup); the sentence under it carries the state. */}
        <Stepper steps={FIX_STEPS} current={view.current} done={view.done} stopped={view.stoppedAt} className="max-md:[&_li>span:last-child]:sr-only" />
        <p className="mt-3 text-small text-ink" role="status">
          {fixIsWorking(fix.state) ? <Spinner className="mr-1.5 inline size-3.5 align-[-2px]" aria-hidden /> : null}
          {view.stopped ?? view.next}
        </p>
        <p className="mt-1 text-caption text-ink-3">Asked for {clock(fix.proposed_at)}</p>
      </div>
      {fix.state === 'validated' ? (
        <div>
          <Button asChild size="sm" data-testid="fix-open-review">
            <Link to="/listings/$listingId/review" params={{ listingId }}>
              <Icon name="eye" size={16} />
              {mayApprove ? 'Open Review to approve' : 'Open Review'}
            </Link>
          </Button>
          {mayApprove ? null : <p className="mt-1.5 text-caption text-ink-3">A teammate who can approve takes it from there.</p>}
        </div>
      ) : null}
      {rollback && target ? (
        <div className="flex flex-col gap-2">
          {earlier ? (
            <p className="text-small text-ink-2" data-testid="rollback-earlier">
              This fix never went out. You can still undo {changeAt(earlier.proposed_at)}, which was sent.
            </p>
          ) : null}
          <RollbackAction
            key={target}
            listingId={listingId}
            scanId={rollback.scanId}
            fixId={target}
            sentence={earlier ? rollbackSentence(earlier.changed_paths, earlier.proposed_at) : rollbackSentence(fix.changed_paths)}
            disabled={rollback.disabled}
            statusRef={statusRef}
            onAsked={rollback.onAsked}
          />
        </div>
      ) : rollback && rollbackWaits(fix) ? (
        <p className="text-small text-ink-2" data-testid="rollback-waits">
          You can put the earlier text back once that check is done.
        </p>
      ) : null}
      {/* A fix that passed leads with what changed; one still checked or stopped leads with the checks. */}
      {fix.state === 'proposed' || fix.state === 'rejected' ? <ValidationResults listingId={listingId} fix={fix} /> : null}
      <BeforeAfter listingId={listingId} fix={fix} listing={listing} />
      {fix.state === 'proposed' || fix.state === 'rejected' ? null : <ValidationResults listingId={listingId} fix={fix} />}
    </div>
  )
}

function Calm({ title, children, testId }: { title: string; children?: ReactNode; testId: string }) {
  return (
    <div className="rounded-tile border border-dashed border-line-strong px-4 py-3" data-testid={testId} role="status">
      <p className="font-semibold text-ink">{title}</p>
      {children ? <div className="mt-1 text-small text-ink-2">{children}</div> : null}
    </div>
  )
}

/** "Nothing to fix yet": the 202 named no fix. The questions went to the Inbox. An ask with no task opened none there: it says so, as the skipped issues say why. */
function NothingToFix({ out, issues }: { out: HealthFixAccepted; issues: readonly HealthIssue[] }) {
  const asks = (out.asks ?? []).filter((a) => a.task_id)
  const yours = (out.asks ?? []).filter((a) => !a.task_id)
  const skipped = out.skipped ?? []
  // a colon follows the name, so its full stop goes
  const named = new Map(issues.map((i) => [i.issue_key, recommendationText(i.recommendation).replace(/\.$/, '')]))
  return (
    <Calm title="Nothing to fix yet" testId="fix-nothing">
      {asks.length ? (
        <p>
          Kuinn needs {asks.length === 1 ? 'one answer' : `${asks.length} answers`} from you first.{' '}
          <Link to="/inbox" className="font-semibold text-brand hover:underline">
            Open the Inbox
          </Link>
        </p>
      ) : null}
      {skipped.length || yours.length ? (
        <ul className="mt-1 flex flex-col gap-0.5" aria-label="Issues left as they are">
          {yours.map((a) => (
            <li key={a.issue_key}>
              <span className="text-ink">{named.get(a.issue_key) ?? 'An issue in this report'}</span>: only you can settle this. Change it on the product or on Review.
            </li>
          ))}
          {skipped.map((s) => (
            <li key={s.issue_key}>
              <span className="text-ink">{named.get(s.issue_key) ?? 'An issue in this report'}</span>: {skipReason(s.reason)}
            </li>
          ))}
        </ul>
      ) : null}
      {!asks.length && !yours.length && !skipped.length ? <p>No issue here is one Kuinn can change on its own.</p> : null}
    </Calm>
  )
}

export function FixPanel({
  listingId,
  scanId,
  listing,
  issues = [],
  noChange,
  kuinnHasWork = true,
  kuinnCanAsk = true,
  sellerFirst = false,
  ungraded = null,
  complianceUnmeasured = false,
  onFixMoved,
}: {
  listingId: string
  scanId: string
  listing: ListingDetail | null | undefined
  /** The shown report's issues, to name the skipped ones in words. */
  issues?: readonly HealthIssue[]
  /** No issue reaches Medium: nothing is proposed. */
  noChange: boolean
  /** At least one important issue is one Kuinn rewrites. False: every one of them needs the seller. */
  kuinnHasWork?: boolean
  /** At least one important issue is one Kuinn asks the seller about. Read only without work of its own. */
  kuinnCanAsk?: boolean
  /** The Critical banner leads with the seller's own step, so that is the view's one primary button. */
  sellerFirst?: boolean
  /** Why the report is ungraded (`ungradedReason`): too little checked, or only compliance unmeasured. */
  ungraded?: UngradedReason | null
  /** Compliance & Status was not measured: "no change" is then not a full pass. */
  complianceUnmeasured?: boolean
  onFixMoved?: () => void
}) {
  const can = useCan()
  const quiet = noChangeView(ungraded, complianceUnmeasured)
  const aiPaused = useAiPaused()
  // The cached GET /tenants/me the page already read: only an explicit false turns fixes off here.
  const fixesOff = useBrandProfile().data?.data.capabilities?.listing_health_fixes_enabled === false
  const intent = useIntentKey()
  const request = useRequestFix(listingId)
  const latest = useLatestFix(listingId)
  const invalidate = useInvalidateFixed(listingId)
  const [asked, setAsked] = useState<HealthFixAccepted | null>(null)
  const fixId = asked?.fix?.id ?? latest.data?.id ?? null
  // The fix's job (by job id): once it has ended, a fix still "proposed" no longer moves by itself,
  // so its poll stops. A fix that moves on to another job polls again.
  const [jobEnded, setJobEnded] = useState<string | null>(null)
  const [jobId, setJobId] = useState<string | null>(null)
  const fix = useHealthFix(
    listingId,
    fixId,
    () => {
      invalidate()
      onFixMoved?.()
    },
    { stop: !!jobEnded && jobEnded === jobId },
  )
  const currentJob = fixIsWorking(fix.data?.state) ? (fix.data?.job_id ?? null) : null
  if (currentJob !== jobId) setJobId(currentJob)
  const job = useJobPolling(currentJob, {
    onTerminal: (j) => {
      void fix.refetch().then(() => setJobEnded(j.job_id))
    },
  })
  const stalled = !!currentJob && jobEnded === currentJob && isTerminalJob(job.job?.status)
  const mayFix = can(OP_ACTION['POST /listing-health/scans/{scan_id}/fix'])
  const mayRollback = can(OP_ACTION['POST /listing-health/fixes/{fix_id}/rollback'])
  // A refusal is about the scan it was asked on: it is gone once the listing was scanned again.
  const askedHere = !request.variables || request.variables.scanId === scanId
  const err = askedHere ? request.error : null
  // Keyed on the type: 501 NOT_IMPLEMENTED (Listing Health off) and 409 NOT_IMPLEMENTED (no fix step
  // installed) both read "not available yet"; other 409s are the stale and busy states below.
  const notAvailable = fixesOff || fixUnavailable(request.error) !== null || (isNotImplemented(latest.error) && !asked)
  const calm = calmRefusal(err)
  const working = fixIsWorking(fix.data?.state) && !stalled

  const ask = () => {
    if (!askedHere) intent.reset() // another scan is another request, never a retry of the last one
    request.mutate(
      { scanId, key: intent.get() },
      {
        onSuccess: (out) => {
          intent.reset()
          setAsked(out)
        },
        onError: (e) => {
          if (isApiError(e) && e.type === 'IDEMPOTENCY_KEY_REUSED') intent.reset()
        },
      },
    )
  }

  // No action when nothing reaches Medium (the "No change needed" block says why).
  const action = !mayFix || noChange ? null : aiPaused ? (
    <UnavailableButton reason={AI_PAUSED_REASON}>Fix with Kuinn</UnavailableButton>
  ) : (
    <Button
      size="sm"
      // One primary per view: while a checked fix waits on Review, that link is the primary.
      // Nor is it the way when only the seller can act.
      variant={fix.data?.state === 'validated' || !kuinnHasWork || sellerFirst ? 'secondary' : 'primary'}
      onClick={ask}
      disabled={request.isPending || working}
      data-testid="fix-with-kuinn"
    >
      {request.isPending ? <Spinner data-icon="inline-start" aria-hidden /> : <Icon name="spark" size={16} />}
      {request.isPending ? 'Asking Kuinn…' : 'Fix with Kuinn'}
    </Button>
  )

  return (
    <LaCard data-testid="fix-panel">
      <CardHead
        className="max-sm:flex-col"
        title="Fix with Kuinn"
        sub={
          action && !notAvailable && !kuinnHasWork
            ? kuinnCanAsk
              ? 'These need you. Kuinn can only ask for what is missing.'
              : 'These need you. Kuinn can’t change them.'
            : 'Kuinn rewrites only the fields named below. A person approves every fix.'
        }
        action={notAvailable ? null : action}
      />
      <div className="mt-4 flex flex-col gap-4">
        {notAvailable ? (
          <Calm title="Fixes are not available yet" testId="fix-not-available">
            <p>The fix list below is still right. You can change the listing yourself on the Review screen.</p>
          </Calm>
        ) : noChange && !fix.data ? (
          quiet?.panel ? (
            <Calm title={quiet.title} testId={quiet.testId}>
              <p>{quiet.panel}</p>
            </Calm>
          ) : (
            // The score card and the fix list say why.
            <Calm title="Kuinn has nothing to rewrite here." testId={quiet?.testId ?? 'fix-no-change'} />
          )
        ) : null}
        {calm ? (
          <Calm title={calm.title} testId={calm.testId}>
            <p>{calm.line}</p>
          </Calm>
        ) : null}
        {stalled ? (
          <Calm title="Kuinn stopped before the fix was checked" testId="fix-stalled">
            <p>The fix was not sent for approval. You can ask for it again.</p>
          </Calm>
        ) : null}
        {err && !notAvailable && !calm ? (
          <Banner tone="danger" role="alert" title="Kuinn couldn’t start the fix">
            <p>{describeError(err)}</p>
            {isApiError(err) ? <ReferenceId id={err.correlationId} /> : null}
          </Banner>
        ) : null}
        {asked && !asked.fix ? <NothingToFix out={asked} issues={issues} /> : null}
        {fix.data ? (
          <FixStatus
            listingId={listingId}
            fix={fix.data}
            listing={listing}
            rollback={
              mayRollback && !notAvailable
                ? {
                    scanId,
                    stalled,
                    disabled: request.isPending,
                    onAsked: (out) => {
                      // An earlier refusal of "Fix with Kuinn" is not about this change.
                      request.reset()
                      setAsked(out)
                    },
                  }
                : null
            }
          />
        ) : fixId && fix.isPending ? (
          <Skeleton className="h-28 w-full rounded-tile" />
        ) : null}
      </div>
    </LaCard>
  )
}
