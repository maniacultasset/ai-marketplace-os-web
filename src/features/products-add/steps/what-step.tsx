/** "What is it?" The name and the type are needed to save. Kuinn makes the SKU when the screen is left. */
import { useState, type ReactNode } from 'react'
import { fieldHintId, Icon, LaField } from '@/components/la'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SuggestInput } from '@/components/ui/suggest-input'
import { CategoryRequestInput } from '@/features/category-requests/category-request-input'
import { AudienceSelect, BrandField } from '@/features/products/audience-fields'
import type { CatalogCategory } from '@/features/products/catalog-categories'
import { CategorySelect } from '@/features/products/category-select'
import { TextField } from '@/features/products/intake-fields'
import { attrNeededBy } from '@/features/products/needs'
import { OTHER_CLOTHING } from '@/features/products/own-words'
import { ATTRIBUTE_KEY_SUGGESTIONS, ATTRIBUTE_TEXT_MAX, TITLE_MAX } from '@/features/products/schema'
import { cn } from '@/lib/utils'
import { draftBody, extraDescription } from '../category-draft'
import { CategorySuggest } from '../category-suggest'
import { detailLabel, formAttrFields } from '../guided-model'
import { IdGuide } from '../id-guide'
import { STYLE_NUMBER_HINT } from '../identifiers'
import { SkuField, type SkuCheck } from '../sku-field'
import type { SkuMaker } from '../use-make-sku'
import { MoreLook } from './look-step'
import { AttrInputs, LabelInputs, StepGroup, type StepForm } from './step-form'

export interface TypeFacts {
  catalog: readonly CatalogCategory[] | null
  lampsEnabled: boolean
  /** Kuinn can suggest a type after the save, and on a tap here. */
  suggestOn: boolean
  /** The seller's own words are offered in the list itself. */
  ownWordsOn: boolean
  hidden: ReadonlySet<string>
  /** "On Amazon: Jeans (JEANS)". */
  mapping: string | null
  /** Quiet lines about the chosen type: not open for sending yet, or not on a ticked marketplace. */
  publish: readonly string[]
  unmapped: string | null
}

