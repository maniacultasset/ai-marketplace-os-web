/** What every screen of the add form gets from ../guided-form.tsx, and the pieces more than one of them uses. */
import type { ComponentProps, ReactNode } from 'react'
import { coloursFor, otherColour } from '@/features/products/colours'
import { FABRIC_TYPES, otherFabric } from '@/features/products/fabrics'
import { CompositionEditor, PickOrOtherField, TextField } from '@/features/products/intake-fields'
import type { Requirements } from '@/features/products/needs'
import { ATTRIBUTE_TEXT_MAX } from '@/features/products/schema'
import { styleSuggestions } from '@/features/products/style'
import { cn } from '@/lib/utils'
import type { Marketplace } from '../catalog-model'
import type { AttrField, GuidedErrors, GuidedValues } from '../guided-model'
import type { GroupId, StepFacts, StepLayout } from '../guided-steps'
import { OptionalGroup } from '../optional-group'

export interface StepForm {
  values: GuidedValues
  set: (patch: Partial<GuidedValues>) => void
  setAttr: (key: string, value: string) => void
  /** The extra detail rows, and the ones whose message no longer applies. */
  onExtra: (rows: GuidedValues['extra'], changed: readonly number[]) => void
  /** The person left this field: what is wrong with it shows from then on. */
  touch: (key: string) => void
  /** The errors shown now, by key. */
  errors: GuidedErrors
  hasError: (...prefixes: string[]) => boolean
  /** Counts the presses that found something wrong: the wrong field nudges. */
  submitCount: number
  /** Something was chosen, not typed: when that was the last question, the form moves on. */
  picked: () => void
  facts: StepFacts
  layout: StepLayout
  listOn: readonly Marketplace[]
  requirements: Requirements | undefined
  /** A group the last screen sent the person to: it opens. */
  wanted: GroupId | null
  /** The photo and an answer of this screen do not agree: the question, shown at that answer. */
  clash: { at: 'type' | 'color'; card: ReactNode } | null
  onGroup: (id: GroupId, open: boolean) => void
}

/** Two short fields side by side where the card has the room. */
export const PAIR = 'grid gap-x-4 gap-y-4 @sm:grid-cols-2'

/** One closed line of the screen. */
export function StepGroup({ f, id, open, errorKeys, ...props }: { f: StepForm; id: GroupId; open: boolean; errorKeys: string[] } & Omit<ComponentProps<typeof OptionalGroup>, 'open' | 'error' | 'testId' | 'onOpen'>) {
  return <OptionalGroup {...props} testId={id} open={open || f.wanted === id} error={f.hasError(...errorKeys)} onOpen={(on) => f.onGroup(id, on)} />
}

/** The labels of the screens, where the shared ones say more. */
const LABEL: Record<string, string> = { fabric_type: 'Main fabric' }
const EXAMPLE: Record<string, string> = { wash_care: 'Machine wash cold', iron_care: 'Warm iron' }

export function AttrInput({ f, field }: { f: StepForm; field: AttrField }) {
  const key = `attr.${field.key}`
  const props = {
    id: `g-attr-${field.key}`,
    label: LABEL[field.key] ?? field.label,
    value: f.values.attrs[field.key] ?? '',
    onChange: (v: string) => f.setAttr(field.key, v),
    onPick: f.picked,
    onBlur: () => f.touch(key),
    error: f.errors[key],
    submitCount: f.submitCount,
    source: null,
    quiet: true,
  }
  const { category } = f.values
  const typed = field.pick === 'fabric' ? otherFabric(category) : otherColour(category)
  return field.pick ? (
    <PickOrOtherField
      {...props}
      options={field.pick === 'fabric' ? FABRIC_TYPES : coloursFor(category)}
      otherPlaceholder={typed.example && `For example ${typed.example}`}
      otherHint={typed.hint}
    />
  ) : (
    <TextField
      {...props}
      maxLength={ATTRIBUTE_TEXT_MAX * 2}
      placeholder={EXAMPLE[field.key] ? `For example ${EXAMPLE[field.key]}` : field.hint?.endsWith('…') ? `For example ${field.hint.split(',')[0]!.replace('…', '')}` : undefined}
      suggestions={field.key === 'style' ? styleSuggestions(f.values.category) : undefined}
    />
  )
}

/** The text fields among `keys`, in that order; Style gets the full width for its choices. */
export function AttrInputs({ f, keys, children }: { f: StepForm; keys: readonly string[]; children?: ReactNode }) {
  const fields = keys.flatMap((k) => f.facts.fields.filter((x) => `attr.${x.key}` === k))
  return (
    <div className={PAIR}>
      {children}
      {fields.map((x) => (
        <div key={x.key} className={cn('min-w-0', (x.key === 'style' || (x.key === 'color' && f.clash?.at === 'color')) && '@sm:col-span-2')}>
          <AttrInput f={f} field={x} />
          {x.key === 'color' && f.clash?.at === 'color' ? <div className="mt-3">{f.clash.card}</div> : null}
        </div>
      ))}
    </div>
  )
}

/** The errors under a prefix, keyed by what comes after it. */
export const errorsUnder = (errors: GuidedErrors, prefix: string) =>
  Object.fromEntries(Object.entries(errors).flatMap(([k, v]) => (k.startsWith(prefix) ? [[k.slice(prefix.length), v]] : [])))

/** What the care label says: the fabric, its fibres, and how to wash and iron it. */
export function LabelInputs({ f }: { f: StepForm }) {
  const field = (key: string) => f.facts.fields.filter((x) => x.key === key).map((x) => <AttrInput key={key} f={f} field={x} />)
  return (
    <div className="flex flex-col gap-4">
      {field('fabric_type')}
      <CompositionEditor
        id="g-composition"
        label="Fibre and percent"
        hint=""
        critical={false}
        source={null}
        quiet
        rows={f.values.composition}
        onChange={(composition) => f.set({ composition })}
        errors={errorsUnder(f.errors, 'composition.')}
        totalError={f.errors['attr.fiber_composition']}
        onBlur={(k) => {
          f.touch(k)
          f.touch('attr.fiber_composition')
        }}
        submitCount={f.submitCount}
      />
      {field('wash_care')}
      {field('iron_care')}
    </div>
  )
}
