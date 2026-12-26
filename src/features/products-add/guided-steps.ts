/**
 * The add form's screens (pure): which ones each way has, which question sits where, which screen a
 * link or a refused value opens, and when a screen may move on by itself. The answers, their checks
 * and what is sent stay in ./guided-model.ts; a screen only says where a question is asked.
 */
import { compositionValue, hasSizeRows } from '@/features/products/intake-model'
import { packageHasSize, packageHasWeight } from '@/features/products/seller-fields'
import { barcodeGiven, isOwnField, manufacturerGiven, type AttrField, type GuidedErrors, type GuidedValues } from './guided-model'

export type StepId = 'photos' | 'what' | 'look' | 'price' | 'label' | 'sizes' | 'pack' | 'check'

/** The title of each screen. */
export const STEP_TITLE: Record<StepId, string> = {
  photos: 'Add your photos',
  what: 'What is it?',
  look: 'What does it look like?',
  price: 'What does it cost?',
  label: 'What is on the label?',
  sizes: 'Which sizes do you sell?',
  pack: 'How is it packed?',
  check: 'Check and finish',
}

/** The screens, in order. A home product (a lamp) has no care label, so it has no label screen. */
export function stepsFor({ photosFirst, home }: { photosFirst: boolean; home: boolean }): StepId[] {
  const label: StepId[] = home ? [] : ['label']
  return photosFirst ? ['photos', 'what', 'price', ...label, 'sizes', 'pack', 'check'] : ['what', 'look', 'price', ...label, 'sizes', 'pack', 'photos', 'check']
}

/** The name and the type are needed to save, and the last check is the end: neither is skipped. */
export const canSkip = (step: StepId) => step !== 'what' && step !== 'check'

/** Sizes may have more than one answer, and the last check writes: both wait for a press. */
export const movesOnByItself = (step: StepId) => step !== 'sizes' && step !== 'check'

export type GroupId = 'more-look' | 'more-details' | 'sku' | 'size-chart' | 'maker' | 'tax-code' | 'product-size'

/** What decides which questions a screen shows. */
export interface StepFacts {
  photosFirst: boolean
  home: boolean
  /** The type's text fields (`formAttrFields`), of the answers in `attrs`. */
  fields: readonly AttrField[]
  attrs: Readonly<Record<string, string>>
  /** The clothing facts a home product does not need (`foldedForHome`). */
  folded: ReadonlySet<string>
  /** "Who is it for" is asked. */
  audience: boolean
  /** The tax code is asked in plain view. */
  taxCode: boolean
  /** The photo tiles, by view. */
  tiles: readonly string[]
}

export interface StepLayout {
  /** Questions in plain view. */
  plain: string[]
  /** Questions behind one line each. */
  groups: { id: GroupId; keys: string[] }[]
}

const LABEL_KEYS = ['attr.fabric_type', 'composition', 'attr.wash_care', 'attr.iron_care']
const attr = (f: { key: string }) => `attr.${f.key}`

/** The look: what is asked in plain view, and what waits under "More about the look". */
function lookFields(f: StepFacts): { plain: string[]; more: string[] } {
  const all = f.fields.filter((x) => x.section === 'fabric' && x.key !== 'fabric_type')
  const first = (x: AttrField) => x.key === 'color' || x.key === 'style' || isOwnField(x.key) || (x.key === 'fit' && !f.photosFirst && !f.home)
  // A lamp has no neckline: such a field shows only with a value from before, or when a marketplace names it.
  const wanted = (x: AttrField) => !f.folded.has(x.key) || !!(f.attrs[x.key] ?? '').trim()
  return { plain: all.filter(first).map(attr), more: all.filter((x) => !first(x) && wanted(x)).map(attr) }
}

export function layoutOf(step: StepId, f: StepFacts): StepLayout {
  const look = lookFields(f)
  const moreLook = look.more.length ? [{ id: 'more-look' as const, keys: look.more }] : []
  switch (step) {
    case 'photos':
      return { plain: f.tiles.map((t) => `photo.${t}`), groups: [] }
    case 'what':
      return {
        plain: ['title', 'category', ...(f.audience ? ['gender'] : []), ...(f.photosFirst ? look.plain : [])],
        groups: [
          { id: 'sku', keys: ['sku'] },
          ...(f.photosFirst ? moreLook : []),
          { id: 'more-details', keys: ['style_number', 'brand_name', ...(f.home ? LABEL_KEYS : []), 'extra'] },
        ],
      }
    case 'look':
      return { plain: look.plain, groups: moreLook }
    case 'price':
      return { plain: ['mrp', 'selling_price'], groups: [] }
    case 'label':
      return { plain: LABEL_KEYS, groups: [] }
    case 'sizes':
      return { plain: f.home ? ['barcode'] : ['sizes', 'barcode'], groups: [{ id: 'size-chart', keys: ['size_chart'] }] }
    case 'pack':
      return {
        plain: ['package', 'package.weight', 'country_of_origin', ...(f.taxCode ? ['hsn_code'] : [])],
        groups: [{ id: 'maker', keys: ['manufacturer'] }, ...(f.taxCode ? [] : [{ id: 'tax-code' as const, keys: ['hsn_code'] }]), { id: 'product-size', keys: ['item'] }],
      }
    case 'check':
      return { plain: [], groups: [] }
  }
}

