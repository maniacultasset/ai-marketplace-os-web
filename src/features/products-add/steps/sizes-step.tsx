/**
 * "Which sizes do you sell?" Tap them, or leave "One size". A tap needs no measurements: the size chart is
 * apart, and can wait. Colours, and a price per size, have a page of their own once the product is saved.
 */
import { useState, type MouseEvent } from 'react'
import { LaField } from '@/components/la'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { foldSize } from '@/features/analytics-images/images/photo-views'
import { BarcodeChoice, BarcodeField } from '@/features/products/barcode-field'
import { GtinExemptionHelp } from '@/features/products/gtin-exemption'
import { SizeChartEditor } from '@/features/products/intake-fields'
import { sizeChartCount } from '@/features/products/intake-model'
import { sizeProfileFor } from '@/features/products/size-profile'
import { digitsOnly, filterInput } from '@/lib/validation'
import { cn } from '@/lib/utils'
import { addSize, chartSizes, giveBarcodeTo, looseBarcode, sizeDetailAt, sizesOf, toggleSize } from '../sizes-model'
import { GTIN_MAX, MAX_SIZE, sizeProblem } from '../variants-model'
import { StepGroup, type StepForm } from './step-form'

export interface OtherSize {
  text: string
  onText: (text: string) => void
}

export function SizesStep({
  f,
  other,
  onMoreSizes,
  cannotSave,
}: {
  f: StepForm
  /** The size being typed: Next takes it along. */
  other: OtherSize
  /** Saves the product, then opens the page for sizes and colours. */
  onMoreSizes: (e: MouseEvent) => void
  cannotSave: boolean
}) {
  const { values: v } = f
  const profile = sizeProfileFor(v.category, f.requirements)
  const picked = sizesOf(v)
  /** Sizes of the chart that were ticked once: an unticked one is not ticked again. */
  const [seen, setSeen] = useState(() => chartSizes(v.sizeChart))
  const fromChart = (chart: typeof v.sizeChart): Partial<typeof v> => {
    const added = chartSizes(chart).filter((z) => !seen.some((s) => foldSize(s) === foldSize(z)))
    if (!added.length || f.facts.home) return {}
    setSeen([...seen, ...added])
    return { sizes: added.reduce((s, z) => addSize(s, z, profile), v.sizes) }
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        {f.facts.home ? null : <SizeTaps f={f} picked={picked} other={other} />}
        <p className="text-small text-ink-2">
          {f.facts.home ? 'More than one size or colour?' : 'More colours, or a price for each size?'}{' '}
          <Button type="button" variant="link" size="sm" className="min-h-11 align-baseline sm:min-h-0" onClick={onMoreSizes} disabled={cannotSave} data-testid="more-sizes">
            Save and add them
          </Button>
        </p>
      </div>
      {picked.length ? (
        <SizeBarcodes f={f} picked={picked} />
      ) : (
        <BarcodeField
          id="g-barcode"
          ask
          source={null}
          quiet
          amazon={f.listOn.includes('amazon')}
          value={v.barcode}
          onChange={(barcode) => f.set({ barcode })}
          onBlur={() => f.touch('barcode')}
          error={f.errors.barcode}
          submitCount={f.submitCount}
        />
      )}
      <StepGroup f={f} id="size-chart" title="Size chart" text={f.facts.home ? '(optional)' : 'Now or later. It is needed before you approve.'} open={sizeChartCount(v.sizeChart) > 0} errorKeys={['size_chart']}>
        <div className="flex flex-col gap-3">
          <SizeChartEditor
            id="g-size"
            value={v.sizeChart}
            // A tapped row is a whole size at once; one that is typed counts when its box is left.
            onChange={(sizeChart) => f.set({ sizeChart, ...(sizeChart.rows.length > v.sizeChart.rows.length ? fromChart(sizeChart) : {}) })}
            errors={f.errors}
            onBlur={(key) => {
              f.touch(key)
              if (!key.endsWith('.size')) return
              const patch = fromChart(v.sizeChart)
              if (patch.sizes) f.set(patch)
            }}
            profile={profile}
          />
          <p className="text-caption text-ink-2">Have a photo of the chart? Add it with the photos. Once the product is saved, Kuinn reads the sizes from it and you check them.</p>
        </div>
      </StepGroup>
    </div>
  )
}

const TAP = 'inline-flex min-h-11 min-w-11 items-center justify-center rounded-control border px-4 text-body focus-ring transition-[color,background-color,border-color] duration-150 motion-reduce:transition-none disabled:opacity-60'
const ON = 'border-brand bg-brand-bg font-semibold text-brand-ink'
const OFF = 'border-line-strong bg-surface text-ink hover:border-edge-hover'

function Tap({ on, wrong, onClick, testId, children }: { on: boolean; wrong?: boolean; onClick: () => void; testId?: string; children: string }) {
  return (
    <button type="button" aria-pressed={on} aria-invalid={wrong || undefined} className={cn(TAP, on ? ON : OFF)} onClick={onClick} data-testid={testId}>
      {children}
    </button>
  )
}

