/**
 * The colours the backend accepts, per marketplace and category, trimmed and lower-cased as its
 * rules check compares them. A colour that is not here blocks the listing (VALUE_NOT_ALLOWED).
 *
 * Copied from the backend at commit 66de65e0, `apps/api/app/db/seed_templates.py`
 * (`seed_templates()` and `flipkart_seed_templates()`): the `color` spec's `allowed_values` and
 * `value_map` keys of every category, as `services/rules_engine/template.py` `template_allowed`
 * reads them. Both adapters' `map_enum` map each one too. The web cannot read the backend's
 * templates, so copy the values again when that file changes a colour or adds a category.
 */
const CLOTHING = [
  'beige', 'black', 'blue', 'brown', 'burgundy', 'charcoal', 'coral', 'cream', 'dark blue', 'gold', 'gray', 'green', 'grey',
  'indigo', 'lavender', 'maroon', 'mint', 'multi', 'multicolor', 'multicolour', 'mustard', 'mustard yellow', 'navy', 'navy blue',
  'off white', 'off-white', 'olive', 'orange', 'peach', 'peach puff', 'pink', 'purple', 'red', 'rust', 'silver', 'teal', 'white',
  'wine', 'yellow',
] as const
const AMAZON_LAMPS = [
  'antique brass', 'beige', 'black', 'blue', 'brass', 'bronze', 'brown', 'copper', 'cream', 'gold', 'golden', 'gray', 'green',
  'grey', 'off white', 'red', 'silver', 'white', 'yellow',
] as const
const FLIPKART_LAMPS = [...AMAZON_LAMPS, 'navy', 'navy blue'] as const

const clothes = {
  ethnic_wear_kurta_sets: CLOTHING,
  tshirts: CLOTHING,
  jeans: CLOTHING,
  trousers: CLOTHING,
  track_pants: CLOTHING,
  shorts: CLOTHING,
  skirts: CLOTHING,
  /** Free text: any colour is taken. */
  other_clothing: null,
}

export const ACCEPTED_COLOURS: Record<'amazon' | 'flipkart', Record<string, readonly string[] | null>> = {
  amazon: { ...clothes, home_decor_lamps: AMAZON_LAMPS },
  flipkart: { ...clothes, home_decor_lamps: FLIPKART_LAMPS },
}

/** The marketplaces that refuse this colour for this category; throws for a category with no entry. */
export function refusedBy(colour: string, category: string): string[] {
  return Object.entries(ACCEPTED_COLOURS).flatMap(([marketplace, byCategory]) => {
    if (!Object.hasOwn(byCategory, category)) throw new Error(`No accepted colours for ${category} on ${marketplace}: copy them from the backend`)
    const accepted = byCategory[category]
    return accepted && !accepted.includes(colour.trim().toLowerCase()) ? [marketplace] : []
  })
}
