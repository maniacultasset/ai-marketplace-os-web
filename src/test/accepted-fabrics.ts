/**
 * The fabrics the backend accepts, per marketplace and category, trimmed and lower-cased as its
 * rules check compares them. A fabric that is not here blocks the listing (VALUE_NOT_ALLOWED).
 *
 * Copied from the backend at commit e5b28d19, `apps/api/app/db/seed_templates.py`
 * (`seed_templates()` and `flipkart_seed_templates()`): the `fabric_type` spec's `allowed_values` and
 * `value_map` keys of every category, as `services/rules_engine/template.py` `template_allowed`
 * reads them. Both adapters' `map_enum` map each one too. The web cannot read the backend's
 * templates, so copy the values again when that file changes a fabric or adds a category.
 */
const CLOTHING = [
  'chanderi', 'chiffon', 'cotton', 'cotton blend', 'cotton lycra', 'cotton spandex', 'crepe', 'denim', 'georgette', 'khadi',
  'linen', 'lycra cotton', 'modal', 'muslin', 'net', 'organic cotton', 'organic cotton blend', 'poly', 'poly cotton', 'polyester',
  'rayon', 'satin', 'silk', 'velvet', 'viscose', 'wool',
] as const

const every = {
  ethnic_wear_kurta_sets: CLOTHING,
  tshirts: CLOTHING,
  jeans: CLOTHING,
  trousers: CLOTHING,
  track_pants: CLOTHING,
  shorts: CLOTHING,
  skirts: CLOTHING,
  /** Free text: any fabric is taken. */
  other_clothing: null,
  /** The lamp templates have no fabric at all. */
  home_decor_lamps: null,
}

export const ACCEPTED_FABRICS: Record<'amazon' | 'flipkart', Record<string, readonly string[] | null>> = { amazon: every, flipkart: every }

/** The marketplaces that refuse this fabric for this category; throws for a category with no entry. */
export function fabricRefusedBy(fabric: string, category: string): string[] {
  return Object.entries(ACCEPTED_FABRICS).flatMap(([marketplace, byCategory]) => {
    if (!Object.hasOwn(byCategory, category)) throw new Error(`No accepted fabrics for ${category} on ${marketplace}: copy them from the backend`)
    const accepted = byCategory[category]
    return accepted && !accepted.includes(fabric.trim().toLowerCase()) ? [marketplace] : []
  })
}
