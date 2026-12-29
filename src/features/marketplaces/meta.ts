import { hasAdapter } from '@/components/la/marketplace'
import type { ChipStatus } from '@/components/la/status-chip'
import type { AccountStatus, Marketplace } from './api'

export const MARKETPLACES: readonly Marketplace[] = ['amazon', 'flipkart']

/** Names follow the hi-fi (p04): "Amazon", "Flipkart". */
export const MARKETPLACE_META: Record<
  Marketplace,
  { name: string; short: string; console: string }
> = {
  amazon: { name: 'Amazon', short: 'Amazon', console: 'Seller Central' },
  flipkart: { name: 'Flipkart', short: 'Flipkart', console: 'the Flipkart seller dashboard' },
  myntra: { name: 'Myntra', short: 'Myntra', console: 'the Myntra seller portal' },
  meesho: { name: 'Meesho', short: 'Meesho', console: 'the Meesho supplier panel' },
  nykaa: { name: 'Nykaa Fashion', short: 'Nykaa', console: 'the Nykaa seller portal' },
}

/** Who has to sign in at the marketplace: another user of the seller account is refused there. Only where this is known. */
export const signInAs = (m: Marketplace): string | null =>
  m === 'amazon' ? 'Sign in to Amazon as the main user of the seller account.' : null

/** Connection health → hi-fi status chip (glyph + word, never colour alone). */
export const STATUS_META: Record<AccountStatus | 'none', { label: string; chip: ChipStatus }> = {
  active: { label: 'Connected', chip: 'live' },
  needs_reconnect: { label: 'Reconnect needed', chip: 'needs-you' },
  revoked: { label: 'Revoked', chip: 'not-listed' },
  none: { label: 'Not connected', chip: 'not-listed' },
}

/**
 * Whether a brand may start drafts for a marketplace before connecting it. Flipkart's connector is
 * built but switched off for brands (POST /marketplaces/connect answers 501) until our Flipkart
 * access is confirmed, so its drafts open only once the brand has Flipkart connected. Set flipkart
 * to true when the connector opens.
 */
export const DRAFTS_BEFORE_CONNECT: Readonly<Record<Marketplace, boolean>> = {
  amazon: true,
  flipkart: false,
  // In the contract for the V2 engine only: no connector, no drafts.
  myntra: false,
  meesho: false,
  nykaa: false,
}

/**
 * Publishing is not open for brands yet (Flipkart: "Next" on the landing page), and this brand has
 * no account there. Every screen then says "Coming soon" with no Connect or List action: Home's
 * card, the product page's card and the Marketplaces page (prod QA 9 Nov, items 3 and 10). The
 * same switch as `DRAFTS_BEFORE_CONNECT`. `connected` null (loading) reads as not connected.
 */
export function comingSoon(m: Marketplace, connected: readonly Marketplace[] | null | undefined): boolean {
  // A staged marketplace (no adapter) is on the roadmap, not coming soon: `ROADMAP` words it.
  return hasAdapter(m) && !DRAFTS_BEFORE_CONNECT[m] && !connected?.includes(m)
}

/** The one sentence for a Coming soon marketplace, on every screen. */
export const comingSoonReason = (m: Marketplace) =>
  `Sending to ${MARKETPLACE_META[m].name} is coming soon. Kuinn lists on Amazon for now.`

/**
 * Drafts can be started for `m`: allowed before connecting, or the brand has it connected. Never
 * for a marketplace with no adapter, even if an account for it comes back from the API.
 */
export function draftOpen(m: Marketplace, connected: readonly Marketplace[] | null | undefined): boolean {
  return hasAdapter(m) && (DRAFTS_BEFORE_CONNECT[m] || !!connected?.includes(m))
}

/** The marketplaces in `ms` that drafts can be started for now. */
export function openForDrafts(ms: readonly Marketplace[], connected: readonly Marketplace[] | null | undefined): Marketplace[] {
  return ms.filter((m) => draftOpen(m, connected))
}

/** When a draft can start: now, once AI is back, or once the product has a category. */
export type DraftStart = 'now' | 'ai_paused' | 'no_category'

const DRAFT_START_TEXT: Record<Exclude<DraftStart, 'now'>, (name: string) => string> = {
  // Nothing starts by itself after a pause or a category: the seller starts the draft.
  ai_paused: (name) => `${name} is ticked. AI is paused, so ask for the listing once it is back.`,
  no_category: (name) => `${name} is ticked. Choose a category after you save, then ask for the listing.`,
}

/**
 * A ticked marketplace that is not connected yet, in two short sentences. When writing can't start
 * now (AI paused, no category), the line also says what the seller must ask for later.
 */
export const connectFirstText = (m: Marketplace, start: DraftStart = 'now') =>
  start === 'now'
    ? `You can add products before you connect ${MARKETPLACE_META[m].name}. Sending needs a connection.`
    : `${DRAFT_START_TEXT[start](MARKETPLACE_META[m].name)} You connect ${MARKETPLACE_META[m].name} before it is sent.`

/** Why drafts for `m` can't start yet. */
export const draftClosedReason = (m: Marketplace) =>
  `Connecting ${MARKETPLACE_META[m].name} is coming soon. ${MARKETPLACE_META[m].name} listings open once it is connected.`
