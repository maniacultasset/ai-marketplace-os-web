/**
 * "List on" (hi-fi p08): which marketplaces Kuinn writes a listing for after a product is added.
 * Carried between the add screens in the `on` search param ("amazon,flipkart"), which has three
 * states: a list, `none` (the seller unticked them all, which is kept) and absent (no choice was
 * made, so `defaultListOn` applies).
 * Only API marketplaces can be chosen; the other four read "On the roadmap", disabled with the reason. Flipkart is
 * shown as Coming soon, not choosable, until the brand has it connected (marketplaces/meta
 * `draftOpen`). The default comes from the brand's connected accounts (GET /marketplaces/accounts).
 */
import { ComingSoon, MARKETPLACES, MarketplaceTile, ROADMAP, RoadmapFoldChip, UnavailableHint } from '@/components/la'
import { Checkbox } from '@/components/ui/checkbox'
import { Skeleton } from '@/components/ui/skeleton'
import { useCurrentMarketplaceAccounts } from '@/features/marketplaces/api'
import { connectLaterText, draftClosedReason, draftOpen, DRAFTS_BEFORE_CONNECT, MARKETPLACE_META, type DraftStart } from '@/features/marketplaces/meta'
import { cn } from '@/lib/utils'
import { ADAPTER_MARKETPLACES, type Marketplace } from './catalog-model'

/** `on=none`: every marketplace was unticked on purpose. */
const NONE = 'none'

/** The choice carried in `on`: a list, `[]` when all were unticked, null when no choice was made. */
export function parseListOn(raw: string | undefined | null): Marketplace[] | null {
  if (!raw) return null
  const want = raw.split(',').map((s) => s.trim())
  const known = ADAPTER_MARKETPLACES.filter((m) => want.includes(m))
  return known.length || want.includes(NONE) ? known : null
}

/** The `on` value for a choice; undefined (left out of the link) while no choice was made. */
export function serializeListOn(ms: readonly Marketplace[] | null | undefined): string | undefined {
  if (!ms) return undefined
  if (!ms.length) return NONE
  return ADAPTER_MARKETPLACES.filter((m) => ms.includes(m)).join(',') || undefined
}

/**
 * The marketplaces ticked before the seller chooses: the connected ones, or, when nothing is
 * connected yet, those that allow a draft before connecting. So a new brand's first product always
 * gets a draft. A tick spends nothing: a draft starts only when the seller presses the button.
 */
export function defaultListOn(connected: readonly Marketplace[]): Marketplace[] {
  return connected.length ? [...connected] : ADAPTER_MARKETPLACES.filter((m) => DRAFTS_BEFORE_CONNECT[m])
}

/**
 * The choice an add screen works with: the one carried in `on`, else the default once the accounts
 * are read. `pending` until then: a save must wait, or the product would be saved with no draft.
 */
export function useListOnChoice(raw: string | undefined | null): { listOn: Marketplace[]; pending: boolean } {
  const choice = parseListOn(raw)
  const { connected } = useConnectedMarketplaces()
  const listOn = choice ?? (connected ? defaultListOn(connected) : null)
  return { listOn: listOn ?? [], pending: listOn === null }
}

/** Marketplaces with a live (non-revoked) account; null while the accounts are loading. */
export function useConnectedMarketplaces(): { connected: Marketplace[] | null; error: unknown } {
  const q = useCurrentMarketplaceAccounts()
  if (!q.data) return { connected: q.error ? [] : null, error: q.error }
  return { connected: ADAPTER_MARKETPLACES.filter((m) => q.data.live[m]?.status === 'active'), error: null }
}

/** "Myntra, AJIO, Meesho and Nykaa": every marketplace the picker shows as on the roadmap. */
const ROADMAP_NAMES = MARKETPLACES.filter((m) => !m.supported)
  .map((m) => m.short)
  .join(', ')
  .replace(/, ([^,]+)$/, ' and $1')

/**
 * A ticked marketplace that is not connected yet, in two short sentences. When writing can't start
 * now (AI paused, no category), the longer line stays: it says what the seller must start later.
 */
export const connectFirstText = (m: Marketplace, start: DraftStart = 'now') =>
  start === 'now' ? `You can add products before you connect ${MARKETPLACE_META[m].name}. Sending needs a connection.` : connectLaterText(m, start)

