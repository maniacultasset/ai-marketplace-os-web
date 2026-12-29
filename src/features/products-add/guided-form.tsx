/**
 * The add form: one product, one small topic per screen, by hand or with the photos first.
 *
 * This file keeps the answers and moves between the screens; what is asked lives in ./steps, and which
 * question sits on which screen in ./guided-steps.ts. What is kept and sent lives beside it:
 * ./use-guided-draft.ts keeps the unsent answers in this browser, per brand; ./use-draft-tab.ts lets one
 * tab write them; ./use-guided-photos.ts holds the photos, which ./kept-photos.ts keeps in this tab's memory,
 * so leaving the form and coming back loses nothing (a reload loses them: the browser asks first, and the
 * form then names the ones to add again); ./use-guided-save.ts makes the product once, sends its photos and,
 * on the button that writes, asks for the listings. Once the product exists its answers are locked, and
 * ./saved-status.tsx says what is left. A save goes on when the form is left, and a form opened meanwhile
 * shows that save until it ends (./running-save.ts).
 *
 * Moving on: Next always works. A screen also moves on by itself, after a short pause that any key or tap
 * stops (./use-move-on.ts), when the person finishes its last open question by choosing or with Enter or
 * Tab, every question on it has a good answer, and they did not come back to it. The last screen only
 * lists: nothing is saved or written there until a button is pressed, and a press that was meant for the
 * screen before does nothing (./use-late-press.ts). The front photo is checked against the type and the colour once
 * the person is past them (./use-photo-draft.ts); what does not agree is asked at that answer, and only the button
 * that writes waits for it. The screen is in the address, so the browser's Back
 * opens the one before.
 */
import { Link, useNavigate } from '@tanstack/react-router'
import { format, isToday } from 'date-fns'
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { isApiError } from '@/api/errors'
import { Banner } from '@/components/la'
import { ReferenceId } from '@/components/states/reference-id'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { PhotoClashCard } from '@/features/analytics-images/images/photo-clash-card'
import type { ImageRole, ImageSlot } from '@/features/analytics-images/images/report'
import { newProductGaps, requirementFor, tilesFor } from '@/features/analytics-images/images/photo-views'
import { useAiPaused } from '@/features/ai-credit/use-ai-paused'
import { useCategorySuggestEnabled, useLampsEnabled } from '@/features/assist/flags'
import { publishNotes, usePublishOpen } from '@/features/listing-flow/publish-note'
import { connectFirstText } from '@/features/marketplaces/meta'
import { useBrandManufacturer } from '@/features/products/api'
import { hiddenCategories, mappingText, unmappedText, useCatalogCategories } from '@/features/products/catalog-categories'
import { categoryLabel } from '@/features/products/categories'
import { hasSizeRows } from '@/features/products/intake-model'
import { clashWords, nameAgainstColour, NOT_CHECKED } from '@/features/products/photo-clash'
import type { ClashAnswer } from '@/features/products/photo-clash-answer'
import { attrNeededBy, marketplaceNames, missingNeeds, requirementsCategory, useRequirements, type Filled } from '@/features/products/needs'
import { categoryText, offersOwnWords, OTHER_CLOTHING } from '@/features/products/own-words'
import { sizeProfileFor } from '@/features/products/size-profile'
import { packageHasSize, packageHasWeight, suggestHsn } from '@/features/products/seller-fields'
import { styleFilled } from '@/features/products/style'
import { tenantName, useMe, useSession } from '@/lib/auth'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { focusFirstInvalid } from '@/lib/validation'
import type { Marketplace } from './catalog-model'
import { answerRows, neededRows, type CheckRow } from './check-rows'
import { readDraft, readUnfinished } from './guided-draft'
import { sizesOpen } from './add-sizes'
import { addSize, afterTypeChange, chartLacks, sizesOf } from './sizes-model'
import { sizeProblem } from './variants-model'
import {
  barcodeGiven,
  emptyGuided,
  errorOrder,
  foldedForHome,
  formAttrFields,
  isEmptyGuided,
  isHomeCategory,
  manufacturerGiven,
  needsCard,
  stillNeeded,
  validateGuided,
  type GuidedContext,
  type GuidedErrors,
  type GuidedValues,
} from './guided-model'
import { allAnswered, canSkip, layoutOf, movesOnByItself, openStep, STEP_TITLE, stepOf, stepsFor, type GroupId, type StepFacts, type StepId } from './guided-steps'
import { leftToDo } from './left-to-do'
import { serializeListOn, useConnectedMarketplaces } from './list-on'
import { NewProductImages } from './new-images'
import { filledViews, photoRef, refName } from './new-images-model'
import { savingNow, type RunningSave, type SaveEnd } from './running-save'
import { SavedStatus } from './saved-status'
import { CheckStep } from './steps/check-step'
import { LabelStep } from './steps/label-step'
import { LookStep } from './steps/look-step'
import { PackStep } from './steps/pack-step'
import { PriceStep } from './steps/price-step'
import { SizesStep } from './steps/sizes-step'
import type { StepForm } from './steps/step-form'
import { WhatStep } from './steps/what-step'
import { useDraftTab } from './use-draft-tab'
import type { SkuCheck } from './sku-field'
import { useGuidedDraft } from './use-guided-draft'
import { useGuidedPhotos } from './use-guided-photos'
import { phaseText, useGuidedSave, type SaveOutcome } from './use-guided-save'
import { useMakeSku } from './use-make-sku'
import { QUIET_MS, useLatePress } from './use-late-press'
import { finishesHere, useMoveOn } from './use-move-on'
import { keepOf, WRITE_WAIT_MS } from './photo-draft'
import { usePhotoDraft } from './use-photo-draft'

interface GuidedFormProps {
  listOn: Marketplace[]
  /** The default marketplaces are still being read: saving waits, so a product never misses its draft. */
  listOnPending?: boolean
  /** Changed on the last screen. The choice lives in the address, so the photos stay. */
  onListOn?: (next: Marketplace[]) => void
  /** "From photos": the photos come first, and the look is asked with the name. */
  photosFirst?: boolean
  /** The screen in the address; any text. Without `onStep` the form keeps its own. */
  step?: string
  /** Null: no screen named, so the first one opens. */
  onStep?: (step: StepId | null, how: { replace: boolean; resetScroll?: boolean }) => void
}

/** Each brand has its own form: a brand switch never carries one brand's answers or photos into another's draft. */
export function GuidedForm(props: GuidedFormProps) {
  const { tenantId } = useSession()
  // Signed out: the page is on its way to sign-in, and a form without a brand would only ask in vain.
  return tenantId ? <BrandGuidedForm key={tenantId} tenantId={tenantId} {...props} /> : null
}

function BrandGuidedForm({ tenantId, step, onStep, ...props }: GuidedFormProps & { tenantId: string }) {
  const { tab, take } = useDraftTab(tenantId)
  const { userId } = useSession()
  /** A save from before this visit that still runs: it is followed first, then the form opens with its end. */
  const [before] = useState(() => savingNow(tenantId, userId))
  const [earlier, setEarlier] = useState<{ follow: RunningSave | null; end: SaveEnd | null }>({ follow: before, end: null })
  /** Raised to open the form again from what the browser keeps: another product, or the draft of the tab before. */
  const [round, setRound] = useState(0)
  const [ownStep, setOwnStep] = useState<string | undefined>(step)
  const goTo = onStep ?? ((next: StepId | null) => setOwnStep(next ?? undefined))
  const address = onStep ? step : ownStep
  /** The screen the last product ended on: it is not a wish for the new form, until the address moves on. */
  const [old, setOld] = useState<string | null>(null)
  if (old !== null && old !== address) setOld(null)
  useEffect(
    () =>
      before?.wait((end) => {
        setEarlier({ follow: null, end })
        setRound((n) => n + 1)
      }),
    [before],
  )
  // Between the two its photos have no form that shows them.
  useEffect(() => before?.photos.show(), [before])
  const again = () => {
    setEarlier({ follow: null, end: null })
    setOld(address ?? null)
    goTo(null, { replace: true })
    setRound((n) => n + 1)
  }
  if (tab === 'checking') return <div className="min-h-[calc(100svh-56px)]" aria-busy="true" />
  return (
    <GuidedFields
      key={round}
      {...props}
      {...earlier}
      asked={old !== null && old === address ? undefined : address}
      onStep={goTo}
      tenantId={tenantId}
      mine={tab === 'mine'}
      onUseHere={(typed) => void take().then(() => (typed ? undefined : again()))}
      onStartAgain={again}
      offerDraft={round === 0}
    />
  )
}

