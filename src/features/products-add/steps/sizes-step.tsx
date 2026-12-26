/** "Which sizes do you sell?" One size here; more sizes and colours have a page of their own once the product is saved. */
import { Button } from '@/components/ui/button'
import { BarcodeField } from '@/features/products/barcode-field'
import { SizeChartEditor } from '@/features/products/intake-fields'
import { sizeChartCount } from '@/features/products/intake-model'
import { sizeProfileFor } from '@/features/products/size-profile'
import { StepGroup, type StepForm } from './step-form'

export function SizesStep({ f, onMoreSizes, cannotSave }: { f: StepForm; /** Saves the product, then opens the page for sizes and colours. */ onMoreSizes: () => void; cannotSave: boolean }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        {f.facts.home ? null : (
          <p>
            <span className="inline-flex min-h-11 items-center rounded-control border border-brand bg-brand-bg px-4 text-body font-semibold text-brand-ink" data-testid="one-size">
              One size
            </span>
          </p>
        )}
        <p className="text-small text-ink-2">
          More than one size or colour?{' '}
          <Button type="button" variant="link" size="sm" className="min-h-11 align-baseline sm:min-h-0" onClick={onMoreSizes} disabled={cannotSave} data-testid="more-sizes">
            Save and add them
          </Button>
        </p>
      </div>
      <BarcodeField
        id="g-barcode"
        ask
        source={null}
        quiet
        amazon={f.listOn.includes('amazon')}
        value={f.values.barcode}
        onChange={(barcode) => f.set({ barcode })}
        onBlur={() => f.touch('barcode')}
        error={f.errors.barcode}
        submitCount={f.submitCount}
      />
      <StepGroup f={f} id="size-chart" title="Size chart" text={f.facts.home ? '(optional)' : 'Now or later. It is needed before you approve.'} open={sizeChartCount(f.values.sizeChart) > 0} errorKeys={['size_chart']}>
        <div className="flex flex-col gap-3">
          <SizeChartEditor id="g-size" value={f.values.sizeChart} onChange={(sizeChart) => f.set({ sizeChart })} errors={f.errors} onBlur={f.touch} profile={sizeProfileFor(f.values.category, f.requirements)} />
          <p className="text-caption text-ink-2">Have a photo of the chart? Add it with the photos. Once the product is saved, Kuinn reads the sizes from it and you check them.</p>
        </div>
      </StepGroup>
    </div>
  )
}
