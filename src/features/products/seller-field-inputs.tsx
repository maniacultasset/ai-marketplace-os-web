/**
 * SI12 seller field editors: HSN code, package size and weight, and country of origin. Shared by
 * the guided form and the product editor; rules live in ./seller-fields.ts.
 */
import { fieldHintId, LaField } from '@/components/la'
import { Input } from '@/components/ui/input'
import { ChevronDownIcon } from 'lucide-react'
import { useState } from 'react'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { chipFor, type ChipProps } from './field-sources'
import { COUNTRIES, countryMatch, countryName, DIM_LABEL, DIMS, packageHasWeight, packageWarnings, type Dim, type PackageDraft } from './seller-fields'
import type { Source } from '@/components/la'

type Errors = Partial<Record<string, string>>

/** HSN: digits only. A suggested value carries the "Suggested" chip until the seller changes it. */
export function HsnField({
  id,
  label = 'HSN code',
  value,
  onChange,
  onBlur,
  error,
  suggested,
  submitCount,
  source,
  needed,
  quiet,
}: ChipProps & {
  id: string
  label?: string
  value: string
  onChange: (v: string) => void
  onBlur?: () => void
  error?: string
  /** The value shown is the category's suggestion, not saved yet. */
  suggested?: boolean
  submitCount?: number
}) {
  const filled = value.trim() !== ''
  const chip = chipFor(filled, { source: suggested && filled ? { kind: 'suggested' } : source, needed, quiet }, false, error)
  return (
    <LaField
      label={label}
      htmlFor={id}
      error={error}
      hint={suggested && filled ? 'From the category. Saving confirms it.' : 'The GST heading on your invoice, 4, 6 or 8 digits.'}
      {...chip}
      submitCount={submitCount}
      confirmFix
    >
      <Input
        id={id}
        name={id}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\s+/g, ''))}
        onBlur={onBlur}
        inputMode="numeric"
        autoComplete="off"
        maxLength={12}
        placeholder="6109"
        className="font-mono tabular-nums"
        aria-invalid={error ? true : undefined}
        aria-describedby={fieldHintId(id)}
      />
    </LaField>
  )
}

function UnitInput({
  id,
  label,
  unit,
  value,
  onChange,
  onBlur,
  invalid,
  describedBy,
  inputMode = 'decimal',
  placeholder,
}: {
  placeholder?: string
  id: string
  label: string
  unit: string
  value: string
  onChange: (v: string) => void
  onBlur?: () => void
  invalid?: boolean
  describedBy: string
  inputMode?: 'decimal' | 'numeric'
}) {
  return (
    <div className="relative min-w-0">
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value.trim())}
        onBlur={onBlur}
        inputMode={inputMode}
        autoComplete="off"
        maxLength={10}
        placeholder={placeholder}
        aria-label={label}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
        className="pr-10 text-right tabular-nums"
      />
      <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-small text-ink-2">
        {unit}
      </span>
    </div>
  )
}

/** Client item 15: the two size groups, side by side and never confused. */
const SIZE_KINDS = {
  package: {
    size: 'Package size',
    weight: 'Package weight',
    sizeHint: 'The packed box as you ship it, not the product itself. Length, breadth and height in cm. Amazon uses it for shipping and fees.',
    weightHint: 'The packed box with the product inside, in grams. Amazon uses it for shipping and fees.',
    group: 'Package size in cm',
    weightAria: 'Package weight in grams',
  },
  item: {
    size: 'Product itself: size',
    weight: 'Product itself: weight',
    sizeHint: 'The product out of its box. Length, breadth and height in cm.',
    weightHint: 'The product on its own, without the box, in grams.',
    group: 'Product size in cm',
    weightAria: 'Product weight in grams',
  },
} as const