export function ListOnPicker({
  value,
  onChange,
  connected,
  connectedUnknown = false,
  aiPaused = false,
  notes,
  foldRoadmap = false,
  className,
}: {
  value: readonly Marketplace[]
  onChange: (v: Marketplace[]) => void
  connected: readonly Marketplace[] | null
  /** The accounts could not be read: nothing is said about what is connected. */
  connectedUnknown?: boolean
  /** AI drafting is paused: the line under the choices never says a draft can be written now. */
  aiPaused?: boolean
  /** W3C-42: a calm label per marketplace (listing-flow/publish-note); it never disables a choice. */
  notes?: Partial<Record<string, string>>
  /** The four roadmap marketplaces as one closed chip (the Add page); the line under the choices still names them. */
  foldRoadmap?: boolean
  className?: string
}) {
  const connectLater = connected && !connectedUnknown ? ADAPTER_MARKETPLACES.filter((m) => value.includes(m) && draftOpen(m, connected) && !connected.includes(m)) : []
  // All four read "On the roadmap", as on the landing page and every other screen (prod QA 9 Nov).
  const roadmapChips = MARKETPLACES.filter((m) => !m.supported).map((m) => (
    <UnavailableHint key={m.id} reason={`${m.name}: ${ROADMAP.reason}`}>
      <span
        className="flex h-11 items-center gap-2.5 rounded-control border border-dashed border-line-strong pr-3 pl-2 font-medium text-ink-3"
        data-testid={`list-on-roadmap-${m.id}`}
      >
        <MarketplaceTile id={m.id} size="sm" />
        {m.short}
        <ComingSoon>{ROADMAP.label}</ComingSoon>
      </span>
    </UnavailableHint>
  ))
  return (
    <fieldset className={className} aria-busy={connected === null ? true : undefined}>
      <legend className="font-display text-h3 text-ink">Sell on</legend>
      <div className="mt-3 flex flex-wrap gap-2.5">
        {MARKETPLACES.filter((m) => m.supported).map((m) => {
          // Accounts still loading: pre-selection is not known yet, so the choice waits for it.
          if (connected === null) return <Skeleton key={m.id} className="h-11 w-36 rounded-control" />
          const id = m.id as Marketplace
          if (!draftOpen(id, connected)) {
            return (
              <UnavailableHint key={m.id} reason={draftClosedReason(id)}>
                <span className="flex h-11 items-center gap-2.5 rounded-control border border-dashed border-line-strong pr-3 pl-2 font-medium text-ink-3" data-testid={`list-on-closed-${id}`}>
                  <MarketplaceTile id={m.id} size="sm" />
                  {m.name}
                  <ComingSoon />
                </span>
              </UnavailableHint>
            )
          }
          const on = value.includes(id)
          const notConnected = !connectedUnknown && !connected.includes(id)
          return (
            <label
              key={m.id}
              className={cn(
                'tactile flex h-11 cursor-pointer items-center gap-2.5 rounded-control border pr-4 pl-3 font-medium text-ink',
                on
                  ? 'border-brand bg-brand-bg shadow-selected-inset'
                  : 'lift border-line-strong bg-surface shadow-raised-sm hover:border-ink-3',
              )}
            >
              <Checkbox
                checked={on}
                onCheckedChange={(v) => onChange(v ? [...value, id] : value.filter((x) => x !== id))}
                aria-label={notConnected ? `${m.name} (not connected)` : m.name}
              />
              <MarketplaceTile id={m.id} size="sm" />
              {m.name}
              {notConnected ? <span className="text-small text-ink-2">· not connected</span> : null}
            </label>
          )
        })}
        {foldRoadmap ? <RoadmapFoldChip>{roadmapChips}</RoadmapFoldChip> : roadmapChips}
      </div>
      {notes && Object.keys(notes).length ? (
        <ul className="mt-2 flex flex-col gap-0.5" data-testid="list-on-notes">
          {ADAPTER_MARKETPLACES.filter((m) => notes[m]).map((m) => (
            <li key={m} className="text-caption text-ink-2" data-testid={`list-on-note-${m}`}>
              {notes[m]}
            </li>
          ))}
        </ul>
      ) : null}
      {/* Announced when a tick adds it: the live region is always there. */}
      <div aria-live="polite">
        {connectLater.map((m) => (
          <p key={m} className="mt-2 text-small text-ink-2" data-testid={`list-on-connect-later-${m}`}>
            {connectFirstText(m, aiPaused ? 'ai_paused' : 'now')}
          </p>
        ))}
      </div>
      <p className="mt-2 text-caption text-ink-3">
        Kuinn writes a listing for each marketplace you tick. {ROADMAP_NAMES} are on the roadmap.
      </p>
    </fieldset>
  )
}
