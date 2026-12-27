/**
 * Where the add form keeps what is not finished (features/products-add/guided-draft.ts), and when it goes.
 *
 * The answers can hold prices, barcodes and a manufacturer's details, and computers are shared. So each record
 * belongs to one person in one brand, a sign-out removes that person's, and what nobody came back to is removed
 * when Kuinn opens. A session that only expired keeps them: the same person signs in again and goes on.
 *
 * This file is loaded with the app, so it knows the names and ages of the records and nothing of the form.
 */
const DRAFT = 'la.guided-draft.'
const SAVED = 'la.guided-saved.'
const PREFIXES = [DRAFT, SAVED]

export const KEEP_DAYS = 14
const KEEP_MS = KEEP_DAYS * 24 * 60 * 60 * 1000

export const keptDraftKey = (tenantId: string, userId: string) => `${DRAFT}${tenantId}.${userId}`
export const keptSavesKey = (tenantId: string, userId: string) => `${SAVED}${tenantId}.${userId}`

/** Until 27 December 2026 a draft had the brand's name only. Nobody can tell whose it is, so it is never shown again. */
const hasNoPerson = (key: string) => !key.slice(DRAFT.length).includes('.')

function keptKeys(): string[] {
  const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '')
  return keys.filter((k) => PREFIXES.some((p) => k.startsWith(p)))
}

/** The person signs out: what they kept goes, in every brand, and any draft that names no person. */
export function forgetKeptForms(userId: string | null): void {
  try {
    for (const key of keptKeys()) if (hasNoPerson(key) || (userId && key.endsWith(`.${userId}`))) localStorage.removeItem(key)
  } catch {
    // A browser that blocks its storage kept nothing.
  }
}

const isOld = (at: unknown, now: number) => {
  const ms = typeof at === 'number' ? at : typeof at === 'string' ? Date.parse(at) : NaN
  // No readable time counts as old: nothing is kept for ever.
  return !(now - ms < KEEP_MS)
}

/** Kuinn opens: what is older than `KEEP_DAYS` goes, whoever kept it, and any draft that names no person. */
export function dropOldKeptForms(now = Date.now()): void {
  try {
    for (const key of keptKeys()) {
      if (hasNoPerson(key)) {
        localStorage.removeItem(key)
        continue
      }
      let value: unknown
      try {
        value = JSON.parse(localStorage.getItem(key) ?? 'null')
      } catch {
        value = null
      }
      if (!Array.isArray(value)) {
        if (isOld((value as { savedAt?: unknown } | null)?.savedAt, now)) localStorage.removeItem(key)
        continue
      }
      const left = value.filter((n: { at?: unknown } | null) => !isOld(n?.at, now))
      if (!left.length) localStorage.removeItem(key)
      else if (left.length < value.length) localStorage.setItem(key, JSON.stringify(left))
    }
  } catch {
    // As above.
  }
}
