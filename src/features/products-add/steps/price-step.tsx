import { MoneyField } from '@/features/products/intake-fields'
import { discountPercent } from '@/features/products/intake-model'
import type { StepForm } from './step-form'

export function PriceStep({ f }: { f: StepForm }) {
  const off = discountPercent(f.values.sellingPrice, f.values.mrp)
  return (
    <div className="flex flex-col gap-4">
      <MoneyField id="g-mrp" label="MRP" value={f.values.mrp} onChange={(mrp) => f.set({ mrp })} onBlur={() => f.touch('mrp')} error={f.errors.mrp} source={null} quiet submitCount={f.submitCount} />
      <MoneyField
        id="g-selling_price"
        label="Selling price"
        value={f.values.sellingPrice}
        onChange={(sellingPrice) => f.set({ sellingPrice })}
        onBlur={() => f.touch('selling_price')}
        error={f.errors.selling_price}
        source={null}
        quiet
        submitCount={f.submitCount}
      />
      <p className="min-h-[1lh] text-small text-ink-2" role="status" data-testid="price-off">
        {off ? `Shoppers see ${off}% off.` : null}
      </p>
    </div>
  )
}
