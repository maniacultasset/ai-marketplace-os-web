/**
 * Questions about the two prices, MRP and selling price (`facts.mrp`, `facts.selling_price`). The
 * tasks API takes no answer for them (backend services/tasks.py FACT_TARGET): the seller sets the
 * price on the product. Saving it closes nothing by itself: the question closes, and the listing
 * moves on, once the listing is generated again. Pure and unit tested.
 */
import type { Schema } from '@/api/types'

type Task = Pick<Schema<'TaskOut'>, 'kind' | 'product_id' | 'target_path' | 'question'>
export type PriceField = 'mrp' | 'selling_price'

export interface PriceQuestion {
  field: PriceField
  productId: string
  /** "the MRP", mid-sentence. */
  name: string
  /** "Add" a missing price; "Check" one the marketplace or the MRP rule refused. */
  verb: 'Add' | 'Check'
  /** The button: "Add the MRP". */
  label: string
}

const NAME: Record<PriceField, string> = { mrp: 'the MRP', selling_price: 'the selling price' }
const PRICE_TARGET = /^facts\.(mrp|selling_price)$/

/** The price a question asks for, or null for every other question. */
export function priceQuestion(task: Task): PriceQuestion | null {
  if ((task.kind !== 'missing_fact' && task.kind !== 'conflicting_facts') || !task.product_id) return null
  const field = PRICE_TARGET.exec(task.target_path ?? '')?.[1] as PriceField | undefined
  if (!field) return null
  const verb = /^add\b/i.test(task.question) ? 'Add' : 'Check'
  return { field, productId: task.product_id, name: NAME[field], verb, label: `${verb} ${NAME[field]}` }
}

/** A missing price that is on the product by now: only a new version of the listing uses it. */
export function priceGiven(task: Task, product: Partial<Record<PriceField, string | null>> | null | undefined): boolean {
  const q = priceQuestion(task)
  return q?.verb === 'Add' && !!product?.[q.field]
}

/** The product page with its editor open on that price. */
export function priceEditLink(q: Pick<PriceQuestion, 'field' | 'productId'>) {
  return { to: '/products/$productId' as const, params: { productId: q.productId }, search: { edit: q.field } }
}
