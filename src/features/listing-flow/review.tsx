/**
 * 13 Review and approve (/listings/$listingId/review). Approval is always on in v1 (C-1):
 * the footer says approving does not send, and there is no "Change in Settings". Data and actions:
 *   - tabs: the product's listings (GET /listings?product_id=), one per marketplace;
 *   - "How it will read": the current version (GET /listings/{id}) + the adapter preview
 *     (GET /listings/{id}/preview) for what is sent and its mapping problems;
 *   - "Checks before sending": gates.ts over the latest validation, the rules and the preview; "Run checks"
 *     is POST /listings/validate;
 *   - claim card: only when the checks return UNSUPPORTED_CLAIM;
 *   - "Read from your photos": the product's photo values nobody has confirmed, with Confirm /
 *     Reject (PATCH /products/{id}, features/photo-facts); after a reject, Generate again
 *     (POST /listings/{id}/regenerate) so the text drops the removed value;
 *   - "Fixed for you": what Kuinn fixed on this version (GET /issues?status=auto_fixed&listing_id=),
 *     next to the gates; it lands with them, and Approve waits for it, so it is seen first;
 *   - Approve / Approve all: POST /listings/approve (Idempotency-Key, `listing_version_id`),
 *     maker-checker explained before the click (the server's approve_hint, else makerHint over the
 *     history) and per item after; an owner alone is offered owner approval (ADR-0031), and a
 *     self-approval says it is recorded (ListingDetail.self_approval);
 *   - Send back with a note: POST /listings/approve `decision: reject` (+ `regenerate`);
 *   - once approved: Publish (POST /listings/publish), in the footer, opens the publish run.
 *   - client feedback 14 and 16: one card per section (sections.tsx: Title, Key features,
 *     Description, Search terms, Attributes), each with its own limit, errors, Save (no AI; the
 *     edit is locked) and "Regenerate this section"; "How it will read" is the full preview,
 *     folded by default; answered facts name the sections they affect ("Update these sections");
 *   - SI11 "What Kuinn did" (GET /listings/{id}/resolution, Amazon only): the resolution card
 *     lands with the gates. On a resend (a fix Kuinn prepared, or a change after a send) the
 *     approve button is "Approve and resend" (approve, then publish; resend.ts) for a teammate who
 *     did not make the version; its maker or editor sees "Sent to a teammate for approval".
 *   - Feedback item 20 "Issues and fixes" (GET /listings/{id}/issue-history, every marketplace):
 *     each marketplace issue by who handles it and each fix Kuinn made; lands with the gates.
 */
import { DraftScoreCard } from '@/features/listing-health/draft-score-card'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useId, useState } from 'react'
import { isApiError, isNotFound, isNotImplemented } from '@/api/errors'
import { useIntentKey } from '@/api/idempotency'
import { startWork } from '@/api/work'
import { Page } from '@/components/app/page-header'
import {
  Banner,
  CardHead,
  FooterBar,
  Icon,
  LaCard,
  SourceBadge,
  StatusChip,
  TagChip,
} from '@/components/la'
import { ErrorState } from '@/components/states/error-state'
import { NotFound } from '@/components/states/not-found'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useFixCounts, useFixTrail, useListingIssues } from '@/features/home-inbox/api'
import { useAllOpenTasks, useTasksList } from '@/features/inbox/api'
import { invalidateListingWork, useListingHistory, useListingSubmissions, useListingVersions, usePublishListings, useReviewListings, useValidateListing } from '@/features/listings/api'
import { recallJob, rememberJob } from '@/features/listings/job-memory'
import { useStoppedSend } from '@/features/listings/stopped-send'
import {
  approveItems,
  listingActions,
  contentAuthor,
  blockedReason,
  makerHint,
  publishItems,
  summarizeBatch,
  type ActionState,
  type BatchItemResult,
  type Listing,
  type ListingDetail,
} from '@/features/listings/model'
import { versionAuthor } from '@/features/listings/versions'
import { isThere } from '@/features/products-add/price-on-amazon'
import { ReviewPhotoValues } from '@/features/photo-facts/review-photo-values'
import { priceEditLink, priceGiven, priceQuestion } from '@/features/products/price-question'
import { mainView, useRefreshProductViews, viewsById } from '@/features/products/image-views'
import { SavedPhoto } from '@/components/la/saved-photo'
import { SupportDetails } from '@/components/la/support-details'
import { useJobPolling } from '@/hooks/use-job-polling'
import { useMe } from '@/lib/auth'
import { listingChip, needsYourInfo, STATUS_WORD, stockToAdd, waitingLine, waitsForFormat } from '@/lib/listing-chip'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useKeys } from '@/lib/query-keys'
import { questionText } from '@/lib/seller-text'
import { toast, toastError } from '@/lib/toast'
import { scrollRow } from '@/lib/scroll-row'
import { cn } from '@/lib/utils'
import { STICKY_ASIDE } from '@/components/app/split-layout'
import { CONCEPT_ICON } from '@/components/la/concept-icons'
import { AMAZON_PUBLISHING_PAUSED_TEXT } from '@/features/brand/api'
import { useCurrentMarketplaceAccounts } from '@/features/marketplaces/api'
import { approverNoticeFor, useApproverState, useOwnerMayApproveOwn } from '@/features/team-account/approver'
import { ApproverNotice, SelfApprovalNote } from '@/features/team-account/approver-notice'
import { AutoFixedChip, FixedForYouCard } from './auto-fix'
import { autoFixTrail, FIXED_FOR_YOU_HASH, siblingFixes, versionRef } from './auto-fix-model'
import { EditDialog, SendBackDialog } from './dialogs'
import { clock, fieldLabel, mpName, plainMessage, sentenceCase } from './format'
import { FindingBody, FindingsCard } from './findings-card'
import { blockingQuestions, gateDetailsLabel, gateRowFindings, gateTotals, withoutAsked } from './gate-truth'
import { CHECKS_TITLE, claimFindings, gateCounts, gatesSummary, gatesTally, groupRepeats, needsGates, plural, previewProblems, type ErrorItem, type GateResult } from './gates'
import { IdentifierFix } from './identifier-fix'
import { answeredAfter, noneLeftToAnswer, textWrittenAt } from './review-model'
import { openRecommended } from './recommended'
import { SectionCards } from './sections'
import { outsideSections, SECTION_LABEL, sectionOf, type Section } from './sections-model'
import { MarketplacePreviewDialog } from './marketplace-preview'
import { AnswersBanner, RegenerateButton } from './answers-banner'
import { ListOnButton } from './list-on'
import { barcodeNotSent, moreLine } from './live-problem'
import { useListingRequirements, useListingResolution } from './api'
import { useChipContext, usePublishGate } from './publishing'
import { approveThenPublish, editSavedToast, isResend, resendView, savedHeldLine, sectionSavedToast, TEAMMATE_TEXT } from './resend'
import { hasResolution, nothingToTell, resolutionView, type ResolutionAction } from './resolution-model'
import { ListingIssuesAndFixes } from './issues-and-fixes'
import { PublishNote } from './publish-note-line'
import { ResolutionActionLink, ResolutionCard } from './resolution-timeline'
import { approveAllTargets, approveBlockers, answerStep, approveOffAction, approveOffReason, reviewApproveState } from './review-model'
import { STAGE_SUB } from './run-steps'
import { StoppedSendBanner } from './stopped-send-banner'
import { ActionButton, CardSkeleton, GATE_CHIP, GateLegend, GateList, GateListSkeleton, ReadsAsSkeleton, ReviewTopSkeleton } from './ui'
import { useListingChecks } from './use-listing-checks'
import { sendsUpdate, UPDATE_NOTE } from './update-note'

/** Resets an intent key once the server answered (a network failure keeps it, so a retry replays). */
async function keyed<T>(key: { reset: () => void }, call: Promise<T>): Promise<T> {
  try {
    const out = await call
    key.reset()
    return out
  } catch (e) {
    if (isApiError(e) && !e.isNetwork) key.reset()
    throw e
  }
}

function itemsSummary(okCount: number, failed: { message: string }[], verb: string): string {
  const parts = [okCount ? `${okCount} ${verb}` : null, failed.length ? `${failed.length} refused: ${failed[0]!.message}` : null]
  return parts.filter(Boolean).join('. ')
}

