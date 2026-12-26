/** The catalog with the seller's-own-words row, as the backend sends it while the switch is on. */
import type { Schema } from '@/api/types'

type CatalogCategory = Schema<'CategoryOut'>

const on = (marketplace: 'amazon' | 'flipkart', product_type: string, product_type_name: string): NonNullable<CatalogCategory['marketplaces']>[number] => ({
  marketplace,
  product_type,
  product_type_name,
  external_category_id: null,
  template_version: 1,
  support_level: 'unsupported',
  publishable: false,
})

export const TSHIRTS: CatalogCategory = {
  category: 'tshirts',
  label: 'T-shirts',
  group: 'topwear',
  enabled: true,
  availability: 'draft',
  marketplaces: [
    { ...on('amazon', 'SHIRT', 'Shirt'), support_level: 'api_validated' },
    on('flipkart', 't_shirt', 'T-shirt'),
  ],
}

export const JEANS: CatalogCategory = {
  category: 'jeans',
  label: 'Jeans',
  group: 'bottomwear',
  enabled: true,
  availability: 'draft',
  marketplaces: [on('amazon', 'PANTS', 'Pants'), on('flipkart', 'jean', 'Jean')],
}

/** The row behind the switch: its marketplace types are placeholders nobody may ever read. */
export const otherClothing = (enabled = true): CatalogCategory => ({
  category: 'other_clothing',
  label: 'Other clothing',
  group: 'other',
  enabled,
  availability: 'draft',
  marketplaces: [on('amazon', 'NOT_CONFIRMED', 'Not confirmed yet'), on('flipkart', 'not_confirmed', 'Not confirmed yet')],
})

export const CATALOG_ON: CatalogCategory[] = [JEANS, otherClothing(true), TSHIRTS]
/** The switch is off: a newer backend lists the row as not offered. */
export const CATALOG_OFF: CatalogCategory[] = [JEANS, otherClothing(false), TSHIRTS]
/** An older backend does not know the row. */
export const CATALOG_OLD: CatalogCategory[] = [JEANS, TSHIRTS]

/** What a seller must never read about this row. */
export const NEVER_SHOWN = /not_confirmed|not confirmed yet|not available|other_clothing/i