/** On a phone every field, list, chip and small button of a screen is at least 44px high (radio dots answer through their label). */
const TAP = 'max-sm:[&_:is(button,input:not([type=radio],[type=checkbox],[type=file]))]:min-h-11! max-sm:[&_[data-size^=icon]]:min-w-11!'

/**
 * The bar is one row on the narrowest phones too. Up to 380px the button that saves gets less padding and no
 * spinner (the line above the bar says what is being saved), so nothing moves when it is pressed; up to 350px
 * the words are smaller as well. Every button stays 44px.
 */
const NARROW_BAR =
  'max-[380px]:[&_[data-testid=guided-send]]:px-3 max-[380px]:[&:has([data-testid=guided-send])_[data-icon]]:hidden max-[350px]:px-2 max-[350px]:[&_button]:min-w-11 max-[350px]:[&_button]:px-2 max-[350px]:[&_button]:text-small max-[350px]:[&_[data-testid=guided-step]]:px-4 max-[350px]:[&>:first-child]:ml-0'

/** Where focus goes once the screen has rendered. */
type FocusOn = 'title' | 'wrong' | 'question' | 'type' | 'color'

function GuidedFields({
  tenantId,
  mine,
  follow,
  end,
  onUseHere,
  onStartAgain,
  offerDraft,
  asked,
  onStep: openInAddress,
  listOn,
  listOnPending = false,
  onListOn,
  photosFirst = false,
}: Omit<GuidedFormProps, 'step' | 'onStep'> & {
  tenantId: string
  /** This tab keeps the draft; another tab has it open otherwise. */
  mine: boolean
  /** A save that was started before this form opened and still runs: the form shows it and waits. */
  follow: RunningSave | null
  /** The save that was followed has just ended. */
  end: SaveEnd | null
  /** Keep the draft in this tab from now on. `typed`: something was changed here, and stays. */
  onUseHere: (typed: boolean) => void
  /** Open the form again from what the browser keeps. The photos of this one are let go before (`photos.kept.drop`). */
  onStartAgain: () => void
  /** Ask about an unfinished product found in this browser: not when the person has just chosen it. */
  offerDraft: boolean
  asked: string | undefined
  onStep: NonNullable<GuidedFormProps['onStep']>
}) {
  const navigate = useNavigate()
  const can = useCan()
  const aiPaused = useAiPaused()
  // Another tab that keeps the draft also finishes its save: here only the draft is shown.
  // The note of a save that still runs says too little: nothing starts from it (`follow`).
  const [restored] = useState(() => end?.saved ?? (mine && !follow ? readUnfinished(tenantId) : null))
  const [initial] = useState(() => (restored || follow ? null : readDraft(tenantId)))
  const [firstValues] = useState(() => follow?.values ?? restored?.values ?? initial?.values ?? emptyGuided())
  const [rawValues, setValues] = useState<GuidedValues>(firstValues)
  // The categories and the classifier switch from the backend (client feedback 11 Nov); the
  // product-detail read stays as the fallback for the switch (SI14).
  const catalog = useCatalogCategories()
  const catalogItems = catalog.data?.items ?? null
  // SI14: "Let Kuinn suggest" counts only while the backend's classifier is on.
  const suggestOnFromProduct = useCategorySuggestEnabled()
  const suggestOn = suggestOnFromProduct || catalog.data?.suggest_enabled === true
  const lamps = useLampsEnabled()
  // The seller's own words replace "My category isn’t here" and its request box, also in a draft kept
  // from before they were offered: its category is asked for again.
  const ownWordsOn = offersOwnWords(catalogItems)
  const typed = useMemo(() => {
    const kuinnSuggests = rawValues.kuinnSuggests && suggestOn
    const notListed = rawValues.notListed && !ownWordsOn
    return kuinnSuggests === rawValues.kuinnSuggests && notListed === rawValues.notListed ? rawValues : { ...rawValues, kuinnSuggests, notListed }
  }, [rawValues, suggestOn, ownWordsOn])
  /** Errors from the last save attempt's API response, cleared per field as it is edited. */
  const [serverErrors, setServerErrors] = useState<GuidedErrors>(end?.said.errors ?? {})
  /** Fields the person has left (blurred): their client errors show from then on. */
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set())
  /** Save attempts: after the first, every client error shows and re-checks on each change. */
  const [submitCount, setSubmitCount] = useState(0)
  /** Screens left with something wrong on them: what is wrong there shows. */
  const [tried, setTried] = useState<ReadonlySet<StepId>>(() => new Set())
  const [tries, setTries] = useState(0)
  /** Bumped to move focus once the screen has rendered. */
  const [focusTick, setFocusTick] = useState(0)
  /** The person left this page: an answer that comes later opens nothing. */
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])
  const onStep: typeof openInAddress = (to, how) => {
    if (!gone.current) openInAddress(to, how)
  }
  const cardRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  /** The question about the photo, while it is on the page. */
  const questionRef = useRef<HTMLDivElement>(null)
  const storeName = tenantName(useMe().data)

  // The brand's default manufacturer: every product inherits it unless it sets its own.
  const brand = useBrandManufacturer()
  const brandParty = brand.data?.data.default_manufacturer ?? null

  /* ----------------------------------------------------------------------------- Images */

  const { userId } = useSession()
  const photos = useGuidedPhotos({ tenantId, userId, draft: initial, savedWithout: restored?.photos, held: follow?.photos ?? end?.photos })
  /** `lost`: chosen before a reload. The files are gone, so they are asked for again by name. */
  const { images, lost } = photos
  // A pending focus move: it runs once the form is enabled again (focus() on a field inside the
  // disabled fieldset does nothing).
  const pendingFocus = useRef<FocusOn | null>(null)
  /** Where focus goes on the next screen, when that is not its title. */
  const arriveOn = useRef<FocusOn | null>(null)
  const addImages = (files: File[], slot: ImageSlot, role: ImageRole | null = null) => {
    // The front photo finishes the photo screen once it is read and in its place, not the screen opened meanwhile.
    void photos.add(files, slot, role).then(() => (slot === 'main' && stepNow.current === 'photos' ? picked() : undefined))
    clearServer('images')
  }

  const hasMain = images.some((i) => i.slot === 'main')
  const listable = useMemo(() => (catalogItems ? catalogItems.filter((c) => c.enabled).map((c) => c.category) : null), [catalogItems])
  const hiddenSlugs = useMemo(() => hiddenCategories(catalogItems), [catalogItems])
  const ctx: GuidedContext = {
    brandManufacturer: brand.data ? brandParty !== null : null,
    hasMain,
    imageCount: images.length,
    listable,
    amazon: listOn.includes('amazon'),
  }

  /* --------------------------------------------------------------------- Draft and save */

  // A save from an earlier visit has no draft: its answers are saved, and another product's draft stays as it is.
  // The answers as typed: `typed` leaves "Let Kuinn suggest" out while its switch is still being read.
  const draft = useGuidedDraft({ tenantId, initial, values: rawValues, photos: photos.kept, names: [...lost, ...images.map(photoRef)], mine: mine && !restored && !follow })
  const mayWrite = can('listing:generate') && !aiPaused
  const save = useGuidedSave({
    tenantId,
    values: typed,
    listable,
    listOn,
    mayWrite,
    photos,
    lost,
    draft,
    restored,
    follow,
    end,
    mine,
    onErrors: showErrors,
    onFinishedElsewhere: onStartAgain,
  })
  const { saved, conflict, formError, busy } = save
  // Once saved, the product's own answers count: its type may have been chosen on its page since.
  const values = saved?.values ?? typed

  // Client errors are re-checked on every change; one shows once its field was left or a save was
  // tried (react-hook-form's onTouched + reValidateMode onChange). Server errors win until edited.
  const clientErrors = useMemo(() => validateGuided(values, listable), [values, listable])
  const touch = (key: string) => setTouched((t) => (t.has(key) ? t : new Set(t).add(key)))
  // Client feedback 11 Nov: what each ticked marketplace is sent for the chosen category.
  const catalogItem = values.category.trim() ? catalogItems?.find((c) => c.category === values.category.trim()) : undefined
  const categoryMapping = catalogItem ? mappingText(catalogItem, listOn) : null
  const categoryUnmapped = catalogItem ? unmappedText(catalogItem, listOn) : null
  // Ticked by default before it is connected: said here too, for a seller who came straight from Home.
  const accounts = useConnectedMarketplaces()
  const connectLater = accounts.connected && !accounts.error ? listOn.filter((m) => !accounts.connected!.includes(m)) : []
  const draftStart = aiPaused ? 'ai_paused' : !values.category.trim() && (values.kuinnSuggests || values.notListed) ? 'no_category' : 'now'
  // W3C-42: the backend's publishable for the ticked marketplaces, as a calm label only.
  const publishOpen = usePublishOpen()
  const categoryPublish = Object.values(publishNotes(catalogItems, values.category, listOn, publishOpen)).filter((n) => n !== undefined)

  // SI12: what the ticked marketplaces need for this category, while it is empty. Item 4: with
  // "Let Kuinn suggest" on, the needs known without a category, so nothing surprises after save.
  const requirements = useRequirements(requirementsCategory(values.category, values.kuinnSuggests || values.notListed))
  const filled: Filled = {
    brand_name: !values.ownBrand || !!values.brandName.trim(),
    identifier: barcodeGiven(values),
    gender: !!values.gender,
    fabric_type: !!(values.attrs.fabric_type ?? '').trim(),
    color: !!(values.attrs.color ?? '').trim(),
    mrp: !!values.mrp.trim(),
    selling_price: !!values.sellingPrice.trim(),
    hsn_code: !!values.hsn.trim(),
    package_size: packageHasSize(values.pkg),
    product_size: packageHasSize(values.item),
    package_weight: packageHasWeight(values.pkg),
    country_of_origin: !!values.country.trim(),
    // This product's own only once its required fields are typed; the brand's is not counted
    // missing while it loads.
    manufacturer: manufacturerGiven(values, ctx.brandManufacturer),
    size_chart: hasSizeRows(values.sizeChart),
    style: styleFilled(values.category, values.attrs),
  }
  const needs = missingNeeds(requirements.data, listOn, filled)
  const home = isHomeCategory(values.category, catalogItem?.group)
  const missing = stillNeeded(values, ctx, needs, listOn)
  const photoViews = requirements.data?.photo_views
  const gaps = newProductGaps(photoViews, filledViews(images), { hasChart: hasSizeRows(values.sizeChart), sellOn: listOn })

  const chartNeeded = !!photoViews?.some((v) => v.view === 'size_chart' && requirementFor(v, listOn) === 'required')

  /* ---------------------------------------------------------------------------- Screens */

  // Asked when the type needs it, and while nobody knows whether it does. A value from before always shows.
  const needsKnown = !!values.category.trim() && !!requirements.data
  const audience = !!values.gender || (needsKnown ? attrNeededBy('gender', requirements.data, ['amazon', 'flipkart']).length > 0 : !home)
  const facts: StepFacts = {
    photosFirst,
    home,
    fields: formAttrFields(values.category, values.attrs, requirements.data?.levels),
    attrs: values.attrs,
    folded: foldedForHome(home, requirements.data),
    audience,
    taxCode: listOn.includes('flipkart'),
    tiles: tilesFor(photoViews, { isVariant: false, sellOn: listOn }).map((t) => t.id),
  }
  const steps = stepsFor(facts)
  /** The closed lines that are open now: their questions are on the screen too. */
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(() => new Set())
  /** Everything wrong with the answers now, shown yet or not. */
  const [skuCheck, setSkuCheck] = useState<SkuCheck | null>(null)
  const skuTaken = !saved && skuCheck?.sku === values.sku.trim() ? skuCheck.taken : undefined
  const wrong: GuidedErrors = { ...clientErrors, ...(skuTaken ? { sku: skuTaken } : {}), ...serverErrors }
  const answers = { values: saved ? values : rawValues, facts, filled: filledViews(images), openGroups, brandManufacturer: ctx.brandManufacturer, errors: wrong }
  const step = openStep(follow ? 'check' : asked, { ...answers, steps, saved: !!saved || !!follow })
  // A link to a screen that cannot open now: the address follows the one that does.
  useEffect(() => {
    if ((asked !== undefined || follow) && asked !== step) onStep(step, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per address; `onStep` only navigates.
  }, [asked, step])
  const idx = steps.indexOf(step)

  /** Screens seen in this visit, and whether this one is new: only a new one moves on by itself. */
  const [visit, setVisit] = useState<{ step: StepId; fresh: boolean; seen: readonly StepId[] }>(() => ({ step, fresh: asked === undefined && !restored, seen: [step] }))
  /** Opened from the last screen: Next and Back go back there. */
  const [change, setChange] = useState<{ step: StepId; group: GroupId | null } | null>(null)
  if (visit.step !== step) {
    setVisit({ step, fresh: !visit.seen.includes(step), seen: [...visit.seen, step] })
    if (step === 'check') setChange(null)
  }
  const changing = change?.step === step

  // "Kuinn makes the SKU": one maker for Next and for the button beside the box.
  const maker = useMakeSku({ category: values.category, brandName: values.ownBrand ? values.brandName : storeName })
  const [madeSku, setMadeSku] = useState<string | null>(null)
  const [skuOpened, setSkuOpened] = useState(false)
  const skuOpen = skuOpened || !!conflict || (!maker.canMake && !values.sku.trim())
  /** Next makes the SKU, so its empty box is nothing to fix. */
  const skuComes = !values.sku.trim() && maker.canMake && !skuOpen

  const errors: GuidedErrors = {}
  for (const [k, msg] of Object.entries(clientErrors)) {
    // A required field left empty is flagged only once the person tries to go on, never just for losing
    // focus (calm first visit: the autofocused name would turn red as soon as the page blurs).
    const emptyRequired = (k === 'title' || k === 'sku' || k === 'category') && !values[k].trim()
    if (k === 'sku' && skuComes) continue
    if (submitCount > 0 || tried.has(stepOf(k, facts)) || (touched.has(k) && !emptyRequired)) errors[k] = k === 'category' && emptyRequired ? (suggestOn || !ownWordsOn ? 'Pick a type, or tap I am not sure.' : 'Pick a type, or write your own words.') : msg
  }
  Object.assign(errors, serverErrors)
  const skuShown = skuOpen || !!errors.sku

  /** Server errors for edited fields go away: keys equal to, or under, each prefix. */
  const clearServer = (...prefixes: string[]) =>
    setServerErrors((e) => {
      const next = { ...e }
      for (const k of Object.keys(next)) if (prefixes.some((p) => k === p || k.startsWith(`${p}.`))) delete next[k]
      return next
    })
  const FIELD_KEY: Partial<Record<keyof GuidedValues, string[]>> = {
    sku: ['sku', 'sizes.sku'],
    sizes: ['sizes'],
    title: ['title'],
    // The sizes, and what was wrong with them, belong to the type.
    category: ['category', 'sizes'],
    kuinnSuggests: ['category'],
    notListed: ['category'],
    styleNumber: ['style_number'],
    mrp: ['mrp', 'selling_price'],
    sellingPrice: ['selling_price'],
    composition: ['composition', 'attr.fiber_composition'],
    sizeChart: ['size_chart'],
    manufacturer: ['manufacturer'],
    ownManufacturer: ['manufacturer'],
    gender: ['gender'],
    ownBrand: ['brand_name'],
    brandName: ['brand_name'],
    hsn: ['hsn_code'],
    country: ['country_of_origin'],
    pkg: ['package'],
  }
  const set = (patch: Partial<GuidedValues>) => {
    if ('sku' in patch) save.clearConflict()
    setValues((v) => {
      const next = { ...v, ...patch }
      // The words belong to their own row: any other category drops them.
      if (next.category !== OTHER_CLOTHING) next.productType = ''
      // Another type has other sizes: the ones it lacks are asked again.
      if (next.category !== v.category) next.sizes = afterTypeChange(next.sizes, sizeProfileFor(v.category), sizeProfileFor(next.category))
      // The category's HSN heading is offered while the seller has not typed their own.
      if ('category' in patch && (!v.hsn.trim() || v.hsnSuggested)) {
        const hsn = suggestHsn(next.category)
        next.hsn = hsn ?? ''
        next.hsnSuggested = !!hsn
      }
      return next
    })
    clearServer(...Object.keys(patch).flatMap((k) => FIELD_KEY[k as keyof GuidedValues] ?? [k]))
  }
  const setAttr = (key: string, val: string) => {
    setValues((v) => ({ ...v, attrs: { ...v.attrs, [key]: val } }))
    clearServer(`attr.${key}`)
  }

  const focusOn = (what: FocusOn) => {
    pendingFocus.current = what
    setFocusTick((n) => n + 1)
  }

  /** Show these errors with the form's own, and go to the first one. */
  function showErrors(fields: GuidedErrors) {
    setServerErrors((e) => ({ ...e, ...fields }))
    const keys = errorOrder(Object.keys({ ...validateGuided(values, listable), ...fields }))
    const first = steps.flatMap((s) => keys.filter((k) => stepOf(k, facts) === s))[0]
    if (!first) return
    const at = stepOf(first, facts)
    if (at !== step) {
      setChange({ step: at, group: null })
      onStep(at, { replace: false })
    }
    focusOn('wrong')
  }

  // The save that was followed was refused: its reasons are on their fields, on another screen.
  useEffect(() => {
    if (end && !end.saved) showErrors(end.said.errors)
    else if (end) focusOn('question')
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for what the form opened with.
  }, [])

  /** What the last press did, said beside "is saved". */
  const [last, setLast] = useState<{ kind: 'save' | 'write'; out: SaveOutcome } | null>(end?.out ? { kind: end.kind, out: end.out } : null)
  const accepted = (out: SaveOutcome | undefined) => out?.written.filter((o) => o.kind === 'accepted').length ?? 0
  const [wrote, setWrote] = useState(() => accepted(last?.out))

  const onVariants = async () => {
    const before = save.isSaved()
    if (!before) setSubmitCount((n) => n + 1)
    // The ticked sizes are not sent: they are filled in on the page that opens.
    const out = await save.save({ sizes: false })
    if (!out || gone.current) return
    // Photos that did not go up are said here once; the button in that card moves on without them.
    if (out.unfinished && !before) return focusOn('title')
    if (!sizesOf(values).length) save.letGo()
    toast.success('Product saved', { description: `${out.product.sku} is in your catalog. Add its sizes and colours next.` })
    const on = serializeListOn(listOn)
    void navigate({ to: '/add/variants', search: { product: out.product.id, ...(on ? { on } : {}) } })
  }

  const noWriting = !listOn.length
    ? 'No marketplace is chosen, so Kuinn writes nothing.'
    : aiPaused
      ? 'AI is paused. Ask for the listing once it is back.'
      : !can('listing:generate')
        ? 'Your role can’t ask for a listing. An owner or operator can.'
        : draftStart === 'no_category'
          ? 'Kuinn writes once the product has a type.'
          : null

  const onSend = () => {
    // Nothing is created while the photo and the answers do not agree. A refused answer comes first: it is asked for on its field.
    if (!save.isSaved() && willWrite && (doubt || early.running) && !Object.keys(clientErrors).length) {
      setSubmitCount((n) => n + 1)
      setWriteNext(true)
      if (doubt) focusOn('question')
      return
    }
    return writeNow()
  }
  const writeNow = async () => {
    if (!save.isSaved()) setSubmitCount((n) => n + 1)
    const out = await save.saveAndWrite()
    if (!out) return
    onWritten(out)
  }

  /** Says what this press did. A question comes first, else the title says it. */
  const onWritten = (out: SaveOutcome) => {
    setWrote((n) => n + accepted(out))
    setLast({ kind: 'write', out })
    focusOn('question')
  }

  /** The question about the photo is answered: the writing goes on by itself. */
  const onAnswered = async (answer: Promise<SaveOutcome | null>) => {
    const out = await answer
    if (out) onWritten(out)
  }

  /** Saves the product and its photos. Nothing is written, so nothing is paid. */
  const onSaveOnly = async () => {
    setWriteNext(false)
    setSubmitCount((n) => n + 1)
    const out = await save.save()
    if (!out) return
    setLast({ kind: 'save', out })
    focusOn('title')
  }

  /** Asks for the listing without the sizes that were not added. */
  const onWriteAnyway = async () => {
    const out = await save.writeAnyway()
    if (out) onWritten(out)
  }

  // SI14: no type yet, so no writing can start. Kuinn's suggestion waits on the product page. With sizes
  // left the listing is not mentioned: asked for there, it would leave them out.
  const suggesting = !!saved && !saved.product.category && values.kuinnSuggests
  const notChecked = last?.out.unchecked ? ` ${NOT_CHECKED}` : ''
  const outcome = !last
    ? null
    : last.kind === 'save'
      ? 'No listing is written yet.'
      : accepted(last.out)
        ? `Nothing is sent until you approve.${notChecked}`
        : suggesting
          ? `Kuinn is suggesting a type.${last.out.sizesLeft ? '' : ' Choose it on the product page, then ask for the listing.'}`
          : noWriting

  /* ------------------------------------------------------- The photo check before the save */

  const colourStep = stepOf('attr.color', facts)
  const front = images.find((i) => i.slot === 'main')
  const early = usePhotoDraft({
    front: front?.stage.kind === 'staged' ? { storageKey: front.stage.storageKey, kept: front.kept } : null,
    draftId: photos.kept.draftId,
    title: values.title,
    category: values.category,
    productType: values.productType,
    colour: values.attrs.color ?? '',
    away: !saved && !follow && mine && can(OP_ACTION['POST /catalog/photo-checks']) && step !== 'photos' && step !== 'what' && step !== colourStep,
  })
  const doubt = saved || follow ? null : early.clash
  const doubtAt = doubt?.about === 'colour' && doubt.field === 'color' ? 'color' : 'type'
  const doubtStep: StepId = doubtAt === 'color' ? colourStep : 'what'
  /** The button that writes was pressed: it goes on by itself once the check has ended and its question is answered. */
  const [writeNext, setWriteNext] = useState(false)
  if (writeNext && (step !== 'check' || saved)) setWriteNext(false)
  const waitsForCheck = writeNext && !doubt
  /** A new front photo is still going to the store: its check comes after. */
  const checkComes = early.running || front?.stage.kind === 'staging'
  const [doubtError, setDoubtError] = useState<string | null>(null)
  const [swapping, setSwapping] = useState(false)

  const isPending = busy !== null
  const phaseLabel = save.phase ? phaseText(save.phase) : null
  // Said only when saving really starts the writing: a marketplace is ticked, AI is on, this role
  // may ask for it, and the type is not left for later.
  const willWrite = (listOn.length > 0 || listOnPending) && draftStart === 'now' && mayWrite
  /** The photo and the answers do not agree, and a listing waits for the answer. After the sizes, as the writing itself. */
  const clash = saved?.writes.length && !sizesOpen(saved.sizes) && !save.rechecking ? save.clash : null
  const left = saved
    ? leftToDo({
        images,
        lost,
        sizes: saved.sizes,
        typed: !!saved.product.category,
        writes: saved.writes,
        writeErrors: save.writeErrors,
        asks: clash !== null,
        cannotWrite: mayWrite ? undefined : (noWriting ?? undefined),
      })
    : []
  /** Saved, and its listing was never asked for: the button says that it writes, because writing is paid. */
  const sizesLeft = !!saved && sizesOpen(saved.sizes)
  const canAsk = !!saved && !saved.asked && willWrite && !sizesLeft
  const photosFailed = images.some((i) => i.stage.kind === 'failed')
  const canRetry = !!saved && !canAsk && ((mayWrite && saved.writes.length > 0 && !clash) || photosFailed || (sizesLeft && !!saved.product.category))
  /** Sizes that waited for a type were never sent: that is no second try. */
  const firstSizes = sizesLeft && !saved.asked && !photosFailed && !saved.sizes!.file && !saved.sizes!.job && !saved.sizes!.reason && !Object.keys(saved.sizes!.why).length
  /** Not while the sizes may still be added: the listing would close the door on them. */
  const canWriteAnyway = sizesLeft && !saved.sizes!.job && !!saved.product.category && mayWrite && (saved.writes.length > 0 || (!saved.asked && willWrite))
  const openSaved = () => {
    // A listing that waits for AI to come back keeps its request key, and sizes that are not added stay known. Photos can be added on the product page too.
    if (!saved!.writes.length && !sizesLeft) save.letGo()
    void navigate({ to: '/products/$productId', params: { productId: saved!.product.id } })
  }
  const startNew = () => {
    save.letGo()
    photos.kept.drop()
    onStartAgain()
  }
  const writeLabel = `Write my ${listOn.length > 1 ? 'listings' : 'listing'}`
  /** What the bar and the page show. While a save runs they stay as they were when it was pressed. */
  const barNow = { saved: !!saved, done: !!saved && !canAsk && !canRetry, label: canRetry ? (firstSizes ? `Add the ${saved!.sizes!.left.length === 1 ? 'size' : 'sizes'}` : 'Try again') : canAsk || willWrite ? writeLabel : 'Save product' }
  const [barIdle, setBarIdle] = useState(() => (!follow ? barNow : follow.again ? { ...barNow, done: false } : { saved: false, done: false, label: willWrite ? writeLabel : 'Save product' }))
  if (!isPending && JSON.stringify(barNow) !== JSON.stringify(barIdle)) setBarIdle(barNow)
  const bar = isPending ? barIdle : barNow
  // What a save leaves to do is kept by the tab that has the draft, so another tab saves nothing.
  const cannotSave = isPending || listOnPending || save.rechecking || !mine

  const latestWrite = useRef(writeNow)
  useEffect(() => {
    latestWrite.current = writeNow
  })
  useEffect(() => {
    if (!waitsForCheck) return
    const go = () => {
      setWriteNext(false)
      void latestWrite.current()
    }
    // Never for long: the photo is checked again before anything is written.
    const t = setTimeout(go, checkComes ? WRITE_WAIT_MS : 0)
    return () => clearTimeout(t)
  }, [waitsForCheck, checkComes])

  const onDoubtAnswer = (answer: ClashAnswer) => {
    setDoubtError(null)
    if (answer.kind === 'colour') setAttr('color', answer.colour)
    else if (early.checkId && doubt) photos.keepFront(keepOf(early.checkId, doubt, { category: values.category, productType: values.productType, colour: values.attrs.color ?? '', title: values.title }, front?.kept))
    // The card goes: focus stays on the page, at the answer that was asked about.
    focusOn(step === 'check' ? 'title' : doubtAt)
  }
  const onDoubtPhoto = async (file: File) => {
    setDoubtError(null)
    setSwapping(true)
    const problem = await photos.swapFront(file).finally(() => setSwapping(false))
    if (gone.current) return
    setDoubtError(problem)
    clearServer('images')
    focusOn(problem ? 'question' : 'title')
  }
  /** Go to the answer that was asked about, with the question or with its box in focus. */
  const goToDoubt = (what: FocusOn) => {
    move.stop()
    byItself.current = false
    if (step === doubtStep) return focusOn(what)
    if (step === 'check') setChange({ step: doubtStep, group: null })
    arriveOn.current = what
    // The question is brought into view there, so the page does not go to its top after it.
    onStep(doubtStep, { replace: false, resetScroll: false })
  }

  /* ----------------------------------------------------------------------------- Moving */

  const [unsentWords, setUnsentWords] = useState(false)
  const [askedWords, setAskedWords] = useState(false)
  /** The size in the "Other size" box, not added yet. */
  const [otherSize, setOtherSize] = useState('')
  const stepNow = useRef(step)
  useEffect(() => {
    stepNow.current = step
  })

  /** What is wrong on this screen shows, and focus goes to the first of it. */
  const stay = () => {
    setTried((t) => new Set(t).add(step))
    setTries((n) => n + 1)
    focusOn('wrong')
  }

  const wrongHere = Object.keys(wrong).some((k) => stepOf(k, facts) === step && !(k === 'sku' && skuComes))
  /** The form goes on without a press: the person may still be on the way to Next. */
  const byItself = useRef(false)

  /** Leave this screen for `to`, unless something on it is wrong or half filled. Next, Skip and moving on all come here. */
  const leaveFor = async (to: StepId, how: 'pressed' | 'moved' = 'pressed') => {
    move.stop()
    byItself.current = how === 'moved'
    if (!saved) {
      if (wrongHere) return stay()
      if (step === 'sizes' && otherSize.trim() && !home) {
        if (sizeProblem(otherSize)) return stay()
        // Typed and not added: it is taken along, and checked with the others.
        const sizes = addSize(values.sizes, otherSize, sizeProfileFor(values.category, requirements.data))
        set({ sizes })
        setOtherSize('')
        if (Object.keys(validateGuided({ ...values, sizes }, listable)).some((k) => stepOf(k, facts) === step)) return stay()
      }
      if (step === 'what' && unsentWords && !askedWords) return setAskedWords(true)
      if (step === 'what' && !values.sku.trim()) {
        const made = await maker.make()
        if (gone.current || stepNow.current !== 'what') return
        if (!made) {
          setSkuOpened(true)
          return stay()
        }
        setMadeSku(made)
        set({ sku: made })
      }
    }
    onStep(to, { replace: false })
  }
  const nextStep: StepId = changing ? 'check' : (steps[idx + 1] ?? 'check')
  const next = () => void leaveFor(nextStep)
  const back = () => {
    move.stop()
    byItself.current = false
    if (changing) onStep('check', { replace: false })
    else if (idx > 0) onStep(steps[idx - 1]!, { replace: false })
    else void navigate({ to: '/add' })
  }
  const open = (row: CheckRow) => {
    byItself.current = false
    setChange({ step: row.step, group: row.group ?? null })
    if (row.group === 'sku') setSkuOpened(true)
    onStep(row.step, { replace: false })
  }
  const goToPhotos = () => {
    byItself.current = false
    // From the last screen it is a change like any other: Next comes back here.
    if (step === 'check') setChange({ step: 'photos', group: null })
    onStep('photos', { replace: false })
  }
  const move = useMoveOn(() => void leaveFor(nextStep, 'moved'))
  // The browser's Back is no key and no tap here, so the screen itself stops the pause.
  const stopMoving = move.stop
  useEffect(() => stopMoving(), [step, stopMoving])

  // A finished question is looked at once, after its answer is in. Typing never comes here.
  const [finished, setFinished] = useState({ n: 0, enter: false })
  const picked = (enter = false) => setFinished(({ n }) => ({ n: n + 1, enter }))
  useEffect(() => {
    if (!finished.n) return
    // Enter asks to go on: like Next, it says what is in the way.
    if (finished.enter && wrongHere && !saved && !isPending) return stay()
    // A SKU still being looked up may be taken: it waits for Next.
    if (step === 'what' && skuShown && values.sku.trim() && (skuCheck?.sku !== values.sku.trim() || skuCheck.kind === 'checking')) return
    // The SKU box is a question too once it shows.
    const shown = skuShown ? new Set(openGroups).add('sku') : openGroups
    const photosGood = step !== 'photos' || (!photos.leftOut.length && !photos.reading && !images.some((i) => i.stage.kind === 'failed'))
    if (visit.fresh && !changing && !saved && !isPending && !maker.making && mine && movesOnByItself(step) && photosGood && allAnswered(step, { ...answers, openGroups: shown })) move.start()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per finished question, with the answers of that moment.
  }, [finished])

  // The first screen of the visit answers at once: nothing was pressed in this place before it.
  const press = useLatePress(`${step} ${isPending}`, () => (step === 'check' ? QUIET_MS.last : byItself.current ? QUIET_MS.moved : QUIET_MS.pressed))
  /** For the buttons that go on, save or write: not with a press that was meant for something else. */
  const onPress = (act: () => unknown) => (e: MouseEvent) => {
    if (!press.late(e)) void act()
  }

  // A new screen starts at its title, so a screen reader hears it. The first one keeps the page's own focus.
  const shownStep = useRef(step)
  useEffect(() => {
    if (shownStep.current === step) return
    shownStep.current = step
    pendingFocus.current ??= arriveOn.current ?? 'title'
    arriveOn.current = null
    setFocusTick((n) => n + 1)
  }, [step])
  useEffect(() => {
    if (!focusTick || !pendingFocus.current || busy !== null) return
    const what = pendingFocus.current
    pendingFocus.current = null
    if (what === 'wrong' && focusFirstInvalid(cardRef.current)) return
    if (what === 'question' && questionRef.current) {
      questionRef.current.focus()
      // Focus alone does not move a card that is half in view: its answers would stay under the bar.
      questionRef.current.scrollIntoView({ block: 'nearest' })
      return
    }
    const box = what === 'type' ? '#g-category' : what === 'color' ? ':is(#g-attr-color-other, #g-attr-color)' : null
    const at = box ? cardRef.current?.querySelector<HTMLElement>(box) : null
    if (at) return at.focus()
    titleRef.current?.focus()
  }, [focusTick, busy])

  /* ---------------------------------------------------------------------------- What shows */

  /** An unfinished product from before: said once, on the first screen, so its answers never slip into a new one. */
  const [offer, setOffer] = useState(() => offerDraft && mine && !!initial && asked === undefined)
  const offered = offer && !saved && !conflict && visit.seen.length === 1
  const layout = layoutOf(step, facts)
  const doubtCard = doubt ? (
    <PhotoClashCard
      key={`${early.checkId}`}
      ref={questionRef}
      clash={doubt}
      mayAnswer
      note={writeNext ? 'Kuinn writes after you answer.' : willWrite ? 'You can go on. Kuinn writes after you answer.' : 'You can go on and answer later.'}
      busy={isPending || swapping}
      error={doubtError}
      onAnswer={onDoubtAnswer}
      onPhoto={(file) => void onDoubtPhoto(file)}
      onDetails={() => goToDoubt(doubtAt)}
      onPress={onPress}
    />
  ) : null
  const f: StepForm = {
    values,
    set,
    setAttr,
    onExtra: (extra, changed) => {
      setValues((v) => ({ ...v, extra }))
      clearServer(...changed.map((i) => `extra.${i}`))
    },
    touch,
    errors,
    hasError: (...prefixes) => Object.keys(errors).some((k) => prefixes.some((p) => k === p || k.startsWith(`${p}.`))),
    submitCount: submitCount + tries,
    picked: () => picked(),
    facts,
    layout,
    listOn,
    requirements: requirements.data,
    wanted: changing ? change.group : null,
    clash: doubtCard && step === doubtStep ? { at: doubtAt, card: doubtCard } : null,
    onGroup: (id, on) =>
      setOpenGroups((g) => {
        if (g.has(id) === on) return g
        const n = new Set(g)
        if (on) n.add(id)
        else n.delete(id)
        return n
      }),
  }
  const card = needsCard(values, missing, listOn, { answered: !!requirements.data, photosNeeded: gaps.filter((g) => g.requirement === 'required').length })
  const readsPhotos = !home && images.length > 0 && !(values.attrs.fit ?? '').trim()
  const typeLabel = values.category.trim() ? (values.category.trim() === OTHER_CLOTHING ? categoryText(values.category, values.productType) : (catalogItem?.label ?? categoryLabel(values.category.trim()))) : null

  const screen: Record<StepId, () => ReactNode> = {
    photos: () => (
      <NewProductImages
        images={images}
        onAdd={addImages}
        onRemove={(id) => {
          photos.remove(id)
          clearServer('images')
        }}
        onRetry={photos.retry}
        leftOut={photos.leftOut}
        checking={photos.reading}
        error={errors.images}
        locked={isPending}
        views={photoViews}
        sellOn={listOn}
        hasChart={hasSizeRows(values.sizeChart)}
      />
    ),
    what: () => (
      <WhatStep
        f={f}
        type={{
          catalog: catalogItems,
          lampsEnabled: lamps.enabled,
          suggestOn,
          ownWordsOn,
          hidden: hiddenSlugs,
          mapping: categoryMapping,
          publish: categoryPublish,
          unmapped: categoryUnmapped,
        }}
        storeName={storeName}
        first={visit.seen.length === 1}
        sku={{ open: skuShown, onOpen: () => setSkuOpened(true), made: madeSku, maker, onCheck: setSkuCheck, ours: conflict?.mine === true || !!saved }}
        onUnsentWords={(on) => {
          setUnsentWords(on)
          setAskedWords(false)
        }}
        askAboutWords={askedWords && unsentWords}
      />
    ),
    look: () => <LookStep f={f} />,
    price: () => <PriceStep f={f} />,
    label: () => <LabelStep f={f} />,
    sizes: () => <SizesStep f={f} other={{ text: otherSize, onText: setOtherSize }} onMoreSizes={onPress(onVariants)} cannotSave={cannotSave} />,
    pack: () => <PackStep f={f} maker={{ state: brand.isPending ? 'pending' : brand.error ? 'error' : 'ready', party: brandParty, retry: () => void brand.refetch(), canSet: can(OP_ACTION['PATCH /brand-profile']) }} />,
    check: () => (
      <CheckStep
        onOpen={open}
        c={{
          rows: answerRows(values, { facts, photos: images.length, brandMaker: brandParty?.legal_name ?? null, typeLabel }),
          needed: neededRows(missing, gaps, facts, chartNeeded ? chartLacks(values) : []),
          needsState: requirements.isError ? 'error' : requirements.isLoading ? 'pending' : 'ready',
          onRetryNeeds: () => void requirements.refetch(),
          allSet: card.kind === 'so_far' ? card.text : 'Everything it needs is filled in.',
          listOn,
          listOnPending,
          onListOn: (m) => onListOn?.(m),
          connected: accounts.connected,
          connectedUnknown: !!accounts.error,
          connectLater: connectLater.map((marketplace) => ({ marketplace, text: connectFirstText(marketplace, draftStart) })),
          aiPaused,
          notes: [
            ...(readsPhotos && willWrite ? ['Kuinn reads the fit from your photos. You confirm it after.'] : []),
            ...(values.barcode.none && !values.barcode.exempt && listOn.includes('amazon') ? ['Amazon may ask for a barcode, or its approval to list without one.'] : []),
          ],
          twoColours: nameAgainstColour(values.title, values.attrs.color),
          reason: listOnPending ? null : noWriting,
          locked: bar.saved,
        }}
      />
    ),
  }
  const subtitle: Partial<Record<StepId, string>> = {
    photos: photosFirst ? 'The front photo matters most.' : 'You can add them later. A front photo is needed before you approve.',
    label: 'Kuinn never guesses these.',
    pack: listOn.length ? `${marketplaceNames(listOn)} ${listOn.length > 1 ? 'use' : 'uses'} this for delivery.` : 'This is used for delivery.',
    check: saved || isPending ? undefined : willWrite ? 'Nothing is sent until you approve.' : undefined,
  }
  const writing = wrote > 0 && !left.length
  /** On the last screen the result is the title: there is nothing left to check. */
  const result = step === 'check' && saved && !isPending ? (writing ? `Kuinn is writing your ${wrote > 1 ? 'listings' : 'listing'}` : 'Your product is saved') : null
  const title = result ?? (step === 'photos' && !photosFirst ? 'Do you have photos yet?' : STEP_TITLE[step])
  const status = waitsForCheck
    ? phaseText({ kind: 'checking' })
    : isPending
      ? `${saved ? 'Saved. ' : ''}${phaseLabel ?? ''}`
      : saved
        ? `Saved ${format(new Date(saved.product.created_at), 'HH:mm')}`
        : listOnPending && step === 'check'
          ? 'Loading marketplaces…'
          : draft.savedAt
            ? `Kept in this browser ${format(new Date(draft.savedAt), 'HH:mm')}`
            : null
  const spinner = <Spinner data-icon="inline-start" aria-hidden />

  return (
    <div className="flex min-h-[calc(100svh-56px)] flex-col items-center sm:px-4 sm:py-6">
      <div ref={cardRef} className="flex w-full max-w-xl flex-1 flex-col sm:flex-none">
        <div className="flex flex-col gap-3 not-empty:max-sm:px-4 not-empty:max-sm:pt-4 not-empty:sm:mb-4">
          {!mine ? (
            <Banner
              tone="attention"
              role="status"
              title="This product is open in another tab"
              data-testid="other-tab"
              action={
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="max-sm:min-h-11!"
                  onClick={() => {
                    const typed = rawValues !== firstValues || images.length > 0
                    // It opens again from the draft as it is now, with the names of the photos chosen in the other tab.
                    if (!typed) photos.kept.drop()
                    onUseHere(typed)
                  }}
                >
                  Use this tab
                </Button>
              }
            >
              What you type here is not kept or saved until you use this tab.
            </Banner>
          ) : null}
          {offered ? (
            <Banner
              tone="info"
              role="status"
              title="You have an unfinished product"
              data-testid="unfinished-draft"
              action={
                <>
                  <Button type="button" variant="secondary" size="sm" className="max-sm:min-h-11!" onClick={() => setOffer(false)}>
                    Continue
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="max-sm:min-h-11!"
                    onClick={() => {
                      draft.forget()
                      photos.kept.drop()
                      onStartAgain()
                    }}
                  >
                    Start new
                  </Button>
                </>
              }
            >
              <span className="line-clamp-2 [overflow-wrap:anywhere]">
                {initial!.values.title.trim() || 'No name yet'}, from {isToday(new Date(initial!.savedAt)) ? 'today' : format(new Date(initial!.savedAt), 'd MMM')}. Continue, or start new?
              </span>
            </Banner>
          ) : null}
          {!saved && !offered && lost.length && mine && (step === 'photos' || step === 'check' || visit.seen.length === 1) ? (
            <Banner
              tone="info"
              role="status"
              title="Add your photos again"
              data-testid="photos-again"
              action={
                <>
                  {step !== 'photos' && openStep('photos', { ...answers, steps, saved: false }) === 'photos' ? (
                    <Button type="button" variant="secondary" size="sm" className="max-sm:min-h-11!" onClick={goToPhotos}>
                      Go to photos
                    </Button>
                  ) : null}
                  <Button type="button" variant="ghost" size="sm" className="max-sm:min-h-11!" onClick={() => photos.kept.setLost([])}>
                    I don’t need them
                  </Button>
                </>
              }
            >
              <span className="[overflow-wrap:anywhere]">
                Photos are lost when the page reloads or closes, or when you sign out.{isEmptyGuided(values) ? '' : ' Your answers are still here.'} You had chosen: {lost.map(refName).join(', ')}.
              </span>
            </Banner>
          ) : null}
          {conflict && !saved ? (
            <div data-testid="sku-conflict">
              <Banner tone={conflict.mine ? 'success' : 'attention'} role="status" title={conflict.mine ? `${conflict.product.title} is already saved` : `${conflict.product.sku} is already in your catalog`}>
                {conflict.mine
                  ? `The connection dropped, but the save went through.${conflict.changed ? ' What you changed after that is not in it: change it on the product page.' : ''} `
                  : 'Use a different SKU for a new product, or open the existing one. '}
                <Link to="/products/$productId" params={{ productId: conflict.product.id }} className="font-semibold underline">
                  Open {conflict.product.sku}
                </Link>
                {conflict.mine ? (
                  <>
                    {' · '}
                    <button
                      type="button"
                      className="focus-ring rounded font-semibold underline"
                      disabled={isPending}
                      onClick={() => {
                        setServerErrors({})
                        void save.continueWith(conflict.product).then((out) => {
                          if (out && step !== 'check') onStep('check', { replace: false })
                        })
                      }}
                    >
                      Continue with it
                    </button>
                  </>
                ) : null}
              </Banner>
            </div>
          ) : null}
          {formError ? (
            <Banner tone="danger" role="alert" title="Couldn’t save this product">
              {isApiError(formError) && formError.status === 0
                ? 'Can’t reach the server. Your draft is kept in this browser; try again.'
                : isApiError(formError)
                  ? formError.message
                  : 'Something went wrong. Try again.'}
              {isApiError(formError) ? <ReferenceId id={formError.correlationId} className="mt-1" /> : null}
            </Banner>
          ) : null}
        </div>

        <section aria-labelledby="g-heading" className="flex flex-1 flex-col bg-surface sm:min-h-[min(32rem,calc(100svh-6.5rem))] sm:rounded-card sm:border sm:border-line sm:shadow-raised-sm" data-testid="guided-card" data-step={step} data-settled={press.settled || undefined}>
          <div className="@container flex flex-1 flex-col px-4 pt-4 pb-3 sm:px-6 sm:pt-5">
            <StepProgress at={idx} of={steps.length - 1} filling={move.moving} />
            {/* The new title is read out when focus goes to it, with where the person is. */}
            <h1 id="g-heading" ref={titleRef} tabIndex={-1} aria-describedby="g-progress" className="mt-4 font-display text-h1 text-balance text-ink outline-none">
              {title}
            </h1>
            {subtitle[step] ? <p className="mt-1 text-body text-pretty text-ink-2">{subtitle[step]}</p> : null}
            <div key={step} className="mt-5 flex flex-1 animate-page-in flex-col gap-4">
              {clash && step === 'check' ? (
                <PhotoClashCard
                  key={`${clash.imageId} ${clash.checkedAt}`}
                  ref={questionRef}
                  clash={clash}
                  mayAnswer={can(OP_ACTION['PATCH /products/{product_id}'])}
                  note="Kuinn writes after you answer."
                  busy={cannotSave}
                  error={save.clashError}
                  onAnswer={(answer) => void onAnswered(save.answerClash(answer))}
                  onPhoto={(file) => void onAnswered(save.changePhoto(file))}
                  // The answers are locked here. The listing stays noted, so the person can come back to it.
                  onDetails={(edit) => void navigate({ to: '/products/$productId', params: { productId: saved!.product.id }, search: { edit } })}
                  onPress={onPress}
                />
              ) : null}
              {/* It may come while the person answers something else: said once, and their place stays. */}
              <p className="sr-only" role="status">
                {doubt && step !== doubtStep ? clashWords(doubt).title : ''}
              </p>
              {doubt && step === 'check' ? doubtCard : null}
              {doubt && step !== 'check' && step !== doubtStep ? (
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-tile border border-attention-line bg-attention-bg px-3 py-2" data-testid="photo-clash-line">
                  <p className="min-w-0 text-small [overflow-wrap:anywhere] text-ink">{clashWords(doubt).title}</p>
                  <Button type="button" variant="secondary" size="sm" className="max-sm:min-h-11! pointer-coarse:min-h-11!" disabled={isPending} onClick={() => goToDoubt('question')} data-testid="photo-clash-open">
                    Answer
                  </Button>
                </div>
              ) : null}
              {saved && bar.saved ? (
                <SavedStatus
                  product={saved.product}
                  similar={step === 'check' && !isPending}
                  // The title above says "is saved" or "is writing" already.
                  short={result !== null && !writing}
                  left={isPending ? [] : left}
                  checking={save.rechecking}
                  said={isPending ? null : wrote && left.length ? `Kuinn is writing the ${wrote > 1 ? 'listings' : 'listing'}. Nothing is sent until you approve.${notChecked}` : outcome}
                  onWriteAnyway={canWriteAnyway && step === 'check' && !isPending ? onPress(onWriteAnyway) : undefined}
                  onSizes={step === 'sizes' && !saved.asked && !isPending ? onPress(onVariants) : undefined}
                  onPhotos={(lost.length || photosFailed) && step !== 'photos' && !isPending ? () => onStep('photos', { replace: false }) : undefined}
                />
              ) : null}
              {/* Locked while saving, and once saved: an edit made then would never be sent. Photos can still be added. */}
              <fieldset
                disabled={isPending || (!!saved && step !== 'photos')}
                aria-busy={isPending || undefined}
                className={cn('m-0 flex min-w-0 flex-col gap-4 border-0 p-0', TAP)}
                data-testid="guided-fields"
                onKeyDown={(e) => {
                  if (finishesHere(e)) picked(e.key === 'Enter')
                }}
              >
                {screen[step]()}
              </fieldset>
              {/* While a save runs, or waits for the photo check, it stays in view above the bar. */}
              <div className={cn('mt-auto flex min-h-11 items-center text-caption text-ink-2', (isPending || waitsForCheck) && 'sticky bottom-[calc(3.5625rem+max(0.75rem,env(safe-area-inset-bottom)))] z-10 bg-surface')}>
                <span aria-live="polite" data-testid="guided-status">
                  {status}
                </span>
              </div>
            </div>
          </div>

          <div data-slot="footer-bar" className={cn('sticky bottom-0 z-20 flex items-center justify-end gap-1 border-t border-line bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:rounded-b-card sm:px-6', NARROW_BAR)}>
            {step === 'check' && bar.done ? (
              <>
                <Button type="button" variant="ghost" size="lg" className="mr-auto -ml-3 px-3" onClick={startNew} data-testid="start-new-product">
                  Add another
                </Button>
                <Button type="button" size="lg" onClick={openSaved} data-testid="guided-send">
                  See it
                </Button>
              </>
            ) : (
              <>
                <Button type="button" variant="ghost" size="lg" className="mr-auto -ml-3 px-3" disabled={isPending || maker.making} onClick={step === 'check' && bar.saved ? startNew : back} data-testid={step === 'check' && bar.saved ? 'start-new-product' : 'guided-back'}>
                  {step === 'check' && bar.saved ? 'Add another' : 'Back'}
                </Button>
                {step === 'check' ? (
                  <>
                    {bar.saved ? (
                      <Button type="button" variant="ghost" size="lg" className="px-3" disabled={isPending} onClick={openSaved}>
                        See it
                      </Button>
                    ) : willWrite ? (
                      <Button type="button" variant="ghost" size="lg" className={cn('px-3 max-sm:px-2 max-sm:text-small', busy === 'save' && 'max-sm:gap-1')} disabled={cannotSave} onClick={onPress(onSaveOnly)} data-testid="guided-save-only">
                        {busy === 'save' ? spinner : null}
                        Save, write later
                      </Button>
                    ) : null}
                    {/* The spinner takes the room of the padding on a phone, so the bar never outgrows it. */}
                    <Button key="send" type="button" size="lg" className={isPending ? 'max-sm:gap-1 max-sm:px-2' : 'max-[400px]:px-4'} disabled={cannotSave || waitsForCheck} onClick={onPress(onSend)} aria-describedby={noWriting && !saved ? 'guided-reason' : undefined} data-testid="guided-send">
                      {busy === 'write' || waitsForCheck ? spinner : null}
                      {bar.label}
                    </Button>
                  </>
                ) : (
                  <>
                    {canSkip(step) && !changing && !saved ? (
                      <Button type="button" variant="ghost" size="lg" className="order-2 px-3" disabled={isPending} onClick={onPress(next)} data-testid="guided-skip">
                        Skip
                      </Button>
                    ) : null}
                    <Button key="next" type="button" size="lg" className="order-3" disabled={isPending || maker.making} onClick={onPress(next)} data-testid="guided-step">
                      {maker.making ? spinner : null}
                      {changing ? 'Done' : 'Next'}
                    </Button>
                    {/* Seen before Skip, reached after Next: Tab and Enter from the last box never jump over screens. */}
                    {canSkip(step) && idx > steps.indexOf('what') && nextStep !== 'check' && !saved ? (
                      <Button type="button" variant="ghost" size="lg" className="order-1 px-3 max-sm:px-2 max-sm:text-small" disabled={isPending || maker.making} onClick={onPress(() => leaveFor('check'))} data-testid="guided-skip-rest">
                        Skip the rest
                      </Button>
                    ) : null}
                  </>
                )}
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}

/** One short line per question screen. `filling`: this screen is done, and the next one's line fills before it opens. */
function StepProgress({ at, of, filling }: { at: number; of: number; filling: boolean }) {
  return (
    <div className="flex gap-1.5" data-testid="guided-progress">
      <span id="g-progress" className="sr-only">
        {at < of ? `Step ${at + 1} of ${of}` : 'Last step'}
      </span>
      {Array.from({ length: of }, (_, i) => (
        <span key={i} aria-hidden className="h-1 flex-1 overflow-hidden rounded-full bg-line">
          <span className={cn('block h-full origin-left rounded-full bg-brand transition-transform duration-300 ease-out motion-reduce:transition-none', i <= at || (filling && i === at + 1) ? 'scale-x-100' : 'scale-x-0')} />
        </span>
      ))}
    </div>
  )
}