export function ReviewScreen({ listingId }: { listingId: string }) {
  const c = useListingChecks(listingId)
  const { listingQ, listing } = c

  if (listingQ.isPending) return <ReviewSkeleton />
  if (listingQ.error || !listing) {
    if (isNotFound(listingQ.error) || (isApiError(listingQ.error) && listingQ.error.status === 422))
      return (
        <Page>
          <NotFound title="Listing not found" description="There is no listing with this ID in this brand." backTo="/products" backLabel="Back to products" />
        </Page>
      )
    return (
      <Page>
        <LaCard>
          <ErrorState error={listingQ.error} title="Couldn’t load this listing" onRetry={() => void listingQ.refetch()} />
        </LaCard>
      </Page>
    )
  }
  return <ReviewBody checks={c} listing={listing} />
}

const APPROVED_TEXT = 'This version is approved.'
/** Send takes the place of Approve: a second click meant for Approve lands within this time. */
const SEND_HOLD_MS = 1000
const NO_EDITS: ReadonlySet<Section> = new Set()

/** Shaped like the screen: product line, marketplace tabs, the two columns, the footer. */
function ReviewSkeleton() {
  const can = useCan()
  return (
    <div className="flex min-h-[calc(100svh-56px)] flex-col">
      <Page className="flex-1">
        <div aria-busy="true" aria-label="Loading the review">
          <Skeleton className="mb-3 h-4 w-56" />
          <div className="mb-5 flex h-[42px] items-center gap-4 border-b border-line">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-4 w-20" />
          </div>
          <div className="grid items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
            <ReadsAsSkeleton />
            <CardSkeleton lines={5} />
          </div>
        </div>
      </Page>
      {can('listing:approve') ? <div aria-hidden className="h-[112px] border-t border-line bg-surface lg:h-[68px]" /> : null}
    </div>
  )
}

