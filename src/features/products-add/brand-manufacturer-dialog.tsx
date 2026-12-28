/**
 * The brand's manufacturer, set over the form that asked for it, so nobody has to leave a half-filled
 * product. The fields, the save and its version check are the Brand page's own (`BrandPartyCard`).
 * Closing it, or leaving the page, asks first while typed text is not saved. While it is being saved the
 * page just stays: the answer is a moment away.
 */
import { useBlocker } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { BrandPartyCard, type PartyEdit } from '@/features/brand/party-card'
import { isShortcut } from '@/lib/shortcut'
import { cn } from '@/lib/utils'

/** On a phone every field and button here is at least 44px high, as on the add form. */
const TAP = 'max-sm:[&_:is(button,input)]:min-h-11! max-sm:[&_[data-size^=icon]]:min-w-11!'

export function BrandManufacturerDialog({
  open,
  onClose,
  onReturnFocus,
}: {
  open: boolean
  onClose: () => void
  /** Where the keyboard goes on: the button that opened it may be gone after a save. */
  onReturnFocus: () => void
}) {
  const [edit, setEdit] = useState<PartyEdit>('clean')
  const [asking, setAsking] = useState(false)
  /** The field typed in last: "Keep editing" goes on there. */
  const lastField = useRef<HTMLElement | null>(null)
  // Never while it is being saved: the answer is a moment away.
  const close = () => {
    if (edit === 'typed') setAsking(true)
    else if (edit === 'clean') onClose()
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent
        className={cn('sm:max-w-xl', TAP)}
        onFocusCapture={(e) => {
          if (e.target.matches('input, [role=combobox]')) lastField.current = e.target
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          onReturnFocus()
        }}
      >
        <DialogHeader>
          <DialogTitle>Brand manufacturer</DialogTitle>
          <DialogDescription>Set once for the brand. Every product uses it, unless a product sets its own.</DialogDescription>
        </DialogHeader>
        <BrandPartyCard role="manufacturer" canEdit onSaved={onClose} inDialog={{ onCancel: close, onEdit: setEdit }} />
        <DiscardQuestion
          asking={asking}
          // Nothing is at stake once it closes: a Back in that moment is a normal one.
          edit={open ? edit : 'clean'}
          onStay={() => setAsking(false)}
          onDiscard={onClose}
          onReturnFocus={() => lastField.current?.focus()}
        />
      </DialogContent>
    </Dialog>
  )
}

/** One question for both ways to lose the text: closing the dialog, and leaving the page under it. */
function DiscardQuestion({
  asking,
  edit,
  onStay,
  onDiscard,
  onReturnFocus,
}: {
  asking: boolean
  edit: PartyEdit
  onStay: () => void
  onDiscard: () => void
  onReturnFocus: () => void
}) {
  const unsaved = edit !== 'clean'
  // Another screen of the add form leaves too: it has the same path and its own `step`. A session that ended
  // goes to sign-in without a question.
  const leaves = ({ current, next }: Record<'current' | 'next', { pathname: string; search: object }>) =>
    next.pathname !== '/login' && (next.pathname !== current.pathname || JSON.stringify(next.search) !== JSON.stringify(current.search))
  const blocker = useBlocker({
    shouldBlockFn: (to) => edit === 'typed' && leaves(to),
    enableBeforeUnload: () => unsaved,
    withResolver: true,
  })
  useBlocker({
    shouldBlockFn: (to) => edit === 'saving' && leaves(to),
    enableBeforeUnload: false,
  })
  // The command palette opens over this dialog, and its brand switch and sign out ask nothing.
  useEffect(() => {
    if (!unsaved) return
    const hold = (e: KeyboardEvent) => {
      if (!isShortcut(e, 'k')) return
      e.preventDefault()
      e.stopPropagation()
    }
    document.addEventListener('keydown', hold, true)
    return () => document.removeEventListener('keydown', hold, true)
  }, [unsaved])
  const stay = () => {
    onStay()
    blocker.reset?.()
  }
  return (
    <AlertDialog open={asking || blocker.status === 'blocked'} onOpenChange={(next) => !next && stay()}>
      <AlertDialogContent
        className={TAP}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          onReturnFocus()
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Discard what you typed?</AlertDialogTitle>
          <AlertDialogDescription>The manufacturer is not saved for your brand yet.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              blocker.proceed?.()
              onStay()
              onDiscard()
            }}
          >
            Discard
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
