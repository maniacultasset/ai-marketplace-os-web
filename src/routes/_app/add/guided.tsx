import { createFileRoute } from '@tanstack/react-router'
import { zodValidator } from '@tanstack/zod-adapter'
import { z } from 'zod'
import { RequireAction } from '@/components/states/require-action'
import { GuidedForm } from '@/features/products-add/guided-form'
import { serializeListOn, useListOnChoice } from '@/features/products-add/list-on'

const searchSchema = z.object({
  /** Marketplaces chosen on /add ("amazon,flipkart", or "none"); absent: the default. */
  on: z.string().optional().catch(undefined),
  /** "photos": the photos come first ("From photos" on /add and Home). */
  start: z.enum(['photos']).optional().catch(undefined),
  /** The screen that is open, so the browser's Back opens the one before. A wrong one opens the first that needs an answer. */
  step: z.string().optional().catch(undefined),
})

export const Route = createFileRoute('/_app/add/guided')({
  staticData: { title: 'Add products' },
  validateSearch: zodValidator(searchSchema),
  component: GuidedRoute,
})

function GuidedRoute() {
  return (
    <RequireAction action="product:import">
      <Guided />
    </RequireAction>
  )
}

function Guided() {
  const { on, start, step } = Route.useSearch()
  const navigate = Route.useNavigate()
  const { listOn, pending } = useListOnChoice(on)
  return (
    <GuidedForm
      listOn={listOn}
      listOnPending={pending}
      onListOn={(next) => void navigate({ search: (s) => ({ ...s, on: serializeListOn(next) }), replace: true, resetScroll: false })}
      photosFirst={start === 'photos'}
      step={step}
      onStep={(next, { replace, resetScroll }) => void navigate({ search: (s) => ({ ...s, step: next ?? undefined }), replace, resetScroll })}
    />
  )
}