function ReviewBody({ checks, listing }: { checks: ReturnType<typeof useListingChecks>; listing: ListingDetail }) {
  const can = useCan()
  const me = useMe()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const keys = useKeys()
  const history = useListingHistory(listing.id)
  const versions = useListingVersions(listing.id)
  // Read only for a listing on Amazon: what an update there carries is said where it is sent.
  const sends = useListingSubmissions(listing.id, isThere(listing))
  const fixesQ = useFixTrail(listing.id)
  const fixes = autoFixTrail(fixesQ.data ?? [], versionRef(listing))
  const hash = useLocation({ select: (l) => l.hash })
  const amazon = listing.marketplace === 'amazon'
  const resolutionQ = useListingResolution(listing.id, { enabled: amazon })
  const resolution = amazon ? (resolutionQ.data ?? null) : null
  const resolutionPending = amazon && resolutionQ.isPending
  const validate = useValidateListing(listing.id)
  // Open questions (shared with the Inbox badge's cache): read only for a listing that waits on one.
  const onQuestion = listing.status === 'blocked' && listing.status_reason === 'human_task_open'
  const stepTaskIds = resolution?.next_step?.kind === 'answer' || resolution?.next_step?.kind === 'resume' ? (resolution.next_step.task_ids ?? []) : []
  const openTasks = useTasksList('open', { enabled: onQuestion || stepTaskIds.length > 0 })
  const tasksPending = (onQuestion || stepTaskIds.length > 0) && openTasks.isPending
  const appliedTasks = useTasksList('applied', { enabled: !!listing.content && listing.status !== 'created' })
  const review = useReviewListings()
  const publish = usePublishListings()
  const approveKey = useIntentKey()
  const publishKey = useIntentKey()
  const [sendBack, setSendBack] = useState(false)
  const [edit, setEdit] = useState(false)
  // Approve / publish stay "…ing" until the listing refetch shows the new status, so the buttons
  // never snap back to their resting label for a moment before the page changes.
  const [settling, setSettling] = useState<'approve' | 'publish' | null>(null)
  /** The version Approve was clicked for on this screen, until Send may be clicked (SEND_HOLD_MS). */
  const [approvedHere, setApprovedHere] = useState<string | null>(null)
  /** SI9: the blocking items an approve was refused for (422 VALIDATION_FAILED), for the version they belong to. */
  const [blockers, setBlockers] = useState<{ version: string | null | undefined; items: ErrorItem[] } | null>(null)

  const mp = mpName(listing.marketplace)
  // The server sends only through an account it can use. Nothing is claimed until the accounts are read.
  const accounts = useCurrentMarketplaceAccounts()
  const noAccount = !!accounts.data && accounts.data.live[listing.marketplace]?.status !== 'active'
  const stockLine = stockToAdd([listing])
  const refusedText = `${mp} would refuse this version. What to fix is listed on this page.`
  const product = checks.product.data
  // Client feedback 14: the sections the answered facts feed (the server's dependency map).
  const affected: Section[] = listing.affected_sections ?? []
  // Whether the question the listing waits on is answered. The first page of the brand's open
  // questions settles it when it shows one of this product's, or when it is the only page. Else the
  // rest is read too. Nothing is claimed while either is read, or when the read stops before the end.
  const noneOnFirst = onQuestion && !!openTasks.data && noneLeftToAnswer(openTasks.rows, listing.product_id, product)
  const allOpen = useAllOpenTasks({ enabled: noneOnFirst && openTasks.hasNextPage && !affected.length })
  /** No question read so far is one of this product's. It proves nothing until all are read. */
  const noneSeen = noneOnFirst && (!openTasks.hasNextPage || noneLeftToAnswer(allOpen.data?.rows ?? [], listing.product_id, product))
  const allRead =
    openTasks.isSuccess && !openTasks.isFetching && (!openTasks.hasNextPage || (allOpen.isSuccess && !allOpen.isFetching && allOpen.data.complete))
  const questionAnswered = noneSeen && allRead
  // Amazon publishing switched off for this deployment: nothing here offers or promises a send.
  const { paused: publishingPaused, publishBuilt } = usePublishGate(listing.marketplace)
  // The sections with an unsaved edit: approving now would leave that text out.
  const [openEdits, setOpenEdits] = useState<ReadonlySet<Section>>(NO_EDITS)
  const onEditing = useCallback(
    (section: Section, on: boolean) =>
      setOpenEdits((was) => {
        if (was.has(section) === on) return was
        const next = new Set(was)
        if (on) next.add(section)
        else next.delete(section)
        return next
      }),
    [],
  )
  /** A button that is on waits for the open edit; one that is off keeps its own reason. */
  const held = (state: ActionState): ActionState =>
    openEdits.size && state.show && state.enabled ? { show: true, enabled: false, reason: 'Save or cancel your edit first.' } : state
  const actions = listingActions({
    listing,
    validation: listing.validation,
    can,
    maker: makerHint(history.rows, me.data?.user_id),
    canApprove: listing.can_approve,
    approveHint: listing.approve_hint,
    publishBuilt,
  })
  // The server is the authority on maker-checker; until the history is read, say so instead of guessing.
  // The reviewer sees what Kuinn fixed before approving: Approve waits for that read too.
  // With the server's own answer (SI10 can_approve) there is nothing to wait for in the history.
  const approveState = held(
    reviewApproveState(actions.approve, {
      canApprove: listing.can_approve,
      historySettled: !history.isPending && !history.isFetching,
      fixesPending: fixesQ.isPending,
    }),
  )
  // The product line and tabs land together, once the product and its listings are read.
  const siblingsPending = checks.siblings.isPending
  const approver = useApproverState()
  const topReady = !checks.product.isPending && !siblingsPending && approver !== 'loading'
  const siblings = checks.siblings.rows.length ? checks.siblings.rows : [listing]
  const allTargets = can('listing:approve') && !siblingsPending ? approveAllTargets(siblings) : []
  // Until the other marketplaces are read, the footer holds one Approve, so its width never changes.
  const approveShown: ActionState =
    siblingsPending && approveState.show
      ? { show: true, enabled: false, reason: 'Checking the other marketplaces…' }
      : resolutionPending && approveState.show
        ? { show: true, enabled: false, reason: 'Checking what Kuinn did…' }
        : approveState
  // SI11: a resend is one click (approve, then publish) by a teammate who did not make the version.
  const resend = resendView({ resolution, listing, approve: approveShown, can, publishBuilt })
  // While publishing is paused an edit is saved as a plain new version: nothing is resent.
  const resendEdit = amazon && isResend(resolution) && !publishingPaused
  const ownApproval = useOwnerMayApproveOwn()
  /** After an edit is saved: why the version the server answered with cannot be approved, if it can't. */
  const heldAfter = (saved: ListingDetail) =>
    savedHeldLine({
      saved,
      before: listing,
      ownApproval,
      approve: listingActions({ listing: saved, validation: saved.validation, can, canApprove: saved.can_approve, approveHint: saved.approve_hint, publishBuilt }).approve,
    })
  const rview = resolution && hasResolution(resolution) ? resolutionView(resolution, { marketplace: listing.marketplace, marketplaceState: listing.marketplace_state, needsYou: needsYourInfo(listing), canAnswer: can('product:import'), canEdit: can('listing:edit'), publishingPaused, ownApproval }) : null
  // "Approve all" approves the other marketplaces' fixes too: read them, and name them in the footer.
  const others = allTargets.filter((l) => l.id !== listing.id)
  const otherFixes = useFixCounts(others)
  const batchFixes = siblingFixes(others, otherFixes.counts, listing.id)
  // The batch includes this listing, so it is offered only when approving this listing alone is.
  const approveAllState: ActionState =
    allTargets.some((l) => l.id === listing.id) && !approveState.enabled
      ? { show: true, enabled: false, reason: approveState.reason ?? `${mp} can’t be approved yet, so the batch can’t either.` }
      : otherFixes.pending
        ? { show: true, enabled: false, reason: 'Checking what Kuinn fixed on the other marketplaces…' }
        : { show: true, enabled: true }
  const counts = gateCounts(checks.gates)
  const findings = checks.current.findings
  const claims = claimFindings(findings)
  const otherFindings = findings.filter((f) => f.error_code !== 'UNSUPPORTED_CLAIM')
  // Client feedback 16: a finding on a section's field shows beside that field; the general card
  // lists only the rest (images, the listing, facts), so nothing is said twice.
  const generalFindings = outsideSections(otherFindings)
  const requirementsQ = useListingRequirements(listing.id)
  const requirements = requirementsQ.isError ? null : requirementsQ.data
  const busy = listing.status === 'generating' || listing.status === 'publishing'
  const runJob = recallJob(listing.id)
  const stopped = useStoppedSend(listing)
  // A listing that is live can still have a barcode that never went out: "live" does not stand alone then. And one
  // that is not found there gets no update, so what an update carries is not said of it.
  const sentIssues = useListingIssues(listing.status === 'published' || isThere(listing) ? listing.id : undefined)
  const barcodes = (sentIssues.data ?? []).filter((i) => i.status === 'open' && barcodeNotSent(i))
  // Follow the run while the agent works, so the page turns over within seconds of the job ending.
  const run = useJobPolling(busy ? runJob : null, {
    onTerminal: () => invalidateListingWork(qc, keys, [listing.id]),
  })
  // A remembered job that already ended belongs to an earlier run: its stage would be stale.
  const liveJob = run.job && !run.isTerminal ? run.job : null
  const approving = review.isPending || settling === 'approve'
  const publishing = publish.isPending || settling === 'publish'
  // Send waits like Approve while a section has an unsaved edit: sending now would leave that text out.
  const send = held(actions.publish)
  // Set with the click on Approve, so Send is never on for a moment before the hold starts.
  const justApproved = !!approvedHere && approvedHere === listing.current_version_id
  const sendHeld = approving || justApproved
  const holdRuns = justApproved && !approving && listing.status === 'approved'
  useEffect(() => {
    if (!holdRuns) return
    const timer = setTimeout(() => setApprovedHere(null), SEND_HOLD_MS)
    return () => clearTimeout(timer)
  }, [holdRuns])
  const refetchListing = () => qc.invalidateQueries({ queryKey: keys.listings.detail(listing.id) })

  async function approve(rows: readonly Pick<Listing, 'id' | 'status' | 'status_reason' | 'current_version_id' | 'approved_version_id'>[]) {
    setSettling('approve')
    setApprovedHere(listing.current_version_id ?? null)
    try {
      const res = await review.mutateAsync({ items: approveItems(rows), key: approveKey.get() })
      approveKey.reset()
      await refetchListing()
      const out = summarizeBatch(res)
      const blocking = approveBlockers(res, listing.id)
      setBlockers(blocking ? { version: listing.current_version_id, items: blocking } : null)
      if (blocking && rows.length === 1) {
        toast.error(`Couldn’t approve ${mp}`, { description: refusedText })
      } else if (out.failed.length && !out.ok.length) {
        const f = out.failed[0]!
        toast.error(rows.length > 1 ? 'Nothing was approved' : `Couldn’t approve ${mp}`, {
          description: `${f.message}${f.requestId ? ` Reference: ${f.requestId}` : ''}`,
        })
      } else
        toast.success(rows.length > 1 ? itemsSummary(out.ok.length, out.failed, 'approved') : `${mp} approved`, {
          description: 'Nothing is sent yet. Sending is a separate step.',
        })
    } catch (e) {
      if (isApiError(e) && !e.isNetwork) approveKey.reset()
      toastError(e, 'Couldn’t approve')
    } finally {
      setSettling(null)
    }
  }

  async function approveAndResend() {
    setSettling('approve')
    setApprovedHere(listing.current_version_id ?? null)
    const work = startWork()
    try {
      const out = await approveThenPublish(listing, {
        approve: (items) => keyed(approveKey, review.mutateAsync({ items, key: approveKey.get() })),
        publish: (items) => keyed(publishKey, publish.mutateAsync({ items, key: publishKey.get() })),
      })
      // The page is for another brand now: its messages and links are not for this listing.
      if (work.isOver()) return
      const ref = (id: string | null) => (id ? ` Reference: ${id}` : '')
      if (out.step === 'sent') {
        if (out.jobId) {
          rememberJob(listing.id, out.jobId)
          toast.success(`Approved. Sending to ${mp} again.`)
          void navigate({ to: '/runs/$runId', params: { runId: out.jobId } })
        } else toast.success(`Approved. Sending to ${mp} again.`)
      } else if (out.step === 'approve_failed') {
        const blocking = out.result ? approveBlockers(out.result, listing.id) : null
        setBlockers(blocking ? { version: listing.current_version_id, items: blocking } : null)
        toast.error(`Couldn’t approve ${mp}`, {
          description: blocking ? refusedText : `${out.message}${ref(out.requestId)} Nothing was sent.`,
        })
      } else {
        // The approval stands; the page now offers Publish to try the send again.
        toast.error(`Approved, but couldn’t send to ${mp}`, { description: `${out.message}${ref(out.requestId)}` })
      }
    } finally {
      // Never hold the button on "Sending…" behind a slow or rate-limited re-read.
      setSettling(null)
      void refetchListing()
    }
  }

  async function doPublish() {
    setSettling('publish')
    try {
      const res = await publish.mutateAsync({ items: publishItems([listing]), key: publishKey.get() })
      publishKey.reset()
      await refetchListing()
      const out = summarizeBatch(res)
      const ok: BatchItemResult | undefined = out.ok[0]
      if (ok?.job_id) {
        rememberJob(listing.id, ok.job_id)
        void navigate({ to: '/runs/$runId', params: { runId: ok.job_id } })
      } else if (out.failed[0]) {
        const f = out.failed[0]
        toast.error(`Couldn’t send to ${mp}`, { description: `${f.message}${f.requestId ? ` Reference: ${f.requestId}` : ''}` })
      }
    } catch (e) {
      if (isApiError(e) && !e.isNetwork) publishKey.reset()
      toastError(e, 'Couldn’t send it')
    } finally {
      setSettling(null)
    }
  }

  // A brand where nobody else can approve learns it here, before the click (maker-checker). The
  // server's answer for this listing wins over the team read; an owner can turn on owner approval.
  const notice = approverNoticeFor(listing, approver)
  // A role that cannot approve learns why nothing here is for them (operators, admins).
  // Nobody can approve it yet: the footer's reason says so, and here it is said to those with no footer.
  const waiting = waitsForFormat(listing)
  const mustEdit = resolution?.next_step?.kind === 'edit_content'
  // No, with no reason named: this version was approved once, so no reviewer can approve it.
  const approvedBefore = listing.can_approve === false && !listing.approve_hint
  const waitingForReviewer = !waiting && !mustEdit && !approvedBefore && !can('listing:approve') && (listing.status === 'validated' || listing.status === 'needs_review')
  const approvalBanner = waiting ? (
    can('listing:approve') ? null : (
      <Banner tone="info" icon={CONCEPT_ICON.approval} className="mb-4" data-testid="waiting-for-format">
        {waitingLine(listing.marketplace)}
      </Banner>
    )
  ) : waitingForReviewer ? (
    <Banner tone="info" icon={CONCEPT_ICON.approval} className="mb-4" data-testid="waiting-for-reviewer">
      <b>Waiting for a reviewer to approve.</b> An owner or reviewer approves it before it goes to {mp}.
    </Banner>
  ) : notice && can('listing:approve') ? (
    <ApproverNotice state={notice} className="mb-4" />
  ) : null
  // Blocked on a question that is no longer open: the answers are saved, and nothing moves until
  // the listing is generated again (backend tasks.py: resuming is not automatic).
  // Prod demo 9 Nov: a photo question still open kept this hidden after an answer, so nothing on
  // Review offered Regenerate. A fact answered after this version was written shows it too.
  // An MRP or selling price added on the product leaves its question open until the listing is
  // generated again (the server closes it then), so it counts as answered here.
  // A skipped question leaves no answer to use: the server then asks for an edit, not for a paid
  // rewrite, and after that edit it names no section an answer feeds.
  // An edit by hand uses no answer, so the text counts from the last version that is not one.
  const answerWaits = answeredAfter(appliedTasks.rows, listing.product_id, versions.isPending ? null : textWrittenAt(listing, versions.rows), listing.affected_sections)
  const answered = !resolutionPending && !mustEdit && (questionAnswered || answerWaits)
  // An answer is known when the server names what it feeds, when it is a size's own (named by none), or when a
  // price asked for is on the product. Else the question may have been skipped, or closed by a value typed there.
  const priceAdded = [...openTasks.rows, ...(allOpen.data?.rows ?? [])].some((q) => q.product_id === listing.product_id && priceGiven(q, product))
  const answersKnown = listing.affected_sections?.length !== 0 || answerWaits || priceAdded
  const shownBlockers = blockers && blockers.version === listing.current_version_id && !waiting ? blockers.items : null
  // B15: the open question that keeps the listing blocked is the gate panel's blocking reason.
  const questions = blockingQuestions(listing, openTasks.data ? openTasks.rows : undefined).filter((q) => !priceGiven(q, product))
  const canEditProduct = can(OP_ACTION['PATCH /products/{product_id}'])
  /** The one next step: a button on "What Kuinn did", and the same as a text link beside why Approve is off. */
  const nextStep = (given: ResolutionAction, inline = false) => {
    const step = given.kind === 'answer' ? answerStep(stepTaskIds.length ? stepTaskIds : given.taskId ? [given.taskId] : [], openTasks.rows, product) : null
    const action: ResolutionAction = !step ? given : step.given ? { kind: 'regenerate' } : { kind: 'answer', taskId: step.taskId }
    switch (action.kind) {
      case 'approve':
      case 'none':
        return null
      case 'change':
      case 'edit_content':
        return actions.edit.show && actions.edit.enabled ? (
          <Button size="sm" variant={inline ? 'link' : 'secondary'} onClick={() => setEdit(true)} data-testid={inline ? 'approve-off-link' : 'resolution-edit'}>
            Edit the text
          </Button>
        ) : null
      case 'regenerate':
        return (
          <RegenerateButton
            listing={listing}
            state={actions.regenerate}
            variant={inline ? 'link' : 'secondary'}
            testId={inline ? 'approve-off-link' : 'resolution-regenerate'}
          />
        )
      case 'answer':
        if (!can('product:import')) return null
        break
      case 'recategorize':
        if (!canEditProduct) return null
        // Its line names both halves, and this page has no other whole "Write again" for it.
        if (!inline)
          return (
            <span className="flex flex-wrap gap-2">
              <ResolutionActionLink action={action} listingId={listing.id} marketplace={listing.marketplace} productId={listing.product_id} />
              <RegenerateButton listing={listing} state={actions.regenerate} variant="secondary" testId="resolution-regenerate" />
            </span>
          )
    }
    return (
      <ResolutionActionLink
        action={action}
        listingId={listing.id}
        marketplace={listing.marketplace}
        productId={canEditProduct ? listing.product_id : null}
        inline={inline}
        price={step && !step.given ? step.price : null}
      />
    )
  }
  // With "Sent to a teammate" there is no Approve button, and the bar already says who approves.
  const offReason = resend.kind === 'teammate' ? null : approveOffReason(approveShown)
  // An approved version is not approved again: the footer sends it, or says where it stands.
  const approvedNow = listing.status === 'approved' || (!!listing.approved_version_id && listing.approved_version_id === listing.current_version_id)
  const offAction = offReason && !tasksPending ? approveOffAction(listing.status, rview?.action, questions) : null
  // A send that did not go through is sent again from here, unless something has to change first.
  // A version with nothing new for the marketplace would only stop again.
  const sendAgain = listing.status === 'failed' && listing.status_reason === 'publish_failed' && !resolutionPending && !offAction && !stopped?.nothingNew
  // Said once, where the whole listing goes out again: in the approved banner, else in one of its own.
  const updateNote = !publishingPaused && !stopped?.nothingNew && !stopped?.gone && sendsUpdate({ listing, sends: sends.isSuccess ? sends.rows : null, versions: versions.isSuccess ? versions.rows : null, history: history.isSuccess ? history.rows : null, issues: sentIssues.isSuccess ? sentIssues.data : null }) ? (
    <span className="block text-[15px] leading-[22px]" data-testid="update-note">
      {UPDATE_NOTE}
    </span>
  ) : null
  const sendsHere = resend.kind === 'approve_and_resend' || (sendAgain && approvedNow && send.show && send.enabled)
  const sendBackButton = (
    <ActionButton state={held(actions.reject)} variant="ghost" onClick={() => setSendBack(true)} data-testid="send-back">
      Send back with a note
    </ActionButton>
  )

  return (
    <div className="flex min-h-[calc(100svh-56px)] flex-col">
      <Page className="flex-1">
        <h1 className="sr-only">Review and approve</h1>
        {topReady ? (
          <>
            <div className="mb-3 min-h-5 text-small text-ink-2" data-testid="review-product">
              {product ? (
                <>
                  <Link to="/products/$productId" params={{ productId: product.id }} className="font-semibold text-ink hover:underline">
                    {product.title}
                  </Link>
                  <span> · {product.sku}</span>
                </>
              ) : null}
            </div>
            {approvalBanner}
            {/* Said once: the approved banner carries the line itself, and a sent listing has nothing to approve. */}
            {publishingPaused && !waiting && listing.status !== 'approved' && listing.status !== 'published' ? <PublishingPausedNote /> : null}
            <MarketplaceTabs siblings={siblings} currentId={listing.id} counts={counts} gatesKnown={checks.gatesReady} />
          </>
        ) : (
          <ReviewTopSkeleton />
        )}

        {busy ? (
          <Banner
            tone="neutral"
            role="status"
            className="mb-4 animate-page-in"
            title={listing.status === 'generating' ? 'Kuinn is writing this listing…' : `Sending to ${mp}…`}
            action={
              runJob ? (
                <Button size="sm" variant="secondary" asChild>
                  <Link to="/runs/$runId" params={{ runId: runJob }}>
                    Watch the run
                  </Link>
                </Button>
              ) : undefined
            }
          >
            {runJob && listing.status === 'generating'
              ? liveJob?.stage
                ? STAGE_SUB[liveJob.stage]
                : 'Starting…'
              : 'This page updates on its own.'}
          </Banner>
        ) : null}
        {/* Mounted, not shown, while the questions are read again: a start made on it goes on. */}
        {(noneSeen || answered || affected.length > 0) && !busy ? (
          <AnswersBanner listing={listing} affected={affected} state={actions.regenerate} shown={answered || affected.length > 0} answers={answersKnown} />
        ) : null}
        {stopped ? <StoppedSendBanner stopped={stopped} className="mb-4" /> : null}
        {updateNote && sendsHere ? (
          <Banner tone="info" className="mb-4">
            {updateNote}
          </Banner>
        ) : null}
        {listing.status === 'approved' ? (
          <Banner
            tone="success"
            className="mb-4"
            title={`Approved for ${mp}.`}
          >
            {publishingPaused
              ? AMAZON_PUBLISHING_PAUSED_TEXT
              : actions.publish.show
                ? `Only ${mp} gets this listing.`
                : `An operator or owner sends it to ${mp}.`}
            {updateNote ? <span className="mt-1 block">{updateNote}</span> : null}
            {stockLine && actions.publish.show ? (
              <span className="mt-1 block" data-testid="stock-to-add">
                {stockLine}
              </span>
            ) : null}
            {/* W3C-42: a calm label only; it never changes what the send button offers. */}
            <PublishNote category={listing.category} marketplace={listing.marketplace} className="mt-1" />
          </Banner>
        ) : null}
        {listing.status === 'published' ? (
          <Banner
            tone="neutral"
            className="mb-4"
            title={`Sent to ${mp}.`}
            data-testid="sent-banner"
            action={
              <Button size="sm" variant="secondary" asChild>
                <Link to="/listings/$listingId/live" params={{ listingId: listing.id }}>
                  See status
                </Link>
              </Button>
            }
          >
            {listingChip(listing).status === 'live'
              ? barcodes.length
                ? `${STATUS_WORD.liveWithProblem}.`
                : `Live on ${mp}.`
              : `${listingChip(listing).label}. Live is shown only once ${mp} confirms it.`}
            {barcodes[0] ? (
              <span className="mt-1 block break-words" data-testid="barcode-not-sent">
                {[barcodes[0].message, moreLine(barcodes.length - 1)].filter(Boolean).join(' ')}
              </span>
            ) : null}
          </Banner>
        ) : null}

        {!listing.content ? (
          <LaCard className="flex flex-col items-start gap-3" data-testid="review-empty">
            <h3 className="text-h3 text-ink">Nothing to review yet</h3>
            <p className="text-body text-ink-2">Kuinn has not written this listing yet. Once written, it comes back here for approval.</p>
            {listing.status === 'created' ? <ListOnButton productId={listing.product_id} marketplace={listing.marketplace} /> : null}
          </LaCard>
        ) : (
          <div
            aria-busy={busy}
            className={cn('grid items-start gap-4 transition-opacity duration-200 lg:grid-cols-[1.6fr_1fr]', busy && 'pointer-events-none opacity-60')}
          >
            <div className="flex min-w-0 flex-col gap-4">
              {shownBlockers ? <ApproveBlockersCard mp={mp} items={shownBlockers} onClose={() => setBlockers(null)} /> : null}
              <ReadsAs
                checks={checks}
                listing={listing}
                claims={claims}
                // The version says who wrote it; the history, which names no fix by Kuinn, is the fallback.
                author={
                  versionAuthor(versions.rows.find((v) => v.id === listing.current_version_id)) ??
                  (history.isPending || history.error ? 'unknown' : contentAuthor(history.rows, !history.hasNextPage))
                }
                authorPending={history.isPending || versions.isPending}
              />
              <SectionCards
                listing={listing}
                etag={checks.etag}
                findings={findings}
                editState={actions.edit}
                regenerateState={actions.regenerate}
                requirements={requirements}
                onEditing={onEditing}
                onSaved={(section, saved) => {
                  // Item 17: with owner approval on, the owner approves their own edit (as EditDialog says).
                  const t = sectionSavedToast(SECTION_LABEL[section], { ownApproval, resendEdit, mp, held: heldAfter(saved) })
                  toast.success(t.title, { description: t.description })
                }}
              />
              {/* Unsupported claims already show on the bullet and in the claim card; section findings on their field. */}
              {generalFindings.length ? <FindingsCard findings={generalFindings} productId={listing.product_id} /> : null}
            </div>
            {/* What Kuinn did, the gates and the photo facts stay in view while the listing scrolls. */}
            <div className={cn('flex min-w-0 flex-col gap-4', STICKY_ASIDE)}>
              {/* Lands with the gates (same ready flag), so it never pushes the cards below it. */}
              {rview && !nothingToTell(rview) && checks.gatesReady && !fixesQ.isPending && !tasksPending ? (
                <ResolutionCard
                  view={rview}
                  marketplace={listing.marketplace}
                  action={nextStep(rview.action)}
                />
              ) : null}
              <ListingIssuesAndFixes
                listingId={listing.id}
                marketplace={listing.marketplace}
                ready={checks.gatesReady && !fixesQ.isPending && !tasksPending}
                poll={!!rview?.headline.working}
                linkFields={false}
                productId={can(OP_ACTION['PATCH /products/{product_id}']) ? listing.product_id : null}
              />
              {/* V2: the draft's score above the gates; renders nothing while Listing Health is off. */}
              <DraftScoreCard listing={listing} />
              <GatesCard
                gates={checks.gates}
                ready={checks.gatesReady && !fixesQ.isPending && !resolutionPending && !tasksPending}
                neverChecked={!checks.current.checked}
                questions={questions}
                rulesCount={checks.rules?.length ?? null}
                listing={listing}
                validateState={actions.validate}
                validating={validate.isPending}
                onValidate={() => validate.mutate(listing.current_version_id ?? null)}
              />
              {/* Lands with the gates and "Fixed for you", so nothing below it moves. */}
              {product && checks.gatesReady && !fixesQ.isPending ? (
                <ReviewPhotoValues
                  product={product}
                  afterReject={<RegenerateButton listing={listing} state={actions.regenerate} />}
                />
              ) : null}
              {/* Lands with the gates (same ready flag), so it never pushes the cards below it. */}
              {fixesQ.isPending || !checks.gatesReady ? null : (
                <FixedForYouCard
                  fixes={fixes}
                  error={fixesQ.data ? undefined : fixesQ.error}
                  onRetry={() => void fixesQ.refetch()}
                  defaultOpen={hash === FIXED_FOR_YOU_HASH}
                />
              )}
              {claims.length ? (
                <LaCard emphasis="attention" data-testid="claim-card">
                  <b className="text-ink">{plural(claims.length, 'claim')} to check</b>
                  <ul className="m-0 mt-1 list-none p-0">
                    {claims.map((cl, i) => (
                      <li key={i} className="text-small text-attention-ink">
                        {cl.value_submitted ? `“${cl.value_submitted}”: ` : ''}
                        {cl.message}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-caption text-ink-2">Remove it from the text, or add the fact that supports it to the product.</p>
                  {actions.edit.show && actions.edit.enabled ? (
                    <Button size="sm" variant="secondary" className="mt-3" onClick={() => setEdit(true)}>
                      Edit the text
                    </Button>
                  ) : null}
                </LaCard>
              ) : null}
            </div>
          </div>
        )}
      </Page>

      {!listing.content || busy || listing.status === 'published' ? null : approvedNow ? (
        listing.status === 'approved' || (sendAgain && send.enabled) ? (
          actions.publish.show ? (
            <FooterBar statusRow={!send.enabled} status={send.enabled ? APPROVED_TEXT : send.reason}>
              {/* Its own key: a focused Send back button never turns into Send when a teammate approves. */}
              <ActionButton
                key="publish"
                className="max-sm:min-h-11!"
                state={send}
                disabled={publishing}
                aria-disabled={sendHeld || !send.enabled || undefined}
                onClick={sendHeld ? undefined : () => void doPublish()}
                data-testid="publish"
              >
                {publishing ? 'Sending…' : actions.publish.label}
              </ActionButton>
            </FooterBar>
          ) : null
        ) : actions.approve.show ? (
          <FooterBar
            status={
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="approved-already">
                <b className="text-ink">{APPROVED_TEXT}</b>
                {offAction ? nextStep(offAction, true) : null}
              </div>
            }
          >
            {/* Checked again after the approval, it is up for review: the server still takes a send back. */}
            {actions.reject.enabled ? sendBackButton : null}
          </FooterBar>
        ) : null
      ) : actions.approve.show || actions.reject.show ? (
        <FooterBar
          statusRow
          status={
            <>
              {offReason ? (
                <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="approve-off">
                  <b className="text-ink">{offReason}</b>
                  {offAction ? nextStep(offAction, true) : null}
                </div>
              ) : null}
              <SelfApprovalNote
                selfApproval={listing.self_approval}
                enabled={resend.kind === 'approve_and_resend' ? resend.state.enabled : approveShown.enabled}
                className="mb-0.5"
              />
              {/* No word on what approving does while nobody can approve. */}
              {waiting || mustEdit ? null : publishingPaused ? (
                <span data-testid="approve-bar-paused">
                  {resend.kind === 'teammate' ? <b className="text-ink">{TEAMMATE_TEXT}. </b> : null}
                  {AMAZON_PUBLISHING_PAUSED_TEXT}
                </span>
              ) : resend.kind === 'teammate' ? (
                <span data-testid="resend-teammate">
                  <b className="text-ink">{TEAMMATE_TEXT}.</b> You made this version, so a teammate approves it and sends it to {mp} again.
                </span>
              ) : resend.kind === 'approve_and_resend' ? (
                `Approving sends this version to ${mp} again.`
              ) : allTargets.length > 1 ? (
                <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>Each marketplace is approved as its own listing.</span>
                  {batchFixes.map(({ listing: l, count }) => (
                    <AutoFixedChip key={l.id} listingId={l.id} count={count} label={`${mpName(l.marketplace)}: ${count} fixed`} />
                  ))}
                </span>
              ) : noAccount ? (
                `Approving does not send it. Sending needs a connected ${mp} account.`
              ) : actions.publish.show ? (
                `Approving does not send it. After that you can send it to ${mp}.`
              ) : (
                `Approving does not send it. An operator or owner sends it to ${mp}.`
              )}
            </>
          }
        >
          {sendBackButton}
          {resend.kind === 'teammate' ? null : resend.kind === 'approve_and_resend' ? (
            <ActionButton state={resend.state} disabled={approving} onClick={() => void approveAndResend()} data-testid="approve-resend">
              {approving ? 'Sending…' : 'Approve and send again'}
            </ActionButton>
          ) : (
            <ActionButton
              state={approveShown}
              variant={allTargets.length > 1 ? 'secondary' : 'primary'}
              disabled={approving}
              onClick={() => void approve([listing])}
              data-testid="approve"
            >
              {approving ? 'Approving…' : `Approve ${mp}`}
            </ActionButton>
          )}
          {allTargets.length > 1 && resend.kind === 'none' ? (
            <ActionButton state={approveAllState} disabled={approving} onClick={() => void approve(allTargets)} data-testid="approve-all">
              Approve all {allTargets.length}
            </ActionButton>
          ) : null}
        </FooterBar>
      ) : null}

      {sendBack && listing.current_version_id ? (
        <SendBackDialog
          open
          onOpenChange={setSendBack}
          listing={listing}
          marketplaceName={mp}
          onDone={(item, rewrite) => {
            setSendBack(false)
            if (rewrite && item.job_id) {
              rememberJob(listing.id, item.job_id)
              toast.success('Sent back. Kuinn is rewriting it.')
              void navigate({ to: '/runs/$runId', params: { runId: item.job_id } })
            } else toast.success('Sent back. The listing is blocked until someone changes it.')
          }}
        />
      ) : null}
      {edit && listing.content ? (
        <EditDialog
          open
          onOpenChange={setEdit}
          listing={listing}
          etag={checks.etag}
          resend={resendEdit}
          onSaved={({ data: saved }) => {
            setEdit(false)
            const t = editSavedToast({ ownApproval, resendEdit, mp, held: heldAfter(saved) })
            toast.success(t.title, { description: t.description })
          }}
        />
      ) : null}
    </div>
  )
}

/** The calm line a review page shows while Amazon publishing is switched off. */
function PublishingPausedNote() {
  return (
    <Banner tone="neutral" className="mb-4" data-testid="publishing-paused">
      {AMAZON_PUBLISHING_PAUSED_TEXT}
    </Banner>
  )
}

/* ---------------------------------------------------------------------------------------------- */

function MarketplaceTabs({
  siblings,
  currentId,
  counts,
  gatesKnown,
}: {
  siblings: readonly Listing[]
  currentId: string
  counts: ReturnType<typeof gateCounts>
  gatesKnown: boolean
}) {
  const chipCtx = useChipContext()
  const sorted = [...siblings].sort((a, b) => a.marketplace.localeCompare(b.marketplace))
  return (
    <nav ref={scrollRow} aria-label="Marketplaces" className="scroll-row mb-5 flex w-full gap-1 border-b border-line" data-testid="review-tabs">
      {sorted.map((l) => {
        const on = l.id === currentId
        const chip = listingChip(l, chipCtx)
        return (
          <Link
            key={l.id}
            to="/listings/$listingId/review"
            params={{ listingId: l.id }}
            aria-current={on ? 'page' : undefined}
            className={cn(
              'focus-ring -mb-px inline-flex h-[42px] shrink-0 items-center gap-1.5 border-b-2 px-3.5 whitespace-nowrap transition-colors duration-150',
              on ? 'border-brand font-bold text-brand' : 'border-transparent font-medium text-ink-2 hover:text-ink',
            )}
          >
            {mpName(l.marketplace)}
            {on && !gatesKnown ? (
              <span aria-hidden className="skeleton ml-1.5 inline-block h-[22px] w-16 rounded-full bg-subtle" />
            ) : on ? (
              <span className="ml-1.5 inline-flex" title={gatesTally(counts)} data-testid="review-tab-count">
                {counts.blocked || counts.warning ? (
                  // It counts checks, not things to fix: the unit keeps it apart from the listing's headline number.
                  <StatusChip status="needs-you">{plural(counts.blocked + counts.warning, 'check')}</StatusChip>
                ) : counts.passed === 0 ? (
                  <TagChip tone="plain">Not checked yet</TagChip>
                ) : (
                  <TagChip tone="tag" className={cn(counts.passed === counts.total && 'border-success-line bg-success-bg text-success')}>
                    {counts.passed} passed
                  </TagChip>
                )}
              </span>
            ) : !on ? (
              <StatusChip status={chip.status} iconOnly label={`${mpName(l.marketplace)}: ${chip.label}`} className="ml-1.5" />
            ) : null}
          </Link>
        )
      })}
    </nav>
  )
}

/* ---------------------------------------------------------------------------------------------- */

function bulletFinding(claims: readonly ErrorItem[], index: number, text: string): ErrorItem | undefined {
  return claims.find((f) => f.field === `content.bullets[${index}]` || (!!f.value_submitted && text.toLowerCase().includes(f.value_submitted.toLowerCase())))
}

function ReadsAs({
  checks,
  listing,
  claims,
  author,
  authorPending,
}: {
  checks: ReturnType<typeof useListingChecks>
  listing: ListingDetail
  claims: readonly ErrorItem[]
  /** versionAuthor(), else contentAuthor(): the version's confidence score is copied into edits, so history decides. */
  author: 'agent' | 'team' | 'unknown'
  /** The history is still being read: the author line is a placeholder, not a guess. */
  authorPending: boolean
}) {
  const canonical = listing.content!
  const content = canonical.content
  const [more, setMore] = useState(false)
  // The section cards below show every field; the full preview is one click away (client feedback 16).
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  const [removedOpen, setRemovedOpen] = useState(false)
  // Client feedback 16: the complete listing, laid out like the marketplace's page.
  const [looks, setLooks] = useState(false)
  const mp = mpName(listing.marketplace)
  const preview = checks.preview
  const items = preview.data?.items ?? []
  const children = items.filter((i) => i.item_role === 'child').length
  const parents = items.filter((i) => i.item_role === 'parent').length
  const problems = previewProblems(checks.previewErrors, mp)
  const imageCount = canonical.images?.length ?? 0
  // The listing's lead photo, shown from the product read's signed views (refreshed before expiry).
  const product = checks.product.data
  const views = viewsById(product)
  const lead = [...(canonical.images ?? [])].sort((a, b) => Number(b.slot === 'main') - Number(a.slot === 'main') || (a.position ?? 0) - (b.position ?? 0))
  const leadView = lead.map((ref) => views.get(ref.image_id)).find(Boolean) ?? mainView(product)
  const refreshViews = useRefreshProductViews(listing.product_id)
  // Claims the agent dropped because the product facts did not back them (real data on the version).
  const removed = canonical.claims?.filter((c) => c.status === 'removed') ?? []
  const removedWhere = [...new Set(removed.map((c) => fieldLabel(c.text_path)))]
  const removedShown = removedOpen ? removedWhere : removedWhere.slice(0, 2)
  const removedHidden = removedWhere.length - removedShown.length
  return (
    <LaCard className="@container" data-testid="reads-as">
      {/* In a narrow card (a phone, or beside the gates on a small laptop) the buttons sit under the title. */}
      <CardHead
        className="@max-lg:flex-col"
        title={`How it will read on ${mp}`}
        sub={
          authorPending ? (
            <span aria-hidden className="skeleton inline-block h-4 w-44 rounded-md bg-subtle align-middle" />
          ) : author === 'agent' && canonical.version > 1 ? (
            <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
              <span>Version {canonical.version}</span>
              <span>· last changed by Kuinn</span>
              {canonical.confidence_score != null ? <SourceBadge source={{ kind: 'agent', confidence: canonical.confidence_score }} /> : null}
            </span>
          ) : author === 'agent' && canonical.confidence_score != null ? (
            <span className="inline-flex items-center gap-1.5">
              Written by Kuinn <SourceBadge source={{ kind: 'agent', confidence: canonical.confidence_score }} />
            </span>
          ) : author === 'team' ? (
            <span className="inline-flex items-center gap-1.5">
              Version {canonical.version} · last edited by your team <SourceBadge source={{ kind: 'you' }} />
            </span>
          ) : (
            `Version ${canonical.version}`
          )
        }
        action={
          <span className="flex flex-wrap items-center gap-1 @lg:justify-end">
            <Button size="sm" variant="secondary" onClick={() => setLooks(true)} data-testid="mp-preview-open">
              <Icon name="eye" size={14} aria-hidden />
              Preview on {mp}
            </Button>
            <Button size="sm" variant="ghost" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((o) => !o)} data-testid="reads-as-toggle">
              {open ? 'Hide the summary' : 'Show the summary'}
              <Icon name="chev" size={14} aria-hidden className={cn('motion-safe:transition-transform motion-safe:duration-150', open && 'rotate-180')} />
            </Button>
          </span>
        }
      />
      <MarketplacePreviewDialog open={looks} onOpenChange={setLooks} listing={listing} product={product} />
      <div className="mt-4 flex flex-col items-start gap-4 sm:flex-row">
        <div className="flex shrink-0 flex-col items-center gap-2">
          {imageCount && leadView ? (
            <figure className="relative m-0 size-[130px] shrink-0" data-testid="reads-as-photo">
              <SavedPhoto
                src={leadView}
                alt={`Main photo, one of ${plural(imageCount, 'photo')} attached`}
                onError={refreshViews}
                iconSize={28}
                className="size-full rounded-xl border border-line bg-field text-ink-2 shadow-inset-md"
              />
              <figcaption className="absolute bottom-2 left-2 rounded-md border border-line bg-surface/95 px-1.5 py-0.5 text-caption font-semibold text-ink shadow-raised-sm">
                {plural(imageCount, 'photo')}
              </figcaption>
            </figure>
          ) : (
            <div
              className={cn(
                'flex size-[130px] shrink-0 flex-col items-center justify-center gap-1 rounded-xl border shadow-inset-md',
                imageCount ? 'border-line bg-field text-ink-2' : 'border-attention-line bg-attention-bg text-attention-ink',
              )}
              role="img"
              aria-label={`${plural(imageCount, 'photo')} attached`}
            >
              <Icon name="image" size={28} />
              <span className="text-caption">{imageCount ? plural(imageCount, 'photo') : 'No photos'}</span>
            </div>
          )}
          {imageCount ? null : (
            <Button size="sm" variant="secondary" asChild>
              <Link to="/products/$productId" params={{ productId: listing.product_id }} search={{ tab: 'media' }} data-testid="add-images">
                Add photos
              </Link>
            </Button>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="font-sans text-h3 font-bold text-ink" data-testid="reads-title">
            {content.title}
          </h2>
          <div id={bodyId} hidden={!open}>
            <ul className="m-0 mt-3 list-disc pl-[18px] text-body leading-6 text-ink">
              {content.bullets.map((b, i) => {
                const flag = bulletFinding(claims, i, b)
                // Every bullet keeps its outside marker; a flagged one highlights its text only.
                return (
                  <li key={i}>
                    {flag ? (
                      <>
                        <span className="-mx-1 box-decoration-clone rounded-sm bg-attention-bg px-1">{b}</span>{' '}
                        <StatusChip status="needs-you" className="align-middle">
                          No evidence
                        </StatusChip>
                      </>
                    ) : (
                      b
                    )}
                  </li>
                )
              })}
            </ul>
            <p className={cn('mt-3 text-small whitespace-pre-line text-ink-2', !more && 'line-clamp-3')}>{content.description}</p>
            {content.description.length > 240 ? (
              <Button variant="link" size="sm" className="mt-1" onClick={() => setMore((m) => !m)} aria-expanded={more}>
                {more ? 'Show less' : 'Show the full description'}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
      {problems ? (
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control bg-attention-bg px-3 py-2 text-small text-attention-ink" data-testid="mapping-problems">
          <span className="flex min-w-0 flex-1 basis-44 items-start gap-2">
            <Icon name="alert" size={16} className="mt-0.5 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">
              <b>{problems.count}:</b> {sentenceCase(plainMessage(problems.first.message))}
            </span>
          </span>
          <Button size="sm" variant="ghost" asChild>
            <Link to="/listings/$listingId/mapping" params={{ listingId: listing.id }}>
              See what {mp} receives
            </Link>
          </Button>
        </div>
      ) : null}
      <div className="mt-4 min-h-[3.5lh] border-t border-line pt-3 text-caption text-ink-3" data-testid="preview-note">
        {preview.isPending && preview.fetchStatus !== 'idle' ? (
          <>
            <Skeleton className="h-3 w-72 max-w-full" />
            <span className="sr-only">Building the marketplace preview…</span>
          </>
        ) : preview.error ? (
          isNotImplemented(preview.error) ? (
            `A preview of what ${mp} receives is not available for this marketplace yet.`
          ) : (
            `Couldn’t build the ${mp} preview. ${isApiError(preview.error) && preview.error.correlationId ? `Reference: ${preview.error.correlationId}` : ''}`
          )
        ) : preview.data ? (
          <>
            {mp} receives {plural(items.length, 'item')}
            {parents || children ? ` (${parents ? `${plural(parents, 'main item')}, ` : ''}${children === 1 ? '1 size or colour' : `${children} sizes and colours`})` : ''}.
          </>
        ) : null}
        {removed.length ? (
          <span className="mt-1 block" data-testid="removed-claims">
            Kuinn left out {plural(removed.length, 'claim')} your product facts did not support ({removedShown.join(', ')}
            {removedHidden ? `, and ${removedHidden} more` : ''}).
            {removedWhere.length > 2 ? (
              <Button variant="link" size="sm" className="ml-1 h-auto p-0 align-baseline text-caption" onClick={() => setRemovedOpen((o) => !o)} aria-expanded={removedOpen}>
                {removedOpen ? 'Hide details' : 'Show details'}
              </Button>
            ) : null}
          </span>
        ) : null}
        {/* While the format is missing the type is a placeholder: nothing support could use. */}
        {preview.data?.product_type && !waitsForFormat(listing) ? (
          <SupportDetails
            className="mt-1 text-caption"
            rows={[{ label: `${mp} product type`, value: preview.data.product_type, copy: 'product type', testId: 'preview-product-type' }]}
          />
        ) : null}
      </div>
    </LaCard>
  )
}

/* ---------------------------------------------------------------------------------------------- */

const NEEDS_WORD = { blocked: 'Blocked', warning: 'Warning' } as const

function GatesCard({
  gates,
  ready,
  neverChecked,
  questions,
  rulesCount,
  listing,
  validateState,
  validating,
  onValidate,
}: {
  gates: readonly GateResult[]
  /** Every read the gates depend on has settled; until then the card holds their shape. */
  ready: boolean
  /** The checks never ran on the current version: open the full list by default. */
  neverChecked: boolean
  /** B15: the open questions that keep this listing blocked (blockingQuestions). */
  questions: ReturnType<typeof blockingQuestions>
  rulesCount: number | null
  listing: ListingDetail
  validateState: ActionState
  validating: boolean
  onValidate: () => void
}) {
  const [open, setOpen] = useState(neverChecked)
  const can = useCan()
  const panelId = useId()
  const v = listing.validation
  const onCurrent = !!v && v.listing_version_id === listing.current_version_id
  const stage = onCurrent ? v.stages?.[v.stages.length - 1] : undefined
  const counts = gateCounts(gates)
  // What a listed question already asks for is not repeated as a finding; the line counts the same rows.
  const shown = withoutAsked(gates, questions)
  const summary = gatesSummary(gateCounts(shown), questions.length)
  const needs = needsGates(shown)
  const serverBlocking = listing.display_state === 'needs_you' ? (listing.needs_you_count ?? 0) : 0
  // F1: the footer counts the same blockers the rows list (rules run, marketplace check, stored issues).
  const totals = gateTotals(gates)
  // Blocked for a reason no check or question explains ("Rejected by a reviewer"): never "nothing blocks".
  const otherReason = !needs.length && !questions.length && serverBlocking === 0 ? blockedReason(listing, 0) : null
  return (
    <LaCard data-testid="gates-card">
      <CardHead
        title={CHECKS_TITLE}
        action={
          validateState.show ? (
            <ActionButton state={validateState} size="sm" variant={onCurrent ? 'ghost' : 'secondary'} disabled={validating} onClick={onValidate} data-testid="run-checks">
              <Icon name="refresh" size={14} />
              {validating ? 'Checking…' : onCurrent ? 'Check again' : 'Run checks'}
            </ActionButton>
          ) : undefined
        }
      />
      {!ready ? (
        <div aria-busy="true" aria-label="Loading the checks">
          {open ? <GateListSkeleton /> : <Skeleton className="mt-3 h-4 w-56" />}
          <Skeleton className="mt-3 h-3 w-64 max-w-full" />
        </div>
      ) : (
        <>
          {summary ? (
            <p className="mt-2 text-small text-ink-2 tabular-nums" data-testid="gates-summary">
              {summary}
            </p>
          ) : null}
          {questions.length ? (
            <ul className="m-0 mt-2 flex list-none flex-col gap-1.5 p-0" data-testid="gates-questions">
              {questions.map((q) => {
                const price = can(OP_ACTION['PATCH /products/{product_id}']) ? priceQuestion(q) : null
                const link = 'focus-ring rounded-sm font-semibold whitespace-nowrap text-brand hover:underline'
                return (
                  <li key={q.id} className="flex items-start gap-2 text-small text-ink">
                    <StatusChip status="blocked" iconOnly label="Blocked: waiting for your answer" className="mt-px" />
                    <span className="min-w-0 flex-1 break-words">
                      Waiting for your answer: {questionText(q.question)}{' '}
                      {price ? (
                        <Link {...priceEditLink(price)} className={link}>
                          {price.label}
                        </Link>
                      ) : (
                        <Link to="/inbox" search={{ view: 'questions' }} className={link}>
                          Answer in the Inbox
                        </Link>
                      )}
                    </span>
                  </li>
                )
              })}
            </ul>
          ) : null}
          {needs.length ? (
            <ul className="m-0 mt-2 flex list-none flex-col gap-1.5 p-0" data-testid="gates-needs">
              {needs.map((g) => {
                const rows = gateRowFindings(g)
                // A finding on a section's field is also shown on that card (client feedback 16).
                const onCard = rows.map((f) => sectionOf(f.field)).find((x) => x !== null) ?? null
                return (
                  <li key={g.id} className="flex items-start gap-2 text-small text-ink">
                    <StatusChip status={GATE_CHIP[g.state]} iconOnly label={`${g.label}: ${NEEDS_WORD[g.state as keyof typeof NEEDS_WORD]}`} className="mt-px" />
                    <span className="min-w-0 flex-1 break-words">
                      {g.label}: {g.note}
                      {rows.length ? <GateRowDetails gate={g.id} findings={rows} /> : null}
                      {onCard ? (
                        <>
                          {' '}
                          <a href={`#section-${onCard}`} className="focus-ring rounded-sm font-semibold whitespace-nowrap text-brand hover:underline">
                            See it on {SECTION_LABEL[onCard]}
                          </a>
                        </>
                      ) : null}
                      {g.id === 'identity' ? (
                        <IdentifierFix gate={g} productId={listing.product_id} marketplace={listing.marketplace} canEdit={can(OP_ACTION['PATCH /products/{product_id}'])} canEditVariants={can('product:import')} />
                      ) : null}
                    </span>
                  </li>
                )
              })}
            </ul>
          ) : questions.length ? null : serverBlocking > 0 ? (
            // The open issues could not be read here, but the server counts them: never "nothing blocks".
            <p className="mt-2 text-small text-ink" data-testid="gates-server-blocking">
              {plural(serverBlocking, 'open issue')} {serverBlocking === 1 ? 'blocks' : 'block'} approval.{' '}
              <Link to="/inbox" className="focus-ring rounded-sm font-semibold text-brand hover:underline">
                Open the Inbox
              </Link>
            </p>
          ) : otherReason ? (
            <p className="mt-2 text-small text-ink" data-testid="gates-blocked-reason">
              {otherReason}.
            </p>
          ) : onCurrent ? (
            <p className="mt-2 text-small text-ink">
              {counts.passed === counts.total ? `All ${counts.total} checks passed.` : waitsForFormat(listing) ? 'Nothing to fix in the checks that ran.' : 'Nothing blocks approval in the checks that ran.'}
              {counts.recommended ? (
                <>
                  {' '}
                  <a href="#section-attributes" onClick={openRecommended} className="focus-ring rounded-sm font-semibold whitespace-nowrap text-brand hover:underline" data-testid="gates-recommended">
                    See {counts.recommended} recommended
                  </a>
                </>
              ) : null}
            </p>
          ) : null}
        </>
      )}
      <Button
        variant="ghost"
        size="sm"
        className="mt-2 -ml-2"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        data-testid="gates-toggle"
      >
        {open ? 'Hide checks' : `Show all ${gates.length || 9} checks`}
        <Icon name="chev" size={14} aria-hidden className={cn('motion-safe:transition-transform motion-safe:duration-150', open && 'rotate-180')} />
      </Button>
      {/* Always in the DOM (the tests and the summary rows point at it); `hidden` when collapsed. */}
      <div id={panelId} hidden={!open || !ready}>
        <p className="mt-2 text-small text-ink-2 tabular-nums" data-testid="gates-tally">
          {gatesTally(counts)}
        </p>
        <GateList gates={gates} />
        <p className="mt-3 text-caption text-ink-3" data-testid="gates-note">
          {onCurrent
            ? `${totals.blocking} blocking, ${totals.warnings} ${totals.warnings === 1 ? 'warning' : 'warnings'}${questions.length ? `, ${plural(questions.length, 'open question')}` : ''}${counts.recommended ? `, ${counts.recommended} recommended` : ''} on version ${listing.content?.version ?? ''}${stage ? `, checked ${clock(stage.created_at)}` : ''}.`
            : 'This version has not been checked yet. Approval needs a passing check.'}
          {rulesCount != null ? ` ${plural(rulesCount, 'rule')} apply to this category.` : ''}
        </p>
        <GateLegend className="mt-2" />
        <Button variant="ghost" size="sm" className="mt-2 -ml-2" asChild>
          <Link to="/listings/$listingId/mapping" params={{ listingId: listing.id }}>
            See what {mpName(listing.marketplace)} receives
          </Link>
        </Button>
      </div>
    </LaCard>
  )
}

/** F1 (B14): a gate row's own findings, one click away, so every counted blocker has its detail. */
function GateRowDetails({ gate, findings }: { gate: string; findings: readonly ErrorItem[] }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <>
      {' '}
      <Button
        variant="link"
        size="sm"
        className="h-auto p-0 align-baseline text-small font-semibold whitespace-nowrap"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        data-testid={`gate-details-${gate}`}
      >
        {open ? 'Hide' : gateDetailsLabel(findings)}
      </Button>
      <ul id={id} hidden={!open} className="m-0 mt-1.5 flex list-none flex-col gap-2 p-0">
        {groupRepeats(findings).map((row, i) => (
          <li key={i} className="flex items-start gap-2">
            <StatusChip
              status={row.finding.severity === 'error' ? 'blocked' : 'needs-you'}
              iconOnly
              label={row.finding.severity === 'error' ? 'Blocking' : 'Warning'}
              className="mt-px"
            />
            <FindingBody row={row} />
          </li>
        ))}
      </ul>
    </>
  )
}

/** SI9: why approve was refused: the marketplace check's blocking items, and what to do about each. */
function ApproveBlockersCard({ mp, items, onClose }: { mp: string; items: readonly ErrorItem[]; onClose: () => void }) {
  return (
    <LaCard emphasis="attention" data-testid="approve-blockers" role="alert">
      <CardHead
        icon="alert"
        iconTone="warn"
        title="Approve was stopped"
        sub={`${mp} would refuse this version. Fix these, then approve.`}
        action={
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Hide these issues">
            <Icon name="x" size={16} />
          </Button>
        }
      />
      {items.length ? (
        <ul className="m-0 mt-3 flex list-none flex-col p-0">
          {groupRepeats(items).map((row, i) => (
            <li key={i} className="flex items-start gap-3 border-b border-attention-line py-3 last:border-b-0 last:pb-0">
              <StatusChip
                status={row.finding.severity === 'error' ? 'blocked' : 'needs-you'}
                iconOnly
                label={row.finding.severity === 'error' ? 'Blocking' : 'Warning'}
              />
              <FindingBody row={row} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-body text-ink-2">Run checks to see the details.</p>
      )}
    </LaCard>
  )
}