/**
 * Package size (length × breadth × height, cm) and weight (g): the packed box as shipped, never the
 * product itself; Amazon needs them for shipping and fees. Errors keyed
 * `package`, `package.length|breadth|height|weight`. With a `category`, a box that looks wrong for
 * it (item 15: "This box weighs 25 kg. Did you mean 25 g?") shows a calm warning under the
 * hint; it never blocks saving (a box past the category's hard limit is an error instead).
 * `kind="item"` is the product itself (item 15 bullet 1): the same inputs, keyed `item.*`, its own
 * labels, and no box warnings.
 */
export function PackageFields({
  id,
  value,
  onChange,
  onBlur,
  errors,
  submitCount,
  source,
  neededSize,
  neededWeight,
  quiet,
  category,
  className,
  kind = 'package',
  words: own,
}: {
  id: string
  value: PackageDraft
  onChange: (v: PackageDraft) => void
  onBlur?: (key: string) => void
  errors: Errors
  submitCount?: number
  /** The saved source, while the values are the saved ones. */
  source?: Source | null
  neededSize?: string
  neededWeight?: string
  /** As on `ChipProps`: quiet marks beside the labels instead of amber boxes. */
  quiet?: boolean
  /** The product's category, for the plausibility warning. */
  category?: string | null
  className?: string
  /** `package` (the packed box) or `item` (the product itself). */
  kind?: 'package' | 'item'
  /** Other labels and hints for these inputs; an empty hint shows none. */
  words?: Partial<Record<'size' | 'weight' | 'sizeHint' | 'weightHint', string>>
}) {
  const words = { ...SIZE_KINDS[kind], ...own }
  const warn = category === undefined || kind === 'item' ? {} : packageWarnings(value, category)
  const sizeError = errors[kind] ?? DIMS.map((d) => errors[`${kind}.${d}`]).find(Boolean)
  const weightError = errors[`${kind}.weight`]
  const set = (k: Dim | 'weight', v: string) => onChange({ ...value, [k]: v })
  const sizeChip = chipFor(DIMS.some((d) => value[d].trim() !== ''), { source, needed: neededSize, quiet }, false, sizeError)
  const weightChip = chipFor(packageHasWeight(value), { source, needed: neededWeight, quiet }, false, weightError)
  return (
    // Two columns only where the pane itself has the room: the form sits between two side columns.
    <div className={cn('@container', className)}>
      <div className="grid gap-x-5 gap-y-4 @xl:grid-cols-2">
      <LaField
        label={words.size}
        htmlFor={`${id}-length`}
        error={sizeError}
        hint={packageHint(words.sizeHint, warn.size)}
        {...sizeChip}
        submitCount={submitCount}
        confirmFix
      >
        <div className="grid grid-cols-3 gap-2" role="group" aria-label={words.group}>
          {DIMS.map((d) => (
            <UnitInput
              key={d}
              id={`${id}-${d}`}
              label={`${DIM_LABEL[d]} in cm`}
              placeholder={DIM_LABEL[d].charAt(0)}
              unit="cm"
              value={value[d]}
              onChange={(v) => set(d, v)}
              onBlur={() => onBlur?.(`${kind}.${d}`)}
              invalid={!!errors[`${kind}.${d}`] || !!errors[kind]}
              describedBy={fieldHintId(`${id}-length`)}
            />
          ))}
        </div>
      </LaField>
      <LaField label={words.weight} htmlFor={`${id}-weight`} error={weightError} hint={packageHint(words.weightHint, warn.weight)} {...weightChip} submitCount={submitCount} confirmFix>
        <UnitInput
          id={`${id}-weight`}
          label={words.weightAria}
          placeholder="Weight"
          unit="g"
          value={value.weight}
          onChange={(v) => set('weight', v)}
          onBlur={() => onBlur?.(`${kind}.weight`)}
          invalid={!!weightError}
          describedBy={fieldHintId(`${id}-weight`)}
          inputMode="numeric"
        />
      </LaField>
      </div>
    </div>
  )
}

/** The field hint, and under it a plausibility warning when there is one. */
function packageHint(text: string, warning?: string) {
  if (!text && !warning) return undefined
  return (
    <>
      {text ? <span className="block">{text}</span> : null}
      {warning ? (
        <span className="mt-1 block text-attention-ink" data-package-warning>
          {warning}
        </span>
      ) : null}
    </>
  )
}

