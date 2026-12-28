/**
 * The answers banner on Review (client feedback 14) and the "Write again" button it shares with
 * the rest of the page. With `affected_sections` from the server the banner names the sections the
 * answered facts feed and "Update these sections" rewrites only those (`for_answers`); the full
 * "Write again" stays as the second button, with the whole regenerate's body.
 */
import { useNavigate } from '@tanstack/react-router'
import { isApiError } from '@/api/errors'
import { useIntentKey } from '@/api/idempotency'
import { Banner, Icon } from '@/components/la'
import { AI_PAUSED_REASON, isAiPausedError } from '@/features/ai-credit/model'
import { useAiPaused } from '@/features/ai-credit/use-ai-paused'
import { useRegenerateListing } from '@/features/listings/api'
import { rememberJob } from '@/features/listings/job-memory'
import type { ActionState, ListingDetail } from '@/features/listings/model'
import { useSayNotStarted } from '@/features/products/photo-clash-link'
import { SKIPPED_COMES_BACK } from './resolution-model'
import { sectionList, type Section } from './sections-model'
import { ActionButton } from './ui'

/**
 * "Your answers are saved." with the sections they affect, when the server names any. With `shown`
 * off nothing is on screen, but a start made here goes on: its refusal is still said, its run still
 * opens, and a retry sends the same key. So keep it mounted while the questions are read again.
 */
export function AnswersBanner({
  listing,
  affected,
  state,
  shown = true,
  answers = true,
}: {
  listing: ListingDetail
  affected: readonly Section[]
  state: ActionState
  shown?: boolean
  /** An answer is known. Off: no question is open, and it may have been skipped. */
  answers?: boolean
}) {
  const writing = useStartWriting(listing)
  if (!shown) return null
  return (
    <Banner
      tone="attention"
      className="mb-4"
      title={answers ? 'Your answers are saved.' : 'No question is open.'}
      data-testid="answered-regenerate"
      action={
        <span className="flex flex-wrap gap-2">
          {affected.length ? (
            <RegenerateButton
              listing={listing}
              state={state}
              sections={affected}
              testId="answered-update-sections"
              label="Update these sections"
              variant="primary"
            />
          ) : null}
          <StartButton writing={writing} state={state} testId="answered-regenerate-button" />
        </span>
      }
    >
      {affected.length
        ? `They affect: ${sectionList(affected)}. Only these sections are rewritten, and the new version waits for approval.`
        : !answers
          ? `Write the listing again to use what you added. Until then it stays ${listing.status === 'blocked' ? 'blocked' : 'as it is'}. ${SKIPPED_COMES_BACK}`
          : listing.status === 'blocked'
          ? 'Write the listing again to use them. Until then it stays blocked.'
          : 'Write the listing again to use them. The new version stays a draft until it is approved.'}
    </Banner>
  )
}

/** One start of Kuinn's writing (POST /listings/{id}/regenerate). It lives as long as the component that calls this. */
function useStartWriting({ id: listingId, product_id: productId }: Pick<ListingDetail, 'id' | 'product_id'>) {
  const navigate = useNavigate()
  const sayNotStarted = useSayNotStarted()
  const regenerate = useRegenerateListing(listingId)
  const key = useIntentKey()
  const start = (sections?: readonly Section[]) =>
    regenerate.mutate(
      { instructions: null, key: key.get(), ...(sections?.length ? { sections, forAnswers: true } : {}) },
      {
        onSuccess: (a) => {
          key.reset()
          rememberJob(listingId, a.job_id)
          void navigate({ to: '/runs/$runId', params: { runId: a.job_id } })
        },
        onError: (e) => {
          if (isApiError(e) && !e.isNetwork) key.reset()
          // A pause shows in the app-wide banner instead.
          if (isAiPausedError(e)) return
          sayNotStarted(e, 'Kuinn couldn’t start writing', productId)
        },
      },
    )
  return { start, isPending: regenerate.isPending }
}

interface StartButtonProps {
  state: ActionState
  testId?: string
  /** Client feedback 14: rewrite only these (the answers' sections, `for_answers`). */
  sections?: readonly Section[]
  label?: string
  variant?: 'primary' | 'secondary' | 'link'
}

/** "Write again" after a photo value was removed here. */
export function RegenerateButton({ listing, ...props }: { listing: ListingDetail } & StartButtonProps) {
  return <StartButton writing={useStartWriting(listing)} {...props} />
}

function StartButton({
  writing,
  state: given,
  testId = 'photo-regenerate',
  sections,
  label = 'Write again',
  variant = 'secondary',
}: { writing: ReturnType<typeof useStartWriting> } & StartButtonProps) {
  const paused = useAiPaused()
  const state: ActionState = paused && given.show ? { show: true, enabled: false, reason: AI_PAUSED_REASON } : given
  return (
    <ActionButton state={state} size="sm" variant={variant} disabled={writing.isPending} data-testid={testId} onClick={() => writing.start(sections)}>
      <Icon name="refresh" size={14} />
      {writing.isPending ? 'Starting…' : label}
    </ActionButton>
  )
}
