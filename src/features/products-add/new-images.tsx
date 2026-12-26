/**
 * Images for a product that is not saved yet (guided form, "Images" section).
 *
 * SI12: Front (needed to list, not to save), Back, Close-up and Size chart are tiles, each its own drop zone that
 * sends its slot and role; other photos sit under "More photos", collapsed. Feedback 7: with the
 * category's checklist, the tiles and their levels (required, recommended, optional) come from it.
 *
 * The Front image goes straight to the store under a minted product id (`stageImageForNewProduct`)
 * and is attached in the same POST /products. Other images wait in the browser and upload right
 * after the save (`uploadImage`), because the backend can attach only one image before the
 * product exists. Files are never kept in the draft, and the section says so.
 *
 * A file that is not added never takes a tile: a line under the tiles names it and says why.
 */
import { Fragment, useState } from 'react'
import { useDropzone, type FileRejection } from 'react-dropzone'
import { Banner, Icon, Segmented } from '@/components/la'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Spinner } from '@/components/ui/spinner'
import {
  IMAGE_CONTENT_TYPES,
  IMAGE_FILES_LINE,
  imageLabel,
  MAX_IMAGE_BYTES,
  photoSlotOf,
  SLOT_LABEL,
  type ImageRole,
  type ImageSlot,
  type PhotoSlotDef,
} from '@/features/analytics-images/images/report'
import { FAILED_BELOW, PhotoChecklistNote, PhotoSlotGrid, PhotoSlotRowCaption, PhotoTile, REFUSED_BELOW, type TileState } from '@/features/analytics-images/images/photo-slots'
import {
  extraViews,
  fromChecklist,
  moreSubtitle,
  neededForApproval,
  newProductGaps,
  recommendedGaps,
  requirementFor,
  tilesFor,
  viewNeededBy,
  type PhotoViewRule,
} from '@/features/analytics-images/images/photo-views'
import { neededForText } from '@/features/products/needs'
import type { Schema } from '@/api/types'
import { filledViews, holdsOne, leftOutLines, photoErrorText, photoRulesText, samePlace, type LeftOutFile, type PendingImage, type PendingStage } from './new-images-model'
import { cn } from '@/lib/utils'

type Marketplace = Schema<'Marketplace'>

/** "More photos" for a new product. Packaging label stays on the Media tab. */
const MORE_NEW: readonly ImageSlot[] = ['secondary', 'lifestyle']