function SizeTaps({ f, picked, other }: { f: StepForm; picked: readonly string[]; other: OtherSize }) {
  const { values: v } = f
  const profile = sizeProfileFor(v.category, f.requirements)
  const own = picked.filter((z) => !profile.sizes.some((p) => foldSize(p) === foldSize(z)))
  const has = (z: string) => picked.some((p) => foldSize(p) === foldSize(z))
  const error = f.errors.sizes ?? f.errors['sizes.sku']
  const [typing, setTyping] = useState(other.text !== '')
  const [left, setLeft] = useState(false)
  const problem = other.text.trim() ? sizeProblem(other.text) : null
  const add = () => {
    setLeft(true)
    if (!other.text.trim() || problem) return
    f.set({ sizes: addSize(v.sizes, other.text, profile) })
    other.onText('')
    setLeft(false)
  }
  const extra = sizeDetailAt(v)
  return (
    <LaField label="Sizes" htmlFor="g-sizes" error={error} submitCount={f.submitCount}>
      <div className="flex flex-col gap-3">
        <div id="g-sizes" role="group" aria-label="Sizes" className="flex flex-wrap gap-2" data-testid="size-taps">
          <Tap on={!picked.length} wrong={!!error} onClick={() => f.set({ sizes: { ...v.sizes, picked: [], again: [] } })} testId="one-size">
            One size
          </Tap>
          {[...profile.sizes, ...own].map((z) => (
            <Tap key={z} on={has(z)} onClick={() => f.set({ sizes: toggleSize(v.sizes, z, profile) })}>
              {z}
            </Tap>
          ))}
          {typing ? null : (
            <button type="button" className={cn(TAP, OFF, 'border-dashed')} onClick={() => setTyping(true)} data-testid="other-size">
              Other size
            </button>
          )}
        </div>
        {typing ? (
          <LaField label="Other size" htmlFor="g-other-size" error={(left || f.submitCount > 0) && problem ? problem : undefined} submitCount={f.submitCount}>
            <div className="flex gap-2">
              <Input
                id="g-other-size"
                name="g-other-size"
                value={other.text}
                autoFocus
                autoComplete="off"
                maxLength={MAX_SIZE + 8}
                enterKeyHint="done"
                placeholder="For example 46"
                className="min-w-0 flex-1"
                onChange={(e) => other.onText(e.target.value)}
                onBlur={add}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
                  e.preventDefault()
                  add()
                }}
                aria-invalid={(left || f.submitCount > 0) && problem ? true : undefined}
              />
              <Button type="button" variant="secondary" onClick={add}>
                Add
              </Button>
            </div>
          </LaField>
        ) : null}
        {extra >= 0 ? (
          <Wrong text={f.errors['sizes.extra'] ?? 'Remove the extra detail “Size”. Each size is its own now.'}>
            <Button type="button" variant="secondary" size="sm" className="min-h-11" aria-invalid={f.errors['sizes.extra'] ? true : undefined} onClick={() => f.onExtra(v.extra.filter((_, i) => i !== extra), v.extra.map((_, i) => i))}>
              Remove that detail
            </Button>
          </Wrong>
        ) : null}
      </div>
    </LaField>
  )
}

/** Something to settle before the save, with its answer right under it. */
function Wrong({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-control border border-line-strong bg-sunken p-3" role="status">
      <p className="text-small font-semibold text-ink">{text}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  )
}

/** "Do you have barcodes?" One box for each size. */
function SizeBarcodes({ f, picked }: { f: StepForm; picked: readonly string[] }) {
  const { values: v } = f
  const loose = looseBarcode(v)
  const isNone = v.barcode.none || v.barcode.exempt
  const [said, setSaid] = useState(() => loose !== '' || picked.some((z) => (v.sizes.barcodes[z] ?? '').trim() !== ''))
  const amazon = f.listOn.includes('amazon')
  const put = (size: string, code: string) => f.set({ sizes: { ...v.sizes, barcodes: { ...v.sizes.barcodes, [size]: code } } })
  const give = (size: string | null) => {
    setSaid(true)
    f.set(giveBarcodeTo(v, size))
  }
  return (
    <LaField label="Do you have barcodes?" htmlFor="g-barcodes-choice">
      <div className="flex flex-col gap-3">
        <BarcodeChoice
          id="g-barcodes"
          label="Do you have barcodes?"
          amazon={amazon}
          ask={{ said, onSaid: () => setSaid(true) }}
          none={v.barcode.none}
          exempt={v.barcode.exempt}
          onChange={({ none, exempt }) => f.set({ barcode: { ...v.barcode, none, exempt } })}
        />
        {loose ? (
          <Wrong text={`Which size has the barcode ${loose}?`}>
            <div className="contents" data-testid="barcode-for">
              {picked.map((z, i) => (
                <Tap key={z} on={false} wrong={i === 0 && !!f.errors['sizes.barcode']} onClick={() => give(z)}>
                  {z}
                </Tap>
              ))}
              <Tap on={false} onClick={() => give(null)}>
                None of these
              </Tap>
            </div>
          </Wrong>
        ) : null}
        {said && !isNone ? (
          <div className="grid gap-x-4 gap-y-3 @sm:grid-cols-2">
            {picked.map((z) => {
              const key = `sizes.barcodes.${z}`
              const id = `g-barcode-${foldSize(z).replace(/[^a-z0-9]+/g, '-')}`
              return (
                <LaField key={z} label={`Barcode for ${z}`} htmlFor={id} error={f.errors[key]} submitCount={f.submitCount}>
                  <Input
                    id={id}
                    name={id}
                    value={v.sizes.barcodes[z] ?? ''}
                    inputMode="numeric"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={GTIN_MAX + 6}
                    placeholder="8 to 14 digits"
                    className="font-mono tabular-nums"
                    {...filterInput({ onChange: (e) => put(z, e.target.value) }, digitsOnly)}
                    onBlur={() => f.touch(key)}
                    aria-invalid={f.errors[key] ? true : undefined}
                  />
                </LaField>
              )
            })}
          </div>
        ) : null}
        {amazon && isNone ? <GtinExemptionHelp testId="g-barcodes-exemption-help" /> : null}
      </div>
    </LaField>
  )
}
