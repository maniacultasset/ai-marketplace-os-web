/**
 * The SKU field of the add form (client feedback 11 Nov, item 3): the seller's own SKU, checked a
 * moment after typing stops (never on every key), with "Make one for me" for a seller who has
 * none. See ./sku-check.ts for the contract and the states.
 */
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { api, unwrap } from '@/api/client'
import { Icon } from '@/components/la'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { TextField } from '@/features/products/intake-fields'
import { SKU_MAX } from '@/features/products/schema'
import { useKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { SKU_CHECK_DELAY_MS, SKU_HINT, skuState, takenMessage, type SkuState } from './sku-check'
import { useMakeSku, type SkuMaker } from './use-make-sku'

/** What the box knows about the SKU in it. */
export interface SkuCheck {
  sku: string
  kind: SkuState['kind']
  /** Why it cannot be used: another product has it. */
  taken?: string
}

export function SkuField({
  id,
  value,
  onChange,
  onBlur,
  error,
  submitCount,
  category,
  brandName,
  required = true,
  ours = false,
  maker: shared,
  onCheck,
  className,
}: {
  id: string
  value: string
  onChange: (sku: string) => void
  onBlur?: () => void
  error?: string
  submitCount?: number
  /** The category picked so far: the made SKU carries its short code. */
  category?: string
  /** The product's own brand name, when it has one (else the store's name is used). */
  brandName?: string
  /** The mark beside the label; a string replaces "Required". */
  required?: boolean | string
  /** The product that has this SKU is the one on this form: it is not taken. */
  ours?: boolean
  /** The form's own maker, so its Next and this button never make two. */
  maker?: SkuMaker
  /** Told what the check says, so the form does not go on with a taken SKU. */
  onCheck?: (check: SkuCheck) => void
  className?: string
}) {
  const keys = useKeys()
  const own = useMakeSku({ category, brandName })
  const maker = shared ?? own
  const [settled, setSettled] = useState(value)

  useEffect(() => {
    const t = setTimeout(() => setSettled(value), SKU_CHECK_DELAY_MS)
    return () => clearTimeout(t)
  }, [value])

  const sku = settled.trim()
  const check = useQuery({
    queryKey: [...keys.all(), 'skus', 'availability', sku] as const,
    queryFn: () => unwrap(api.GET('/skus/availability', { params: { query: { sku } } })),
    enabled: !ours && sku !== '' && skuState(sku, sku, null).kind !== 'invalid',
    staleTime: 15_000,
    retry: false,
  })
  const state = ours ? ({ kind: 'idle' } as const) : skuState(value, settled, check.isError ? null : check.data)

  const make = async () => {
    const made = await maker.make()
    if (!made) return
    onChange(made)
    setSettled(made)
  }

  const v = value.trim()
  const taken = state.kind === 'taken' ? takenMessage(v, { title: state.title, is_variant: state.isVariant, deleted: state.deleted }) : undefined
  useEffect(() => onCheck?.({ sku: v, kind: state.kind, taken }), [onCheck, v, state.kind, taken])

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <TextField
        id={id}
        label="SKU"
        required={required}
        value={value}
        onChange={onChange}
        onBlur={onBlur}
        error={error ?? taken}
        hint={SKU_HINT}
        submitCount={submitCount}
        maxLength={SKU_MAX + 8}
        code
      />
      <div className="flex min-h-[30px] flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="flex min-w-0 items-center gap-1.5 text-caption text-ink-2" role="status" aria-live="polite" data-testid="sku-check" data-state={state.kind}>
          {state.kind === 'checking' ? (
            <>
              <Spinner className="size-3.5" aria-hidden />
              Checking this SKU
            </>
          ) : state.kind === 'free' ? (
            <>
              <Icon name="check" size={14} className="text-success" aria-hidden />
              Free to use in this brand
            </>
          ) : state.kind === 'taken' && state.productId ? (
            <Link to="/products/$productId" params={{ productId: state.productId }} className="focus-ring rounded font-semibold text-ink underline">
              Open the product that uses it
            </Link>
          ) : state.kind === 'unknown' ? (
            'Couldn’t check it now. It is checked again when you save.'
          ) : null}
        </p>
        {maker.canMake ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => void make()} disabled={maker.making} data-testid="sku-make">
            {maker.making ? <Spinner data-icon="inline-start" /> : <Icon name="spark" size={14} aria-hidden />}
            Make one for me
          </Button>
        ) : null}
      </div>
      {maker.error ? (
        <p className="text-caption text-danger" role="alert" data-testid="sku-make-error">
          {maker.error}
        </p>
      ) : null}
    </div>
  )
}
