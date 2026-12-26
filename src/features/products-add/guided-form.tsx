/**
 * Guided form (hi-fi p09): one product at a time, section by section.
 *
 * The screen only: what it keeps and sends lives beside it. ./use-guided-draft.ts keeps the unsent
 * answers in this browser, per brand; ./use-draft-tab.ts lets one tab write them; ./use-guided-photos.ts
 * holds the photos, which are not kept; ./use-guided-save.ts makes the product once, sends its photos and,
 * on the button that writes, asks for the listings. Once the product exists its answers are locked, and
 * ./saved-status.tsx says what is left.
 *
 * The side panel ("Before you save") says what a listing will also need, never as a warning, then
 * the marketplaces chosen and the category. What no marketplace needs waits in one closed line per
 * group (./optional-group.tsx). Two marks only: "Needed to save" and "Needed for
 * {marketplace}". The star stays for facts Kuinn never fills. Readiness is checked only once the agent drafts the listing. The
 * category is a dropdown of the categories the agent can list, read from the backend
 * (features/products/catalog-categories.ts), with what each marketplace is sent for it and a
 * "Suggest" button (./category-suggest.tsx). The SKU is checked while it is typed and once more
 * before the save, and Kuinn can make one (./sku-field.tsx).
 */
import { Link, useNavigate } from '@tanstack/react-router'
import { format } from 'date-fns'
import { useEffect, useMemo, useRef, useState } from 'react'
import { isApiError } from '@/api/errors'
import {
  Banner,
  CONCEPT_ICON,
  FooterBar,
  Glyph,
  Icon,
  IconGlyph,
  IconTile,
  LaCard,
  LaField,
  MarketplaceName,
  SourceBadge,
  fieldHintId,
} from '@/components/la'
import { ScrollPane, SplitLayout } from '@/components/app/split-layout'
import { ReferenceId } from '@/components/states/reference-id'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { SuggestInput } from '@/components/ui/suggest-input'
import { Switch } from '@/components/ui/switch'
import type { ImageRole, ImageSlot } from '@/features/analytics-images/images/report'
import { useBrandManufacturer } from '@/features/products/api'
import { BarcodeField } from '@/features/products/barcode-field'
import { CompositionEditor, MoneyField, PartyFields, PickOrOtherField, SizeChartEditor, TextField } from '@/features/products/intake-fields'
import { sizeProfileFor } from '@/features/products/size-profile'
import {
  COLOURS,
  discountPercent,
  FABRIC_TYPES,
  hasSizeRows,
  partyPlace,
  type PartyDraft,
  type PartyField,
  type PartyOut,
} from '@/features/products/intake-model'
import { ATTRIBUTE_KEY_SUGGESTIONS, ATTRIBUTE_TEXT_MAX, TITLE_MAX } from '@/features/products/schema'
import { categoryText, offersOwnWords, OTHER_CLOTHING } from '@/features/products/own-words'
import { useCategorySuggestEnabled, useLampsEnabled } from '@/features/assist/flags'
import { CategorySelect } from '@/features/products/category-select'
import { hiddenCategories, mappingText, unmappedText, useCatalogCategories } from '@/features/products/catalog-categories'
import { publishNotes, usePublishOpen } from '@/features/listing-flow/publish-note'
import { tenantName, useMe, useSession } from '@/lib/auth'
import { AudienceSelect, BrandField } from '@/features/products/audience-fields'
import { OP_ACTION, useCan } from '@/lib/permissions'
import { useAiPaused } from '@/features/ai-credit/use-ai-paused'
import { toast } from '@/lib/toast'
import { focusFirstInvalid } from '@/lib/validation'
import { scrollRow } from '@/lib/scroll-row'
import { cn } from '@/lib/utils'
import type { Marketplace } from './catalog-model'
import { acceptedSummary } from './generate'
import { readDraft, readUnfinished } from './guided-draft'
import {
  ATTR_FIELDS,
  detailLabel,
  foldedForHome,
  foldedLine,
  formAttrFields,
  isHomeCategory,
  isOwnField,
  emptyGuided,
  errorOrder,
  manufacturerGiven,
  type AttrField,
  type GuidedContext,
  moreDetailsText,
  NEEDED_TO_SAVE,
  SECTIONS,
  sectionLabelFor,
  sectionOfError,
  needsCard,
  sectionStates,
  stillNeeded,
  validateGuided,
  type GuidedErrors,
  type GuidedValues,
  type NeededKey,
  type SectionId,
  type SectionState,
} from './guided-model'
import { serializeListOn, useConnectedMarketplaces } from './list-on'
import { connectFirstText } from '@/features/marketplaces/meta'
import { CategorySuggest } from './category-suggest'
import { CategoryRequestInput } from '@/features/category-requests/category-request-input'
import { draftBody, extraDescription } from './category-draft'
import { SkuField } from './sku-field'
import { NewProductImages } from './new-images'
import { filledViews, photoRef, refName, stillLost, type PhotoRef } from './new-images-model'
import { PhotosLeaveGuard } from './photos-leave-guard'
import { leftToDo } from './left-to-do'
import { SavedStatus } from './saved-status'
import { useDraftTab } from './use-draft-tab'
import { useGuidedDraft } from './use-guided-draft'
import { phaseText, useGuidedSave } from './use-guided-save'
import { neededForApproval, newProductGaps } from '@/features/analytics-images/images/photo-views'
import { useGuidedPhotos } from './use-guided-photos'
import { CountryField, HsnField, PackageFields } from '@/features/products/seller-field-inputs'
import { packageEmpty, packageHasSize, packageHasWeight, suggestHsn } from '@/features/products/seller-fields'
import { ONLY_YOU } from '@/features/products/field-sources'
import { styleFilled, styleSuggestions } from '@/features/products/style'
import { attrNeededBy, marketplaceNames, missingNeeds, neededForText, requirementsCategory, useRequirements, type Filled } from '@/features/products/needs'
import { normalizeBarcode } from '@/features/products/barcode'
import { IdGuide } from './id-guide'
import { OptionalGroup } from './optional-group'
import { STYLE_NUMBER_HINT } from './identifiers'

function SectionMark({ state }: { state: SectionState }) {
  if (state.kind === 'error')
    return (
      <span className="inline-flex h-[22px] min-w-[22px] items-center justify-center gap-0.5 rounded-full border border-danger-line bg-danger-bg px-1.5 text-caption font-bold text-danger">
        <Glyph status="error" />
        {state.count > 1 ? state.count : null}
        <span className="sr-only"> {state.count === 1 ? 'error' : 'errors'} to fix</span>
      </span>
    )
  if (state.kind === 'missing')
    return (
      <span className="inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full border border-attention-line bg-attention-bg px-1.5 text-caption font-bold text-attention">
        {state.count}
        <span className="sr-only"> still needed</span>
      </span>
    )
  if (state.kind === 'done')
    return (
      <span className="inline-flex size-[22px] items-center justify-center rounded-full border border-success-line bg-success-bg text-success">
        <Glyph status="live" />
        <span className="sr-only">done</span>
      </span>
    )
  return (
    <span className="inline-flex size-[22px] items-center justify-center rounded-full border border-dashed border-line-strong bg-field text-ink-2 shadow-inset-sm">
      <Glyph status="not-listed" />
      <span className="sr-only">not started</span>
    </span>
  )
}

