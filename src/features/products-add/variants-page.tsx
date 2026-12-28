/**
 * Variants and media (hi-fi p10) for one saved product (`?product=`).
 *
 * Variants: the API can only create them through a CSV import with parent_style_id
 * (./variants-model.ts), so "Save variants" uploads the matrix as a spreadsheet to
 * POST /products/bulk and opens its check step (/add/bulk?import=…); "Download spreadsheet"
 * gives the same file to edit offline.
 * Images: POST /images/upload-url → PUT → POST /images/upload (or multipart), then
 * GET /images/{id}/report for the per-marketplace checks. A style's saved colours (`colourways`)
 * each take their own photos (`colourway_id` on the upload); the rest apply to every colour.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { api, unwrap } from '@/api/client'
import { describeError, isApiError } from '@/api/errors'
import { idempotencyHeader, newIdempotencyKey, useIntentKey } from '@/api/idempotency'
import { startWork } from '@/api/work'
import { Page, PageHeader } from '@/components/app/page-header'
import { Banner, CardHead, DashedCard, fieldHintId, FooterBar, Icon, IconTile, LaCard, LaField, RequiredMark, StatusChip, VariantCell } from '@/components/la'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { ReferenceId } from '@/components/states/reference-id'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { SavedPhoto } from '@/components/la/saved-photo'
import { useRefreshProductViews, viewsById } from '@/features/products/image-views'
import { checkImageReadable, IMAGE_CONTENT_TYPES, imageIdFromKey, marketplaceReports, SLOT_LABEL, validateImageFile, type ImageSlot } from '@/features/analytics-images/images/report'
import { ALL_COLOURS, colourGroups, type ColourGroup, type ColourSource } from '@/features/analytics-images/images/colour-groups'
import { uploadImage } from '@/features/analytics-images/images/upload'
import { useImportHistory } from '@/features/imports/history'
import { markJobLive } from '@/features/imports/use-import-job'
import { useProduct } from '@/features/products/api'
import { BarcodeChoice } from '@/features/products/barcode-field'
import { barcodeHint } from '@/features/products/barcode'
import { GtinExemptionHelp } from '@/features/products/gtin-exemption'
import { formatMoney } from '@/features/products/intake-model'
import { SKU_MAX } from '@/features/products/schema'
import { useCapability } from '@/hooks/use-capabilities'
import { useKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { decimal, digitsOnly, filterInput, focusFirstInvalid } from '@/lib/validation'
import { useAllProducts } from './catalog'
import type { Marketplace } from './catalog-model'
import { dropSizesLeft, readUnfinished } from './guided-draft'
import { asVariants } from './sizes-model'
import { useSession } from '@/lib/auth'
import { serializeListOn, useConnectedMarketplaces } from './list-on'
import {
  addTag,
  buildFamilyCsv,
  buildVariants,
  cellKey,
  cleanMoney,
  colourProblem,
  emptyVariants,
  GTIN_MAX,
  MAX_COLOUR,
  MAX_SIZE,
  seedFromVariants,
  sizesFromChart,
  SIZE_SYSTEMS,
  startingSizeSystem,
  sizeProblem,
  validateVariants,
  type Commercial,
  type VariantErrors,
  type VariantsState,
} from './variants-model'
import { ID_HINT } from './identifiers'
import { useTakenSkus, variantSkuClashes } from './sku-batch'

function download(name: string, text: string) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function TagInput({
  id,
  label,
  values,
  onChange,
  placeholder,
  error,
  check,
  maxLength,
  submitCount,
}: {
  id: string
  label: string
  values: string[]
  onChange: (v: string[]) => void
  placeholder: string
  error?: string
  /** One tag's problem, or null: a bad tag stays in the box with its error instead of being added. */
  check: (tag: string) => string | null
  maxLength: number
  submitCount: number
}) {
  const [draft, setDraft] = useState('')
  const [draftError, setDraftError] = useState<string | null>(null)
  const commit = () => {
    if (!draft.trim()) return setDraftError(null)
    const problem = check(draft)
    setDraftError(problem)
    if (problem) return
    onChange(addTag(values, draft))
    setDraft('')
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      commit()
    } else if (e.key === 'Backspace' && !draft && values.length) onChange(values.slice(0, -1))
  }
  const shown = draftError ?? error
  return (
    <LaField label={label} htmlFor={id} hint="Press Enter after each one." error={shown} submitCount={submitCount} confirmFix>
      <div
        className={cn(
          'inset-field flex min-h-10 flex-wrap items-center gap-1.5 rounded-control border px-2 py-1.5 transition-[border-color,box-shadow,background-color] duration-200 focus-within:shadow-[var(--focus-ring),var(--shadow-inset-sm)] motion-reduce:transition-none',
          shown ? 'border-danger bg-field-invalid' : 'border-line-strong hover:border-edge-hover focus-within:border-brand',
        )}
      >
        {values.map((v) => (
          <span key={v} className="inline-flex h-[26px] items-center gap-1 rounded-full border border-line-strong bg-surface pr-1 pl-2.5 text-caption font-semibold text-ink shadow-raised-sm">
            {v}
            <button
              type="button"
              className="focus-ring tactile inline-flex size-5 items-center justify-center rounded-full text-ink-2 hover:bg-hover active:shadow-pressed"
              aria-label={`Remove ${v}`}
              onClick={() => onChange(values.filter((x) => x !== v))}
            >
              <Icon name="x" size={14} />
            </button>
          </span>
        ))}
        <input
          id={id}
          name={id}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value)
            // Once an error shows, re-check on every change so it clears the moment the tag is fixed.
            if (draftError) setDraftError(e.target.value.trim() ? check(e.target.value) : null)
          }}
          onKeyDown={onKey}
          onBlur={commit}
          placeholder={values.length ? '+ add' : placeholder}
          autoComplete="off"
          maxLength={maxLength}
          enterKeyHint="enter"
          aria-invalid={shown ? true : undefined}
          aria-describedby={fieldHintId(id)}
          className="h-[26px] min-w-20 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-ink-3"
        />
      </div>
    </LaField>
  )
}