export function NewProductImages({
  images,
  onAdd,
  onRemove,
  onRetry,
  leftOut = [],
  checking = false,
  error,
  locked,
  views,
  sellOn,
  hasChart = false,
}: {
  images: readonly PendingImage[]
  onAdd: (files: File[], slot: ImageSlot, role?: ImageRole | null) => void
  onRemove: (localId: string) => void
  onRetry: (localId: string) => void
  /** Files that were chosen and not added, with why. */
  leftOut?: readonly LeftOutFile[]
  /** Chosen files are being read, before they show in their place. */
  checking?: boolean
  error?: string
  /** Saving: no changes until it is done. */
  locked?: boolean
  /** Feedback 7: the category's photo checklist (`GET /catalog/requirements`); empty keeps the four fixed tiles. */
  views?: readonly PhotoViewRule[]
  /** The ticked marketplaces, so a view takes their strictest level. */
  sellOn?: readonly Marketplace[]
  /** Feedback 8: the seller typed a size chart, which meets the size chart view. */
  hasChart?: boolean
}) {
  const checklist = fromChecklist(views)
  const tiles = tilesFor(views, { isVariant: false, sellOn })
  const gaps = newProductGaps(views, filledViews(images), { hasChart, sellOn })
  const extraLevels = extraViews(views, sellOn, filledViews(images))
  const [moreSlot, setMoreSlot] = useState<ImageSlot>('secondary')
  const extras = images.filter((i) => photoSlotOf(i.slot, i.role) === null)
  const [moreOpen, setMoreOpen] = useState(extras.length > 0)

  const dz = useDropzone({
    onDrop: (files: File[], rejected: FileRejection[]) => {
      const all = [...files, ...rejected.map((r) => r.file)]
      if (all.length) onAdd(all, moreSlot, null)
    },
    multiple: true,
    accept: Object.fromEntries(IMAGE_CONTENT_TYPES.map((t) => [t, []])),
    maxSize: MAX_IMAGE_BYTES,
    disabled: locked,
  })

  /** The photo in a tile: the last one chosen for it. */
  const inTile = (id: string) => [...images].reverse().find((i) => photoSlotOf(i.slot, i.role) === id)
  const leftFor = (def: PhotoSlotDef) => leftOut.filter((f) => samePlace(f, def))
  const leftExtras = leftOut.filter((f) => !holdsOne(f))

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <p className="text-body text-ink-2">
          {checklist ? 'The photos this category needs, so Kuinn reads each one the same way.' : 'The same four photos for every product, so Kuinn reads each one the same way.'}
        </p>
      </div>
      <PhotoSlotGrid>
        {tiles.map((def) => {
          const img = inTile(def.id)
          const typedChart = !img && def.id === 'size_chart' && hasChart
          return (
            <Fragment key={def.id}>
              {def.id === 'back' && !checklist ? <PhotoSlotRowCaption /> : null}
              <PhotoTile
              def={def}
              large={def.id === 'front'}
              state={img ? tileState(img) : leftFor(def).length ? { filled: false, status: REFUSED_BELOW, tone: 'bad' } : typedChart ? { filled: false, satisfied: true, status: 'Chart entered', tone: 'ok' } : { filled: false }}
              onFiles={(files) => onAdd(files, def.slot, def.role)}
              onRemove={img && img.stage.kind !== 'uploading' ? () => onRemove(img.localId) : undefined}
              disabled={locked}
              showLevel={checklist}
              neededText={neededForText(viewNeededBy(def.id, views, sellOn ?? [])) ?? null}
              />
            </Fragment>
          )
        })}
      </PhotoSlotGrid>
      {checklist ? <PhotoChecklistNote needed={neededForApproval(gaps)} recommended={recommendedGaps(gaps)} rows={(views ?? []).map((v) => ({ ...v, requirement: requirementFor(v, sellOn) }))} requiredWord="Needed before approval" /> : null}
      <p role="status" className="sr-only">
        {checking ? 'Reading the photo' : ''}
      </p>
      {tiles.map((def) => {
        const img = inTile(def.id)
        const failed = img?.stage.kind === 'failed' ? img.stage : null
        const left = leftOutLines(leftFor(def))
        return failed || left.length ? (
          <div key={def.id} className="-mt-2 flex flex-col gap-1 text-caption text-danger" role="alert" data-testid={`photo-problem-${def.id}`}>
            {left.map((line) => (
              <p key={line} className="[overflow-wrap:anywhere]">
                {def.label}: {line}
              </p>
            ))}
            {failed ? (
              <p className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {def.label}: {photoErrorText(failed.error)}
                </span>
                <Button type="button" variant="ghost" size="xs" onClick={() => onRetry(img!.localId)} disabled={locked}>
                  <Icon name="refresh" size={12} />
                  Try again
                </Button>
              </p>
            ) : null}
          </div>
        ) : null
      })}

      {error ? <Banner tone="danger" role="alert">{error}</Banner> : null}

      <Collapsible open={moreOpen} onOpenChange={setMoreOpen} className="rounded-card border border-line bg-surface">
        <CollapsibleTrigger asChild>
          <button type="button" className="focus-ring flex w-full items-center justify-between gap-3 rounded-card px-4 py-3 text-left" data-testid="more-photos-toggle">
            <span className="flex min-w-0 flex-col">
              <span className="text-small font-bold text-ink">More photos</span>
              <span className="text-caption text-ink-3">{extras.length ? `${extras.length} added` : moreSubtitle(extraLevels, 'Lifestyle and other angles. Optional.')}</span>
            </span>
            <Icon name="chev" size={16} className={cn('shrink-0 text-ink-2 motion-safe:transition-transform motion-safe:duration-150', moreOpen && 'rotate-180')} />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="flex flex-col gap-3 border-t border-line px-4 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-small font-bold text-ink">Add as</span>
              <Segmented label="Photo type" value={moreSlot} onChange={setMoreSlot} options={MORE_NEW.map((s) => ({ value: s, label: SLOT_LABEL[s] }))} />
            </div>
            <div
              {...dz.getRootProps({
                className: cn(
                  'focus-ring group flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-card border-[1.5px] border-dashed border-line-strong bg-field px-4 py-5 text-center shadow-inset-sm',
                  'transition-[border-color,background-color] duration-150 hover:border-edge-hover',
                  dz.isDragActive && 'border-brand bg-brand-bg',
                  locked && 'cursor-not-allowed opacity-60',
                ),
                'aria-label': `Add ${SLOT_LABEL[moreSlot].toLowerCase()} photos`,
              })}
              data-testid="new-image-dropzone"
            >
              <input {...dz.getInputProps({ 'aria-label': 'Photo files' })} />
              <p className="text-body font-semibold text-ink">
                {dz.isDragActive ? `Drop to add as ${SLOT_LABEL[moreSlot].toLowerCase()}` : (
                  <>
                    Drop photos here, or <span className="text-brand">choose</span>
                  </>
                )}
              </p>
              <p className="text-caption text-ink-3">{IMAGE_FILES_LINE}</p>
            </div>
            {leftExtras.length ? (
              <div role="alert" className="flex flex-col gap-1 text-caption text-danger" data-testid="photo-problem-more">
                {leftOutLines(leftExtras).map((line) => (
                  <p key={line} className="[overflow-wrap:anywhere]">
                    {line}
                  </p>
                ))}
              </div>
            ) : null}
            {extras.length ? (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="More photos chosen" data-testid="new-images">
                {extras.map((img) => (
                  <PendingTile key={img.localId} img={img} locked={locked} onRemove={() => onRemove(img.localId)} onRetry={() => onRetry(img.localId)} />
                ))}
              </ul>
            ) : null}
          </div>
        </CollapsibleContent>
      </Collapsible>

      <p className="flex items-start gap-1.5 text-caption text-ink-3">
        <Icon name="info" size={14} className="mt-[calc((1lh-14px)/2)] shrink-0" />
        <span data-testid="photo-rules">{photoRulesText(sellOn ?? [])} Photos are not kept in the draft: if you leave before saving, add them again.</span>
      </p>
    </div>
  )
}