export function WhatStep({
  f,
  type,
  storeName,
  first,
  sku,
  onUnsentWords,
  askAboutWords,
}: {
  f: StepForm
  type: TypeFacts
  storeName: string
  /** The form opened on this screen: the name is ready to type. */
  first: boolean
  sku: { open: boolean; onOpen: () => void; made: string | null; maker: SkuMaker; onCheck: (check: SkuCheck) => void; ours: boolean }
  onUnsentWords: (unsent: boolean) => void
  /** Next was pressed with words nobody has sent. */
  askAboutWords: boolean
}) {
  const { values: v } = f
  const [unsure, setUnsure] = useState(false)
  const notSure = !v.category.trim() && (v.kuinnSuggests || (unsure && v.notListed))
  const choose = (category: string) => {
    setUnsure(false)
    f.set({ category, kuinnSuggests: false, notListed: false })
    f.touch('category')
    f.picked()
  }
  const notListed = () => {
    setUnsure(false)
    f.set({ category: '', kuinnSuggests: false, notListed: true })
  }
  const toggleUnsure = () => {
    const on = !notSure
    setUnsure(on)
    f.set({ category: '', kuinnSuggests: on && type.suggestOn, notListed: on && !type.suggestOn })
    f.touch('category')
    if (on) f.picked()
  }
  const brandName = v.ownBrand ? v.brandName : storeName
  const more = f.layout.groups.find((g) => g.id === 'more-details')!.keys
  const labelHere = f.facts.home
  const labelValues = ['fabric_type', 'wash_care', 'iron_care'].some((k) => (v.attrs[k] ?? '').trim()) || v.composition.some((r) => r.fibre.trim() || r.percent.trim())
  const labelNeeded = labelHere && ['fabric_type', 'fiber_composition', 'wash_care', 'iron_care'].some((k) => attrNeededBy(k, f.requirements, f.listOn).length)
  return (
    <div className="flex flex-col gap-4">
      <TextField
        id="g-title"
        label="Name"
        value={v.title}
        onChange={(title) => f.set({ title })}
        onBlur={() => f.touch('title')}
        error={f.errors.title}
        source={null}
        quiet
        submitCount={f.submitCount}
        maxLength={TITLE_MAX * 2}
        autoFocus={first}
      />
      <div className="flex flex-col gap-1.5">
        <CategorySelect
          id="g-category"
          label="Type"
          placeholder={notSure ? 'I am not sure' : 'Choose a type'}
          hint={notSure ? (type.suggestOn ? 'Kuinn suggests a type after you save. Writing starts once you choose it.' : 'You can save it now. Writing starts once a type is chosen.') : ''}
          showSource={false}
          required={false}
          value={v.category}
          onChange={choose}
          notListed={v.notListed && !unsure}
          onNotListed={notListed}
          words={v.productType}
          onUseWords={(productType) => {
            setUnsure(false)
            f.set({ category: OTHER_CLOTHING, productType, kuinnSuggests: false, notListed: false })
            f.touch('category')
            f.picked()
          }}
          onBlur={() => f.touch('category')}
          lampsEnabled={type.lampsEnabled}
          catalog={type.catalog}
          error={f.errors.category}
          submitCount={f.submitCount}
        />
        {f.clash?.at === 'type' ? f.clash.card : null}
        {/* Help with the type goes once there is one. */}
        {v.category.trim() ? null : (
          <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
            {/* With own words and no suggestion there is no way to save without a type: the words are the way on. */}
            {type.suggestOn || !type.ownWordsOn ? (
              <button
                type="button"
                aria-pressed={notSure}
                onClick={toggleUnsure}
                className="focus-ring inline-flex min-h-11 items-center gap-1.5 rounded-sm text-small font-semibold text-brand sm:min-h-8"
                data-testid="g-not-sure"
              >
                {notSure ? <Icon name="check" size={14} aria-hidden /> : null}
                I am not sure
              </button>
            ) : null}
            {type.suggestOn && !notSure && v.title.trim() ? (
              <CategorySuggest draft={draftBody(v.title, brandName, v.attrs, extraDescription(v.extra))} value={v.category} hidden={type.hidden} onPick={choose} ownWords={type.ownWordsOn} onNotListed={type.ownWordsOn ? undefined : notListed} />
            ) : null}
          </div>
        )}
        {v.notListed && !unsure && !v.category.trim() && !type.ownWordsOn ? <CategoryRequestInput id="g-category-request" onUnsent={onUnsentWords} /> : null}
        {askAboutWords ? (
          <p className="text-small font-semibold text-attention-ink" role="alert" data-testid="unsent-words">
            Send these words, or leave them out? Press Send, or press Next again to leave them out.
          </p>
        ) : null}
        {type.publish.length ? (
          <p className="text-caption text-ink-2" data-testid="g-category-publish">
            {type.publish.join(' · ')}
          </p>
        ) : null}
        {type.unmapped ? (
          <p className="text-caption text-attention-ink" data-testid="g-category-unmapped">
            {type.unmapped}
          </p>
        ) : null}
      </div>
      <AttrInputs f={f} keys={f.layout.plain}>
        {f.facts.audience ? (
          <AudienceSelect
            id="g-gender"
            label="Who is it for"
            hint=""
            source={null}
            quiet
            value={v.gender}
            onChange={(gender) => {
              f.set({ gender })
              f.picked()
            }}
            error={f.errors.gender}
            submitCount={f.submitCount}
          />
        ) : null}
      </AttrInputs>
      <SkuLine f={f} {...sku} brandName={brandName} />
      <div>
        <MoreLook f={f} />
        <StepGroup
          f={f}
          id="more-details"
          title="More details"
          text={labelHere ? '(fabric, care, style number and more)' : '(style number, brand name and more)'}
          open={!!v.styleNumber.trim() || v.ownBrand || v.extra.length > 0 || (labelHere && (labelValues || labelNeeded))}
          errorKeys={more.flatMap((k) => (k === 'composition' ? ['composition', 'attr.fiber_composition'] : [k]))}
        >
          <div className="flex flex-col gap-4">
            {labelHere ? <LabelInputs f={f} /> : null}
            <TextField
              id="g-style_number"
              label="Style number"
              value={v.styleNumber}
              onChange={(styleNumber) => f.set({ styleNumber })}
              onBlur={() => f.touch('style_number')}
              error={f.errors.style_number}
              hint={STYLE_NUMBER_HINT}
              source={null}
              quiet
              submitCount={f.submitCount}
              maxLength={64 + 8}
              code
            />
            <BrandField
              id="g-brand_name"
              own={v.ownBrand}
              onOwnChange={(ownBrand) => f.set({ ownBrand })}
              value={v.brandName}
              onChange={(name) => f.set({ brandName: name })}
              onBlur={() => f.touch('brand_name')}
              defaultName={storeName}
              error={f.errors.brand_name}
              submitCount={f.submitCount}
            />
            <ExtraDetails f={f} />
            {type.mapping ? (
              <p className="text-caption text-ink-2" data-testid="g-category-mapping">
                {type.mapping}
              </p>
            ) : null}
            <IdGuide />
          </div>
        </StepGroup>
      </div>
    </div>
  )
}

