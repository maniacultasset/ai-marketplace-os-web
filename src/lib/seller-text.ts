/**
 * Text with no API path or HTTP verb in it (client pass 2, B13: "set the product's gender (PATCH
 * /api/v1/products/{product_id})"). The backend no longer writes these; findings stored before the
 * fix still carry them, so every seller line drops them here.
 */
export function withoutApiText(text: string): string {
  const out = text
    .replace(/\s*\((?:GET|POST|PUT|PATCH|DELETE)\s+\/[^)]*\)/g, '')
    .replace(/\s*\(\s*\/api\/[^)]*\)/g, '')
    .replace(/\s*\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/\S*/g, '')
    .replace(/\s*\/api\/\S*/g, '')
  // only around what was taken out: "gender (PATCH ...)." -> "gender."
  return out === text ? text : out.replace(/\s+([.,;:])/g, '$1').trim()
}

/** A question as the server words it, with the app's name for the Settings page it points to. */
export function questionText(question: string): string {
  return withAcronyms(question.replace('Settings > Compliance', 'Settings > Legal details'))
}

/**
 * MRP, SKU, HSN and GST in capitals, however a key or a server sentence writes them ("mrp is
 * required"). Only as a word of its own: a seller's SKU ("sku-01") and a path stay as they are.
 */
export function withAcronyms(text: string): string {
  return text.replace(/(?<![\w./-])(?:mrp|sku|hsn|gst)(?![\w/-]|\.\w)/gi, (w) => w.toUpperCase())
}