function tileState(img: PendingImage): TileState {
  const st = stageText(img.stage)
  return { filled: true, previewUrl: img.previewUrl, status: img.stage.kind === 'failed' ? FAILED_BELOW : st.text, tone: st.tone }
}

function stageText(s: PendingStage): { text: string; tone: 'muted' | 'ok' | 'busy' | 'bad' } {
  switch (s.kind) {
    case 'staging':
      return { text: 'Uploading…', tone: 'busy' }
    case 'staged':
      return { text: 'Ready', tone: 'ok' }
    case 'queued':
      return { text: 'Uploads when you save', tone: 'muted' }
    case 'uploading':
      return { text: 'Uploading…', tone: 'busy' }
    case 'done':
      return { text: 'Uploaded', tone: 'ok' }
    case 'failed':
      return { text: photoErrorText(s.error), tone: 'bad' }
  }
}

function PendingTile({ img, locked, onRemove, onRetry }: { img: PendingImage; locked?: boolean; onRemove: () => void; onRetry: () => void }) {
  const st = stageText(img.stage)
  const [loaded, setLoaded] = useState(false)
  return (
    <li className="flex min-w-0 flex-col overflow-hidden rounded-card border border-line bg-surface shadow-raised-sm" data-stage={img.stage.kind} data-slot={img.slot}>
      <div className="relative aspect-square bg-sunken">
        <img
          src={img.previewUrl}
          alt=""
          onLoad={() => setLoaded(true)}
          onError={() => setLoaded(true)}
          className={cn('size-full object-cover transition-opacity duration-200 motion-reduce:transition-none', loaded ? 'opacity-100' : 'opacity-0')}
        />
        <span className="absolute top-2 left-2 rounded-full bg-surface/95 px-2 py-0.5 text-caption font-semibold text-ink shadow-raised-sm">
          {imageLabel(img.slot, img.role)}
        </span>
        <Button
          type="button"
          variant="secondary"
          size="icon-sm"
          className="absolute top-2 right-2"
          aria-label={`Remove ${img.file.name}`}
          disabled={locked || img.stage.kind === 'uploading'}
          onClick={onRemove}
        >
          <Icon name="x" size={16} />
        </Button>
      </div>
      <div className="flex min-w-0 flex-col gap-0.5 px-3 py-2">
        <p className="truncate text-small font-semibold text-ink" title={img.file.name}>
          {img.file.name}
        </p>
        <p
          className={cn(
            'flex min-w-0 items-center gap-1.5 text-caption',
            st.tone === 'ok' ? 'text-success-ink' : st.tone === 'bad' ? 'text-danger' : 'text-ink-2',
          )}
          role={st.tone === 'bad' ? 'alert' : 'status'}
        >
          {st.tone === 'busy' ? <Spinner className="size-3" aria-hidden /> : st.tone === 'ok' ? <Icon name="check" size={12} /> : null}
          <span className={st.tone === 'bad' ? 'min-w-0 [overflow-wrap:anywhere]' : 'line-clamp-2'}>{st.text}</span>
        </p>
        {img.stage.kind === 'failed' ? (
          <Button type="button" variant="ghost" size="xs" className="-ml-2 self-start" onClick={onRetry} disabled={locked}>
            <Icon name="refresh" size={12} />
            Try again
          </Button>
        ) : null}
      </div>
    </li>
  )
}