/** The same nine sections with Photos in front: Next never comes back to it, and Back from it leaves the form. */
const PHOTOS_FIRST = [...SECTIONS.filter((s) => s.id === 'media'), ...SECTIONS.filter((s) => s.id !== 'media')]

interface GuidedFormProps {
  listOn: Marketplace[]
  /** The default marketplaces are still being read: saving waits, so a product never misses its draft. */
  listOnPending?: boolean
  /** "Photos and basics": the photos come first, then the name and SKU, then the rest as usual. */
  photosFirst?: boolean
  startAt?: SectionId
}

/** Each brand has its own form: a brand switch never carries one brand's answers into another's draft. */
export function GuidedForm(props: GuidedFormProps) {
  const { tenantId } = useSession()
  return <BrandGuidedForm key={tenantId} tenantId={tenantId} {...props} />
}

function BrandGuidedForm({ tenantId, ...props }: GuidedFormProps & { tenantId: string | null }) {
  const { tab, take } = useDraftTab(tenantId)
  /** Raised to open the form again from what the browser keeps: another product, or the draft of the tab before. */
  const [round, setRound] = useState(0)
  const again = () => setRound((n) => n + 1)
  if (tab === 'checking') return <div className="min-h-[calc(100svh-56px)]" aria-busy="true" />
  return (
    <GuidedFields
      key={round}
      {...props}
      tenantId={tenantId}
      mine={tab === 'mine'}
      onUseHere={(typed) => void take().then(() => (typed ? undefined : again()))}
      onStartAgain={again}
    />
  )
}