/** The question an error key is about: "package.length" is the box, "extra.0.key" the extra details. */
function questionOf(key: string): string {
  if (key === 'attr.fiber_composition' || key.startsWith('composition')) return 'composition'
  if (key === 'package.weight') return key
  return /^(package|item|extra|sizes|size_chart|manufacturer)(?=\.|$)/.exec(key)?.[0] ?? key
}

/** The screen that asks for this error key's answer. */
export function stepOf(key: string, f: StepFacts): StepId {
  if (key === 'images') return 'photos'
  const q = questionOf(key)
  const at = stepsFor(f).find((s) => {
    const { plain, groups } = layoutOf(s, f)
    return plain.includes(q) || groups.some((g) => g.keys.includes(q))
  })
  // A question no screen shows now ("Who is it for" on a lamp) belongs to what the product is.
  return at ?? 'what'
}

export interface AnswerFacts {
  values: GuidedValues
  facts: StepFacts
  /** The photo views the chosen photos fill. */
  filled: ReadonlySet<string>
  /** The closed lines that are open now: their questions are on the screen too. */
  openGroups: ReadonlySet<string>
  /** The brand has a maker (null while it is read). */
  brandManufacturer: boolean | null
  /** Everything wrong with the answers, shown yet or not. */
  errors: GuidedErrors
}

function answered(q: string, { values: v, filled, brandManufacturer }: AnswerFacts): boolean {
  if (q.startsWith('attr.')) return !!(v.attrs[q.slice(5)] ?? '').trim()
  if (q.startsWith('photo.')) return filled.has(q.slice(6))
  switch (q) {
    case 'title':
      return !!v.title.trim()
    case 'category':
      return !!v.category.trim() || v.kuinnSuggests || v.notListed
    case 'sku':
      return !!v.sku.trim()
    case 'gender':
      return !!v.gender
    case 'style_number':
      return !!v.styleNumber.trim()
    case 'brand_name':
      return !v.ownBrand || !!v.brandName.trim()
    case 'extra':
      return v.extra.every((x) => x.key.trim() && x.value.trim())
    case 'composition':
      return !!compositionValue(v.composition)
    case 'mrp':
      return !!v.mrp.trim()
    case 'selling_price':
      return !!v.sellingPrice.trim()
    case 'barcode':
      return v.barcode.none || barcodeGiven(v)
    // None ticked is an answer too: one size.
    case 'sizes':
      return true
    case 'size_chart':
      return hasSizeRows(v.sizeChart)
    case 'package':
      return packageHasSize(v.pkg)
    case 'package.weight':
      return packageHasWeight(v.pkg)
    case 'item':
      return packageHasSize(v.item) && packageHasWeight(v.item)
    case 'country_of_origin':
      return !!v.country.trim()
    case 'hsn_code':
      return !!v.hsn.trim()
    case 'manufacturer':
      return manufacturerGiven(v, brandManufacturer)
    default:
      return false
  }
}

/** Every question on the screen, the optional ones and an opened line's too, has a good answer. */
export function allAnswered(step: StepId, a: AnswerFacts): boolean {
  const { plain, groups } = layoutOf(step, a.facts)
  const open = groups.filter((g) => a.openGroups.has(g.id))
  // An empty SKU is made by Kuinn when the screen is left, so it is a question only once its line is open.
  const wrong = Object.keys(a.errors).some((k) => stepOf(k, a.facts) === step && !(k === 'sku' && !a.values.sku.trim() && !a.openGroups.has('sku')))
  return !wrong && [...plain, ...open.flatMap((g) => g.keys)].every((q) => answered(q, a))
}

/** The screens after the name open only once the product can be saved. */
const canPassWhat = (v: GuidedValues) => !!v.title.trim() && !!v.sku.trim() && (!!v.category.trim() || v.kuinnSuggests || v.notListed)

/**
 * The screen to show for the one a link asks for. None asked: the first, or the last check of a saved
 * product. One that does not exist here, or comes before its turn: the first that needs an answer.
 */
export function openStep(asked: string | undefined, { steps, saved, ...a }: AnswerFacts & { steps: readonly StepId[]; saved: boolean }): StepId {
  if (!asked) return saved ? 'check' : steps[0]!
  const at = steps.indexOf(asked as StepId)
  const what = steps.indexOf('what')
  if (at >= 0 && (saved || at <= what || canPassWhat(a.values))) return steps[at]!
  if (saved) return 'check'
  if (at >= 0) return 'what'
  const first = steps.find((s) => s !== 'check' && !allAnswered(s, a)) ?? 'check'
  return steps.indexOf(first) > what && !canPassWhat(a.values) ? 'what' : first
}
