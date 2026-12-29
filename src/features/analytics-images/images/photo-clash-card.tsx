/**
 * The question before Kuinn writes: the photo and the typed details do not agree (@/features/products/photo-clash).
 * One card for the add form and for the Photos tab. It shows and asks; who shows it sends the answer.
 */
import { useId, useRef, type MouseEvent, type Ref } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import type { ClashAnswer } from '@/features/products/photo-clash-answer'
import { clashWords, type PhotoClash } from '@/features/products/photo-clash'
import { cn } from '@/lib/utils'
import { IMAGE_CONTENT_TYPES } from './report'

/** A long colour name wraps in its button; on touch each button is 44px high. */
const ANSWER = 'h-auto min-h-9 max-w-full py-1.5 whitespace-normal max-sm:min-h-11! pointer-coarse:min-h-11!'

export function PhotoClashCard({
  clash,
  mayAnswer,
  note,
  busy,
  saving,
  error,
  onAnswer,
  onPhoto,
  onDetails,
  onPress = (act) => act,
  ref,
  className,
}: {
  clash: PhotoClash
  /** The role may change products. */
  mayAnswer: boolean
  /** What waits for the answer. */
  note: string
  /** Something runs: nothing can be pressed. */
  busy: boolean
  /** Said while the answer is on its way, where nothing else on the page says it. */
  saving?: string
  /** Why the last answer did not go through. */
  error: string | null
  onAnswer: (answer: ClashAnswer) => void
  /** Another photo for the same place. Absent where the place is not a single one. */
  onPhoto?: (file: File) => void
  /** Open the product's own fields. */
  onDetails: (field: 'color' | 'title') => void
  /** Wraps each press, so one meant for something else can be left out. */
  onPress?: (act: () => void) => (e: MouseEvent) => void
  /** Focus goes to the card, so it is read out. */
  ref?: Ref<HTMLDivElement>
  className?: string
}) {
  const id = useId()
  const file = useRef<HTMLInputElement>(null)
  const words = clashWords(clash)
  const { changeTo, field } = clash
  return (
    <div
      ref={ref}
      role="group"
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-more`}
      aria-busy={busy || undefined}
      className={cn('rounded-tile border border-attention-line bg-attention-bg px-3 py-3 outline-none', className)}
      data-testid="photo-clash"
      data-about={clash.about}
    >
      <p id={`${id}-title`} className="text-body font-semibold [overflow-wrap:anywhere] text-ink" data-testid="photo-clash-title">
        {words.title}
      </p>
      <div id={`${id}-more`} className="text-small [overflow-wrap:anywhere] text-ink-2">
        {words.detail ? <p className="mt-0.5">{words.detail}</p> : null}
        <p className="mt-0.5">
          {note}
          {mayAnswer ? '' : ' Ask an owner or an operator to answer.'}
        </p>
      </div>
      {mayAnswer ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {words.change && changeTo ? (
            <Button type="button" variant="secondary" className={ANSWER} disabled={busy} onClick={onPress(() => onAnswer({ kind: 'colour', colour: changeTo }))} data-testid="photo-clash-colour">
              {words.change}
            </Button>
          ) : null}
          <Button type="button" variant="secondary" className={ANSWER} disabled={busy} onClick={onPress(() => onAnswer({ kind: 'keep' }))} data-testid="photo-clash-keep">
            {words.keep}
          </Button>
          {!words.change && field ? (
            <Button type="button" variant="secondary" className={ANSWER} disabled={busy} onClick={onPress(() => onDetails(field))} data-testid="photo-clash-details">
              Change the details
            </Button>
          ) : null}
          {onPhoto ? (
            <>
              <Button type="button" variant="secondary" className={ANSWER} disabled={busy} onClick={(e) => onPress(() => file.current?.click())(e)} data-testid="photo-clash-photo">
                Change the photo
              </Button>
              <input
                ref={file}
                type="file"
                hidden
                accept={IMAGE_CONTENT_TYPES.join(',')}
                aria-label="Another photo file"
                disabled={busy}
                onChange={(e) => {
                  const chosen = e.target.files?.[0]
                  // The same file can be chosen again after it was refused.
                  e.target.value = ''
                  if (chosen) onPhoto(chosen)
                }}
              />
            </>
          ) : null}
        </div>
      ) : null}
      {busy && saving ? (
        <p className="mt-2 flex items-center gap-1.5 text-small text-ink-2" role="status">
          <Spinner className="size-3" /> {saving}
        </p>
      ) : null}
      {error ? (
        <p className="mt-2 text-small text-destructive" role="alert" data-testid="photo-clash-error">
          {error}
        </p>
      ) : null}
    </div>
  )
}