function GuidedFields({
  tenantId,
  mine,
  onUseHere,
  onStartAgain,
  listOn,
  listOnPending = false,
  photosFirst = false,
  startAt = photosFirst ? 'media' : 'identity',
}: GuidedFormProps & {
  tenantId: string | null
  /** This tab keeps the draft; another tab has it open otherwise. */
  mine: boolean
  /** Keep the draft in this tab from now on. `typed`: something was changed here, and stays. */
  onUseHere: (typed: boolean) => void
  onStartAgain: () => void
}) {
  const navigate = useNavigate()
  const can = useCan()
  const aiPaused = useAiPaused()
  // Another tab that keeps the draft also finishes its save: here only the draft is shown.
  const [restored] = useState(() => (mine ? readUnfinished(tenantId) : null))
  const [initial] = useState(() => (restored ? null : readDraft(tenantId)))
  const [firstValues] = useState(() => restored?.values ?? initial?.values ?? emptyGuided())
  const [rawValues, setValues] = useState<GuidedValues>(firstValues)
  // The categories and the classifier switch from the backend (client feedback 11 Nov); the
  // product-detail read stays as the fallback for the switch (SI14).
  const catalog = useCatalogCategories()
  const catalogItems = catalog.data?.items ?? null
  // SI14: "Let Kuinn suggest" counts only while the backend's classifier is on.
  const suggestOnFromProduct = useCategorySuggestEnabled()
  const suggestOn = suggestOnFromProduct || catalog.data?.suggest_enabled === true
  const lamps = useLampsEnabled()
  const values = useMemo(() => (suggestOn || !rawValues.kuinnSuggests ? rawValues : { ...rawValues, kuinnSuggests: false }), [rawValues, suggestOn])
  const [section, setSection] = useState<SectionId>(startAt)
  /** Errors from the last save attempt's API response, cleared per field as it is edited. */
  const [serverErrors, setServerErrors] = useState<GuidedErrors>({})
  /** Fields the person has left (blurred): their client errors show from then on. */
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set())
  /** Save attempts: after the first, every client error shows and re-checks on each change. */
  const [submitCount, setSubmitCount] = useState(0)
  /** Bumped to move focus to the first invalid field once its section has rendered. */
  const [focusTick, setFocusTick] = useState(0)
  const bodyRef = useRef<HTMLElement>(null)
  const storeName = tenantName(useMe().data)

  // The brand's default manufacturer: every product inherits it unless it sets its own.
  const brand = useBrandManufacturer()
  const brandParty = brand.data?.data.default_manufacturer ?? null
  const canManageBrand = can(OP_ACTION['PATCH /brand-profile'])

  /* ----------------------------------------------------------------------------- Images */

  const photos = useGuidedPhotos()
  const { images } = photos
  /** Photos chosen before a reload: the files are gone, so they are asked for again by name. */
  const [remembered, setRemembered] = useState<PhotoRef[]>(restored?.photos ?? initial?.photos ?? [])
  const lost = stillLost(remembered, images)
  // A pending focus move: it runs once the form is enabled again (focus() on a field inside the
  // disabled fieldset does nothing).
  const pendingFocus = useRef(false)
  const addImages = (files: File[], slot: ImageSlot, role: ImageRole | null = null) => {
    void photos.add(files, slot, role)
    clearServer('images')
  }

  const hasMain = images.some((i) => i.slot === 'main')
  const listable = useMemo(() => (catalogItems ? catalogItems.filter((c) => c.enabled).map((c) => c.category) : null), [catalogItems])
  // The seller's own words replace "My category isn’t here" and its request box.
  const ownWordsOn = offersOwnWords(catalogItems)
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
  // The answers as typed: `values` leaves "Let Kuinn suggest" out while its switch is still being read.
  const draft = useGuidedDraft({ tenantId, initial, values: rawValues, photos: [...lost, ...images.map(photoRef)], mine: mine && !restored })
  const mayWrite = can('listing:generate') && !aiPaused
  const save = useGuidedSave({
    tenantId,
    values,
    listable,
    listOn,
    mayWrite,
    photos,
    lost,
    draft,
    restored,
    mine,
    onErrors: showErrors,
    onLost: setRemembered,
    onFinishedElsewhere: onStartAgain,
  })
  const { saved, conflict, formError, busy } = save

  // Client errors are re-checked on every change; one shows once its field was left or a save was
  // tried (react-hook-form's onTouched + reValidateMode onChange). Server errors win until edited.
  const clientErrors = useMemo(() => validateGuided(values, listable), [values, listable])
  const errors = useMemo<GuidedErrors>(() => {
    const out: GuidedErrors = {}
    for (const [k, msg] of Object.entries(clientErrors)) {
      // A required field left empty is flagged only once a save is tried, never just for losing
      // focus (calm first visit: the autofocused name would turn red as soon as the page blurs).
      const emptyRequired = (k === 'title' || k === 'sku' || k === 'category') && !values[k].trim()
      if (submitCount > 0 || (touched.has(k) && !emptyRequired)) out[k] = msg
    }
    return { ...out, ...serverErrors }
  }, [clientErrors, serverErrors, touched, submitCount, values])
  const touch = (key: string) => setTouched((t) => (t.has(key) ? t : new Set(t).add(key)))
  useEffect(() => {
    if (!focusTick || !pendingFocus.current || busy !== null) return
    pendingFocus.current = false
    focusFirstInvalid(bodyRef.current)
  }, [focusTick, busy])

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
  const categoryPublish = Object.values(publishNotes(catalogItems, values.category, listOn, publishOpen))

  // SI12: what the ticked marketplaces need for this category, while it is empty. Item 4: with
  // "Let Kuinn suggest" on, the needs known without a category, so nothing surprises after save.
  const requirements = useRequirements(requirementsCategory(values.category, values.kuinnSuggests || values.notListed))
  const filled: Filled = {
    brand_name: !values.ownBrand || !!values.brandName.trim(),
    identifier: values.barcode.exempt || normalizeBarcode(values.barcode.value) !== '',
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
  // Feedback 7: the photos approval will need, said before the draft starts (it never blocks it).
  const photoViews = requirements.data?.photo_views
  const photosNeeded = neededForApproval(
    newProductGaps(photoViews, filledViews(images), { hasChart: hasSizeRows(values.sizeChart), sellOn: listOn }),
  )
  const missing = stillNeeded(values, ctx, needs, listOn)
  const card = needsCard(values, missing, listOn, { answered: !!requirements.data, photosNeeded: photosNeeded.length })
  const states = sectionStates(values, ctx, errors, missing)
  /** "Needed for Amazon", while the field is empty and a ticked marketplace needs it. */
  const need = (key: NeededKey) => neededForText(missing.find((m) => m.key === key)?.by ?? [])

  /** Server errors for edited fields go away: keys equal to, or under, each prefix. */
  const clearServer = (...prefixes: string[]) =>
    setServerErrors((e) => {
      const next = { ...e }
      for (const k of Object.keys(next)) if (prefixes.some((p) => k === p || k.startsWith(`${p}.`))) delete next[k]
      return next
    })
  const FIELD_KEY: Partial<Record<keyof GuidedValues, string[]>> = {
    sku: ['sku'],
    title: ['title'],
    category: ['category'],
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

  /** Show these errors with the form's own, and go to the first one. */
  function showErrors(fields: GuidedErrors) {
    setServerErrors((e) => ({ ...e, ...fields }))
    const first = errorOrder(Object.keys({ ...validateGuided(values, listable), ...fields }))[0]
    if (!first) return
    setSection(sectionOfError(first))
    pendingFocus.current = true
    setFocusTick((n) => n + 1)
  }

  /** A line about listings that did start, while something else keeps the page open. */
  const [writing, setWriting] = useState<string | null>(null)

  const onVariants = async () => {
    const before = save.isSaved()
    if (!before) setSubmitCount((n) => n + 1)
    const out = await save.save()
    if (!out) return
    // Photos that did not go up are said here once; the next press moves on without them.
    if (out.unfinished && !before) return
    save.letGo()
    toast.success('Product saved', { description: `${out.product.sku} is in your catalog. Add its variants next.` })
    const on = serializeListOn(listOn)
    void navigate({ to: '/add/variants', search: { product: out.product.id, ...(on ? { on } : {}) } })
  }

  const onSend = async () => {
    if (!save.isSaved()) setSubmitCount((n) => n + 1)
    const out = await save.saveAndWrite()
    if (!out) return
    const { product: p, written } = out
    const ok = written.filter((o) => o.kind === 'accepted').length
    const slots = acceptedSummary(written)
    const started = ok === 1 ? 'Kuinn is writing the listing' : 'Kuinn is writing the listings'
    if (out.unfinished) return setWriting(ok ? `${started}. Nothing is sent until you approve.` : null)
    if (ok) toast.success(started, { description: slots ? `${p.sku}: ${slots}` : `${p.sku}, for ${marketplaceNames(listOn)}. Nothing is sent until you approve.` })
    else
      toast.success('Product saved', {
        // SI14: no category yet, so no draft can start. Kuinn's suggestion waits on the product page.
        description: !p.category
          ? 'Kuinn is suggesting a category. Choose it on the product page, then ask for the listing.'
          : listOn.length && aiPaused
            ? 'AI is paused, so no listing was started. Start it from the product once AI is back.'
            : !listOn.length
              ? 'No marketplace was chosen, so no listing was started.'
              : can('listing:generate')
                ? 'Open it to see its listing.'
                : 'Your role can’t ask for a listing. An owner or operator can.',
      })
    void navigate({ to: '/products/$productId', params: { productId: p.id } })
  }

  const sectionLabel = sectionLabelFor(section, home)
  const order = photosFirst ? PHOTOS_FIRST : SECTIONS
  const idx = order.findIndex((s) => s.id === section)
  const isPending = busy !== null
  const nextSection = order[idx + 1]
  const phaseLabel = save.phase ? phaseText(save.phase) : null
  // Said only when saving really starts the writing: a marketplace is ticked, AI is on, this role
  // may ask for it, and the category is not left for later.
  const willWrite = (listOn.length > 0 || listOnPending) && draftStart === 'now' && mayWrite
  const showSendNote = willWrite && !listOnPending && !isPending && !saved
  const left = saved
    ? leftToDo({
        images,
        lost,
        writes: saved.writes,
        writeErrors: save.writeErrors,
        cannotWrite: mayWrite ? undefined : aiPaused ? 'AI is paused. Ask for the listing once it is back.' : 'Your role can’t ask for a listing. An owner or operator can.',
      })
    : []
  /** Saved, and its listing was never asked for: the button says that it writes, because writing is paid. */
  const canAsk = !!saved && !saved.asked && willWrite
  const photosFailed = images.some((i) => i.stage.kind === 'failed')
  const canRetry = !!saved && !canAsk && ((mayWrite && saved.writes.length > 0) || photosFailed)
  /** Saved, and this button has nothing more to send: it opens the product. */
  const onlyOpen = !!saved && !canAsk && !canRetry
  const openSaved = () => {
    // A listing that waits for AI to come back keeps its request key. Photos can be added on the product page too.
    if (!saved!.writes.length) save.letGo()
    void navigate({ to: '/products/$productId', params: { productId: saved!.product.id } })
  }
  const many = listOn.length > 1
  // What a save leaves to do is kept by the tab that has the draft, so another tab saves nothing.
  const cannotSave = isPending || listOnPending || save.rechecking || !mine
  const sendLabel =
    busy === 'write' && phaseLabel
      ? phaseLabel
      : canAsk
        ? `Write ${many ? 'listings' : 'listing'}`
        : canRetry
          ? 'Try again'
          : onlyOpen
            ? 'Open the product'
            : !willWrite
              ? 'Save product'
              : `Save and write ${many ? 'listings' : 'listing'}`

  // Phones: the section list scrolls sideways; keep the current one in view. 'nearest' never moves the page.
  // Desktop: the form pane scrolls on its own; a new section starts at its top.
  const firstSection = useRef(true)
  useEffect(() => {
    if (firstSection.current) firstSection.current = false
    else bodyRef.current?.scrollTo?.({ top: 0 })
  }, [section])
  // What is left to do, or the product a lost answer made, is said at the top of the form.
  const saidAtTop = !!saved && !isPending && left.length > 0
  const foundMine = conflict?.mine === true
  useEffect(() => {
    if (saidAtTop || foundMine) bodyRef.current?.scrollTo?.({ top: 0 })
  }, [saidAtTop, foundMine])

  const attrField = (f: AttrField) =>
    f.pick ? (
      <PickOrOtherField
        key={f.key}
        id={`g-attr-${f.key}`}
        label={f.label}
        critical={f.critical}
        options={f.pick === 'fabric' ? FABRIC_TYPES : COLOURS}
        value={values.attrs[f.key] ?? ''}
        onChange={(v) => setAttr(f.key, v)}
        onBlur={() => touch(`attr.${f.key}`)}
        error={errors[`attr.${f.key}`]}
        submitCount={submitCount}
        hint={f.hint}
        needed={need(f.key as NeededKey)}
        quiet
        otherPlaceholder={f.pick === 'fabric' ? 'For example Cotton Flex' : 'For example Rani Pink'}
      />
    ) : (
      <TextField
        key={f.key}
        id={`g-attr-${f.key}`}
        label={f.label}
        critical={f.critical}
        value={values.attrs[f.key] ?? ''}
        onChange={(v) => setAttr(f.key, v)}
        onBlur={() => touch(`attr.${f.key}`)}
        error={errors[`attr.${f.key}`]}
        submitCount={submitCount}
        maxLength={ATTRIBUTE_TEXT_MAX * 2}
        hint={f.hint}
        needed={need(f.key as NeededKey) ?? (moreFabric.includes(f) || isOwnField(f.key) ? neededForText(attrNeededBy(f.key, requirements.data, listOn)) : undefined)}
        quiet
        suggestions={f.key === 'style' ? styleSuggestions(values.category) : undefined}
      />
    )

  // A lamp has no fabric or care label: those facts wait behind one line, unless its category names them.
  const folded = foldedForHome(home, requirements.data)
  const foldValue = (k: string) => (k === 'composition' ? values.composition.some((r) => r.fibre.trim() || r.percent.trim()) : !!(values.attrs[k] ?? '').trim())
  const allFabric = formAttrFields(values.category, values.attrs, requirements.data?.levels).filter((f) => f.section === 'fabric')
  const restFabric = allFabric.filter((f) => f.key !== 'fabric_type' && !folded.has(f.key))
  // Colour, Style and the category's own fields are what marketplaces ask for; the rest waits behind "More details".
  const moreFabric = restFabric.filter((f) => f.key !== 'color' && f.key !== 'style' && !isOwnField(f.key))
  const foldedFabric = allFabric.filter((f) => folded.has(f.key))
  const careFields = ATTR_FIELDS.filter((f) => f.section === 'care')
  const foldedCare = careFields.filter((f) => folded.has(f.key))
  const productSizeBy = attrNeededBy('product_dimensions', requirements.data, listOn)
  const hasError = (...prefixes: string[]) => Object.keys(errors).some((k) => prefixes.some((p) => k === p || k.startsWith(`${p}.`)))

  const compositionErrors = Object.fromEntries(
    Object.entries(errors).flatMap(([k, v]) => (k.startsWith('composition.') ? [[k.slice('composition.'.length), v]] : [])),
  )
  const partyErrors = Object.fromEntries(
    Object.entries(errors).flatMap(([k, v]) => (k.startsWith('manufacturer.') ? [[k.slice('manufacturer.'.length), v]] : [])),
  )

  const compositionField = (
    <div className="@md:col-span-2">
      <CompositionEditor
        id="g-composition"
        quiet
        rows={values.composition}
        onChange={(composition) => set({ composition })}
        errors={compositionErrors}
        totalError={errors['attr.fiber_composition']}
        onBlur={(k) => {
          touch(k)
          touch('attr.fiber_composition')
        }}
        submitCount={submitCount}
      />
    </div>
  )
  /** Both fabric fields with a star are in the closed group, so the note about the star goes with them. */
  const starsFolded = folded.has('fabric_type') && folded.has('composition')

  const body = (() => {
    switch (section) {
      case 'identity':
        return (
          <div className="grid gap-x-5 gap-y-4 @md:grid-cols-2">
            <TextField
              id="g-title"
              label="Product name"
              required={NEEDED_TO_SAVE}
              value={values.title}
              onChange={(title) => set({ title })}
              onBlur={() => touch('title')}
              error={errors.title}
              hint="What you call it. Kuinn writes the marketplace titles."
              submitCount={submitCount}
              maxLength={TITLE_MAX * 2}
              autoFocus
              className="@md:col-span-2"
            />
            <BrandField
              id="g-brand_name"
              own={values.ownBrand}
              onOwnChange={(ownBrand) => set({ ownBrand })}
              value={values.brandName}
              onChange={(brandName) => set({ brandName })}
              onBlur={() => touch('brand_name')}
              defaultName={storeName}
              error={errors.brand_name}
              submitCount={submitCount}
              className="@md:col-span-2"
            />
            <TextField
              id="g-style_number"
              label="Style number"
              value={values.styleNumber}
              onChange={(styleNumber) => set({ styleNumber })}
              onBlur={() => touch('style_number')}
              error={errors.style_number}
              hint={STYLE_NUMBER_HINT}
              submitCount={submitCount}
              maxLength={64 + 8}
              code
            />
            <SkuField
              id="g-sku"
              value={values.sku}
              onChange={(sku) => set({ sku })}
              onBlur={() => touch('sku')}
              error={errors.sku}
              required={NEEDED_TO_SAVE}
              submitCount={submitCount}
              category={values.category}
              brandName={values.ownBrand ? values.brandName : storeName}
              ours={conflict?.mine === true || !!saved}
            />
            <BarcodeField
              id="g-barcode"
              needed={need('identifier')}
              quiet
              amazon={listOn.includes('amazon')}
              value={values.barcode}
              onChange={(barcode) => set({ barcode })}
              onBlur={() => touch('barcode')}
              error={errors.barcode}
              submitCount={submitCount}
              className="@md:col-span-2"
            />
            <IdGuide className="@md:col-span-2" />
          </div>
        )
      case 'category':
        return (
          <div className="grid gap-x-5 gap-y-4 @md:grid-cols-2">
            <div className="flex flex-col gap-2.5">
              <CategorySelect
                id="g-category"
                value={values.category}
                onChange={(category) => set({ category, kuinnSuggests: false, notListed: false })}
                notListed={values.notListed}
                onNotListed={() => set({ category: '', kuinnSuggests: false, notListed: true })}
                words={values.productType}
                onUseWords={(productType) => set({ category: OTHER_CLOTHING, productType, kuinnSuggests: false, notListed: false })}
                onBlur={() => touch('category')}
                lampsEnabled={lamps.enabled}
                catalog={catalogItems}
                error={errors.category}
                submitCount={submitCount}
                required={values.kuinnSuggests ? false : NEEDED_TO_SAVE}
                disabled={values.kuinnSuggests}
                hint={
                  values.kuinnSuggests
                    ? `Kuinn suggests a category after you save. You choose the one to use.${listOn.length ? ` The “Needed for ${marketplaceNames(listOn)}” marks show what every category asks for. Yours can add a few.` : ''}`
                    : undefined
                }
              />
              {/* W3C-43: the seller's own words for a missing category; the product saves without it. */}
              {values.notListed && !values.category.trim() && !ownWordsOn ? <CategoryRequestInput id="g-category-request" /> : null}
              {categoryMapping ? (
                <p className="text-caption text-ink-2" data-testid="g-category-mapping">
                  {categoryMapping}
                </p>
              ) : null}
              {categoryPublish.length ? (
                <p className="text-caption text-ink-2" data-testid="g-category-publish">
                  {categoryPublish.join(' · ')}
                </p>
              ) : null}
              {categoryUnmapped ? (
                <p className="text-caption text-attention-ink" data-testid="g-category-unmapped">
                  {categoryUnmapped}
                </p>
              ) : null}
              {suggestOn && !values.kuinnSuggests ? (
                <CategorySuggest
                  draft={draftBody(values.title, values.ownBrand ? values.brandName : storeName, values.attrs, extraDescription(values.extra))}
                  value={values.category}
                  hidden={hiddenSlugs}
                  onPick={(category) => {
                    set({ category, kuinnSuggests: false, notListed: false })
                    touch('category')
                  }}
                  onNotListed={
                    ownWordsOn
                      ? undefined
                      : () => {
                          set({ category: '', kuinnSuggests: false, notListed: true })
                          touch('category')
                        }
                  }
                />
              ) : null}
              {suggestOn ? (
                <label className="flex cursor-pointer items-center gap-2.5 text-small text-ink" data-testid="g-kuinn-suggests">
                  <Switch
                    checked={values.kuinnSuggests}
                    onCheckedChange={(on) => set(on ? { kuinnSuggests: true, notListed: false, category: '' } : { kuinnSuggests: false })}
                    aria-describedby="g-kuinn-suggests-hint"
                  />
                  <span>
                    Let Kuinn suggest
                    <span id="g-kuinn-suggests-hint" className="block text-caption text-ink-3">
                      Not sure? Skip it, and confirm Kuinn’s suggestion on the product page.
                    </span>
                  </span>
                </label>
              ) : null}
            </div>
            <AudienceSelect
              id="g-gender"
              needed={need('gender')}
              quiet
              value={values.gender}
              onChange={(gender) => set({ gender })}
              error={errors.gender}
              submitCount={submitCount}
            />
          </div>
        )
      case 'fabric':
        return (
          <div className="flex flex-col gap-5">
            <div className="grid gap-x-5 gap-y-4 @md:grid-cols-2">
              {allFabric.filter((f) => f.key === 'fabric_type' && !folded.has(f.key)).map(attrField)}
              {folded.has('composition') ? null : compositionField}
              {restFabric.filter((f) => !moreFabric.includes(f)).map(attrField)}
            </div>
            {moreFabric.length ? (
              <OptionalGroup
                title="More details:"
                text={moreDetailsText(moreFabric.map((f) => f.key), requirements.data, listOn, values.category)}
                open={moreFabric.some((f) => (values.attrs[f.key] ?? '').trim() || attrNeededBy(f.key, requirements.data, listOn).length)}
                error={hasError(...moreFabric.map((f) => `attr.${f.key}`))}
                testId="more-details"
              >
                <div className="grid gap-x-5 gap-y-4 @md:grid-cols-2">{moreFabric.map(attrField)}</div>
              </OptionalGroup>
            ) : null}
            {folded.size ? (
              <OptionalGroup
                {...foldedLine('Fabric', values.category, !!requirements.data)}
                open={foldedFabric.some((f) => foldValue(f.key)) || (folded.has('composition') && foldValue('composition'))}
                error={hasError(...foldedFabric.map((f) => `attr.${f.key}`), ...(folded.has('composition') ? ['composition', 'attr.fiber_composition'] : []))}
                testId="fabric-details"
              >
                <div className="flex flex-col gap-4">
                  <div className="grid gap-x-5 gap-y-4 @md:grid-cols-2">
                    {foldedFabric.filter((f) => f.key === 'fabric_type').map(attrField)}
                    {folded.has('composition') ? compositionField : null}
                    {foldedFabric.filter((f) => f.key !== 'fabric_type').map(attrField)}
                  </div>
                  {starsFolded ? <CriticalNote /> : null}
                </div>
              </OptionalGroup>
            ) : null}
            <ExtraAttributes values={values} setValues={setValues} clearServer={clearServer} errors={errors} touch={touch} submitCount={submitCount} />
            {starsFolded ? null : <CriticalNote />}
          </div>
        )
      case 'size':
        return (
          <div className="flex flex-col gap-4">
            <p className="text-body text-ink-2">The measurements for each size. Marketplaces show them as the size chart.</p>
            {need('size_chart') ? (
              <p className="text-small text-ink-2" data-testid="size-chart-needed">
                {need('size_chart')}. Add at least one size before it is sent.
              </p>
            ) : null}
            <SizeChartEditor
              id="g-size"
              value={values.sizeChart}
              onChange={(sizeChart) => set({ sizeChart })}
              errors={errors}
              onBlur={touch}
              profile={sizeProfileFor(values.category, requirements.data)}
            />
            <p className="text-caption text-ink-3">
              Have a size chart photo? Add it in Photos as Size chart. Once the product is saved, you can read the sizes from it on the product page and check them before saving.
            </p>
          </div>
        )
      case 'media':
        return (
          <NewProductImages
            images={images}
            onAdd={addImages}
            onRemove={photos.remove}
            onRetry={photos.retry}
            leftOut={photos.leftOut}
            checking={photos.reading}
            error={errors.images}
            locked={isPending}
            views={photoViews}
            sellOn={listOn}
            hasChart={hasSizeRows(values.sizeChart)}
          />
        )
      case 'price':
        return (
          <div className="flex flex-col gap-4">
            <div className="grid gap-x-5 gap-y-4 @md:grid-cols-2">
              <MoneyField
                id="g-mrp"
                label="MRP"
                critical
                value={values.mrp}
                onChange={(mrp) => set({ mrp })}
                onBlur={() => touch('mrp')}
                error={errors.mrp}
                hint="The maximum retail price printed on the product."
                needed={need('mrp')}
                quiet
                submitCount={submitCount}
              />
              <MoneyField
                id="g-selling_price"
                label="Selling price"
                value={values.sellingPrice}
                onChange={(sellingPrice) => set({ sellingPrice })}
                onBlur={() => touch('selling_price')}
                error={errors.selling_price}
                hint={priceHint(values)}
                needed={need('selling_price')}
                quiet
                submitCount={submitCount}
              />
            </div>
            <p className="text-caption text-ink-3">In rupees, tax included. Sizes or colours with a different price are set on the variants step.</p>
          </div>
        )
      case 'shipping':
        return (
          <div className="flex flex-col gap-5">
            <div className="grid gap-x-5 gap-y-4 @md:grid-cols-2">
              <HsnField
                id="g-hsn"
                value={values.hsn}
                suggested={values.hsnSuggested}
                onChange={(hsn) => set({ hsn, hsnSuggested: false })}
                onBlur={() => touch('hsn_code')}
                error={errors.hsn_code}
                needed={need('hsn_code')}
                quiet
                submitCount={submitCount}
              />
              <CountryField
                id="g-country"
                value={values.country}
                onChange={(country) => {
                  set({ country })
                  touch('country_of_origin')
                }}
                error={errors.country_of_origin}
                needed={need('country_of_origin')}
                quiet
                submitCount={submitCount}
                allowClear
              />
            </div>
            <PackageFields
              id="g-package"
              value={values.pkg}
              onChange={(pkg) => set({ pkg })}
              onBlur={touch}
              errors={errors}
              neededSize={need('package_size')}
              neededWeight={need('package_weight')}
              quiet
              category={values.category}
              submitCount={submitCount}
            />
            <OptionalGroup
              title={productSizeBy.length ? 'Product size and weight:' : 'Product size and weight (optional).'}
              text={productSizeBy.length ? `the size is needed for ${marketplaceNames(productSizeBy)}.` : 'Only some categories need it.'}
              open={!packageEmpty(values.item) || productSizeBy.length > 0}
              error={hasError('item')}
              testId="product-size"
            >
              <PackageFields
                kind="item"
                id="g-item"
                value={values.item}
                onChange={(item) => set({ item })}
                onBlur={touch}
                errors={errors}
                neededSize={need('product_size')}
                quiet
                submitCount={submitCount}
              />
            </OptionalGroup>
            <p className="text-caption text-ink-3">Amazon and Flipkart both ask for the package and the country of origin. Flipkart also asks for the HSN code.</p>
          </div>
        )
      case 'care':
        return (
          <div className="flex flex-col gap-5">
            {foldedCare.length < careFields.length ? (
              <div className="grid gap-x-5 gap-y-4 @md:grid-cols-2">{careFields.filter((f) => !folded.has(f.key)).map(attrField)}</div>
            ) : null}
            {foldedCare.length ? (
              <OptionalGroup
                {...foldedLine('Care label', values.category, !!requirements.data)}
                open={foldedCare.some((f) => foldValue(f.key))}
                error={hasError(...foldedCare.map((f) => `attr.${f.key}`))}
                testId="care-details"
              >
                <div className="grid gap-x-5 gap-y-4 @md:grid-cols-2">{foldedCare.map(attrField)}</div>
              </OptionalGroup>
            ) : null}
            <ManufacturerChoice
              brandParty={brandParty}
              brandState={brand.isPending ? 'pending' : brand.error ? 'error' : 'ready'}
              onRetryBrand={() => void brand.refetch()}
              canManageBrand={canManageBrand}
              own={values.ownManufacturer}
              onOwn={(ownManufacturer) => set({ ownManufacturer })}
              party={values.manufacturer}
              onParty={(manufacturer) => set({ manufacturer })}
              errors={partyErrors}
              onBlur={(k) => touch(`manufacturer.${k}`)}
              submitCount={submitCount}
              needed={need('manufacturer')}
            />
            <CriticalNote />
          </div>
        )
      case 'variants':
        return (
          <LaCard>
            <p className="text-body text-ink">Sizes and colours, each with its own SKU and price if it differs, are added on the next step, once this product is saved.</p>
          </LaCard>
        )
    }
  })()

  return (
    // From 1024px the sections list, the form and the summary scroll on their own above the pinned
    // footer, so the short columns never scroll away with a long section.
    <SplitLayout className="flex min-h-[calc(100svh-56px)] flex-col lg:min-h-0">
      <div className="grid flex-1 grid-cols-1 content-start lg:min-h-0 lg:grid-cols-[168px_minmax(0,1fr)_232px] xl:grid-cols-[190px_minmax(0,1fr)_290px] lg:content-stretch">
        <ScrollPane as="nav" scrollId="guided-sections" aria-label="Sections" className="border-b border-line bg-canvas px-3.5 py-4 lg:border-r lg:border-b-0 lg:py-6">
          <h2 className="mb-2 px-2.5 font-display text-h3 text-ink">Sections</h2>
          <ul ref={scrollRow} className="max-lg:scroll-row relative -m-1 flex gap-0.5 p-1 lg:flex-col">
            {order.map((s) => (
              <li key={s.id} className="shrink-0">
                <button
                  type="button"
                  onClick={() => setSection(s.id)}
                  aria-current={s.id === section ? 'step' : undefined}
                  className={cn(
                    'focus-ring tactile flex min-h-10 w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-body leading-tight text-ink active:shadow-pressed',
                    s.id === section ? 'border-line bg-surface font-bold text-brand shadow-raised-sm' : 'border-transparent hover:bg-hover',
                  )}
                >
                  {sectionLabelFor(s.id, home)}
                  <SectionMark state={states[s.id]} />
                </button>
              </li>
            ))}
          </ul>
        </ScrollPane>

        <ScrollPane
          as="section"
          ref={bodyRef}
          scrollId="guided-form"
          resetOnNavigate
          aria-labelledby="g-heading"
          className="@container flex flex-col gap-5 px-4 py-6 md:px-7"
        >
          <div className="min-w-0">
            <h1 id="g-heading" className="truncate font-display text-h1 text-ink">
              {values.title.trim() || 'New product'}
            </h1>
            <p className="mt-1 text-body text-pretty text-ink-2 [overflow-wrap:anywhere] md:truncate">
              {[values.styleNumber.trim(), values.sku.trim(), values.category.trim() ? categoryText(values.category, values.productType) : values.kuinnSuggests ? 'Category from Kuinn' : values.notListed ? 'Category to add' : null].filter(Boolean).join(' · ') ||
                (photosFirst
                  ? 'Add the front photo, then the name and SKU. Kuinn reads what it can from the photo and you confirm.'
                  : 'Fill in what you know. Only the name, SKU and category are needed to save.')}
            </p>
          </div>
          {!mine ? (
            <Banner
              tone="attention"
              role="status"
              title="This product is open in another tab"
              data-testid="other-tab"
              action={
                <Button type="button" variant="secondary" size="sm" onClick={() => onUseHere(rawValues !== firstValues || images.length > 0)}>
                  Use this tab
                </Button>
              }
            >
              What you type here is not kept or saved until you use this tab.
            </Banner>
          ) : null}
          {saved ? (
            <SavedStatus
              product={saved.product}
              left={left}
              checking={save.rechecking}
              writing={writing}
              onPhotos={(lost.length || photosFailed) && section !== 'media' ? () => setSection('media') : undefined}
              onStartNew={() => {
                save.letGo()
                onStartAgain()
              }}
            />
          ) : lost.length && mine ? (
            <Banner tone="info" role="status" title="Add your photos again" data-testid="photos-again">
              Photos are not kept when the page closes. You had chosen: {lost.map(refName).join(', ')}.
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
                        void save.continueWith(conflict.product)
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
          <div key={section} className="flex animate-page-in flex-col gap-4">
            <div>
              <p className="text-caption text-ink-3">
                Section {idx + 1} of {order.length}
              </p>
              <h2 className="mt-0.5 text-h3 text-ink">{sectionLabel}</h2>
            </div>
            {/* Locked while saving, and once saved: an edit made then would never be sent. Photos can still be added. */}
            <fieldset disabled={isPending || (!!saved && section !== 'media')} aria-busy={isPending || undefined} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0" data-testid="guided-fields">
              {body}
            </fieldset>
          </div>
        </ScrollPane>

        <ScrollPane as="aside" scrollId="guided-summary" aria-labelledby="g-summary" className="border-t border-line bg-canvas px-4 py-6 lg:border-t-0 lg:border-l">
          <div className="flex flex-col gap-3">
            <h2 id="g-summary" className="font-display text-h3 text-ink">
              Before you save
            </h2>
            {card.kind === 'done' ? (
              <LaCard pad="sm" emphasis="success" className="flex items-start gap-3" data-testid="needs-done">
                <IconTile icon="check" tone="ok" size="sm" flat />
                <div className="min-w-0">
                  <b className="text-ink">{card.title}</b>
                  <p className="mt-0.5 text-small text-success-ink">{card.text}</p>
                </div>
              </LaCard>
            ) : (
              <LaCard pad="sm" className="flex items-start gap-3" data-testid={card.kind === 'list' ? 'still-needed' : 'needs-so-far'}>
                <IconTile icon="info" size="sm" flat />
                <div className="min-w-0">
                  <b className="text-ink">{card.title}</b>
                  {missing.length ? <p className="mt-0.5 text-small text-ink-2">{missing.map((m) => m.label).join(', ')}</p> : null}
                  <p className="mt-1 text-caption text-ink-2">{card.text}</p>
                </div>
              </LaCard>
            )}
            <LaCard pad="sm">
              <h3 className="text-h3 text-ink">Kuinn will write for</h3>
              {listOnPending ? (
                <Skeleton className="mt-3 h-7 w-32" aria-label="Loading marketplaces" />
              ) : listOn.length ? (
                <ul className="mt-3 flex flex-col gap-2.5">
                  {listOn.map((m) => (
                    <li key={m} className="text-small">
                      <MarketplaceName id={m} size="sm" />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-small text-ink-2">
                  No marketplace chosen, so Kuinn writes nothing yet.{' '}
                  <Link to="/add" className="font-semibold text-brand hover:underline">
                    Choose marketplaces
                  </Link>
                </p>
              )}
              {connectLater.map((m) => (
                <p key={m} className="mt-3 text-small text-ink-2" data-testid={`guided-connect-later-${m}`}>
                  {connectFirstText(m, draftStart)}{' '}
                  <Link to="/add" className="font-semibold text-brand hover:underline">
                    Change marketplaces
                  </Link>
                </p>
              ))}
              {/* With one marketplace the card above already says all of this. */}
              {listOn.length > 1 && missing.length ? (
                <div className="mt-3 border-t border-line pt-3" data-testid="needs-summary">
                  <p className="text-small font-semibold text-ink">Which marketplace asks for what</p>
                  <ul className="mt-1.5 flex flex-col gap-1">
                    {missing.map((m) => (
                      <li key={m.key} className="flex items-start justify-between gap-2 text-caption">
                        <span className="text-ink">{m.label}</span>
                        <span className="text-right text-ink-3">{marketplaceNames(m.by)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {listOn.length && photosNeeded.length ? (
                <p className="mt-3 border-t border-line pt-3 text-small text-ink-2" data-testid="photos-needed-summary">
                  Photos needed before approval: {photosNeeded.join(', ')}. Kuinn can still start writing.
                </p>
              ) : null}
              <p className="mt-3 text-caption text-ink-3">Kuinn checks the marketplace’s rules once the listing is written.</p>
            </LaCard>
            <LaCard pad="sm">
              <p className="text-caption text-ink-2">Category</p>
              <p className="mt-1 truncate text-small font-semibold text-ink" data-testid="guided-category-summary">
                {values.category.trim() ? categoryText(values.category, values.productType) : values.kuinnSuggests ? 'Kuinn suggests after saving' : values.notListed ? 'Not in the list yet' : 'Not chosen yet'}
              </p>
            </LaCard>
          </div>
        </ScrollPane>
      </div>

      <FooterBar
        tallOnPhone
        status={
          <>
            {busy && phaseLabel
              ? phaseLabel
              : saved
                ? `Saved ${format(new Date(saved.product.created_at), 'HH:mm')}`
                : listOnPending
                  ? 'Loading marketplaces…'
                  : draft.savedAt
                    ? `Draft kept in this browser ${format(new Date(draft.savedAt), 'HH:mm')}`
                    : 'Nothing is saved yet.'}
            {showSendNote ? (
              <span id="guided-send-note" className="mt-0.5 block text-caption text-pretty text-ink-3" data-testid="guided-send-note">
                Saves the product and writes the {listOn.length > 1 ? 'listings' : 'listing'}. Nothing goes to{' '}
                {listOn.length > 1 ? 'a marketplace' : marketplaceNames(listOn)} until you approve.
              </span>
            ) : null}
          </>
        }
      >
        <Button
          variant="ghost"
          disabled={isPending}
          onClick={() => {
            if (idx > 0) setSection(order[idx - 1]!.id)
            else void navigate({ to: '/add' })
          }}
        >
          Back
        </Button>
        {nextSection ? (
          <Button variant="secondary" disabled={isPending} onClick={() => setSection(nextSection.id)} data-testid="guided-step">
            Next: {photosFirst && section === 'media' ? 'Name and SKU' : sectionLabelFor(nextSection.id, home)}
            <Icon name="arrow" size={16} />
          </Button>
        ) : (
          <Button variant="secondary" disabled={cannotSave} onClick={() => void onVariants()} data-testid="guided-next">
            {busy === 'save' ? <Spinner data-icon="inline-start" aria-hidden /> : null}
            {busy === 'save' ? (phaseLabel ?? 'Saving product…') : saved ? 'Add variants' : 'Save and add variants'}
          </Button>
        )}
        <Button className="min-w-44" disabled={cannotSave} onClick={() => (onlyOpen ? openSaved() : void onSend())} aria-describedby={showSendNote ? 'guided-send-note' : undefined} data-testid="guided-send">
          {busy === 'write' ? <Spinner data-icon="inline-start" aria-hidden /> : listOn.length ? <Icon name="spark" size={16} /> : null}
          {sendLabel}
        </Button>
      </FooterBar>
      <PhotosLeaveGuard atRisk={() => !save.isSaved() && photos.current().length > 0} />
    </SplitLayout>
  )
}

function priceHint(v: GuidedValues): string {
  const off = discountPercent(v.sellingPrice, v.mrp)
  if (off) return `${off}% below MRP. At or below the MRP.`
  return 'What the customer pays. At or below the MRP.'
}

function CriticalNote() {
  return (
    <p className="flex items-start gap-1.5 text-caption text-ink-3">
      <IconGlyph icon={CONCEPT_ICON.critical} size={14} className="mt-[calc((1lh-14px)/2)] text-attention" />
      Kuinn never fills in the fields with a star. Only you can give them.
    </p>
  )
}

/**
 * Who made it: the brand's default manufacturer (set once in Brand profile), or this product's
 * own when it differs. With no brand default, the seller can set one there or enter it here.
 */
function ManufacturerChoice({
  brandParty,
  brandState,
  onRetryBrand,
  canManageBrand,
  own,
  onOwn,
  party,
  onParty,
  errors,
  onBlur,
  submitCount,
  needed,
}: {
  needed?: string
  brandParty: PartyOut | null
  brandState: 'pending' | 'ready' | 'error'
  onRetryBrand: () => void
  canManageBrand: boolean
  own: boolean
  onOwn: (v: boolean) => void
  party: PartyDraft
  onParty: (p: PartyDraft) => void
  errors: Partial<Record<PartyField, string>>
  onBlur: (k: PartyField) => void
  submitCount: number
}) {
  return (
    <section aria-labelledby="g-mfr" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="g-mfr" className="flex items-center gap-1.5 text-h3 text-ink">
          Manufacturer
          <IconGlyph icon={CONCEPT_ICON.critical} size={14} className="text-attention" />
          <span className="sr-only">({ONLY_YOU})</span>
          {needed ? <span className="ml-0.5 text-caption font-normal text-ink-3">{needed}</span> : null}
        </h3>
        {brandParty ? (
          <label className="flex items-center gap-2 text-small text-ink-2">
            <Switch checked={own} onCheckedChange={onOwn} aria-label="Different manufacturer for this product" />
            Different for this product
          </label>
        ) : null}
      </div>
      {brandState === 'pending' ? (
        <Skeleton className="h-20 rounded-card" />
      ) : brandState === 'error' && !own ? (
        <Banner tone="danger" role="alert" action={<Button variant="secondary" size="sm" onClick={onRetryBrand}>Try again</Button>}>
          Couldn’t load your brand’s manufacturer.
        </Banner>
      ) : brandParty && !own ? (
        <LaCard pad="sm" className="flex items-start gap-3" data-testid="brand-manufacturer">
          <IconTile icon="store" size="sm" flat />
          <div className="min-w-0">
            <p className="truncate font-semibold text-ink">{brandParty.legal_name}</p>
            <p className="mt-0.5 text-small text-ink-2">
              {[brandParty.address_line1, brandParty.address_line2].filter(Boolean).join(', ')}
              {brandParty.address_line1 ? <br /> : null}
              {partyPlace(brandParty)}
            </p>
            <p className="mt-1.5">
              <SourceBadge source={{ kind: 'brand-profile' }} /> <span className="text-caption text-ink-3">Uses your brand manufacturer.</span>
            </p>
          </div>
        </LaCard>
      ) : null}
      {!brandParty && brandState === 'ready' && !own ? (
        <LaCard pad="sm" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-small text-ink">
            Your brand has no manufacturer yet. Set it once for every product{canManageBrand ? '' : ' (an owner or admin can)'}, or enter it for this one.
          </p>
          <div className="flex shrink-0 flex-wrap gap-2">
            {canManageBrand ? (
              <Button variant="secondary" size="sm" asChild>
                <Link to="/brand" hash="manufacturer">
                  Set for the brand
                </Link>
              </Button>
            ) : null}
            <Button size="sm" variant="secondary" onClick={() => onOwn(true)}>
              Enter for this product
            </Button>
          </div>
        </LaCard>
      ) : null}
      {own ? (
        <div className="flex flex-col gap-3">
          <PartyFields id="g-mfr" value={party} onChange={onParty} errors={errors} onBlur={onBlur} submitCount={submitCount} />
          {!brandParty ? (
            <div>
              <Button variant="ghost" size="sm" className="-ml-3" onClick={() => onOwn(false)}>
                Not now
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

function ExtraAttributes({
  values,
  setValues,
  clearServer,
  errors,
  touch,
  submitCount,
}: {
  values: GuidedValues
  setValues: (fn: (v: GuidedValues) => GuidedValues) => void
  /** What the server said about a row goes when the row is changed or removed. */
  clearServer: (...prefixes: string[]) => void
  errors: GuidedErrors
  touch: (key: string) => void
  submitCount: number
}) {
  const update = (i: number, patch: Partial<{ key: string; value: string }>) => {
    setValues((v) => ({ ...v, extra: v.extra.map((x, j) => (j === i ? { ...x, ...patch } : x)) }))
    clearServer(`extra.${i}`)
  }
  const remove = (i: number) => {
    setValues((v) => ({ ...v, extra: v.extra.filter((_, j) => j !== i) }))
    // The rows after it move up one place, so a message kept by place would sit on the wrong row.
    clearServer(...values.extra.flatMap((_, j) => (j >= i ? [`extra.${j}`] : [])))
  }
  const formKeys = new Set<string>([...formAttrFields(values.category, values.attrs).map((f) => f.key), 'fiber_composition', 'size_measurements'])
  const options = ATTRIBUTE_KEY_SUGGESTIONS.filter((k) => !formKeys.has(k) && k !== 'material').map(detailLabel)
  return (
    <div className="flex flex-col gap-3">
      {values.extra.map((x, i) => (
        <div key={i} className="grid items-end gap-x-5 gap-y-2 @md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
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
          <LaField label="Value" htmlFor={`g-extra-${i}-value`} error={errors[`extra.${i}.value`]} source={x.value.trim() ? { kind: 'you' } : undefined} submitCount={submitCount} confirmFix>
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
        <Button variant="secondary" size="sm" onClick={() => setValues((v) => ({ ...v, extra: [...v.extra, { key: '', value: '' }] }))}>
          <Icon name="plus" size={16} />
          Add another detail
        </Button>
      </div>
    </div>
  )
}