/** An error under a table cell: opens and folds like LaField's error line (off under reduced motion). */
function CellError({ id, error }: { id: string; error?: string }) {
  const [last, setLast] = useState(error)
  if (error && error !== last) setLast(error)
  return (
    <div className="field-reveal" data-open={error ? true : undefined}>
      <div className="min-h-0">
        <p
          id={id}
          role={error ? 'alert' : undefined}
          aria-hidden={!error || undefined}
          className="flex items-start gap-1 pt-1 text-caption font-semibold text-danger"
        >
          {last ? <Icon name="alert" size={14} className="mt-[calc((1lh-14px)/2)]" /> : null}
          <span className="min-w-0">{error ?? last}</span>
        </p>
      </div>
    </div>
  )
}

function MoneyInput({
  id,
  label,
  value,
  onChange,
  onBlur,
  error,
  placeholder,
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  onBlur: () => void
  error?: string
  /** The style's value, shown muted: a blank cell uses it. */
  placeholder?: string
}) {
  return (
    <div className="min-w-0">
      <div className="relative">
        <span aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-small text-ink-2">
          ₹
        </span>
        <Input
          id={id}
          name={id}
          aria-label={label}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          maxLength={24}
          value={value}
          placeholder={placeholder}
          {...filterInput({ onChange: (e) => onChange(e.target.value) }, decimal)}
          onBlur={onBlur}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-error`}
          className="h-9 pl-6 text-small tabular-nums max-md:h-10"
        />
      </div>
      <CellError id={`${id}-error`} error={error} />
    </div>
  )
}

/* ---------------------------------------------------------------------------------------------- */
/* Images                                                                                          */
/* ---------------------------------------------------------------------------------------------- */

interface Upload {
  id: string
  file: File
  preview: string
  slot: ImageSlot
  colourwayId: string | null
  state: { kind: 'uploading' } | { kind: 'failed'; error: unknown } | { kind: 'invalid'; message: string } | { kind: 'accepted'; imageId: string }
}

function ReportChip({ imageId, label }: { imageId: string; label: string }) {
  const keys = useKeys()
  const q = useQuery({
    queryKey: keys.images.report(imageId),
    queryFn: () => unwrap(api.GET('/images/{image_id}/report', { params: { path: { image_id: imageId } } })),
    refetchInterval: (query) => (query.state.data?.compliance_status === 'pending' ? 10_000 : false),
    refetchIntervalInBackground: false,
  })
  if (q.isPending) return <StatusChip status="working">{label}: loading check…</StatusChip>
  if (q.error) return <StatusChip status="error">{label}: check unavailable</StatusChip>
  const r = q.data
  if (r.compliance_status === 'pending') return <StatusChip status="working">{label}: queued for checks</StatusChip>
  if (r.compliance_status === 'passed') return <StatusChip status="live">{label}: passes the checks</StatusChip>
  const issue = marketplaceReports(r).flatMap((m) => m.issues ?? [])[0]
  return <StatusChip status="error">{label}: {issue ? issue.suggestion : 'fails a check'}</StatusChip>
}

function useImageUploads(productId: string) {
  const qc = useQueryClient()
  const keys = useKeys()
  const [uploads, setUploads] = useState<Upload[]>([])
  const urls = useRef(new Set<string>())
  useEffect(() => {
    const set = urls.current
    return () => set.forEach((u) => URL.revokeObjectURL(u))
  }, [])
  const patch = (id: string, state: Upload['state']) => setUploads((l) => l.map((u) => (u.id === id ? { ...u, state } : u)))
  /**
   * One Idempotency-Key per upload (`u.id`, minted once in add()). A retry sends the same key, so
   * if the first attempt reached the server and only the response was lost, the server replays it
   * instead of storing the image twice (routers/images.py requires the key).
   */
  const send = (u: Upload) => {
    patch(u.id, { kind: 'uploading' })
    uploadImage({ file: u.file, productId, slot: u.slot, colourwayId: u.colourwayId, multipartKey: u.id })
      .then((res) => {
        patch(u.id, { kind: 'accepted', imageId: res.image_id })
        void qc.invalidateQueries({ queryKey: keys.products.detail(productId) })
      })
      .catch((error: unknown) => patch(u.id, { kind: 'failed', error }))
  }
  const add = (files: File[], slotFor: (i: number) => ImageSlot, colourwayId: string | null = null) => {
    const created = files.map((file, i): Upload => {
      const preview = URL.createObjectURL(file)
      urls.current.add(preview)
      const problem = validateImageFile(file)
      return { id: newIdempotencyKey(), file, preview, slot: slotFor(i), colourwayId, state: problem ? { kind: 'invalid', message: problem } : { kind: 'uploading' } }
    })
    setUploads((l) => [...l, ...created])
    const work = startWork()
    // Decode first: a file that is not a photo is refused here, before it is sent.
    for (const u of created.filter((x) => x.state.kind === 'uploading'))
      void checkImageReadable(u.file).then((problem) => {
        if (problem) patch(u.id, { kind: 'invalid', message: problem })
        else void work.send(async () => send(u)).catch(() => undefined)
      })
  }
  return { uploads, add, retry: (u: Upload) => send(u) }
}

function ImagesCard({ product, canUpload }: { product: ColourSource & { id: string }; canUpload: boolean }) {
  const { uploads, add, retry } = useImageUploads(product.id)
  const input = useRef<HTMLInputElement>(null)
  const groups = colourGroups(product).filter((g) => g.key !== 'other' || g.keys.length)
  const byColour = (product.colourways ?? []).length > 0
  const [colour, setColour] = useState<string>(ALL_COLOURS)
  const uid = useId()
  const picked = groups.find((g) => g.key === colour) ?? groups[0]!
  const galleryUploads = uploads.filter((u) => u.slot !== 'size_chart')
  const sessionIds = new Set(galleryUploads.flatMap((u) => (u.state.kind === 'accepted' ? [u.state.imageId] : [])))
  const storedIn = (g: ColourGroup) => g.keys.map(imageIdFromKey).filter((x): x is string => !!x && !sessionIds.has(x))
  const uploadsIn = (g: ColourGroup) => galleryUploads.filter((u) => (u.colourwayId ?? ALL_COLOURS) === g.key)
  const count = groups.reduce((n, g) => n + storedIn(g).length, 0) + galleryUploads.length
  // The first photo for a colour (or the product) with no main becomes its main.
  const pickedHasMain = (product.image_details ? picked.hasMain : storedIn(picked).length > 0) || uploadsIn(picked).some((u) => u.slot === 'main' && u.state.kind !== 'invalid' && u.state.kind !== 'failed')
  const shown = byColour ? groups : groups.slice(0, 1)
  const views = viewsById(product)
  const refreshViews = useRefreshProductViews(product.id)
  return (
    <LaCard>
      <CardHead
        title="Photos for this product"
        sub={
          byColour
            ? 'Pick a colour to add its own photos. Photos under All colours show for every colour.'
            : 'These apply to every variant. Save colours as variants first to give each colour its own photos.'
        }
      />
      {byColour && canUpload ? (
        <div className="mt-4 flex items-center gap-2 text-small text-ink-2">
          {/* The visible words name the select. */}
          <span id={`${uid}-colour`}>Add photos for</span>
          <Select value={picked.key} onValueChange={(v) => setColour(groups.find((g) => g.key === v)?.key ?? colour)}>
            <SelectTrigger size="sm" className="w-44" aria-labelledby={`${uid}-colour`} data-testid="variants-image-colour">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {groups
                .filter((g) => g.key !== 'other')
                .map((g) => (
                  <SelectItem key={g.key} value={g.key}>
                    {g.label}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {shown.map((g) => {
        const stored = storedIn(g)
        const fresh = uploadsIn(g)
        const isPicked = g.key === picked.key
        const empty = stored.length + fresh.length === 0
        return (
          <section key={g.key} aria-label={byColour ? `${g.label} photos` : undefined} data-testid="variants-colour-group" data-colour={g.key} className="mt-4">
            {byColour ? (
              <h3 className="flex items-baseline justify-between gap-3 font-sans text-small font-semibold text-ink">
                {g.label}
                <span className="text-caption font-normal text-ink-3 tabular-nums">
                  {empty ? 'No photos yet' : `${stored.length + fresh.length} ${stored.length + fresh.length === 1 ? 'photo' : 'photos'}`}
                </span>
              </h3>
            ) : null}
            <div className={cn('flex flex-wrap gap-2.5', byColour && 'mt-2')}>
              {stored.map((id, i) => (
                <span key={id} className="relative size-20">
                  <SavedPhoto
                    src={views.get(id)}
                    alt={`Photo ${i + 1}`}
                    onError={refreshViews}
                    iconSize={24}
                    testId="variants-stored-photo"
                    className="size-full rounded-lg border border-line bg-field text-ink-3 shadow-inset-sm"
                  />
                  <span className="absolute bottom-1 left-1 rounded border border-line bg-surface px-1 text-caption font-semibold text-ink">Photo {i + 1}</span>
                </span>
              ))}
              {fresh.map((u) => (
                <span key={u.id} className="relative size-20 overflow-hidden rounded-lg border border-line bg-subtle shadow-raised-sm">
                  <img src={u.preview} alt="" className="size-full object-cover" />
                  <span className="absolute bottom-1 left-1 rounded border border-line bg-surface px-1 text-caption font-semibold text-ink">{SLOT_LABEL[u.slot]}</span>
                  {u.state.kind === 'uploading' ? (
                    <span className="absolute inset-0 flex items-center justify-center bg-surface/70">
                      <Spinner />
                      <span className="sr-only">Uploading…</span>
                    </span>
                  ) : null}
                </span>
              ))}
              {canUpload && isPicked ? (
                <button
                  type="button"
                  onClick={() => input.current?.click()}
                  className="focus-ring tactile flex size-20 items-center justify-center rounded-lg border border-dashed border-line-strong text-ink-2 hover:border-brand hover:bg-brand-bg/50 hover:text-brand active:shadow-pressed"
                  aria-label={byColour ? `Add photos for ${g.label}` : 'Add photos'}
                >
                  <Icon name="plus" size={22} />
                </button>
              ) : null}
            </div>
            {byColour && empty && g.colourwayId ? <p className="mt-1.5 text-caption text-ink-3">Uses the photos for all colours until you add its own.</p> : null}
            <div className="mt-2 flex flex-wrap gap-2 empty:hidden" aria-live="polite">
              {stored.map((id, i) => (
                <ReportChip key={id} imageId={id} label={`Photo ${i + 1}`} />
              ))}
              {fresh.map((u) =>
                u.state.kind === 'accepted' ? (
                  <ReportChip key={u.id} imageId={u.state.imageId} label={SLOT_LABEL[u.slot]} />
                ) : u.state.kind === 'invalid' ? (
                  <StatusChip key={u.id} status="error" className="h-auto min-h-[22px] rounded-xl py-0.5 whitespace-normal [overflow-wrap:anywhere]">
                    {u.file.name}: {u.state.message}
                  </StatusChip>
                ) : u.state.kind === 'failed' ? (
                  <span key={u.id} className="inline-flex max-w-full items-center gap-2">
                    <StatusChip status="error" className="h-auto min-h-[22px] min-w-0 shrink rounded-xl py-0.5 whitespace-normal [overflow-wrap:anywhere]">
                      {u.file.name}: {describeError(u.state.error)}
                    </StatusChip>
                    <Button variant="ghost" size="xs" onClick={() => retry(u)}>
                      Retry
                    </Button>
                  </span>
                ) : null,
              )}
            </div>
          </section>
        )
      })}
      {canUpload ? (
        <input
          ref={input}
          type="file"
          accept={IMAGE_CONTENT_TYPES.join(',')}
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])]
            e.target.value = ''
            add(files, (i) => (!pickedHasMain && i === 0 ? 'main' : 'secondary'), picked.colourwayId)
          }}
        />
      ) : null}
      {count === 0 && !byColour ? <p className="mt-2 text-small text-ink-2">No photos yet. The first one you add becomes the main photo.</p> : null}
    </LaCard>
  )
}

function SizeChartCard({ productId, canUpload }: { productId: string; canUpload: boolean }) {
  const { uploads, add, retry } = useImageUploads(productId)
  const input = useRef<HTMLInputElement>(null)
  const last = uploads.at(-1)
  return (
    <DashedCard className="flex flex-col items-center justify-center text-center">
      <IconTile icon="upload" size="lg" />
      <h3 className="mt-3 font-display text-h3 text-ink">Size chart</h3>
      <p className="mt-1 max-w-[34ch] text-small text-ink-2">Upload your brand’s chart for this style. It is checked like any other photo.</p>
      {canUpload ? (
        <>
          <Button variant="secondary" size="sm" className="mt-3" onClick={() => input.current?.click()} disabled={last?.state.kind === 'uploading'}>
            {last?.state.kind === 'uploading' ? <Spinner data-icon="inline-start" /> : null}
            Upload
          </Button>
          <input
            ref={input}
            type="file"
            accept={IMAGE_CONTENT_TYPES.join(',')}
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) add([f], () => 'size_chart')
            }}
          />
        </>
      ) : null}
      {last ? (
        <div className="mt-3 max-w-full">
          {last.state.kind === 'accepted' ? (
            <ReportChip imageId={last.state.imageId} label="Size chart" />
          ) : last.state.kind === 'invalid' ? (
            <StatusChip status="error" className="h-auto min-h-[22px] rounded-xl py-0.5 whitespace-normal [overflow-wrap:anywhere]">
              {last.state.message}
            </StatusChip>
          ) : last.state.kind === 'failed' ? (
            <span className="inline-flex max-w-full items-center gap-2">
              <StatusChip status="error" className="h-auto min-h-[22px] min-w-0 shrink rounded-xl py-0.5 whitespace-normal [overflow-wrap:anywhere]">
                {describeError(last.state.error)}
              </StatusChip>
              <Button variant="ghost" size="xs" onClick={() => retry(last)}>
                Retry
              </Button>
            </span>
          ) : null}
        </div>
      ) : null}
    </DashedCard>
  )
}

/* ---------------------------------------------------------------------------------------------- */

function ProductPicker({ listOn }: { listOn: Marketplace[] | null }) {
  const on = serializeListOn(listOn)
  const navigate = useNavigate()
  const all = useAllProducts()
  const styles = (all.data?.rows ?? []).filter((p) => !p.parent_product_id)
  return (
    <Page>
      <PageHeader title="Sizes, colours and photos" description="Choose the product to add sizes, colours and photos to." />
      <LaCard className="max-w-xl">
        {all.isPending ? (
          <Skeleton className="h-10 w-full" />
        ) : all.error ? (
          <ErrorState error={all.error} compact onRetry={() => void all.refetch()} />
        ) : styles.length === 0 ? (
          <EmptyState
            icon="box"
            tone="brand"
            title="No products yet"
            description="Add a product first."
            actions={
              <Button size="sm" asChild>
                <Link to="/add/guided" search={on ? { on } : {}}>
                  Add a product
                </Link>
              </Button>
            }
            compact
          />
        ) : (
          <>
            <label htmlFor="v-product" className="mb-1.5 block text-small font-bold text-ink">
              Product
            </label>
            <Select onValueChange={(id) => void navigate({ to: '/add/variants', search: { product: id, ...(on ? { on } : {}) } })}>
              <SelectTrigger id="v-product" className="w-full">
                <SelectValue placeholder="Choose a product…" />
              </SelectTrigger>
              <SelectContent>
                {styles.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.sku} · {p.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        )}
      </LaCard>
    </Page>
  )
}

const PREVIEW_ROWS = 4

/**
 * `listOn` is the p08 "List on" choice, carried through to the check-and-send step; null when no
 * choice was made (opened from the product page), so that step applies its default.
 */
export function VariantsPage({ productId, listOn = null }: { productId: string | null; listOn?: Marketplace[] | null }) {
  if (!productId) return <ProductPicker listOn={listOn} />
  return <VariantsEditor productId={productId} listOn={listOn} />
}

function VariantsEditor({ productId, listOn }: { productId: string; listOn: Marketplace[] | null }) {
  const on = serializeListOn(listOn)
  const { connected } = useConnectedMarketplaces()
  // Amazon is a target when the add flow chose it; opened from the product page (no `?on=`),
  // when the tenant's Amazon account is connected, as the product page's "Sell on" works it out.
  const amazon = listOn ? listOn.includes('amazon') : !!connected?.includes('amazon')
  const navigate = useNavigate()
  const { tenantId } = useSession()
  const q = useProduct(productId)
  const all = useAllProducts()
  const imagesLive = useCapability('images')
  const history = useImportHistory()
  const intent = useIntentKey()
  /** The person's own matrix once they change anything; until then the saved one (or the default). */
  const [own, setOwn] = useState<VariantsState | null>(null)
  const [showAll, setShowAll] = useState(false)
  /** Fields the person has left: their errors show from then on, re-checked on every change. */
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set())
  /** Save or download attempts: after the first, every error shows. */
  const [submitCount, setSubmitCount] = useState(0)
  const [focusTick, setFocusTick] = useState(0)
  const editorRef = useRef<HTMLDivElement>(null)

  const p = q.data
  const existingVariants = useMemo(() => (all.data?.rows ?? []).filter((x) => x.parent_product_id === productId), [all.data, productId])
  // Reopened for a style that has variants: start from what was saved, until the first edit.
  const saved = useMemo(() => {
    const seed = p && all.data ? seedFromVariants(p, existingVariants) : null
    return seed && { ...seed, sizeSystem: startingSizeSystem(p?.category, seed.sizes, p?.attributes?.['size_system']) }
  }, [p, all.data, existingVariants])
  // A new matrix starts from the size chart's sizes (or none), never a stock run, in the category's
  // size system, with the exemption the seller already confirmed on the product.
  const fresh = useMemo<VariantsState>(() => {
    const sizes = sizesFromChart(p?.size_chart)
    const exempt = p?.identifier_exemption === true
    return { ...emptyVariants(), sizes, sizeSystem: startingSizeSystem(p?.category, sizes, p?.attributes?.['size_system']), exempt, noBarcodes: exempt }
  }, [p])
  // Ticked on the add form and not added yet: they are the start here, with their barcodes. The type may be chosen since.
  const [kept] = useState(() => readUnfinished(tenantId, productId))
  const ticked = useMemo(() => (kept?.sizes && !kept.sizes.closed ? asVariants(kept.sizes.left, kept.values, p?.category) : null), [kept, p?.category])
  const start = useMemo(() => {
    if (!saved || !ticked || saved.colours.length) return saved ?? ticked ?? fresh
    // Some of them are added: the rest join them.
    return { ...saved, sizes: ticked.sizes.reduce(addTag, saved.sizes), commercial: { ...ticked.commercial, ...saved.commercial } }
  }, [saved, ticked, fresh])
  const s = own ?? start
  const edited = own !== null
  const rows = useMemo(() => (p ? buildVariants(p.sku, s) : []), [p, s])
  const allErrors = useMemo(() => (p ? validateVariants(p.sku, s) : {}), [p, s])
  // Item 3: every variant SKU against the brand's other products, a moment after the grid changes.
  const ownIds = useMemo(() => new Set([productId, ...existingVariants.map((v) => v.id)]), [productId, existingVariants])
  const rowSkus = useMemo(() => rows.map((r) => r.sku), [rows])
  const brandCheck = useTakenSkus(rowSkus, !!p)
  const clash = useMemo(() => (brandCheck.taken ? variantSkuClashes(rows, brandCheck.taken, ownIds) : { errors: {}, notes: {} }), [rows, brandCheck.taken, ownIds])
  const [checking, setChecking] = useState(false)
  const errors = useMemo<VariantErrors>(() => {
    // A clash with another product shows at once: it is a fact about the SKU, not a missed field.
    if (submitCount > 0) return { ...clash.errors, ...allErrors }
    const out: VariantErrors = { ...clash.errors }
    for (const [k, msg] of Object.entries(allErrors)) if (touched.has(k)) out[k] = msg
    return out
  }, [allErrors, clash.errors, touched, submitCount])
  const touch = (key: string) => setTouched((t) => (t.has(key) ? t : new Set(t).add(key)))
  useEffect(() => {
    if (focusTick) focusFirstInvalid(editorRef.current)
  }, [focusTick])

  const upload = useMutation({
    meta: { toast: false },
    mutationFn: (csv: string) => {
      const fd = new FormData()
      fd.append('file', new File([csv], `${p!.sku}-variants.csv`, { type: 'text/csv' }))
      return unwrap(api.POST('/products/bulk', { params: { header: idempotencyHeader(intent.get()) }, body: fd as never }))
    },
    onSuccess: (res, csvText) => {
      intent.reset()
      dropSizesLeft(tenantId, productId)
      markJobLive(res.job_id, res.import_id)
      history.add({ import_id: res.import_id, job_id: res.job_id, filename: `${p!.sku}-variants.csv`, size: new Blob([csvText]).size, created_at: new Date().toISOString() })
      void navigate({ to: '/add/bulk', search: { import: res.import_id, job: res.job_id, ...(on ? { on } : {}) } })
    },
    onError: (err) => {
      if (isApiError(err) && err.type === 'IDEMPOTENCY_KEY_REUSED') intent.reset()
    },
  })

  const change = (next: Partial<VariantsState>) => {
    intent.reset()
    setOwn((x) => ({ ...(x ?? s), ...next }))
  }
  const setCommercial = (key: string, patch: Partial<Commercial>) =>
    change({ commercial: { ...s.commercial, [key]: { mrp: '', price: '', identifier: '', ...s.commercial[key], ...patch } } })

  if (q.isPending)
    return (
      <Page>
        <Skeleton className="mb-6 h-8 w-72" />
        <Skeleton className="h-64 rounded-card" />
      </Page>
    )
  if (q.error || !p)
    return (
      <Page>
        <LaCard pad="none">
          <ErrorState error={q.error} title="Couldn’t load this product" onRetry={() => void q.refetch()} />
        </LaCard>
      </Page>
    )
  if (p.parent_product_id)
    return (
      <Page>
        <PageHeader title="Sizes, colours and photos" description={`${p.title} · ${p.sku}`} />
        <Banner tone="attention" title="This product is a variant" action={<Button size="sm" variant="secondary" asChild><Link to="/add/variants" search={{ product: p.parent_product_id, ...(on ? { on } : {}) }}>Open its style</Link></Button>}>
          Sizes and colours are added to the style, not to one of its variants.
        </Banner>
      </Page>
    )

  const validate = async () => {
    setSubmitCount((n) => n + 1)
    let found: Record<string, string> = {}
    if (Object.keys(allErrors).length === 0) {
      setChecking(true)
      try {
        found = variantSkuClashes(rows, await brandCheck.fresh(), ownIds).errors
      } catch {
        // The check is a courtesy: the import still checks every row.
      } finally {
        setChecking(false)
      }
    }
    const keys = Object.keys({ ...found, ...allErrors })
    if (keys.length === 0) return true
    // Errors in rows past the preview would be invisible: open the full list first.
    const hidden = new Set(rows.slice(PREVIEW_ROWS).map((r) => r.key))
    if (keys.some((k) => hidden.has(k.slice(0, k.lastIndexOf('.'))))) setShowAll(true)
    setFocusTick((n) => n + 1)
    return false
  }
  const save = async () => {
    const work = startWork()
    if (await validate()) await work.send(async () => upload.mutate(csv())).catch(() => undefined)
  }
  // Blank variant prices inherit the style's (backend CP14): shown, never copied in.
  const plainMoney = (v: string | null | undefined) => {
    const c = v ? cleanMoney(v) : null
    return c === null ? null : String(Number(c) % 1 ? Number(c).toFixed(2) : Number(c))
  }
  const styleMrp = plainMoney(p.mrp)
  const stylePrice = plainMoney(p.selling_price)
  const csv = () => buildFamilyCsv({ sku: p.sku, title: p.title, category: p.category ?? '' }, s)
  const visible = showAll ? rows : rows.slice(0, PREVIEW_ROWS)
  const first = rows[0]

  return (
    <div className="flex min-h-[calc(100svh-56px)] flex-col">
      <Page className="flex-1">
        <div ref={editorRef} className="contents">
        <PageHeader
          title="Sizes, colours and photos"
          description={
            <>
              <Link to="/products/$productId" params={{ productId: p.id }} className="hover:underline">
                {p.title}
              </Link>{' '}
              · {p.sku}
            </>
          }
          actions={
            upload.isPending ? (
              <StatusChip status="working">Uploading…</StatusChip>
            ) : existingVariants.length && !edited ? (
              <StatusChip status="ready" data-testid="variants-saved">
                {existingVariants.length} {existingVariants.length === 1 ? 'variant' : 'variants'} saved
              </StatusChip>
            ) : (
              <StatusChip status="draft">Not saved yet</StatusChip>
            )
          }
        />
        {existingVariants.length ? (
          <Banner tone="info" className="mb-4">
            This style already has {existingVariants.length} {existingVariants.length === 1 ? 'variant' : 'variants'}. Saving adds the ones you list and updates any with the same SKU; it never removes one.
          </Banner>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-3">
          <TagInput
            id="v-colours"
            label="Colours"
            values={s.colours}
            onChange={(colours) => change({ colours })}
            placeholder="Black, Off white…"
            error={errors.colours}
            check={colourProblem}
            maxLength={MAX_COLOUR + 8}
            submitCount={submitCount}
          />
          <TagInput
            id="v-sizes"
            label="Sizes"
            values={s.sizes}
            onChange={(sizes) => change({ sizes })}
            placeholder="S, M, L…"
            error={errors.sizes}
            check={sizeProblem}
            maxLength={MAX_SIZE + 8}
            submitCount={submitCount}
          />
          <div className="min-w-0">
            <label htmlFor="v-system" className="mb-1.5 block text-small font-bold text-ink">
              Size system
            </label>
            <Select value={s.sizeSystem} onValueChange={(v) => change({ sizeSystem: v })}>
              <SelectTrigger id="v-system" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SIZE_SYSTEMS.map((x) => (
                  <SelectItem key={x.value} value={x.value}>
                    {x.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <LaCard className="mt-4">
          <CardHead title="Which combinations do you make?" action={<span className="hidden text-small text-ink-3 sm:inline">Select a cell to mark it not made</span>} />
          {s.colours.length || s.sizes.length ? (
            <div className="mt-4 overflow-x-auto">
              <div
                className="grid min-w-max items-center gap-1.5"
                style={{ gridTemplateColumns: `100px repeat(${Math.max(s.sizes.length, 1)}, minmax(84px, 1fr))` }}
              >
                <span />
                {(s.sizes.length ? s.sizes : ['—']).map((z) => (
                  <b key={z} className="text-center text-body text-ink">
                    {z}
                  </b>
                ))}
                {(s.colours.length ? s.colours : ['—']).map((c) => (
                  <div key={c} className="contents">
                    <b className="truncate text-body text-ink">{c}</b>
                    {(s.sizes.length ? s.sizes : ['—']).map((z) => {
                      const key = cellKey(s.colours.length ? c : '', s.sizes.length ? z : '')
                      const off = s.unavailable.includes(key)
                      const row = rows.find((r) => r.key === key)
                      return (
                        <VariantCell
                          key={z}
                          unavailable={off}
                          label={`${c} ${z}: ${off ? 'not made' : 'made'}`}
                          onToggle={() => change({ unavailable: off ? s.unavailable.filter((k) => k !== key) : [...s.unavailable, key] })}
                        >
                          {row?.sku.slice(p.sku.length + 1) || row?.sku}
                        </VariantCell>
                      )
                    })}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="mt-3 text-small text-ink-2">Add colours or sizes above to build the matrix.</p>
          )}
          <p className="mt-3 text-small text-ink-3">
            {rows.length} {rows.length === 1 ? 'variant' : 'variants'} will be created. Kuinn never adds one you did not list.
          </p>
          <CellError id="v-matrix-error" error={errors.form} />
        </LaCard>

        {rows.length ? (
          <LaCard pad="none" className="mt-4 overflow-hidden">
            <p className="flex items-center gap-1.5 px-4 pt-3 pb-2 text-caption text-ink-2" data-testid="variant-sku-hint">
              {ID_HINT.variantSku} {brandCheck.failed ? 'Couldn’t check them against your other products now; the save still checks each one.' : 'Each is checked against your other products.'}
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-small" aria-label="Variant prices and barcodes">
                <thead>
                  <tr className="h-[38px] bg-sunken text-left text-caption font-bold text-ink-2">
                    <th className="px-4">Variant SKU</th>
                    <th className="w-[130px] px-2">MRP (incl. tax)</th>
                    <th className="w-[130px] px-2">Price</th>
                    <th className="px-2">Barcode</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((r) => {
                    const c = s.commercial[r.key] ?? { mrp: '', price: '', identifier: '' }
                    return (
                      <tr key={r.key} className="border-t border-line align-top">
                        <td className="px-4 py-2">
                          <span className="mb-1 block text-caption font-semibold text-ink md:hidden">{[r.colour, r.size].filter(Boolean).join(' · ')}</span>
                          <Input
                            id={`sku-${r.sku}`}
                            name={`sku-${r.sku}`}
                            aria-label={`SKU for ${[r.colour, r.size].filter(Boolean).join(' ')}`}
                            value={s.skus[r.key] ?? r.sku}
                            onChange={(e) => change({ skus: { ...s.skus, [r.key]: e.target.value } })}
                            onBlur={() => touch(`${r.key}.sku`)}
                            autoComplete="off"
                            spellCheck={false}
                            autoCapitalize="characters"
                            maxLength={SKU_MAX + 8}
                            aria-invalid={errors[`${r.key}.sku`] ? true : undefined}
                            aria-describedby={`sku-${r.sku}-error`}
                            className="h-9 text-small tabular-nums max-md:h-10"
                          />
                          <CellError id={`sku-${r.sku}-error`} error={errors[`${r.key}.sku`]} />
                          {!errors[`${r.key}.sku`] && clash.notes[`${r.key}.sku`] ? (
                            <p className="pt-1 text-caption text-ink-2" data-testid={`sku-note-${r.key}`}>
                              {clash.notes[`${r.key}.sku`]}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-2 py-2">
                          <MoneyInput id={`mrp-${r.sku}`} label={`MRP for ${r.sku}`} value={c.mrp} onChange={(v) => setCommercial(r.key, { mrp: v })} onBlur={() => touch(`${r.key}.mrp`)} error={errors[`${r.key}.mrp`]} placeholder={styleMrp ?? undefined} />
                        </td>
                        <td className="px-2 py-2">
                          <MoneyInput id={`price-${r.sku}`} label={`Price for ${r.sku}`} value={c.price} onChange={(v) => setCommercial(r.key, { price: v })} onBlur={() => touch(`${r.key}.price`)} error={errors[`${r.key}.price`]} placeholder={stylePrice ?? undefined} />
                        </td>
                        <td className="px-2 py-2">
                          <Input
                            id={`gtin-${r.sku}`}
                            name={`gtin-${r.sku}`}
                            aria-label={`Barcode for ${r.sku}`}
                            placeholder={s.exempt ? 'Blank: exempt' : s.noBarcodes ? 'Blank: no barcode' : 'EAN, UPC or GTIN'}
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            maxLength={GTIN_MAX + 10}
                            value={c.identifier}
                            {...filterInput({ onChange: (e) => setCommercial(r.key, { identifier: e.target.value }) }, digitsOnly)}
                            onBlur={() => touch(`${r.key}.identifier`)}
                            aria-invalid={errors[`${r.key}.identifier`] ? true : undefined}
                            aria-describedby={`gtin-${r.sku}-error`}
                            className="h-9 text-small tabular-nums max-md:h-10"
                          />
                          <CellError id={`gtin-${r.sku}-error`} error={errors[`${r.key}.identifier`]} />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="border-t border-line px-4 py-3 text-caption text-ink-3" data-testid="variants-price-hint">
              {styleMrp || stylePrice
                ? `Leave MRP or price blank to use the style’s (${[styleMrp ? `${formatMoney(styleMrp)} MRP` : null, stylePrice ? `${formatMoney(stylePrice)} price` : null].filter(Boolean).join(', ')}). Fill a cell only when that variant costs differently.`
                : 'This style has no price yet. Add one in its details, or fill each variant.'}
            </p>
            <div className="flex flex-col gap-2 border-t border-line px-4 py-3" data-testid="variants-barcodes">
              <p className="text-small font-bold text-ink">
                Barcodes
                {amazon ? <RequiredMark text="Needed for Amazon" /> : null}
              </p>
              <BarcodeChoice
                id="v-barcode"
                testId="variants"
                level="style"
                label="Barcodes"
                amazon={amazon}
                none={!!s.noBarcodes}
                exempt={s.exempt}
                onChange={({ none, exempt }) => change({ noBarcodes: none, exempt })}
                describedBy="v-exempt-hint"
              />
              <p id="v-exempt-hint" className="text-caption text-ink-3">
                {barcodeHint({ none: !!s.noBarcodes, exempt: s.exempt, style: true, amazon })}
              </p>
              {amazon ? <GtinExemptionHelp testId="variants-exemption-help" /> : null}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2.5">
              {rows.length > PREVIEW_ROWS ? (
                <Button variant="ghost" size="sm" onClick={() => setShowAll((v) => !v)}>
                  {showAll ? 'Show fewer' : `${rows.length - PREVIEW_ROWS} more variants`}
                </Button>
              ) : (
                <span />
              )}
              <Button
                variant="secondary"
                size="sm"
                disabled={!first}
                onClick={() => {
                  if (!first) return
                  const src = s.commercial[first.key] ?? { mrp: '', price: '', identifier: '' }
                  // Identifiers are unique per variant, so only the prices are copied.
                  const commercial = { ...s.commercial }
                  for (const r of rows) commercial[r.key] = { identifier: commercial[r.key]?.identifier ?? '', mrp: src.mrp, price: src.price }
                  change({ commercial })
                }}
              >
                Apply first row’s prices to all
              </Button>
            </div>
          </LaCard>
        ) : null}

        <div className="mt-4 grid gap-4 lg:grid-cols-[1.6fr_1fr]">
          {imagesLive ? (
            <>
              <ImagesCard product={p} canUpload />
              <SizeChartCard productId={p.id} canUpload />
            </>
          ) : (
            <LaCard className="lg:col-span-2">
              <CardHead title="Photos" />
              <p className="mt-2 text-small text-ink-2">Photo upload is not available on this server yet.</p>
            </LaCard>
          )}
        </div>

        {upload.error ? (
          <Banner tone="danger" role="alert" className="mt-4" title="Couldn’t save the variants">
            {isApiError(upload.error) && upload.error.type === 'IMPORT_FAILED'
              ? (upload.error.errorReport?.errors ?? []).map((x) => x.message).join(' ') || upload.error.message
              : describeError(upload.error)}
            {isApiError(upload.error) ? <ReferenceId id={upload.error.correlationId} className="mt-1" /> : null}
          </Banner>
        ) : null}
        </div>
      </Page>
      <FooterBar status="Saved as a spreadsheet upload you check first.">
        <Button variant="ghost" asChild>
          <Link to="/products/$productId" params={{ productId: p.id }}>
            Skip for now
          </Link>
        </Button>
        <Button variant="secondary" disabled={checking} onClick={() => void validate().then((ok) => ok && download(`${p.sku}-variants.csv`, csv()))} data-testid="variants-download">
          <Icon name="download" size={16} />
          Download spreadsheet
        </Button>
        <Button disabled={upload.isPending || checking} onClick={() => void save()} data-testid="variants-save">
          {upload.isPending || checking ? <Spinner data-icon="inline-start" /> : null}
          Save {rows.length || ''} {rows.length === 1 ? 'variant' : 'variants'}
        </Button>
      </FooterBar>
    </div>
  )
}
