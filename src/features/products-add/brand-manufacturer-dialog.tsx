/**
 * The brand's manufacturer, set over the form that asked for it, so nobody has to leave a half-filled
 * product. The fields, the save and its version check are the Brand page's own (`BrandPartyCard`).
 * Closing it, or leaving the page, asks first while typed text is not saved.
 */
import { useBlocker } from '@tanstack/react-router'
import { useState } from 'react'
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
  // Never while it is being saved: the answer is a moment away.
  const close = () => {
    if (edit === 'typed') setAsking(true)
    else if (edit === 'clean') onClose()
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent
        className="sm:max-w-xl"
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
        <DiscardQuestion asking={asking} unsaved={edit !== 'clean'} onStay={() => setAsking(false)} onDiscard={onClose} />
      </DialogContent>
    </Dialog>
  )
}

/** One question for both ways to lose the text: closing the dialog, and leaving the page under it. */
function DiscardQuestion({ asking, unsaved, onStay, onDiscard }: { asking: boolean; unsaved: boolean; onStay: () => void; onDiscard: () => void }) {
  const blocker = useBlocker({
    // A session that ended goes to sign-in without a question.
    shouldBlockFn: ({ current, next }) => unsaved && next.pathname !== current.pathname && next.pathname !== '/login',
    enableBeforeUnload: () => unsaved,
    withResolver: true,
  })
  const stay = () => {
    onStay()
    blocker.reset?.()
  }
  return (
    <AlertDialog open={asking || blocker.status === 'blocked'} onOpenChange={(next) => !next && stay()}>
      <AlertDialogContent>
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
