/**
 * Add products: choose how (hi-fi p08). Three real routes:
 *   From photos          → /add/guided (POST /products) with the photos first. The card promises no
 *                         reading: the price and the label are always the seller's to give.
 *   By hand              → the same form with the name first.
 *   Upload a spreadsheet → /add/bulk (POST /products/bulk)
 * Catalog export, product URL and PIM/ERP intake have no API and no V1 value, so they are not shown.
 */
import { useNavigate } from '@tanstack/react-router'
import { useState, type KeyboardEvent } from 'react'
import { Page, PageHeader } from '@/components/app/page-header'
import { CONCEPT_ICON, FooterBar, IconTile, type IconSource } from '@/components/la'
import { Button } from '@/components/ui/button'
import { useAiPaused } from '@/features/ai-credit/use-ai-paused'
import { cn } from '@/lib/utils'
import type { Marketplace } from './catalog-model'
import { defaultListOn, ListOnPicker, serializeListOn, useConnectedMarketplaces } from './list-on'

type RouteId = 'guided' | 'bulk' | 'photos'

interface RouteDef {
  id: RouteId
  icon: IconSource
  title: string
  body: string
}

const ROUTES: readonly RouteDef[] = [
  { id: 'photos', icon: 'image', title: 'From photos', body: 'Fewest questions. You add the price and what is on the label.' },
  { id: 'guided', icon: CONCEPT_ICON.guidedForm, title: 'By hand', body: 'No photos yet? Describe it.' },
  { id: 'bulk', icon: 'table', title: 'Upload a spreadsheet', body: 'Many products at once.' },
]

/** Beside every step that only writes: what the seller fears does not happen here. */
const NOTHING_GOES = 'Nothing goes to a marketplace until a person approves.'

const LIVE: readonly RouteId[] = ROUTES.map((r) => r.id)

/** The SKU rule of the chosen way, as a caption under its card. */
const SKU_RULE: Record<RouteId, string> = {
  guided: 'Each product needs its own SKU. A SKU in use is refused.',
  bulk: 'A row whose SKU you already have updates that product.',
  photos: 'Each product needs its own SKU. A SKU in use is refused.',
}

/**
 * The card, and under it (a shared grid row from sm, so the cards keep one height) the SKU rule while it
 * is chosen.
 */
function RouteCard({ def, selected, onSelect }: { def: RouteDef; selected: boolean; onSelect: () => void }) {
  const ruleId = `route-${def.id}-rule`
  return (
    <div className="flex flex-col sm:row-span-2 sm:grid sm:grid-rows-subgrid sm:max-lg:nth-3:mt-4">
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        aria-describedby={selected ? ruleId : undefined}
        tabIndex={selected ? 0 : -1}
        onClick={onSelect}
        data-testid={`route-${def.id}`}
        className={cn(
          // On a phone the icon stands beside the words, so all three ways and "Sell on" clear the bar below.
          'focus-ring tactile flex cursor-pointer rounded-card border p-5 text-left max-sm:gap-4 max-sm:p-4 sm:flex-col',
          selected
            ? 'border-brand bg-brand-bg/40 shadow-selected-inset'
            : 'lift border-line bg-surface shadow-raised-md hover:border-line-strong active:shadow-pressed',
        )}
      >
        <IconTile icon={def.icon} size="lg" tone={selected ? 'brand' : 'neutral'} />
        <div className="min-w-0">
          <h3 className="text-h3 text-ink sm:mt-3">{def.title}</h3>
          <p className="mt-1 text-small text-ink-2">{def.body}</p>
        </div>
      </button>
      {selected ? (
        <p id={ruleId} className="px-1 pt-2 text-caption text-ink-2" data-testid="route-sku-rule">
          {SKU_RULE[def.id]}
        </p>
      ) : null}
    </div>
  )
}

export function AddChooser() {
  const navigate = useNavigate()
  const aiPaused = useAiPaused()
  const [route, setRoute] = useState<RouteId>('photos')
  const { connected, error: accountsError } = useConnectedMarketplaces()
  // The default is ticked until the person changes the choice; unticking all is kept (`on=none`).
  const [picked, setListOn] = useState<Marketplace[] | null>(null)
  const listOn = picked ?? (connected ? defaultListOn(connected) : null)
  const loadingMarketplaces = listOn === null

  const onKey = (e: KeyboardEvent) => {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1
    const next = LIVE[(LIVE.indexOf(route) + step + LIVE.length) % LIVE.length]!
    setRoute(next)
    ;(e.currentTarget.querySelector(`[data-testid=route-${next}]`) as HTMLElement | null)?.focus()
  }

  const go = () => {
    const on = serializeListOn(listOn)
    if (route === 'bulk') void navigate({ to: '/add/bulk', search: on ? { on } : {} })
    else void navigate({ to: '/add/guided', search: { ...(on ? { on } : {}), ...(route === 'photos' ? { start: 'photos' as const } : {}) } })
  }

  return (
    <div className="flex min-h-[calc(100svh-56px)] flex-col">
      <Page className="flex-1">
        <PageHeader title="Add products" description="Give what you have. Kuinn asks only for what a listing still needs." />
        <div role="radiogroup" aria-label="How to add products" onKeyDown={onKey} className="grid gap-4 sm:grid-cols-2 sm:gap-y-0 lg:grid-cols-3">
          {ROUTES.map((r) => (
            <RouteCard key={r.id} def={r} selected={r.id === route} onSelect={() => setRoute(r.id)} />
          ))}
        </div>
        <ListOnPicker foldRoadmap className="mt-6" value={listOn ?? []} onChange={setListOn} connected={connected} connectedUnknown={!!accountsError} aiPaused={aiPaused} />
      </Page>
      <FooterBar
        status={
          loadingMarketplaces
            ? 'Loading marketplaces…'
            : listOn.length
              ? aiPaused
                ? `${NOTHING_GOES} AI is paused, so you ask for the listing once it is back.`
                : `Kuinn writes the listing first. ${NOTHING_GOES}`
              : 'No marketplace ticked: the product is saved, no listing is written.'
        }
      >
        <Button className="max-sm:min-h-11!" onClick={go} disabled={loadingMarketplaces} data-testid="add-continue">
          Continue
        </Button>
      </FooterBar>
    </div>
  )
}