/** One quiet line while Kuinn takes care of the SKU; the box itself once the person wants it, or when it is needed. */
function SkuLine({ f, open, onOpen, made, maker, onCheck, ours, brandName }: { f: StepForm; open: boolean; onOpen: () => void; made: string | null; maker: SkuMaker; onCheck: (check: SkuCheck) => void; ours: boolean; brandName: string }) {
  const sku = f.values.sku.trim()
  if (open)
    return (
      <SkuField
        id="g-sku"
        value={f.values.sku}
        onChange={(next) => f.set({ sku: next })}
        onBlur={() => f.touch('sku')}
        error={f.errors.sku}
        required={false}
        submitCount={f.submitCount}
        category={f.values.category}
        brandName={brandName}
        ours={ours}
        maker={maker}
        onCheck={onCheck}
      />
    )
  const line: ReactNode = sku ? (
    <>
      {sku === made ? 'SKU made for you: ' : 'SKU: '}
      <span className="[overflow-wrap:anywhere] text-ink">{sku}</span>
    </>
  ) : (
    'Kuinn makes the SKU, your code for this product.'
  )
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-small text-ink-2" data-testid="sku-line">
      <span>{line}</span>{' '}
      <button type="button" onClick={onOpen} className={cn('focus-ring rounded-sm font-semibold text-brand', 'max-sm:inline-flex max-sm:min-h-11 max-sm:items-center')} data-testid="sku-change">
        {sku ? 'Change' : 'Use my own'}
      </button>
    </p>
  )
}

function ExtraDetails({ f }: { f: StepForm }) {
  const { values, errors, touch, submitCount } = f
  const update = (i: number, patch: Partial<{ key: string; value: string }>) => f.onExtra(values.extra.map((x, j) => (j === i ? { ...x, ...patch } : x)), [i])
  // The rows after a removed one move up a place, so a message kept by place would sit on the wrong row.
  const remove = (i: number) => f.onExtra(values.extra.filter((_, j) => j !== i), values.extra.flatMap((_, j) => (j >= i ? [j] : [])))
  const formKeys = new Set<string>([...formAttrFields(values.category, values.attrs).map((f) => f.key), 'fiber_composition', 'size_measurements'])
  const options = ATTRIBUTE_KEY_SUGGESTIONS.filter((k) => !formKeys.has(k) && k !== 'material').map(detailLabel)
  return (
    <div className="flex flex-col gap-3">
      {values.extra.map((x, i) => (
        <div key={i} className="grid items-end gap-x-4 gap-y-2 @sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          <LaField label={`Detail ${i + 1}`} htmlFor={`g-extra-${i}-key`} error={errors[`extra.${i}.key`]} submitCount={submitCount} confirmFix>
            <SuggestInput
              id={`g-extra-${i}-key`}
              name={`g-extra-${i}-key`}
              value={x.key}
              suggestions={options}
              placeholder="for example Occasion"
              spellCheck={false}
              autoCapitalize="none"
              maxLength={64 + 8}
              onChange={(e) => update(i, { key: e.target.value })}
              onBlur={() => touch(`extra.${i}.key`)}
              aria-invalid={errors[`extra.${i}.key`] ? true : undefined}
              aria-describedby={fieldHintId(`g-extra-${i}-key`)}
            />
          </LaField>
          <LaField label="Value" htmlFor={`g-extra-${i}-value`} error={errors[`extra.${i}.value`]} submitCount={submitCount} confirmFix>
            <Input
              id={`g-extra-${i}-value`}
              name={`g-extra-${i}-value`}
              value={x.value}
              autoComplete="off"
              maxLength={ATTRIBUTE_TEXT_MAX * 2}
              onChange={(e) => update(i, { value: e.target.value })}
              onBlur={() => touch(`extra.${i}.value`)}
              aria-invalid={errors[`extra.${i}.value`] ? true : undefined}
              aria-describedby={fieldHintId(`g-extra-${i}-value`)}
            />
          </LaField>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Remove detail ${i + 1}`}
            onClick={() => remove(i)}
          >
            <Icon name="x" size={16} />
          </Button>
        </div>
      ))}
      <div>
        <Button variant="secondary" size="sm" onClick={() => f.onExtra([...values.extra, { key: '', value: '' }], [])}>
          <Icon name="plus" size={16} />
          Add another detail
        </Button>
      </div>
    </div>
  )
}