const NONE = '__none__'

/**
 * Country of origin: a searchable list, India first. A stored code not in the list still shows.
 * A searchable combobox, not a Select: Radix Select's type-ahead skips the item already chosen
 * and jumps by first letter, so typing "India" from a pinned India landed on Iceland.
 */
export function CountryField({
  id,
  label = 'Country of origin',
  value,
  onChange,
  error,
  submitCount,
  allowClear,
  hint,
  source,
  needed,
  quiet,
}: ChipProps & {
  id: string
  label?: string
  value: string
  onChange: (v: string) => void
  error?: string
  submitCount?: number
  allowClear?: boolean
  hint?: string
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const v = value.trim().toUpperCase()
  const filled = v !== ''
  const options = filled && !COUNTRIES.some((c) => c.code === v) ? [...COUNTRIES, { code: v, name: countryName(v) }] : COUNTRIES
  const names = new Map(options.map((c) => [c.code, c.name]))
  const show = (next: boolean) => {
    setOpen(next)
    if (!next) setSearch('')
  }
  const choose = (code: string) => {
    onChange(code)
    show(false)
  }
  return (
    <LaField
      label={label}
      htmlFor={id}
      error={error}
      hint={hint ?? 'Where it was made, as on the label.'}
      {...chipFor(filled, { source, needed, quiet }, false, error)}
      submitCount={submitCount}
      confirmFix
    >
      <Popover open={open} onOpenChange={show}>
        <PopoverTrigger asChild>
          <button
            id={id}
            type="button"
            role="combobox"
            aria-expanded={open}
            aria-invalid={error ? true : undefined}
            aria-describedby={fieldHintId(id)}
            data-testid={id}
            data-placeholder={filled ? undefined : ''}
            // Typing on the closed field opens the search with that letter, as a Select did.
            onKeyDown={(e) => {
              if (open || e.key.length !== 1 || e.key === ' ' || e.ctrlKey || e.metaKey || e.altKey) return
              e.preventDefault()
              setSearch(e.key)
              setOpen(true)
            }}
            className="focus-ring flex h-10 w-full items-center justify-between gap-1.5 rounded-control border pr-2.5 pl-3 text-left text-[14px] whitespace-nowrap text-ink inset-field transition-[color,background-color,border-color,box-shadow] duration-150 select-none hover:border-edge-hover disabled:cursor-not-allowed aria-invalid:border-danger aria-invalid:shadow-[var(--focus-ring-danger),var(--shadow-inset-sm)] data-placeholder:text-ink-3"
          >
            <span className="line-clamp-1">{filled ? (names.get(v) ?? countryName(v)) : 'Choose'}</span>
            <ChevronDownIcon className="pointer-events-none size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent
          className="w-(--radix-popover-trigger-width) min-w-[min(16rem,calc(100vw-2rem))] p-0"
          align="start"
          // Focus the search with the caret after a letter typed on the closed field: the default
          // focus selects the text, so the next key would replace that letter.
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            const input = (e.currentTarget as HTMLElement).querySelector('input')
            input?.focus()
            input?.setSelectionRange(input.value.length, input.value.length)
          }}
        >
          <Command filter={(code, q) => countryMatch(names.get(code) ?? '', code, q)} defaultValue={filled ? v : undefined} loop>
            <CommandInput placeholder="Search countries" aria-label="Search countries" value={search} onValueChange={setSearch} data-testid={`${id}-search`} />
            <CommandList>
              <CommandEmpty>No country matches.</CommandEmpty>
              {allowClear && filled && !search ? (
                <CommandItem value={NONE} onSelect={() => choose('')}>
                  Not set
                </CommandItem>
              ) : null}
              {options.map((c) => (
                <CommandItem key={c.code} value={c.code} onSelect={() => choose(c.code)} data-checked={c.code === v ? 'true' : undefined}>
                  {c.name}
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </LaField>
  )
}
