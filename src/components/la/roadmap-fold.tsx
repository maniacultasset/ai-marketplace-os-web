/**
 * The marketplaces with no adapter, folded into one closed line that opens to the rows (or chips) the
 * screen already had. Nothing in it can be used yet, so it never stands between a seller and the
 * marketplaces that work; the names stay in view on the line, and `ROADMAP` keeps its words inside.
 */
import { useState, type ReactNode } from 'react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { cn } from '@/lib/utils'
import { Icon } from './icons'
import { MARKETPLACES } from './marketplace'

const ROADMAP_MARKETPLACES = MARKETPLACES.filter((m) => !m.supported)
const TITLE = `${ROADMAP_MARKETPLACES.length} more on the roadmap`

const chevron = (open: boolean) => (
  <Icon name="chev" size={16} className={cn('shrink-0 text-ink-2 motion-safe:transition-transform motion-safe:duration-150', open && 'rotate-180')} />
)

/**
 * One item of a marketplace list: "4 more on the roadmap: Myntra, …". The children are the list items.
 * It starts open while one of them is the selected row; after that the person's own choice wins.
 */
export function RoadmapFoldItem({ holdsSelected = false, children }: { holdsSelected?: boolean; children: ReactNode }) {
  const [choice, setChoice] = useState<boolean | null>(null)
  const open = choice ?? holdsSelected
  return (
    <li>
      <Collapsible open={open} onOpenChange={setChoice}>
        <CollapsibleTrigger
          data-testid="roadmap-fold"
          className="focus-ring tactile flex min-h-11 w-full items-center justify-between gap-3 rounded-card border border-dashed border-line-strong px-4 py-3 text-left text-small text-ink-2 hover:border-edge-hover"
        >
          <span className="min-w-0">
            <span className="font-semibold text-ink">{TITLE}:</span> {ROADMAP_MARKETPLACES.map((m) => m.name).join(', ')}
          </span>
          {chevron(open)}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul aria-label="On the roadmap" className="flex flex-col gap-2.5 pt-2.5">
            {children}
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}

/** The same fold as one dashed chip in a row of chips; the children take the row's next places. */
export function RoadmapFoldChip({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="contents">
      <CollapsibleTrigger
        data-testid="roadmap-fold"
        className="focus-ring tactile flex h-11 items-center gap-2 rounded-control border border-dashed border-line-strong px-3 font-medium text-ink-2 hover:border-edge-hover"
      >
        {TITLE}
        {chevron(open)}
      </CollapsibleTrigger>
      <CollapsibleContent className="flex basis-full flex-wrap gap-2.5">{children}</CollapsibleContent>
    </Collapsible>
  )
}
