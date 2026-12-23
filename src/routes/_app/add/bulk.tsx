import { createFileRoute } from '@tanstack/react-router'
import { zodValidator } from '@tanstack/zod-adapter'
import { z } from 'zod'
import { RequireAction } from '@/components/states/require-action'
import { BulkUpload } from '@/features/products-add/bulk-upload'
import { parseListOn } from '@/features/products-add/list-on'

const searchSchema = z.object({
  /** Marketplaces chosen on /add ("amazon,flipkart", or "none"); absent: the default. */
  on: z.string().optional().catch(undefined),
  /** Set after upload: the import being checked (step 3). */
  import: z.string().uuid().optional().catch(undefined),
  job: z.string().uuid().optional().catch(undefined),
  /** V2: the server-side drafting run, so a reload or a later visit resumes its progress. */
  batch: z.string().uuid().optional().catch(undefined),
})

export const Route = createFileRoute('/_app/add/bulk')({
  staticData: { title: 'Add products' },
  validateSearch: zodValidator(searchSchema),
  component: BulkRoute,
})

function BulkRoute() {
  const s = Route.useSearch()
  return (
    <RequireAction action="product:import">
      <BulkUpload listOn={parseListOn(s.on)} importId={s.import ?? null} jobId={s.job ?? null} batchId={s.batch ?? null} />
    </RequireAction>
  )
}
