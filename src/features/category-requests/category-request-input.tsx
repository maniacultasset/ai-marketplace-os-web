/**
 * "My category isn’t here": the seller names the category in their own words (W3C-43). Shown
 * only while `capabilities.category_requests_enabled` is true; otherwise it renders nothing and
 * sends nothing. The words live in this component's state and the POST body only. One
 * Idempotency-Key per intent: kept for a retry of the same words, renewed after a save, a 409 or
 * an edit. Saving the product never waits for it. Each send without a product adds a request, so
 * the same words are sent once: Send stays focusable after a save but does nothing until they change.
 */
import { useEffect, useRef, useState } from 'react'
import { describeError } from '@/api/errors'
import { useIntentKey } from '@/api/idempotency'
import { fieldHintId, LaField } from '@/components/la'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import { useCategoryRequestsEnabled, useSendCategoryRequest } from './api'
import { checkWords, PROMPT_LINE, sendRefusal, WORDS_MAX, type SendRefusal } from './model'

export function CategoryRequestInput({
  id,
  productId = null,
  className,
  onUnsent,
}: {
  id: string
  productId?: string | null
  className?: string
  /** Told when the box holds words nobody has sent, so a form can ask before it leaves them behind. */
  onUnsent?: (unsent: boolean) => void
}) {
  const enabled = useCategoryRequestsEnabled()
  if (!enabled) return null
  return <RequestForm id={id} productId={productId} className={className} onUnsent={onUnsent} />
}

function RequestForm({ id, productId, className, onUnsent }: { id: string; productId: string | null; className?: string; onUnsent?: (unsent: boolean) => void }) {
  const [raw, setRaw] = useState('')
  const [saved, setSaved] = useState<string | null>(null)
  const [refusal, setRefusal] = useState<SendRefusal | null>(null)
  const [touched, setTouched] = useState(false)
  const intent = useIntentKey()
  const send = useSendCategoryRequest()
  const check = checkWords(raw)
  const fieldError = touched && !check.ok && check.message ? check.message : undefined
  const rootRef = useRef<HTMLDivElement>(null)
  const closedRef = useRef<HTMLParagraphElement>(null)
  // The field the person was in goes away on a close: focus follows to the message that replaces it.
  const focusClosed = useRef(false)
  const closed = refusal?.kind === 'closed'
  const unsent = raw.trim() !== '' && saved === null && !closed
  const tell = useRef(onUnsent)
  useEffect(() => {
    tell.current = onUnsent
  })
  useEffect(() => {
    if (!unsent) return
    tell.current?.(true)
    return () => tell.current?.(false)
  }, [unsent])
  useEffect(() => {
    if (closed && focusClosed.current) closedRef.current?.focus()
  }, [closed])

  if (refusal?.kind === 'closed')
    return (
      <p ref={closedRef} tabIndex={-1} className={cn('text-caption text-ink-2 outline-none', className)} role="status" data-testid={`${id}-closed`}>
        {refusal.message}
      </p>
    )

  const busy = send.isPending || saved !== null
  const submit = () => {
    setTouched(true)
    if (!check.ok || busy) return
    setRefusal(null)
    send.mutate(
      { key: intent.get(), words: check.words, productId },
      {
        onSuccess: (out) => {
          intent.reset()
          setSaved(out.words)
        },
        onError: (err) => {
          const r = sendRefusal(err, describeError, { withProduct: productId !== null })
          if (r.kind === 'again') intent.reset()
          focusClosed.current = !!rootRef.current?.contains(document.activeElement)
          setRefusal(r)
        },
      },
    )
  }

  return (
    <div ref={rootRef} className={cn('flex flex-col gap-2', className)} data-testid={id}>
      <LaField
        label="Tell us your category"
        htmlFor={id}
        error={fieldError}
        hint={<span data-testid={`${id}-hint`}>{PROMPT_LINE}</span>}
      >
        <div className="flex gap-2">
          <Input
            id={id}
            name={id}
            value={raw}
            placeholder="for example Nehru jackets"
            autoComplete="off"
            enterKeyHint="send"
            // Room past the limit, so a long paste is told its length instead of being cut.
            maxLength={WORDS_MAX * 4}
            onChange={(e) => {
              setRaw(e.target.value)
              // New words are a new intent: a new key, and the last answer no longer applies.
              intent.reset()
              setSaved(null)
              setRefusal(null)
            }}
            onBlur={() => raw && setTouched(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                // Inside the product form: send this, never submit the form.
                e.preventDefault()
                submit()
              }
            }}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldHintId(id)}
          />
          {/* aria-disabled, not disabled, while sending or sent: the focused button keeps its focus. */}
          <Button type="button" variant="secondary" onClick={submit} disabled={!check.ok} aria-disabled={busy || undefined} data-testid={`${id}-send`}>
            {send.isPending ? <Spinner data-icon="inline-start" /> : null}
            {send.isPending ? 'Sending…' : saved !== null ? 'Sent' : 'Send'}
          </Button>
        </div>
      </LaField>
      {/* Always there, so a calm wait or resend is read out without interrupting; only a failure is an alert. */}
      <p className="text-caption text-ink-2" role="status" aria-live="polite" data-testid={`${id}-status`}>
        {saved !== null ? `Thanks. We saved “${saved}”.` : null}
        {refusal && refusal.kind !== 'failed' ? <span data-testid={`${id}-refusal`}>{refusal.message}</span> : null}
      </p>
      {refusal?.kind === 'failed' ? (
        <p className="text-caption text-danger" role="alert" data-testid={`${id}-refusal`}>
          {refusal.message}
        </p>
      ) : null}
    </div>
  )
}
