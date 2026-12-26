/**
 * One question before chosen photos are lost: they are files, so nothing can keep them for the next visit.
 * Asked only for really leaving the page: a change of the address inside it (its next screen) is not leaving,
 * and a session that ended goes to sign-in without a question, because the draft is kept.
 */
import { useBlocker } from '@tanstack/react-router'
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

/** `atRisk`: photos are chosen and no product holds them. Read at the moment of leaving. */
export function PhotosLeaveGuard({ atRisk }: { atRisk: () => boolean }) {
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => next.pathname !== current.pathname && next.pathname !== '/login' && atRisk(),
    enableBeforeUnload: atRisk,
    withResolver: true,
  })
  return (
    <AlertDialog open={blocker.status === 'blocked'} onOpenChange={(open) => !open && blocker.reset?.()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Leave without your photos?</AlertDialogTitle>
          <AlertDialogDescription>Photos are not kept when you leave this page. What you typed is kept in this browser.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => blocker.reset?.()}>Stay</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => blocker.proceed?.()}>
            Leave
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
